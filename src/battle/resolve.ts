import { isBloodied, isMinion } from "../core/rules/hp";
import {damagePackets,sumDamage} from "./damagePackets";
// 战斗结算纯函数（批 1-11 并行工程：resolve.ts + events.ts）
// 把可抽的结算逻辑从 App.tsx 抽出为纯函数：App 只做状态装配（undo 快照 + 写回 + 日志），
// 计算全部收敛到这里。批 2 触发系统（借机/灵气/zone）将在此挂载。
// 约定：所有函数不突变入参，返回「下一状态的 combatant 副本 + 结算结果」。
import type { AttackKind, Combatant, ConditionKey, DamageType, EffectApplyTarget, EffectSpec, OngoingDamage, TargetResolution } from "../types";
import { DAMAGE_TYPE_LABEL, CONDITION_LABEL } from "../types";
import type { DamageOpts, DamageResult } from "../engine";
import {damageTypesOf, syncGrabDamage} from "../engine";
import { addOngoingDamage, clearLinkedCondition, dealDamage, dealDamageDetailed, fmtMod, heal, isDead, mergeDeadline, removeSavedCondition, setTempHp, syncBloodied, syncDying } from "../engine";
import { saveModOf } from "./conditionRules";
import { effectStatus, sameAuraEffect, withAuraEffects } from "./auraStatus";
import { executeWorkflow } from "../flow/runtime";
import type { FlowToken, FlowWorld, TraceNode } from "../flow/types";

// ---------- 动作预算（批 3-3a：回合节拍与动作预算） ----------

/** 动作槽位 */
export type ActionSlot = "standard" | "move" | "minor" | "free" | "opportunity" | "immediate";

/** 动作预算形状（五种行动经济；自由动作的攻击额度单独计一次） */
export type ActionBudget = {
  standard: boolean;
  move: boolean;
  minor: boolean;
  opportunity?: boolean;
  immediate?: boolean;
  freeAttack?: boolean;
};

/** 新回合动作预算（标准/移动/次要/借机/即时全可用；自由攻击一次）。 */
export function freshActionBudget(): ActionBudget {
  return { standard: true, move: true, minor: true, opportunity: true, immediate: true, freeAttack: true };
}

export function toggleActionSlot(b:ActionBudget,slot:ActionSlot):ActionBudget {
  const key=slot==="free"?"freeAttack":slot;
  return {...b,[key]:b[key]===false};
}

/** ACT-06、08：每个新回合刷新借机与自由攻击，不恢复即时动作或主动作。 */
export function refreshOpportunity(b: ActionBudget): ActionBudget {
  return b.opportunity === false || b.freeAttack === false
    ? { ...b, opportunity: true, freeAttack: true } : b;
}

/** 动作类型 → 消耗槽位；自由/触发/灵气/特性不消耗主动作。返回 null = 不走主槽位。
 * 即时动作由「被命中反应」结算路径单独扣（见 App.applyOaTo），不在攻击对话框里扣。 */
export function actionSlotOf(kind: AttackKind): ActionSlot | null {
  if (kind === "standard") return "standard";
  if (kind === "move") return "move";
  if (kind === "minor") return "minor";
  if (kind === "free") return "free";
  return null;
}

/**
 * 为一次动作付费（含替代规则）：移动可由标准替、次要可由移动/标准替。
 * 自由动作本身不限次；但「以自由动作使用攻击威能」每回合一次。
 * 返回扣除后的新预算副本；预算不足返回 null。纯函数，不突变入参。
 */
export function spendAction(budget: ActionBudget, slot: ActionSlot): ActionBudget | null {
  const b = { ...budget };
  if (slot === "free") {
    return b.freeAttack === false ? null : { ...b, freeAttack: false };
  }
  if (slot === "opportunity") {
    return b.opportunity === false ? null : { ...b, opportunity: false };
  }
  if (slot === "immediate") {
    return b.immediate === false ? null : { ...b, immediate: false };
  }
  const chain: ActionSlot[] =
    slot === "standard" ? ["standard"] : slot === "move" ? ["move", "standard"] : ["minor", "move", "standard"];
  for (const s of chain) {
    if (b[s as "standard" | "move" | "minor"]) {
      b[s as "standard" | "move" | "minor"] = false;
      return b;
    }
  }
  return null;
}

