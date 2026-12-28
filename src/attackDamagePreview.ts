import type { AttackSegment } from "./types";
import type { SegStats } from "./attackPlan";
import { maxDamage } from "./dice";

export interface DamagePreview {total:number;parts:number[];expr?:string}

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
  const base=auto ? value+modifier : manual;
  return {
    ...s, fullDamage:Math.max(0,base),damage:s.hit ? base : Math.floor(base/2),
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
