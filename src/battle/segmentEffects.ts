import type {Combatant,TargetResolution,AttackOption} from "../types";
import {applyEffectToCombatant,effectApplyParts,splitAttackSpecs} from "./resolve";
import {matchesState} from "./hitState";
import {grabbedBy,normalizeDamageType} from "../engine";
import {specsToApplyTarget} from "./triggers";
import {removeFromPlay} from "./removal";
import {grabAvailability} from "./monsterAttack";

/** 在伤害后的副本上依次挂载已核准的段效果，同次提交保留攻击前的撤回快照。 */
export function applySegmentEffects(targets:Pick<TargetResolution,"cid"|"hit"|"crit"|"segments"|"combatAdvantage">[],changed:Map<string,Combatant>,
  units:Combatant[],actor:Combatant,activeId:string,power?:AttackOption,
  confirmRemoval?:(target:Combatant,review:string)=>boolean) {
  const notes=[];
  const direct=power?.effectSpecs?.filter(e=>e.onResolve);
  const singleRemoval=direct?.some(e=>e.removal);
  for (const t of targets) for (const s of (!singleRemoval && t.segments ? t.segments : [{
    hit:t.hit,crit:t.crit,label:power?.name,effectSpecs:direct
  }])) {
    const {hitSpecs,missSpecs}=splitAttackSpecs(s.effectSpecs??[]);
    const specs=s.hit?hitSpecs:missSpecs;
    const original=units.find(c=>c.cid===t.cid);
    if (actor.removal || original?.removal) continue;
    const removal=specs.find(e=>e.kind==="removeFromPlay")?.removal;
    if (removal && original) {
      const target=changed.get(t.cid)??original;
      const source=changed.get(actor.cid)??actor;
      const link=removal.linkedSave;
      const conflict=link && target.ongoingDamage?.some(d=>normalizeDamageType(d.type)===link.type);
      const missing=!target.pos || !source.pos || target.cid===source.cid || target.removal || source.removal;
      if (missing || conflict || (removal.review && !confirmRemoval?.(target,removal.review))) {
        changed.set(t.cid,target);
        notes.push({cid:t.cid,label:s.label,parts:[missing?"离场双方或位置无效，请 DM 核对":
          conflict?"共同豁免与已有持续伤害冲突，请 DM 处理":"离场及连带效果未确认，请 DM 处理"]});
        continue;
      }
    }
    for (const spec of specs) {
      if (spec.requiresAdvantage && !t.combatAdvantage) continue;
      if (spec.critical!==undefined && spec.critical!==s.crit) continue;
      if (!spec.onResolve && spec.kind!=="ongoing" && spec.kind!=="condition" && spec.kind!=="prone") continue;
      if (spec.ifState && (!original || !matchesState(spec.ifState,actor,original))) continue;
      const before=changed.get(t.cid)??original;
      if (!before) continue;
      if (spec.untilGrabEnd && !grabbedBy(before,actor.cid)) {
        notes.push({cid:t.cid,label:s.label,parts:["未确认同一来源的擒抱，未附加依赖效果，请 DM 核对"]});
        continue;
      }
      if (spec.grab?.guard) {
        const state=grabAvailability(actor.cid,units,changed);
        if (state!=="free") {
          changed.set(t.cid,before);
          const reason=state==="unknown" ? "缺少擒抱者信息，请 DM 核对" :
            spec.grab.guard==="oneTarget" ? "已达到同时擒抱一个生物的上限" : "来源已擒抱生物";
          notes.push({cid:t.cid,label:s.label,parts:[reason+"，未新增擒抱，其他命中效果照常结算"]});
          continue;
        }
      }
      if (spec.kind==="removeFromPlay" && spec.removal && power) {
        const next=removeFromPlay(changed.get(actor.cid)??actor,before,power.key,spec.removal);
        if (next) {
          changed.set(next.cid,next);
          notes.push({cid:next.cid,label:s.label,parts:["除出游戏"]});
        }
        continue;
      }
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
      if (old && od && (old.linkedCondition || od.linkedCondition || old.saveOn==="grabEnd" || od.saveOn==="grabEnd") &&
          (old.sourceId!==od.sourceId || old.linkedCondition!==od.linkedCondition || old.saveOn!==od.saveOn)) {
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