/** 能否支付一次动作（只探测不突变）：动作预算检查用 */
export function canSpendAction(budget: ActionBudget | undefined, slot: ActionSlot): boolean {
  return spendAction(budget ?? freshActionBudget(), slot) !== null;
}

// ---------- 效果应用 ----------

/**
 * 把 EffectApplyTarget 应用到棋子副本：条件/持续伤害/再生/临时生命/治疗/挂载效果（批 4c-1：buff/grantCA/hidden）。
 * 返回新副本（不突变）。这是「流程结算」路径（攻击/灵气/zone 自动结算）。
 * 同一灵气按持有者和威能刷新，其余效果按标签与来源刷新。
 */
export function applyEffectToCombatant(c: Combatant, t: EffectApplyTarget, damageOpts?: DamageOpts): Combatant {
  let next = { ...c, conditions:[...c.conditions] };
  for (const k of t.conditions) if (!next.conditions.includes(k)) next.conditions.push(k);
  // 批 4e：状态/标记到期边界（condUntil）随效果一起写入，供回合边界到期清理
  if (t.condUntil) {
    next.condUntil = {...c.condUntil};
    for (const k of Object.keys(t.condUntil) as ConditionKey[]) {
      const incoming = t.condUntil[k];
      if (!incoming) continue;
      const old = c.conditions.includes(k) ? c.condUntil?.[k] ?? {at:"end",manualRemoval:true} : undefined;
      next.condUntil[k] = k==="marked" && incoming.markerId ? incoming : mergeDeadline(old, incoming);
    }
  }
  if (t.ongoingDamage) addOngoingDamage(next, t.ongoingDamage);
  if (t.regeneration !== undefined && t.regeneration !== 0) next.regeneration = t.regeneration;
  if (t.tempHp !== undefined && t.tempHp > 0) setTempHp(next, t.tempHp);
  if (t.heal !== undefined && t.heal > 0) heal(next, t.heal);
  if (t.effects && t.effects.length > 0) {
    let list = [...(next.effects ?? [])];
    for (const e of t.effects) {
      if (e.aura?.status==="marked") list = list.filter(x=>x.aura?.status!=="marked");
      const i = list.findIndex(x => e.response ? x.response?.id===e.response.id :
        e.aura ? sameAuraEffect(x,e) : !x.aura && !x.response && x.label === e.label && x.source === e.source);
      if (i >= 0) list[i] = e;
      else list.push(e);
    }
    next = withAuraEffects(next,list);
  }
  // 批 6：直接伤害（auraDamage 灵气回合触发即时扣血；经 dealDamage 完整管线：临时生命吸收/重伤同步/怪物 0 即死）
  if (t.damage && t.damage > 0) dealDamage(next, t.damage, { ...damageOpts, ...(t.damageType ? { type: t.damageType } : {}) });
  return t.condUntil?.grabbed || t.ongoingDamage?.saveOn==="grabEnd" ||
    t.conditions.some(k=>t.condUntil?.[k]?.untilGrabEnd) ? syncGrabDamage(next) : next;
}

/** 终止该状态的所有期限（含并行来源），保留其他状态和无结构化归属的备注。 */
export function removeConditions(c:Combatant, keys:readonly ConditionKey[]) {
  const removed = c.conditions.filter(k=>keys.includes(k));
  if (!removed.length) return {next:c,removed};
  const condUntil = {...c.condUntil};
  for (const k of removed) delete condUntil[k];
  const next = {...c,conditions:c.conditions.filter(k=>!removed.includes(k)),condUntil};
  if (c.effects) next.effects = c.effects.filter(e=>{
    const status = effectStatus(e);
    return !status || status==="grantCA" || !removed.includes(status);
  });
  return {next:removed.includes("grabbed")?syncGrabDamage(next):next,removed};
}

