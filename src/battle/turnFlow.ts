// 回合流转的 FightFlow 接入层。
// 把 Combatant → FlowWorld 最小转换，用 advanceTo + rollSave 结算回合边界，
// 保持返回旧接口兼容的新 Combatant 副本 + trace，同时生成可检查的工作流视图。
import type { Combatant, ConditionKey } from "../types";
import { CONDITION_LABEL } from "../types";
import { drawFace } from "../dice";
import { advanceTo, CORE_CONDITIONS } from "../flow/runtime";
import type { FlowToken, FlowWorld, StateInstance, OngoingInstance, TimeAnchor, TraceNode } from "../flow/types";
import { saveModOf } from "./conditionRules";
import {clearLinkedCondition} from "../engine";
import type { TurnStartOrder } from "./turn";

// ---------- Combatant → FlowToken 完整转换 ----------

/** condUntil 条目 → TimeAnchor + savePhase。saveOn 优先为 save kind（豁免终止），at 为时间锚点。 */
function condMetaToExpires(meta: NonNullable<Combatant["condUntil"]>[ConditionKey] | undefined): { expires: TimeAnchor; savePhase?: "start" | "end" } {
  if (!meta) return { expires: { kind: "permanent" } };
  if (meta.saveOn) return { expires: { kind: "save" }, savePhase: meta.saveOn };
  if (meta.manualRemoval) return { expires:{kind:"permanent"} };
  if (meta.at) return { expires: { kind: "turn", owner: "active", phase: meta.at, offset: 1 } };
  return { expires: { kind: "permanent" } };
}

