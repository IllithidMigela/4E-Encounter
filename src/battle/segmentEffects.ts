import type {Combatant,TargetResolution,AttackOption} from "../types";
import {applyEffectToCombatant,effectApplyParts,splitAttackSpecs} from "./resolve";
import {matchesState} from "./hitState";
import {normalizeDamageType} from "../engine";
import {specsToApplyTarget} from "./triggers";

/** 在伤害后的副本上依次挂载已核准的段效果，同次提交保留攻击前的撤回快照。 */
export function applySegmentEffects(targets:TargetResolution[],changed:Map<string,Combatant>,
  units:Combatant[],actor:Combatant,activeId:string,power?:AttackOption) {
  const notes=[];
  const direct=power?.effectSpecs?.filter(e=>e.onResolve);
  for (const t of targets) for (const s of t.segments??[{
    hit:t.hit,crit:t.crit,label:power?.name,effectSpecs:direct
  }]) {
    const {hitSpecs,missSpecs}=splitAttackSpecs(s.effectSpecs??[]);
    for (const spec of s.hit?hitSpecs:missSpecs) {
      if (spec.requiresAdvantage && !t.combatAdvantage) continue;
      if (spec.critical!==undefined && spec.critical!==s.crit) continue;
      if (!spec.onResolve && spec.kind!=="ongoing" && spec.kind!=="condition" && spec.kind!=="prone") continue;
      const original=units.find(c=>c.cid===t.cid);
      if (spec.ifState && (!original || !matchesState(spec.ifState,actor,original))) continue;
      const before=changed.get(t.cid)??original;
      if (!before) continue;
      const effect=specsToApplyTarget(before,[spec],actor.rosterHidden?"隐藏单位":actor.name,
        {sourceId:actor.cid,activeId});
      if (!effect) continue;
      // 同类型只存一条。不同来源的共同豁免无法合并，不让较大数值覆盖另一来源的状态。
      const od=effect.ongoingDamage;
      const grab=effect.condUntil?.grabbed??od?.grabDeadline;
      const held=before.condUntil?.grabbed;
      if (grab && before.conditions.includes("grabbed") && (held?.appliedBy!==actor.cid ||
          !!held.saveGroup!==!!od || (od && !before.ongoingDamage?.some(d=>d.linkedCondition==="grabbed" &&
            d.sourceId===actor.cid && d.type===od.type && d.saveOn===od.saveOn)))) {
        changed.set(t.cid,before);
        notes.push({cid:t.cid,label:s.label,parts:["擒抱来源或解除条件冲突，保留原效果，请 DM 核对"]});
        continue;
      }
      const old=od && before.ongoingDamage?.find(d=>normalizeDamageType(d.type)===normalizeDamageType(od.type));
      if (old && od && (old.linkedCondition || od.linkedCondition) &&
          (old.sourceId!==od.sourceId || old.linkedCondition!==od.linkedCondition)) {
        changed.set(t.cid,before);
        notes.push({cid:t.cid,label:s.label,parts:["同类持续伤害的共同豁免不同，已保留原效果，请 DM 核对新效果"]});
        continue;
      }
      changed.set(t.cid,applyEffectToCombatant(before,effect));
      notes.push({cid:t.cid,label:s.label,parts:effectApplyParts(effect)});
    }
  }
  return notes;
}