/** 效果应用后的展示摘要（日志用：「受【威能】影响：…」） */
export function effectApplyParts(t: EffectApplyTarget): string[] {
  const parts: string[] = [];
  if (t.conditions.length)
    parts.push(
      t.conditions
        .map((k) => {
          const label = CONDITION_LABEL[k] ?? k;
          const meta = t.condUntil?.[k];
          if (meta?.dur && (k==="grabbed" || meta.untilGrabEnd || meta.sharedSave || meta.untilTargetEnd || meta.untilSourceEnd))
            return label+"（"+meta.dur+"）";
          const src = meta?.source;
          // 被谁标记/被谁施加状态：来源随 condUntil 记录
          return src ? `${label}（${src}）` : label;
        })
        .join("、"),
    );
  if (t.ongoingDamage) {
    if (t.ongoingDamage.linkedCondition) parts.push(CONDITION_LABEL[t.ongoingDamage.linkedCondition]+
      "（"+(t.ongoingDamage.grabDeadline?.dur??"与持续伤害共同豁免")+"）");
    const t0 = t.ongoingDamage.type ? DAMAGE_TYPE_LABEL[t.ongoingDamage.type as DamageType] ?? t.ongoingDamage.type : "";
    const end=t.ongoingDamage.saveOn==="grabEnd"?"随擒抱结束":t.ongoingDamage.saveOn==="start"?"回合开始豁免":"豁免终止";
    parts.push(`持续${t0}伤害 ${t.ongoingDamage.value}（${end}）`);
  }
  if (t.regeneration !== undefined && t.regeneration !== 0)
    parts.push(t.regeneration > 0 ? `再生 ${t.regeneration}` : `强制扣血 ${-t.regeneration}`);
  if (t.tempHp !== undefined && t.tempHp > 0) parts.push(`临时生命 +${t.tempHp}`);
  if (t.heal !== undefined && t.heal > 0) parts.push(`恢复 ${t.heal} 点生命`);
  if (t.damage && t.damage > 0) {
    const d0 = t.damageType ? DAMAGE_TYPE_LABEL[t.damageType as DamageType] ?? t.damageType : "";
    parts.push(`受到 ${t.damage}${d0}伤害`);
    if (t.damageBloodied) parts.push(`（持有者重伤时 ${t.damageBloodied}${d0}伤害）`);
  }
  for (const e of t.effects ?? []) parts.push(e.label);
  return parts;
}

// ---------- 攻击伤害结算 ----------

/** 攻击对单个战斗员目标的伤害+死亡判定纯函数（抽自 App.resolveAttackBody）：
 * 不死之盾（主人灵气减半）以注入的半伤函数传入（依赖 combatants/地图等 App 状态，故不进纯函数）。
 * damageOpts：伤害类型 / 攻击者虚弱 / 关闭伤害修正开关（B1 统一入口）。
 * 返回 { next, dealt, absorbed, died, result }，不触达 React 状态 / 事件 / 日志。 */
export function applyCombatantHitDamage(
  c: Combatant,
  damageTotal: number,
  halfDamage: (target: Combatant, raw: number) => number | null,
  damageOpts?: DamageOpts,
): { next: Combatant; dealt: number; absorbed: number; died: boolean; result: DamageResult } {
  const shield = halfDamage(c, damageTotal);
  const next = { ...c };
  const { dealt, result } = dealDamageDetailed(next, shield !== null ? shield : damageTotal, damageOpts);
  // absorbed 保留旧语义（本次伤害中被减免/吸收的总量），临时生命吸收量见 result.absorbed
  return { next, dealt, absorbed: damageTotal - dealt, died: isDead(next), result };
}

/** 单个攻击骰（含多重攻击分段）的命中日志文案（纯函数，抽自 App.resolveAttackBody 命中判定段）：
 * 重击（⚡）/失手（✗）为固定短文案；普通为带读数的模板。单段与分段两套模板逐字与原版一致。 */
export function attackRollLogText(a: {
  attackerName: string;
  targetName: string;
  power: string;
  seg?: { n: number; name: string };
  crit: boolean;
  fumble: boolean;
  roll: number;
  attackBonus: number;
  modTotal: number;
  total: number;
  defenseLabel: string;
  defense: number;
  hit: boolean;
}): string {
  const seg = a.seg;
  if (a.crit) {
    return seg
      ? `⚡ ${a.attackerName} 对 ${a.targetName} 第${seg.n}段掷出天然20，【${a.power}】重击命中！`
      : `⚡ ${a.attackerName} 对 ${a.targetName} 掷出天然20，【${a.power}】重击命中！`;
  }
  if (a.fumble) {
    return seg
      ? `✗ ${a.attackerName} 对 ${a.targetName} 第${seg.n}段掷出天然1，【${a.power}】失手！`
      : `✗ ${a.attackerName} 对 ${a.targetName} 掷出天然1，【${a.power}】失手！`;
  }
  const adj = a.modTotal !== 0 ? ` ${fmtMod(a.modTotal)}（调整值）` : "";
  if (seg) {
    return `${a.attackerName} 对 ${a.targetName}【${a.power}】第${seg.n}段（${seg.name}）：d20 ${a.roll} ${fmtMod(a.attackBonus)}${adj} = ${a.total} vs ${a.defenseLabel} ${a.defense}，${a.hit ? "命中" : "未命中"}。`;
  }
  return `${a.attackerName} 对 ${a.targetName}：d20 ${a.roll} ${fmtMod(a.attackBonus)}${adj} = ${a.total} vs ${a.defenseLabel} ${a.defense}，【${a.power}】${a.hit ? "命中" : "未命中"}。`;
}

