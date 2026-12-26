import { applyAuraCondition } from "../engine";
import { CONDITION_LABEL, type AttackOption, type Combatant, type PhaseTriggerHit } from "../types";
import type { AutoSettings } from "../uiPrefs";
import { applyEffectToCombatant } from "../battle/resolve";
import { auraTurnStartTick, ownerTriggerCheck, phaseTriggerCheck } from "../battle/triggers";

/** 首次规划和确认顺序都从同一份当前战场查找行动者、来源和目标。 */
export function planPhaseTriggers(at: "start" | "end", actorCid: string, combatants: Combatant[],
  cols: number, rows: number, obstacles: Set<string>, trigger: AutoSettings["trigger"]) {
  const actor = combatants.find(c => c.cid === actorCid);
  if (!actor) return;
  const boundary = at === "start" ? "turnStart" : "turnEnd";
  const ownerAuras = at === "start" && trigger.aura
    ? auraTurnStartTick(actor, combatants, cols, rows, obstacles) : [];
  const unknown: {holder: Combatant; power: AttackOption}[] = [];
  const hits = phaseTriggerCheck(boundary, actor, combatants, cols, rows, obstacles, (holder, power) => {
    if (trigger.aura) unknown.push({holder, power});
  });
  if (at === "start") hits.push(...ownerTriggerCheck(actor, combatants, cols, rows, obstacles));
  const enabled = hits.filter(hit => hit.kind === "immediate" ? trigger.provoke : trigger.aura).map(hit => {
    const optional = hit.kind === "immediate";
    const kind = {auraDamage:"伤害 "+hit.dmg,auraHeal:"治疗 "+hit.heal,auraOngoing:"持续伤害 "+hit.value,
      auraCondition:hit.condition ? CONDITION_LABEL[hit.condition] : hit.spec?.grantCA ? "提供战斗优势" : "状态",
      immediate:"可选反应"}[hit.kind];
    return {hit, label:hit.power.name+" · "+kind, source:hit.owner.name+" → "+hit.target.name,
      manual:optional, optional};
  });
  return {actor, boundary, ownerAuras, unknown, hits, enabled} as const;
}

/** 按队列执行到这一项时的目标结算，保留排在前面的任务已写入的效果。 */
export function applyPhaseCondition(target: Combatant, hit: PhaseTriggerHit,
  boundary: "turnStart" | "turnEnd", turnOrder: string[], turnIndex: number) {
  if (hit.kind !== "auraCondition" || target.cid !== hit.target.cid) return target;
  if (hit.auraEffect) return applyEffectToCombatant(target, hit.auraEffect);
  if (!hit.condition) return target;
  // 旧规格按先攻锚定。目标回合开始施加的“下回合结束”跳过本次结束。
  const skip = hit.expiryOwner ? turnOrder.indexOf(hit.owner.cid) <= turnIndex
    : hit.expires === "end" && boundary === "turnStart";
  return applyAuraCondition(target, hit.condition, hit.expires ?? "start", {
    source: hit.expiryOwner ? hit.owner.cid : undefined, phase: skip ? 2 : 1,
  });
}

// 临时诊断，主管界面验收后删除。序列化后控制台转发也保留每条命中。
export function phaseDiagnostics(boundary: "turnStart" | "turnEnd", actor: Combatant, hits: PhaseTriggerHit[]) {
  return {boundary, actor:actor.name, cid:actor.cid, pos:actor.pos, size:actor.size, hp:actor.hp,
    hidden:!!actor.rosterHidden,
    species:actor.species, category:actor.category, origin:actor.origin, hits:hits.length,
    details:hits.map(h => ({kind:h.kind, auraEffect:!!h.auraEffect, owner:h.owner.name,
      target:h.target.name, targetCid:h.target.cid, power:h.power.name}))};
}
