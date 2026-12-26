import { planAttack } from "../attackPlan";
import { parseRange, parseTargetSpec } from "../engine";
import type { AttackOption, Combatant } from "../types";
import { maxActionsPerTurn } from "./conditionRules";
import type { PowerDeclarations } from "./declaration";
import { actionSlotOf, freshActionBudget, spendAction } from "./resolve";

/** 保留原威能的身份和费用。内部 segRefs 只由结算面板按最终目标数生成。 */
export function powerEntry(attack: AttackOption, attacks: AttackOption[]) {
  if (attack.attack !== null || attack.attackVar) return {kind:"attack", attack} as const;
  if (attack.multiRefs !== undefined) {
    const plan = planAttack(attack, attacks, 1);
    if (typeof plan === "string") return {kind:"review", reason:plan} as const;
    if (!plan.segRefs?.length || parseRange(plan.range).type === "none")
      return {kind:"review", reason:"引用攻击缺少可用的共同射程。"} as const;
    return {kind:"reference", attack:{...attack, range:plan.range, multiHits:plan.multiHits}} as const;
  }
  if (attack.effectSpecs?.some(s => s.kind === "push" || s.kind === "pull" || s.kind === "slide"))
    return {kind:"move"} as const;
  return {kind:"review", reason:"此效果需要手动处理。"} as const;
}

/** 未标明分配方式时，DM 可按原文选择集中攻击或每段各选一个目标。 */
export function aimTargetSpec(attack: AttackOption) {
  const spec = parseTargetSpec(attack.target);
  const n = attack.multiHits ?? 1;
  if (!attack.multiRefs?.length || n < 2 || spec.forced) return spec;
  const type = parseRange(attack.range).type;
  if (type !== "melee" && type !== "ranged") return spec;
  return {...spec, min:attack.multiSplit ? n : spec.min, max:n};
}

export function triggeredCost({triggerAction,kind}: AttackOption) {
  return triggerAction && (kind==="immediate" || kind==="opportunity" || kind==="free") ? kind : null;
}

/** 每次宣告只计算一次动作，与攻击段数及目标数无关。 */
export function powerAction(actor: Pick<Combatant,"actionBudget"|"conditions">, attack: AttackOption, active: boolean) {
  const cost = triggeredCost(attack);
  const slot = cost ?? actionSlotOf(attack.kind);
  if (!slot || attack.key === "es-act-charge" || (!active && !cost)) return null;
  const spent = spendAction(actor.actionBudget ?? freshActionBudget(), slot);
  const budget = spent && !cost && maxActionsPerTurn(actor) <= 1
    ? {...spent, standard:false, move:false, minor:false} : spent;
  return {slot, budget};
}

/** declare 只做去重和报价。调用方拿到可写回的费用前必须先取得撤回快照。 */
export function beginPowerUse(ledger: PowerDeclarations, intent: object, actor: Pick<Combatant,"powerUses">,
  attack: AttackOption, round: number, hasResult: boolean, beginUndo: () => void) {
  if (!hasResult) return {status:"empty"} as const;
  const payment = ledger.declare(intent, attack, actor.powerUses, round);
  if (payment.status === "accepted") beginUndo();
  return payment;
}