/** 物体目标命中伤害文案 + 本轮 HP（纯函数，抽自 App 对象伤害段）：HP 按 0 钳制，被摧毁标注。 */
export function objectHitLogText(
  name: string,
  damage: number,
  hp: number,
  maxHp: number,
): { text: string; level: "crit" | "warn"; hp: number } {
  const nhp = Math.max(0, hp - damage);
  return { text: `${name} 受到 ${damage} 点伤害，HP ${nhp}/${maxHp}${nhp <= 0 ? "，被破坏摧毁！" : ""}`, level: nhp <= 0 ? "crit" : "warn", hp: nhp };
}

/** 物体目标免疫文案（纯函数）：意志攻击一律「对抗意志的攻击」，其余按伤害类型标签。 */
export function objectImmuneLogText(name: string, defense: string, damageType: string | undefined): string {
  const dmg = defense === "will" ? "对抗意志的攻击" : `${DAMAGE_TYPE_LABEL[damageType as DamageType] ?? "该类型"}伤害`;
  return `${name} 免疫${dmg}，不受影响。`;
}

export interface HitDamageOutcome {
  t: TargetResolution;
  c: Combatant;
  dealt: number;
  absorbed: number;
  died: boolean;
  /** 本次伤害的完整修正明细（B4：日志与界面共用同一结果） */
  result: DamageResult;
  /** 工作流只计算一次。保留真正扣除的生命（怪物归零截断），不能由 dealt 推断。 */
  packets?: {traceId:string; raw:number; damage:DamageResult; hpLoss:number; damageType?:string}[];
  /** 是否「失手：一半伤害」而非命中 */
  half: boolean;
}

/** 多重命中伤害合计编排（纯函数，抽自 App 攻击伤害结算）：对命中（或失手半伤）且伤害>0 的战斗员目标逐个结算伤害+死亡判定，
 * 返回各目标的新状态/吸收/致死，供 App 只做 undo/事件/日志/级联/写回副作用。对象目标由调用方过滤。 */
export function resolveCombatantHitDamages(
  targets: TargetResolution[],
  findByCid: (cid: string) => Combatant | undefined,
  halfDamage: (target: Combatant, raw: number) => number | null,
  damageOpts?: DamageOpts,
): HitDamageOutcome[] {
  const out: HitDamageOutcome[] = [];
  for (const t of targets) {
    const r = applyCombatantHitDamageFor(t, findByCid, halfDamage, damageOpts);
    if (r) out.push(r);
  }
  return out;
}

function applyCombatantHitDamageFor(
  t: TargetResolution,
  findByCid: (cid: string) => Combatant | undefined,
  halfDamage: (target: Combatant, raw: number) => number | null,
  damageOpts?: DamageOpts,
): HitDamageOutcome | undefined {
  // P0-4：未命中但带「失手：一半伤害」标记（t.half）仍结算
  if ((!t.hit && !t.half && !t.fixedMiss) || t.damageTotal <= 0) return undefined;
  const c = findByCid(t.cid);
  if (!c || c.removal) return undefined;
  let current=c;
  const parts:DamageResult[]=[];
  for(const packet of damagePackets(t,c)){
    const hit=applyCombatantHitDamage(current,packet.damageTotal,halfDamage,{...damageOpts,type:packet.damageType ?? damageOpts?.type,halfAfterMods:packet.halfAfterMods});
    current=hit.next;
    parts.push(hit.result);
  }
  if(!parts.length)return undefined;
  const result=sumDamage(parts),dealt=result.actual-result.absorbed;
  return {t,c:current,dealt,absorbed:t.damageTotal-dealt,died:isDead(current),result,half:t.half===true&&!t.hit};
}

