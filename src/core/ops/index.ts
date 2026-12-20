import type { World } from "../world";
import { getPermanent, moveCharacter } from "../world";
import type { CharacterData } from "../permanent";
import { fixedCellsOf } from "../permanent";
import type { ActiveEffect } from "../state";
import { hasCondition } from "../state";
import { neverExpire } from "../expiry";
import { cellKey } from "../map";
import { forcedSteps, type MoveContext } from "../pipeline/move";
import { resolveDamage, type DamageDefenses } from "../rules/damage";
import { applyDamageToHp, applyHealing, grantTempHp } from "../rules/hp";
import type { CoreOp, OpKind } from "./types";
import { OP_KINDS } from "./types";

/**
 * 指令注册表。P1：14 种全部登记，其中 5 种自包含指令可直接执行，
 * 其余（roll / 状态 / 持续 / 攻防调整 / 位移 / 控制流 / 手动）在 P2/P3 接入。
 */

export interface OpContext {
  world: World;
  sourceId?: string;
  /** 数值绑定（如暴击、掷骰结果），P3b 启用。 */
  bindings?: Record<string, number>;
}

export interface OpResult {
  applied: boolean;
  reason?: string;
  logs: string[];
}

type OpHandler = (ctx: OpContext, op: CoreOp) => OpResult;

const applied = (log: string): OpResult => ({ applied: true, logs: [log] });
const deferred = (reason: string): OpResult => ({ applied: false, reason, logs: [] });

/** P1 只支持字面数值或 manual 预掷；复杂表达式留到 P3b。 */
function evalNumber(expr: string, manual?: number, bindings?: Record<string, number>): number {
  if (manual !== undefined) return manual;
  if (bindings) {
    const m = expr.match(/^\{(\w+)\}$/);
    if (m && bindings[m[1]] !== undefined) return bindings[m[1]];
  }
  const n = parseInt(expr, 10);
  return Number.isFinite(n) ? n : 0;
}

function asCharacter(world: World, id: string): CharacterData | null {
  const p = getPermanent(world, id);
  if (!p || p.kind !== "character") return null;
  return p.data as CharacterData;
}

function addCondition(data: CharacterData, condition: string) {
  if (!hasCondition(data.effects, condition)) {
    data.effects.push({
      id: `${condition}-${data.effects.length}`,
      name: condition,
      kind: "condition",
      condition,
      expiry: neverExpire(),
    });
  }
}
function removeConditionEffect(data: CharacterData, condition: string, instanceId?: string) {
  data.effects = data.effects.filter(
    (e) => !(e.kind === "condition" && e.condition === condition && (instanceId === undefined || e.id === instanceId)),
  );
}
function syncDyingState(data: CharacterData) {
  const playerSide = (data.role ?? "pc") !== "monster";
  if (playerSide && data.hp <= 0 && data.hp > -data.bloodied) {
    addCondition(data, "dying");
    addCondition(data, "unconscious");
  } else if (data.hp > 0) {
    removeConditionEffect(data, "dying");
    removeConditionEffect(data, "unconscious");
  }
}

