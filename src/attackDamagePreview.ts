import {formAttackBase} from "./battle/form";
import type { AttackOption, AttackSegment, Combatant } from "./types";
import { isBloodied } from "./core/rules/hp";
import type { SegStats } from "./attackPlan";
import { maxDamage, parseDiceExpr } from "./dice";

export interface DamagePreview {total:number;parts:number[];expr?:string;additionalDamage?:AttackSegment["additionalDamage"]}

/** 放弃伤害保留命中结果。条件附伤和基础伤害共用修正及减免。 */
export function hitDamageTotal(power:Pick<AttackOption,"optionalDamage"|"bonusDamage">,waive:boolean,base:number,rider=0) {
  if (waive && power.optionalDamage) return 0;
  return power.bonusDamage ? Math.max(0,base+rider) : Math.max(0,base)+rider;
}

export function initialAttackBonus(power:AttackOption,actor:Combatant) {
  return formAttackBase(actor,power) ??
    (power.bloodiedAttack!==undefined && isBloodied(actor) ? power.bloodiedAttack : power.attack??0);
}

/** 起始格只改变加数，整个爆发共用原式的一组骰面。 */
export function areaDamageBonus(power:AttackOption,expr:string) {
  const rule=power.damageReplacement;
  if (!rule || !("ifBattle" in rule) || rule.ifBattle.kind!=="burstOrigin" || rule.expr!==expr) return 0;
  return parseDiceExpr(expr)!.bonus-parseDiceExpr(power.damageExpr)!.bonus;
}

export function riderRoll(power:Pick<AttackOption,"additionalDamage"|"flankingDamage">,crit:boolean,flanking:boolean,
  read:(expr:string,index:number)=>number|undefined,bonus?:string) {
  const extra=power.additionalDamage;
  const expr=extra?.expr ?? bonus ?? (flanking ? power.flankingDamage : undefined);
  if (!expr) return;
  function roll(e:string,index:number) {
    const value=crit ? maxDamage(e) : read(e,index);
    if (value===undefined) throw Error("无法解析附加伤害骰式");
    return value;
  }
  const value=crit && extra?.critical!==undefined ? extra.critical : roll(expr,0);
  if (extra?.more?.length) {
    const parts=[{value,type:extra.type},...extra.more.map((p,i)=>({value:roll(p.expr,i+1),type:p.type}))];
    return {value:parts.reduce((n,p)=>n+p.value,0),type:extra.type,parts};
  }
  // 无类型夹击伤害与原伤害相加，只结算一次减免。
  return {value,type:extra?.type};
}

export function damageRoll(plan:Pick<SegStats,"damageExpr"|"critExpr"|"rollCritical">,crit:boolean,
  read:(expr:string)=>DamagePreview|null|undefined):DamagePreview {
  const expr=crit && plan.critExpr?.trim() || plan.damageExpr;
  if (crit && !(plan.rollCritical && plan.critExpr)) return {total:maxDamage(expr),parts:[]};
  return {...(read(expr)??{total:0,parts:[]}),expr};
}

// A global edit explicitly replaces every referenced segment's base expression.
// Restoring the source text restores heterogeneous reference expressions.
export function referencedPlan(refs:SegStats[], base:string, edited:string) {
  return edited.trim() === base.trim() ? refs : refs.map(s=>({...s,damageExpr:edited.trim()}));
}

export function withSegmentDamage(
  s:AttackSegment, plan:SegStats, halfOnMiss:boolean,
  auto:boolean, modifier:number, roll?:DamagePreview, manual=0
):AttackSegment {
  if(!plan.damageExpr.trim() || (!s.hit && !halfOnMiss))return {...s,fullDamage:0,damage:0,damageParts:[]};
  const critical=s.hit && s.crit;
  const value=critical && !plan.rollCritical ? maxDamage(plan.critExpr?.trim() || plan.damageExpr) : roll?.total ?? 0;
  const extra=auto && s.hit ? roll?.additionalDamage : undefined;
  const base=auto ? Math.max(0,value+modifier)+(extra?.value??0) : manual;
  return {
    ...s, additionalDamage:extra, fullDamage:Math.max(0,base),damage:s.hit ? base : Math.floor(base/2),
    damageParts:auto && (!critical || !!plan.rollCritical) ? roll?.parts.slice() ?? [] : []
  };
}

export function submittedParts(
  results:{cid:string;hit:boolean;crit:boolean;segments?:AttackSegment[]}[],
  independent:boolean, halfOnMiss:boolean,
  rolls:{byTarget:Record<string,DamagePreview>;shared:DamagePreview|null}|null
) {
  if(results.some(t=>t.segments))return results.flatMap(t=>t.segments?.flatMap(s=>s.damageParts) ?? []);
  const rolled=results.filter(t=>t.hit || halfOnMiss);
  if(!independent){
    const normal=rolled.some(t=>!t.crit) ? rolls?.shared?.parts.slice()??[] : [];
    const crit=rolled.find(t=>t.crit);
    return normal.concat(crit ? rolls?.byTarget[crit.cid]?.parts??[] : []);
  }
  return rolled.flatMap(t=>rolls?.byTarget[t.cid]?.parts ?? []);
}