/** 战斗棋子 → FightFlow 棋子。伤害适配只读取伤害与防御字段，不迁移旧效果列表。 */
function flowTokenOf(c: Combatant): FlowToken {
  return {
    cid: c.cid,
    name: c.name,
    hp: c.hp,
    maxHp: c.maxHp,
    speed: c.speed,
    x: c.pos?.x ?? 0,
    y: c.pos?.y ?? 0,
    states: c.conditions.map((condition, i) => ({
      id: `${c.cid}:state:${i}`,
      condition,
      target: c.cid,
      appliedAt: "battle",
      expires: { kind: "permanent" },
      stack: "independent",
    })),
    ongoing: [],
    tempHp: c.tempHp,
    kind: c.kind,
    bloodied: c.bloodied,
    deathSaveFails: c.deathSaveFails,
    defenses: { ac: c.ac, fort: c.fort, ref: c.ref, will: c.will },
    resistances: c.resistances,
    vulnerabilities: c.vulnerabilities,
    immunities: c.immunities,
    insubstantial: c.insubstantial,
  };
}

/**
 * 用 FightFlow 结算攻击伤害，同时保持旧 HitDamageOutcome 写回接口。
 * 已确认/手填的 damageTotal 作为 manual 传入，绝不会再次掷骰；主人半伤也在进入工作流前确定。
 */
export function resolveCombatantHitDamagesWithFlow(
  targets: TargetResolution[],
  findByCid: (cid: string) => Combatant | undefined,
  halfDamage: (target: Combatant, raw: number) => number | null,
  attacker: Combatant,
  damageOpts?: DamageOpts,
): { outcomes: HitDamageOutcome[]; trace: TraceNode[] } {
  const outcomes: HitDamageOutcome[] = [];
  const trace: TraceNode[] = [];
  for (const t of targets) {
    if ((!t.hit && !t.half && !t.fixedMiss) || t.damageTotal <= 0) continue;
    const c = findByCid(t.cid);
    if (!c || c.removal || attacker.removal) continue;
    const packets=damagePackets(t,c);
    if(!packets.length)continue;
    const source = flowTokenOf(attacker);
    if (damageOpts?.weakened && !source.states.some((s) => s.condition === "weakened")) {
      source.states.push({ id: `${attacker.cid}:weakened`, condition: "weakened", target: attacker.cid, appliedAt: "battle", expires: { kind: "permanent" }, stack: "independent" });
    }
    const world: FlowWorld = {
      round: 1,
      activeCid: attacker.cid,
      turnOrder: [attacker.cid, c.cid],
      now: "battle",
      seq: 0,
      tokens: { [attacker.cid]: source, [c.cid]: flowTokenOf(c) },
      conditions: {},
      specials: [],
    };
    const run = executeWorkflow(world, {
      id: `battle-hit:${c.cid}`,
      name: `${attacker.name} 对 ${c.name} 的攻击伤害`,
      trigger: t.hit ? "onHit" : "onMiss",
      steps: packets.map(packet=>{
        const amount=halfDamage(c,packet.damageTotal)??packet.damageTotal;
        const type=packet.damageType ?? damageOpts?.type;
        return {op:"dealDamage" as const,target:"$target" as const,expr:String(amount),manual:amount,
          halfAfterMods:packet.halfAfterMods,...(type?{type:[type]}:{})};
      }),
    }, { source: attacker.cid, target: c.cid, noMod: damageOpts?.noMod });
    const token = run.world.tokens[c.cid];
    const damage=sumDamage(run.trace.map(n=>n.damage as DamageResult));
    const next: Combatant = {
      ...c,
      conditions: [...c.conditions],
      hp: token.hp,
      tempHp: token.tempHp ?? 0,
      deathSaveFails: token.deathSaveFails,
    };
    syncBloodied(next);
    syncDying(next);
    const dealt = Math.max(0, damage.actual - damage.absorbed);
    const details=run.trace.map((node,i)=>{
      node.id="hit-"+(outcomes.length+1)+":"+node.id;
      trace.push(node);
      const hp=node.changes.find(change=>change.kind==="hp" && change.cid===c.cid)!;
      return {traceId:node.id,raw:packets[i].damageTotal,damage:node.damage as DamageResult,
        ...((t.additionalDamage || t.segments?.some(s=>s.additionalDamage)) ?
          {damageType:packets[i].damageType ?? damageOpts?.type ?? "untyped"} : {}),
        hpLoss:Number(hp.before)-Number(hp.after)};
    });
    outcomes.push({ t, c: next, dealt, absorbed: t.damageTotal - dealt, died: isDead(next), result: damage, packets:details, half: t.half === true && !t.hit });
  }
  return { outcomes, trace };
}

