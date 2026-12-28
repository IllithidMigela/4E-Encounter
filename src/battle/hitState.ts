import {isBloodied} from "../core/rules/hp";
import type {Combatant,HitState,AttackOption} from "../types";

export function matchesState(test:HitState,source:Combatant,target:Combatant) {
  const c=test.subject==="target"?target:source;
  const present=test.condition==="bloodied"?isBloodied(c):c.conditions.includes(test.condition);
  return test.negate ? !present : present;
}

export function hitExpression(p:Pick<AttackOption,"damageExpr"|"damageReplacement">,source:Combatant,target:Combatant) {
  const rule=p.damageReplacement;
  return rule && matchesState(rule.ifState,source,target) ? rule.expr : p.damageExpr;
}