/** 完整迁移单个 Combatant 为 FlowToken：conditions→states、ongoingDamage→ongoing、防御/抗性/易伤/免疫/虚体/临时生命。 */
export function combatantToFlowToken(c: Combatant, now = "battle"): FlowToken {
  const states: StateInstance[] = [];
  const condUntil = c.condUntil;
  for (let i = 0; i < (c.conditions ?? []).length; i += 1) {
    const key = c.conditions[i];
    const meta = condUntil?.[key];
    const { expires, savePhase } = condMetaToExpires(meta);
    states.push({
      id: `${c.cid}:state:${i}`,
      condition: key,
      target: c.cid,
      source: meta?.source,
      appliedAt: now,
      expires,
      stack: "independent",
      savePhase,
    });
  }
  const ongoing: OngoingInstance[] = [];
  const olist = c.ongoingDamage ?? [];
  for (let i = 0; i < olist.length; i += 1) {
    const od = olist[i];
    ongoing.push({
      id: `${c.cid}:og:${i}`,
      amount: od.value,
      type: od.type ? [od.type] : [],
      target: c.cid,
      expires: { kind: od.saveOn==="grabEnd"?"permanent":"save" },
      savePhase: od.saveOn==="grabEnd"?undefined:od.saveOn,
    });
  }
  return {
    cid: c.cid,
    name: c.name,
    hp: c.hp,
    maxHp: c.maxHp,
    speed: c.speed,
    x: c.pos?.x ?? 0,
    y: c.pos?.y ?? 0,
    states,
    ongoing,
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

/** 从一组 Combatant + 回合序构建最小 FlowWorld（只含回合参与者）。 */
export function combatantListToFlowWorld(
  combatants: Combatant[],
  turnOrder: string[],
  round: number,
  activeCid: string | undefined,
): FlowWorld {
  const tokens: Record<string, FlowToken> = {};
  for (const c of combatants) tokens[c.cid] = combatantToFlowToken(c);
  const nowId = activeCid ? `r${round}:${activeCid}:start` : `r${round}:round:start`;
  const conditions: Record<string, { key: string; label: string; layer: "core" | "special" }> = {};
  for (const c of combatants) {
    const token = tokens[c.cid];
    for (const s of token.states) {
      const label = (CONDITION_LABEL as Record<string, string>)[s.condition] ?? CORE_CONDITIONS[s.condition]?.label ?? s.condition;
      conditions[s.condition] = { key: s.condition, label, layer: "core" };
    }
  }
  return {
    round,
    activeCid: activeCid ?? turnOrder[0] ?? "",
    turnOrder,
    now: nowId,
    seq: combatants.reduce((n, c) => {
      const t = tokens[c.cid];
      return n + (t.states.length + t.ongoing.length);
    }, 0),
    tokens,
    conditions,
    specials: [],
  };
}

// ---------- Token → Combatant 反向同步 ----------

/** 把结算后的 FlowToken 同步回旧 Combatant 结构。保持不丢失原有字段。 */
function syncFlowTokenToCombatant(c: Combatant, token: FlowToken): Combatant {
  const next: Combatant = { ...c };
  next.hp = token.hp;
  // 临时生命被消耗到 0 时必须同步清零；只在 >0 时写回会保留旧值。
  if (token.tempHp !== undefined) next.tempHp = token.tempHp;
  const condUntil: Record<string, { at?: "start" | "end"; source?: string; saveOn?: "start" | "end" }> = {};
  const seen = new Set<string>();
  const conditions: ConditionKey[] = [];
  for (const s of token.states) {
    if (seen.has(s.condition)) continue;
    seen.add(s.condition);
    conditions.push(s.condition as ConditionKey);
    const prev = (c.condUntil ?? {})[s.condition as ConditionKey];
    if (prev?.manualRemoval || prev?.escapeDC) condUntil[s.condition]=prev;
    else if (s.expires.kind === "save" || s.savePhase) {
      condUntil[s.condition] = { at: prev?.at, source: prev?.source, saveOn: s.savePhase ?? "end" };
    } else if (s.expires.kind === "turn" && s.expires.phase) {
      condUntil[s.condition] = { at: s.expires.phase, source: prev?.source };
    }
  }
  next.conditions = conditions;
  const keys = Object.keys(condUntil) as ConditionKey[];
  next.condUntil = keys.length > 0 ? (condUntil as unknown as Combatant["condUntil"]) : undefined;
  if (token.ongoing.length > 0) {
    next.ongoingDamage = token.ongoing.map((og) => c.ongoingDamage?.find((_,i)=>og.id===c.cid+":og:"+i) ??
      ({ value: og.amount, type: og.type[0], saveOn: og.savePhase ?? "end" }));
  } else {
    delete next.ongoingDamage;
  }
  c.ongoingDamage?.forEach((od,i)=>{
    if (od.linkedCondition && !token.ongoing.some(og=>og.id===c.cid+":og:"+i)) clearLinkedCondition(next,od);
  });
  next.deathSaveFails = token.deathSaveFails;
  return next;
}

// ---------- 回合开始结算（FightFlow） ----------

export interface TurnStartWithFlowResult {
  /** 旧接口兼容的新 Combatant 副本 */
  next: Combatant;
  /** 再生实际回复量 */
  regenHealed: number;
  /** 持续伤害总扣血量 */
  ongoingTotal: number;
  /** 持续伤害摘要（供日志） */
  ongoingParts: string[];
  /** 完整 trace（advanceTo + heal + rollSave） */
  trace: TraceNode[];
  /** 本次豁免起始的状态 key（供 App 增量写回） */
  savedCondKeys: string[];
}

/** 用 FightFlow 结算回合开始：持续伤害自动生效（advanceTo 内置）+ 再生（heal）+ savePhase=start 的豁免。 */
export function settleTurnStartWithFlow(
  c: Combatant,
  combatants: Combatant[],
  turnOrder: string[],
  round: number,
  rng?: () => number,
  order: TurnStartOrder = "regen-first",
): TurnStartWithFlowResult {
  const trace: TraceNode[] = [];
  let world = combatantListToFlowWorld(combatants, turnOrder, round, c.cid);

  // 再生（直接改 token + 写 trace，不走 executeWorkflow 保持简单）；生命 ≤0 时按万律不生效
  const regen = c.regeneration ?? 0;
  let regenHealed = 0;
  const applyRegenNode = () => {
    const t = world.tokens[c.cid];
    const before = t.hp;
    if (regen > 0) {
      t.hp = Math.min(t.maxHp, Math.max(0, t.hp) + regen);
    } else {
      t.hp -= -regen;
    }
    regenHealed = regen;
    const n: TraceNode = {
      id: `regen:${c.cid}`,
      op: "heal",
      layer: "core",
      label: `${c.name} ${regen > 0 ? "再生" : "强制扣血"} ${Math.abs(regen)} 点`,
      changes: [{ kind: "hp", cid: c.cid, text: `${c.name} HP ${before} → ${t.hp}`, before, after: t.hp }],
      status: "ok",
      children: [],
    };
    trace.push(n);
  };
  if (order === "regen-first" && regen !== 0) {
    const t0 = world.tokens[c.cid];
    if (regen < 0 || t0.hp > 0) applyRegenNode();
  }

  // 1) advanceTo 到 cid 的回合开始：处理时间到期 + 自动扣持续伤害
  const startPointId = `r${round}:${c.cid}:start`;
  const hpBeforeAdvance = world.tokens[c.cid].hp;
  const advanced = advanceTo(world, startPointId);
  world = advanced.world;
  trace.push(...advanced.trace);
  const hpAfterAdvance = world.tokens[c.cid].hp;

  // 2) 先伤害后再生：在持续伤害结算完之后再应用再生
  if (order === "damage-first" && regen !== 0) {
    const t1 = world.tokens[c.cid];
    if (regen < 0 || t1.hp > 0) applyRegenNode();
  }

  // 3) savePhase=start 的豁免（回合开始豁免）
  const d20 = rng ?? (() => drawFace(20));
  const token = world.tokens[c.cid];
  const saveMod = saveModOf(c);
  const savedCondKeys: string[] = [];

  const startSaveOngoing = token.ongoing.filter((og) => og.savePhase === "start");
  const startSaveStates = token.states.filter((s) => s.savePhase === "start" && s.expires.kind === "save");

  for (const og of startSaveOngoing) {
    const roll = d20();
    const ok = roll + saveMod >= 10;
    const n: TraceNode = {
      id: `save-og:${og.id}`,
      op: "save",
      layer: "core",
      label: `${c.name} 豁免持续 ${og.amount} 伤害：d20=${roll}${saveMod !== 0 ? ` ${saveMod >= 0 ? "+" : ""}${saveMod}` : ""} ${ok ? "≥10 成功" : "<10 失败"}`,
      rolls: [{ expr: "1d20", value: roll, manual: false }],
      changes: ok
        ? [{ kind: "ongoing", cid: c.cid, text: `${c.name} 豁免成功，移除持续 ${og.amount} 伤害`, before: og, after: null }]
        : [],
      status: ok ? "ok" : "skipped",
      children: [],
    };
    if (ok) token.ongoing = token.ongoing.filter((x) => x.id !== og.id);
    trace.push(n);
  }
  for (const s of startSaveStates) {
    const roll = d20();
    const ok = roll + saveMod >= 10;
    savedCondKeys.push(s.condition as ConditionKey);
    const label = (CONDITION_LABEL as Record<string, string>)[s.condition] ?? s.condition;
    const n: TraceNode = {
      id: `save-st:${s.id}`,
      op: "save",
      layer: "core",
      label: `${c.name} 豁免 ${label}：d20=${roll}${saveMod !== 0 ? ` ${saveMod >= 0 ? "+" : ""}${saveMod}` : ""} ${ok ? "≥10 成功" : "<10 失败"}`,
      rolls: [{ expr: "1d20", value: roll, manual: false }],
      changes: ok
        ? [{ kind: "stateRemoved", cid: c.cid, text: `${c.name} 豁免成功，移除 ${label}`, before: s, after: null }]
        : [],
      status: ok ? "ok" : "skipped",
      children: [],
    };
    if (ok) token.states = token.states.filter((x) => x.id !== s.id);
    trace.push(n);
  }

  // 同步回 Combatant
  const finalToken = world.tokens[c.cid];
  const next = syncFlowTokenToCombatant(c, finalToken);

  // 持续伤害摘要
  const ongoingParts: string[] = [];
  for (const t of advanced.trace) {
    if (t.op === "ongoingDamage") ongoingParts.push(t.label);
  }
  const actualOngoing = Math.max(0, hpBeforeAdvance - hpAfterAdvance);

  return { next, regenHealed, ongoingTotal: actualOngoing, ongoingParts, trace, savedCondKeys };
}

// ---------- 回合结束结算（FightFlow） ----------

export interface TurnEndWithFlowResult {
  next: Combatant;
  savedOngoingAmount: number;
  savedCondKeys: string[];
  trace: TraceNode[];
  hasSaves: boolean;
}

/** 用 FightFlow 结算回合结束：时间到期清理 + savePhase=end 的豁免。 */
export function settleTurnEndWithFlow(
  c: Combatant,
  combatants: Combatant[],
  turnOrder: string[],
  round: number,
  rng?: () => number,
): TurnEndWithFlowResult {
  const trace: TraceNode[] = [];
  let world = combatantListToFlowWorld(combatants, turnOrder, round, c.cid);

  // 1) advanceTo 到 cid 的回合结束：处理时间到期
  const endPointId = `r${round}:${c.cid}:end`;
  const advanced = advanceTo(world, endPointId);
  world = advanced.world;
  trace.push(...advanced.trace);

  // 2) savePhase=end（或缺省）的豁免
  const d20 = rng ?? (() => drawFace(20));

  const token = world.tokens[c.cid];
  const saveMod = saveModOf(c);
  const savedCondKeys: string[] = [];
  let savedOngoingAmount = 0;

  const endSaveOngoing = token.ongoing.filter((og) => og.expires.kind==="save" && (!og.savePhase || og.savePhase === "end"));
  const endSaveStates = token.states.filter((s) => (!s.savePhase || s.savePhase === "end") && s.expires.kind === "save");

  if (endSaveOngoing.length === 0 && endSaveStates.length === 0) {
    const next = syncFlowTokenToCombatant(c, token);
    return { next, savedOngoingAmount: 0, savedCondKeys: [], trace, hasSaves: false };
  }

  for (const og of endSaveOngoing) {
    const roll = d20();
    const ok = roll + saveMod >= 10;
    if (ok) savedOngoingAmount += og.amount;
    const tLabel = og.type.length ? ` ${og.type.join("/")}` : "";
    const n: TraceNode = {
      id: `save-og-end:${og.id}`,
      op: "save",
      layer: "core",
      label: `${c.name} 豁免持续${tLabel}伤害 ${og.amount}：d20=${roll}${saveMod !== 0 ? ` ${saveMod >= 0 ? "+" : ""}${saveMod}` : ""} ${ok ? "≥10 成功" : "<10 失败"}`,
      rolls: [{ expr: "1d20", value: roll, manual: false }],
      changes: ok
        ? [{ kind: "ongoing", cid: c.cid, text: `${c.name} 豁免成功，移除持续 ${og.amount} 伤害`, before: og, after: null }]
        : [],
      status: ok ? "ok" : "skipped",
      children: [],
    };
    if (ok) token.ongoing = token.ongoing.filter((x) => x.id !== og.id);
    trace.push(n);
  }
  for (const s of endSaveStates) {
    const roll = d20();
    const ok = roll + saveMod >= 10;
    const label = (CONDITION_LABEL as Record<string, string>)[s.condition] ?? s.condition;
    savedCondKeys.push(s.condition as ConditionKey);
    const n: TraceNode = {
      id: `save-st-end:${s.id}`,
      op: "save",
      layer: "core",
      label: `${c.name} 豁免 ${label}：d20=${roll}${saveMod !== 0 ? ` ${saveMod >= 0 ? "+" : ""}${saveMod}` : ""} ${ok ? "≥10 成功" : "<10 失败"}`,
      rolls: [{ expr: "1d20", value: roll, manual: false }],
      changes: ok
        ? [{ kind: "stateRemoved", cid: c.cid, text: `${c.name} 豁免成功，移除 ${label}`, before: s, after: null }]
        : [],
      status: ok ? "ok" : "skipped",
      children: [],
    };
    if (ok) token.states = token.states.filter((x) => x.id !== s.id);
    trace.push(n);
  }

  const next = syncFlowTokenToCombatant(c, token);
  return { next, savedOngoingAmount, savedCondKeys, trace, hasSaves: true };
}

/** 状态/标记时间边界到期清理的 FightFlow 版本（对齐 turn.expiredConditionTargets 签名）。 */
export function flowExpireAtBoundary(
  combatants: Combatant[],
  actorCid: string,
  phase: "start" | "end",
  turnOrder: string[],
  round: number,
): { updated: Combatant[]; trace: TraceNode[] } {
  let world = combatantListToFlowWorld(combatants, turnOrder, round, actorCid);
  const pointId = phase === "start" ? `r${round}:${actorCid}:start` : `r${round}:${actorCid}:end`;
  const { world: next, trace } = advanceTo(world, pointId);
  const updated = combatants.map((c) => {
    const token = next.tokens[c.cid];
    if (!token) return c;
    return syncFlowTokenToCombatant(c, token);
  });
  return { updated, trace };
}

// ---------- EffectApplyTarget → Workflow bridge ----------

import type { EffectApplyTarget } from "../types";
import type { Op, Workflow } from "../flow/types";
import { executeWorkflow } from "../flow/runtime";

/** EffectApplyTarget 中 conditions + condUntil  → applyCondition op 列表。 */
function effectConditionsToOps(t: EffectApplyTarget, attackerId?: string): Op[] {
  const ops: Op[] = [];
  const cu = t.condUntil;
  for (const key of t.conditions) {
    const meta = cu?.[key];
    let expires: { kind: "save" } | { kind: "turn"; owner: "active"; phase: "start" | "end"; offset: 1 } | { kind: "permanent" };
    if (meta?.phase === 1 || meta?.phase === 2) { /* no-op */ }
    if (meta?.at) expires = { kind: "turn", owner: "active", phase: meta.at, offset: 1 };
    else expires = { kind: "permanent" };
    ops.push({ op: "applyCondition", target: t.cid, condition: key, expires, source: meta?.source, origin: attackerId });
  }
  return ops;
}

/** EffectApplyTarget → Workflow。内核不支持的条目（regeneration、effects 挂载）走 manual op 兜底。 */
export function effectTargetToWorkflow(
  t: EffectApplyTarget,
  attackerId?: string,
  workflowName = "效果应用",
  workflowId = `effect:${t.cid}:${Date.now()}`,
): Workflow {
  const steps: Op[] = [];
  steps.push(...effectConditionsToOps(t, attackerId));
  if (t.ongoingDamage) {
    const typeList: string[] = t.ongoingDamage.type ? [t.ongoingDamage.type] : [];
    steps.push({ op: "addOngoing", target: t.cid, amount: t.ongoingDamage.value, type: typeList, expires: { kind: "save" } });
  }
  if (t.tempHp !== undefined && t.tempHp > 0) {
    steps.push({ op: "setTempHp", target: t.cid, amount: t.tempHp });
  }
  if (t.heal !== undefined && t.heal > 0) {
    steps.push({ op: "heal", target: t.cid, amount: t.heal });
  }
  if (t.damage !== undefined && t.damage > 0) {
    const typeList: string[] = t.damageType ? [t.damageType] : [];
    steps.push({ op: "dealDamage", target: t.cid, expr: String(t.damage), type: typeList });
  }
  if (t.regeneration !== undefined && t.regeneration !== 0) {
    steps.push({ op: "manual", raw: `再生/强制扣血：回合开始 ${t.regeneration > 0 ? "回复" : "扣血"} ${Math.abs(t.regeneration)} 点（内核手动说明，由回合开始结算器执行）` });
  }
  if (t.effects && t.effects.length > 0) {
    for (const e of t.effects) {
      steps.push({ op: "manual", raw: `挂载效果：${e.label}（${e.kind ?? ""}）` });
    }
  }
  return { id: workflowId, name: workflowName, trigger: "effect", sourceText: attackerId, steps };
}

/** 执行 EffectApplyTarget 的 FightFlow 版本：构建世界 → 执行 workflow → 返回 trace。不写回旧 Combatant，
 *  旧逻辑（applyEffectToCombatant）照常写回；此函数只产出可检查的工作流视图。 */
export function runEffectTargetWithFlow(
  t: EffectApplyTarget,
  combatants: Combatant[],
  turnOrder: string[],
  round: number,
  attackerId?: string,
  workflowName?: string,
): TraceNode[] {
  if (t.conditions.length === 0 && !t.ongoingDamage && !t.tempHp && !t.heal && !t.damage && !t.regeneration && !t.effects) {
    return [];
  }
  const world0 = combatantListToFlowWorld(combatants, turnOrder, round, t.cid);
  const wf = effectTargetToWorkflow(t, attackerId, workflowName);
  const { trace } = executeWorkflow(world0, wf, { source: attackerId });
  return trace;
}