/** 攻击效果段拆分（纯函数，抽自 App tail() 效果挂载判定）：
 * 4e 分段语义——命中/失手段按命中与否生效，效果段恒生效（when 缺省 = 命中&未命中都挂载）。
 * 返回：hitSpecs（非 miss 才挂载）、missSpecs（非 hit 才挂载）、fmSpecs（命中段中的推拉滑强制移动）。 */
export function splitAttackSpecs(allSpecs: EffectSpec[]): {
  hitSpecs: EffectSpec[];
  missSpecs: EffectSpec[];
  fmSpecs: EffectSpec[];
} {
  const hitSpecs = allSpecs.filter((s) => s.when !== "miss");
  const missSpecs = allSpecs.filter((s) => s.when !== "hit");
  const fmSpecs = hitSpecs.filter((s) => s.kind === "push" || s.kind === "pull" || s.kind === "slide");
  return { hitSpecs, missSpecs, fmSpecs };
}

/** 攻击效果可挂载判定（纯函数，抽自 App.afterResolveApplyEffects）：
 * 需有目标对象且有效果段，且存在任一目标被语义挂载应用到（注入的 applies 返回非 null）。 */
export function hasMountableEffect<T>(targets: Combatant[], specs: EffectSpec[], applies: (c: Combatant) => T | null): boolean {
  if (targets.length === 0 || specs.length === 0) return false;
  return targets.some((c) => applies(c) !== null);
}

/** 被命中反应收集（纯函数，抽自 App 攻击尾部挂载判定）：
 * 仅对存活的命中目标（hp>0）逐个调用注入的检测器，汇总其触发的反应（如 immediate「被命中」威能）。 */
export function collectHitReactions<T>(hurt: HitDamageOutcome[], detect: (target: Combatant) => T[]): T[] {
  const out: T[] = [];
  for (const h of hurt) {
    if (h.c.hp <= 0 || h.c.removal) continue;
    out.push(...detect(h.c));
  }
  return out;
}

export function deathLogText(name: string, c: Combatant): string {
  const threshold = isMinion(c) ? "" : `（重伤线 -${c.bloodied}）`;
  return `☠ ${name} 生命降至 ${c.hp}${threshold}，死亡。`;
}

/** 单目标命中伤害日志文案（纯函数，抽自 App 多目标伤害汇总写回段）：含临时生命吸收注记（>0 时）、掷骰注记，与伤势推导（濒死/重伤）。
 * opts.half：「失手：一半伤害」标注；opts.detail：修正链（裸伤害→类型→抗力/易伤→虚弱/虚体）。 */
export function hitDamageLogText(
  name: string,
  damageTotal: number,
  absorbed: number,
  target: Pick<Combatant, "kind" | "tier" | "hp" | "maxHp" | "bloodied">,
  damageParts: readonly (string | number)[],
  opts?: { half?: boolean; detail?: string },
): string {
  const parts = damageParts.length ? `（骰子：${damageParts.join(", ")}）` : "";
  const absorbNote = absorbed > 0 ? `（${absorbed} 点被临时生命吸收）` : "";
  const { hp, maxHp } = target;
  const wound = hp <= 0 ? (isMinion(target) ? "（死亡）" : "（濒死）") : isBloodied(target) ? "（重伤）" : "";
  const halfNote = opts?.half ? "（失手：一半伤害）" : "";
  const detail = opts?.detail ? `〔${opts.detail}〕` : "";
  return `${name} 受到 ${damageTotal} 点伤害${halfNote}${detail}${absorbNote}${parts}，HP ${hp}/${maxHp}${wound}`;
}

/** 伤害修正链文案（B4：裸伤害 → 类型 → 抗力/易伤/免疫 → 虚弱/虚体 → 实扣）。
 * 供日志/结算条共用，避免界面值与实扣各算一套。 */