const HANDLERS: Record<OpKind, OpHandler> = {
  roll: () => deferred("P3b 接入骰子登记"),
  dealDamage: (ctx, op) => {
    const o = op as Extract<CoreOp, { op: "dealDamage" }>;
    const data = asCharacter(ctx.world, o.target);
    if (!data) return deferred("目标不是角色");
    const amount = evalNumber(o.expr, o.manual, ctx.bindings);
    const defenses: DamageDefenses = {
      resistances: data.resistances,
      vulnerabilities: data.vulnerabilities,
      immunities: data.immunities as DamageDefenses["immunities"],
      insubstantial: hasCondition(data.effects, "insubstantial"),
    };
    const bd = resolveDamage(defenses, { amount, types: o.type, ignoreResistance: o.ignoreResistance });
    const isPc = (data.role ?? "pc") !== "monster";
    const r = applyDamageToHp({ hp: data.hp, tempHp: data.tempHp, afterMods: bd.afterMods, isPc, bloodied: data.bloodied });
    data.hp = r.hp;
    data.tempHp = r.tempHp;
    syncDyingState(data);
    return applied(`dealDamage ${o.target}: raw=${bd.raw} afterMods=${bd.afterMods} → hp=${r.hp}`);
  },
  heal: (ctx, op) => {
    const o = op as Extract<CoreOp, { op: "heal" }>;
    const data = asCharacter(ctx.world, o.target);
    if (!data) return deferred("目标不是角色");
    data.hp = applyHealing(data.hp, data.maxHp, o.amount);
    syncDyingState(data);
    return applied(`heal ${o.target}: +${o.amount} → hp=${data.hp}`);
  },
  applyCondition: () => deferred("P3b 接入状态施加与到期锚点"),
  removeCondition: (ctx, op) => {
    const o = op as Extract<CoreOp, { op: "removeCondition" }>;
    const data = asCharacter(ctx.world, o.target);
    if (!data) return deferred("目标不是角色");
    removeConditionEffect(data, o.condition, o.instanceId);
    return applied(`removeCondition ${o.target}: ${o.condition}`);
  },
  addOngoing: () => deferred("P3b 接入持续伤害"),
  removeOngoing: (ctx, op) => {
    const o = op as Extract<CoreOp, { op: "removeOngoing" }>;
    const data = asCharacter(ctx.world, o.target);
    if (!data) return deferred("目标不是角色");
    data.effects = data.effects.filter(
      (e: ActiveEffect) =>
        !(e.kind === "ongoing" && (o.instanceId === undefined || e.id === o.instanceId)),
    );
    return applied(`removeOngoing ${o.target}`);
  },
  setTempHp: (ctx, op) => {
    const o = op as Extract<CoreOp, { op: "setTempHp" }>;
    const data = asCharacter(ctx.world, o.target);
    if (!data) return deferred("目标不是角色");
    data.tempHp = grantTempHp(data.tempHp, o.amount);
    return applied(`setTempHp ${o.target}: → ${data.tempHp}`);
  },
  adjustDefense: () => deferred("P3b 接入防御调整"),
  adjustAttack: () => deferred("P3b 接入攻击调整"),
  moveForced: (ctx, op) => {
    const o = op as Extract<CoreOp, { op: "moveForced" }>;
    const perm = getPermanent(ctx.world, o.target);
    if (!perm || perm.kind !== "character") return deferred("目标不是角色");
    const start = fixedCellsOf(perm)[0];
    if (!start) return deferred("角色没有位置");

    const distance = Math.max(Math.abs(o.dx), Math.abs(o.dy));
    const sx = Math.sign(o.dx);
    const sy = Math.sign(o.dy);
    const path = [];
    for (let i = 1; i <= distance; i += 1) path.push({ x: start.x + sx * i, y: start.y + sy * i });

    const blockers = new Set<string>();
    for (const key of ctx.world.map.obstacles) blockers.add(key);
    for (const key of ctx.world.map.transparent) blockers.add(key);
    const occupied = new Set<string>();
    for (const other of ctx.world.permanents.values()) {
      if (other.id === o.target) continue;
      if (other.kind === "wall") {
        for (const cell of fixedCellsOf(other)) blockers.add(cellKey(cell.x, cell.y));
      }
      if (other.kind === "character") {
        for (const cell of fixedCellsOf(other)) occupied.add(cellKey(cell.x, cell.y));
      }
    }
    const moveCtx: MoveContext = { blockers, difficult: new Set(), occupied, inBounds: (p) => p.x >= 0 && p.y >= 0 && p.x < ctx.world.map.width && p.y < ctx.world.map.height };
    const outcome = forcedSteps(start, path, moveCtx);
    moveCharacter(ctx.world, o.target, outcome.position);
    return applied(
      `moveForced ${o.target}: ${start.x},${start.y} → ${outcome.position.x},${outcome.position.y}${outcome.stopped ? ` stopped=${outcome.reason}` : ""}`,
    );
  },
  if: () => deferred("P3b 接入条件控制流"),
  forEach: () => deferred("P3b 接入循环控制流"),
  manual: () => deferred("手动指令由 DM 在界面处理"),
};

/** 14 种指令是否都已在注册表登记（用于测试锁定完整性）。 */
export function allOpsRegistered(): boolean {
  return OP_KINDS.every((k) => typeof HANDLERS[k] === "function");
}

export function dispatchOp(ctx: OpContext, op: CoreOp): OpResult {
  const handler = HANDLERS[op.op];
  if (!handler) return { applied: false, reason: `未知指令 ${op.op}`, logs: [] };
  return handler(ctx, op);
}

export { OP_KINDS };
