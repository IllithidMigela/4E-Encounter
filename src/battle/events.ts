// 战斗事件类型与发射器（批 1-11 并行工程：resolve.ts + events.ts）
// 这是威能语义模型「第 3 层 · 触发系统」的挂载点：
// 批 1 先落地事件类型与发射器骨架，App 在关键节点 emit（使用威能/移动/受击/回合结束/HP归零）；
// 批 2 借机双触发源、灵气自动结算、区域效果 zone 将监听这些事件自动匹配响应，命中即弹出结算。
// 批 1 无监听者，emit 零副作用——为批 2 预留而不破坏现有流程。
import type { AttackOption, UndoUnit } from "../types";
import type { DamageReceipt } from "./quickDamage";
import type { Point } from "../engine";

export type BattleEvent =
  /** 棋子移动完成（forced=true 为强制移动，不引发借机）；path 为实际落子路径、shift=快步（批 2-2：供灵气/zone 进入检测与借机判定） */
  | { type: "move"; cid: string; from: Point; to: Point; forced: boolean; path?: Point[]; shift?: boolean }
  /** 使用威能（攻击或效果型） */
  | { type: "usePower"; cid: string; power: AttackOption; targetIds: string[] }
  /** 受到伤害（damageType 为修正后主类型；source 为攻击者 cid 或威能名） */
  | { type: "takeDamage"; cid: string; amount: number; hpLoss?:number; beforeHp?:number; damageType?: string; source?: string }
  /** 命中不要求造成伤害。cid 是被命中者。 */
  | { type: "hit"; cid:string; source:string; attackType?:"melee"|"ranged" }
  /** 每次实际跨线与本遭遇首次跨线。source 缺失时不能推断为当前行动者。 */
  | { type: "bloodied"; cid:string; source?:string }
  | { type: "firstBloodied"; cid:string; source?:string }
  /** 同一回合边界分别通知持有者和以行动者为目标的规则。 */
  | { type: "turnStart"; cid: string; round: number }
  | { type: "targetStart"; cid: string; round: number }
  | { type: "targetEnd"; cid: string; round: number }
  | { type: "turnEnd"; cid: string; round: number }
  /** HP 归零（濒死/死亡联动，批 3 死亡豁免倒计时） */
  | { type: "hpZero"; cid: string; hp: number; source?:string }
  /** 进入灵气范围（批 2 灵气自动结算） */
  | { type: "enterAura"; cid: string; auraOwner: string; power: AttackOption }
  /** 状态获得/移除（批 2 可挂钩状态触发条件） */
  | { type: "condition"; cid: string; gained: string[]; lost: string[] };

export type ConfirmedDamage = Extract<BattleEvent, {type:"takeDamage"}> & {
  undoId: number;
  actionId: string;
  operationId: string;
  packetId: string;
  raw: number | null;
  damageTypes?: string[];
  origin: "attack" | "raw" | "finalDamage" | "response";
  parentPacketId?: string;
  absorbed: number;
  hpLoss: number;
};

/** 内部规则按有效撤回栈顺序读取。只投影正伤害包，不重发通知，缺席不能证明未受伤。
 * source 仅指已知攻击者 cid。临时生命全吸收仍有事件，需实际扣血的规则检查 hpLoss。
 */
export function* damageEvents(history: readonly UndoUnit[],
  matches?: (fact: DamageReceipt) => boolean): Generator<ConfirmedDamage> {
  for (const unit of history) {
    const roots = Array.isArray(unit.damages) ? unit.damages : [unit.damage];
    for (const root of roots) {
      if (!root || root.blocked) continue;
      const hits = Array.isArray(root.burst?.targets) ? root.burst.targets.map(t=>t?.hit) : [];
      for (const fact of [root,...hits]) {
        if (!fact || fact.blocked) continue;
        for (const packet of damagePackets(fact)) {
          if (!matches || matches(fact)) yield {...packet, undoId: unit.id};
        }
      }
    }
  }
}

/** 单笔结果的纯投影。预览和历史共用判定，预览本身不能发事件。 */
export function* damagePackets(fact: DamageReceipt): Generator<Omit<ConfirmedDamage, "undoId">> {
  const op = fact.operation;
  if (!op?.target || !op.id || (op.kind !== "attack" && op.kind !== "finalDamage" && op.kind !== "workflow") ||
      !Array.isArray(fact.result?.parts)) return;
  for (const [index,part] of fact.result.parts.entries()) {
    if (!part?.packetId || !Number.isSafeInteger(part.afterMods) || part.afterMods <= 0 ||
        !Number.isSafeInteger(part.absorbed) || part.absorbed < 0 ||
        !Number.isSafeInteger(part.hpLoss) || part.hpLoss < 0 ||
        part.absorbed + part.hpLoss > part.afterMods) continue;
    const rider=op.kind==="workflow" ? op.packets?.[index]?.damageType : undefined;
    yield {
      type: "takeDamage", cid: op.target, amount: part.afterMods,
      source: fact.source ?? undefined, damageType: rider ?? fact.type ?? undefined,
      damageTypes: rider ? rider.split("+") : fact.damageTypes ?? (fact.type ? [fact.type] : undefined),
      operationId: op.id, packetId: part.packetId,
      actionId: fact.actionId ?? op.id, parentPacketId: fact.parentPacketId,
      origin: fact.origin ?? (op.kind==="finalDamage" ? "finalDamage" : "raw"),
      raw: Number.isSafeInteger(part.raw) ? part.raw : null,
      absorbed: part.absorbed, hpLoss: part.hpLoss,
    };
  }
}

type Listener = (e: BattleEvent) => void;

/** 战斗事件发射器：批 1 骨架；批 2 触发系统在此注册监听器 */
export class BattleBus {
  private chain: BattleEvent[] = [];
  private count = 0;
  private blocked = false;
  private report?: (chain: BattleEvent[]) => void;
  onLimit(report: (chain: BattleEvent[]) => void) {
    this.report = report;
    return () => { if (this.report === report) this.report = undefined; };
  }
  private listeners = new Set<Listener>();

  /** 注册监听，返回解绑函数 */
  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(e: BattleEvent): void {
    if (this.blocked) return;
    if (this.chain.length >= 24 || ++this.count > 512) {
      this.blocked = true;
      this.report?.([...this.chain,e]);
      return;
    }
    this.chain.push(e);
    try {
      for (const fn of this.listeners) {
        if (this.blocked) break;
        fn(e);
      }
    } finally {
      this.chain.pop();
      if (!this.chain.length) {
        this.count = 0;
        this.blocked = false;
      }
    }
  }
}

/** 全局战斗事件总线（App 持有单例） */
export const battleBus = new BattleBus();