export function damageDetailText(raw: number, result: DamageResult, typeLabel?: string): string {
  const bits: string[] = [`${raw}${typeLabel ? " " + typeLabel : ""}`];
  if (result.immune) bits.push("免疫");
  if (result.resisted > 0) bits.push(`抗力 -${result.resisted}`);
  if (result.vulnBonus > 0) bits.push(`易伤 +${result.vulnBonus}`);
  if(result.halfAfterMods)bits.push("失手半伤");
  if (result.weakenedHalf) bits.push("虚弱减半");
  if (result.insubHalf) bits.push("虚体减半");
  bits.push(`实扣 ${result.actual}`);
  return bits.join(" → ");
}

export function packetDetailText(parts:{raw:number;damage:DamageResult;damageType?:string}[]) {
  return parts.map(p=>{
    const label=damageTypesOf(p.damageType).map(t=>DAMAGE_TYPE_LABEL[t as DamageType] ?? (t==="untyped"?"无类型":t)).join("＋");
    return damageDetailText(p.raw,p.damage,label || "无类型");
  }).join("；");
}

// ---------- 回合开始结算 ----------

/** 回合开始：再生。healed 为正=回血，负=强制扣血；0=无再生。返回新副本（不突变）。 */
export function applyRegenAtTurnStart(c: Combatant): { next: Combatant; healed: number } {
  const regen = c.regeneration ?? 0;
  if (regen === 0) return { next: c, healed: 0 };
  // 万律：生命值为 0 或更低时不能通过再生恢复生命值（负再生是强制扣血扩展，不受此限）。
  if (regen > 0 && c.hp <= 0) return { next: c, healed: 0 };
  const next = { ...c };
  if (regen > 0) heal(next, regen);
  else dealDamage(next, -regen);
  return { next, healed: regen };
}

/** 回合开始：持续伤害逐项结算（相同类型取最高已由 addOngoingDamage 保证）。返回新副本 + 总伤害 + 摘要。 */
export function applyOngoingAtTurnStart(c: Combatant, damageOpts?: DamageOpts): { next: Combatant; total: number; parts: string[] } {
  const olist = c.ongoingDamage ?? [];
  if (olist.length === 0) return { next: c, total: 0, parts: [] };
  const next = { ...c };
  let total = 0;
  const parts: string[] = [];
  for (const od of olist) {
    dealDamage(next, od.value, { ...damageOpts, ...(od.type ? { type: od.type } : {}) });
    total += od.value;
    const t = od.type ? DAMAGE_TYPE_LABEL[od.type as DamageType] ?? od.type : "";
    parts.push(`持续${t}伤害 ${od.value}`);
  }
  return { next, total, parts };
}

// ---------- 回合结束结算 ----------

/** 回合边界：逐项独立豁免（d20 + saveMod ≥ 10 成功，豁免终止）。返回新副本 + 成功数 + 逐项掷骰结果。
 * at 指定边界时机：只掷「saveOn 与该时机一致」的持续伤害（缺省 end），避免回合开始豁免的持续伤害被拿到回合结束重掷。 */
export function rollSavesAtTurnEnd(
  c: Combatant,
  d20: () => number,
  saveMod = 0,
  at: "start" | "end" = "end",
): {
  next: Combatant;
  success: number;
  rolls: { d20: number; ok: boolean; label: string }[];
} {
  const kept: OngoingDamage[] = [];
  const rolls: { d20: number; ok: boolean; label: string }[] = [];
  let success = 0;
  for (const v of c.ongoingDamage ?? []) {
    // 非本时机的条目原样保留（例如回合开始豁免的持续伤害不能被回合结束一并清掉）
    if ((v.saveOn ?? "end") !== at) {
      kept.push(v);
      continue;
    }
    const roll = d20();
    const ok = roll + saveMod >= 10;
    const t = v.type ? DAMAGE_TYPE_LABEL[v.type as DamageType] ?? v.type : "";
    rolls.push({ d20: roll, ok, label: `持续${t}伤害 ${v.value}` });
    if (ok) success++;
    else kept.push(v);
  }
  const next = success > 0 ? { ...c, ongoingDamage: kept } : c;
  for (const od of c.ongoingDamage??[]) if (od.linkedCondition && !kept.includes(od)) clearLinkedCondition(next,od);
  return { next, success, rolls };
}

type ConditionSave = {keys:ConditionKey[];group?:string};

