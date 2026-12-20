import type { AttackSegment } from "./types";
import type { SegStats } from "./attackPlan";
import { maxDamage } from "./dice";

export interface DamagePreview {total:number;parts:number[]}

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
  const value=critical ? maxDamage(plan.critExpr?.trim() || plan.damageExpr) : roll?.total ?? 0;
  const base=auto ? value+modifier : manual;
  return {
    ...s, fullDamage:Math.max(0,base),damage:s.hit ? base : Math.floor(base/2),
    damageParts:auto && !critical ? roll?.parts.slice() ?? [] : []
  };
}

export function submittedParts(
  results:{cid:string;hit:boolean;crit:boolean;segments?:AttackSegment[]}[],
  independent:boolean, halfOnMiss:boolean,
  rolls:{byTarget:Record<string,DamagePreview>;shared:DamagePreview|null}|null
) {
  if(results.some(t=>t.segments))return results.flatMap(t=>t.segments?.flatMap(s=>s.damageParts) ?? []);
  const rolled=results.filter(t=>!t.crit && (t.hit || halfOnMiss));
  if(!independent)return rolled.length ? rolls?.shared?.parts.slice() ?? [] : [];
  return rolled.flatMap(t=>rolls?.byTarget[t.cid]?.parts ?? []);
}
