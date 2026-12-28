import {isBloodied} from "../core/rules/hp";
import type {Combatant,HitState,AttackOption} from "../types";

export function matchesState(test:HitState,source:Combatant,target:Combatant):boolean {
  const c=test.subject==="target"?target:source;
  const meta=c.condUntil?.[test.condition];
  const fromOther=!test.otherSource || (meta && [meta,...meta.parallel??[]].some(d=>d.appliedBy && d.appliedBy!==source.cid));
  const present=(test.condition==="bloodied"?isBloodied(c):c.conditions.includes(test.condition) && !!fromOther)
    || !!test.or?.some(t=>matchesState(t,source,target));
  return test.negate ? !present : present;
}

export function hitExpression(p:Pick<AttackOption,"damageExpr"|"damageReplacement">,source:Combatant,target:Combatant) {
  const rule=p.damageReplacement;
  return rule && matchesState(rule.ifState,source,target) ? rule.expr : p.damageExpr;
}