/** 只有原文明确共同豁免的状态才自动合并。手动录入的来源标签不代表必须共掷。 */
export function conditionSaves(c:Combatant,at?:"start"|"end"):ConditionSave[] {
  const saves:ConditionSave[]=[];
  for (const key of Object.keys(c.condUntil??{}) as ConditionKey[]) {
    const meta=c.condUntil?.[key];
    if (!meta) continue;
    for (const d of [meta,...meta.parallel??[]]) {
      if (!d.saveOn || (at && d.saveOn!==at) || (d!==meta && !d.sharedSave)) continue;
      const group=d.sharedSave ? d.saveGroup : undefined;
      const existing=group && saves.find(s=>s.group===group);
      if (existing) existing.keys.push(key);
      else saves.push({keys:[key],group});
    }
  }
  return saves;
}

export function finishConditionSave(c:Combatant,{keys,group}:ConditionSave) {
  const condUntil={...c.condUntil};
  for (const k of keys) removeSavedCondition(condUntil,k,group);
  const conditions=c.conditions.filter(k=>!keys.includes(k) || condUntil[k] || c.effects?.some(e=>effectStatus(e)===k));
  const next={...c,condUntil,conditions};
  return keys.includes("grabbed") ? syncGrabDamage(next) : next;
}

/** P0-5：状态「豁免终止」结算（回合边界掷 d20 + saveMods，≥10 移除；失败保留）。
 * 只处理 condUntil 中带 saveOn 且时机匹配（end/start）的状态；不带 saveOn 的状态走时间边界（stateExpire）。 */
export function rollConditionSaves(
  c: Combatant,
  d20: () => number,
  saveMod = saveModOf(c),
  at: "start" | "end" = "end",
): {
  next: Combatant;
  success: number;
  rolls: { d20: number; ok: boolean; label: string }[];
  /** 本次豁免成功、应移除的状态键（供调用方增量写回） */
  saved: ConditionKey[];
} {
  let next = c;
  const rolls: { d20: number; ok: boolean; label: string }[] = [];
  const saved: ConditionKey[] = [];
  let success = 0;
  for (const save of conditionSaves(c,at)) {
    const roll = d20();
    const ok = roll + saveMod >= 10;
    const label = save.keys.map(k=>CONDITION_LABEL[k]).join("、");
    rolls.push({ d20: roll, ok, label });
    if (ok) {
      success++;
      saved.push(...save.keys);
      next=finishConditionSave(next,save);
    }
  }
  return { next, success, rolls, saved };
}

// ---------- 批 3-3c：死亡豁免 ----------

/**
 * 死亡豁免（4E）：濒死者在回合结束掷 d20——
 * - 天然 20：花费 1 次回复力回血脱离濒死（无回复力按 D-047 保留濒死与失败次数）；
 * - 1–9：1 次失败；10–19：无变化；
 * - 累计 3 次失败 → 死亡（失败计数清零，由调用方落实 HP ≤ -重伤值）。
 * 不突变入参，返回下一状态副本 + 掷骰结果。
 */
export function rollDeathSave(
  c: Combatant,
  d20: () => number,
): {
  next: Combatant;
  d20: number;
  outcome: "revive" | "success" | "none" | "fail" | "dead";
  fails: number;
  dead: boolean;
  surgeUsed: boolean;
} {
  const roll = d20();
  if(!Number.isInteger(roll)||roll<1||roll>20)throw Error("死亡豁免需要有效 d20");
  if (roll === 20) {
    if ((c.surgesLeft ?? 0) > 0) {
      const next = { ...c };
      next.surgesLeft = (next.surgesLeft ?? 0) - 1;
      heal(next, c.surgeValue); // heal 会把负数生命先视为 0、脱离濒死，保留休息前失败次数
      return { next, d20: roll, outcome: "revive", fails: next.deathSaveFails ?? 0, dead: false, surgeUsed: true };
    }
    // 无回复力：天然 20 视为一次豁免成功（本次不记失败），但不清空已累计的失败数
    const fails = c.deathSaveFails ?? 0;
    return { next: { ...c }, d20: roll, outcome: "success", fails, dead: false, surgeUsed: false };
  }
  const prev = c.deathSaveFails ?? 0;
  const fails = prev + (roll <= 9 ? 1 : 0);
  const dead = fails >= 3;
  const next = { ...c, deathSaveFails: dead ? 0 : fails };
  return { next, d20: roll, outcome: dead ? "dead" : roll <= 9 ? "fail" : "none", fails, dead, surgeUsed: false };
}
