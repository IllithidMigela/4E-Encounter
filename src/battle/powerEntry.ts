import { planAttack } from "../attackPlan";
import { parseRange } from "../engine";
import type { AttackOption, Combatant } from "../types";
import {validMovingAttack} from "./movingAttack";
import { maxActionsPerTurn } from "./conditionRules";
import type { PowerDeclarations } from "./declaration";
import { actionSlotOf, freshActionBudget, spendAction } from "./resolve";

/** 保留原威能的身份和费用。内部 segRefs 只由结算面板按最终目标数生成。 */
export function powerEntry(attack: AttackOption, attacks: AttackOption[]) {
  if (attack.attack !== null || attack.attackVar) return {kind:"attack", attack} as const;
  if (attack.recipients && !attack.usageReview && (attack.grant || attack.effectSpecs?.some(s=>s.onResolve)))
    return {kind:"recipients",rule:attack.recipients} as const;
  if (attack.monsterSource && attack.effectDamage && attack.damageExpr && !attack.usageReview)
    return {kind:"targetEffect"} as const;
  if (attack.teleports?.length && attack.coverage==="fully" && !attack.usageReview &&
      !attack.trigger && !attack.triggerAction && !attack.multiRefs)
    return {kind:"targetEffect"} as const;
  const form=attack.effectSpecs?.find(s=>s.kind==="transform")?.form;
  if (form) return {kind:"form",form} as const;
  if (attack.movingAttack) {
    if (!attack.usageReview && !attack.trigger && !attack.triggerAction &&
        ["standard","minor","move","free"].includes(attack.kind) && validMovingAttack(attack,attacks))
      return {kind:"movingAttack",move:attack.movingAttack} as const;
    return {kind:"review",reason:"请核对移动条件和引用攻击。"} as const;
  }
  if (attack.selfMove && !attack.usageReview && !attack.trigger && !attack.triggerAction &&
      !attack.roundLimit && !attack.multiRefs && (attack.kind==="minor" || attack.kind==="move"))
    return {kind:"selfMove", move:attack.selfMove} as const;
  if (attack.segmentOptions) {
    const options=attack.segmentOptions;
    const sample=Array.isArray(options) ? options.flatMap((o,i)=>o?.stats?[i]:[]).slice(0,attack.multiHits) : [];
    const plan=planAttack(attack,attacks,attack.multiHits??0,sample);
    if (typeof plan==="string" || parseRange(attack.range).type!=="ranged")
      return {kind:"review",reason:typeof plan==="string"?plan:"选段射程无效。"} as const;
    return {kind:"reference",attack:{...attack,coverage:attack.segmentCoverage??attack.coverage}} as const;
  }
  if (attack.multiRefs !== undefined) {
    // 只执行引用攻击会丢掉移动。触发栏中提到他人移动不等于攻击者也要移动。
    const body = attack.effectText?.split(/效果(?:[（(][^）)]*[）)])?[:：]/).at(-1);
    if (attack.monsterSource && /快步|瞬移|传送/.test(body ?? ""))
      return {kind:"review", reason:"引用攻击还包含移动，请按原文整项裁决。"} as const;
    const plan = planAttack(attack, attacks, 1);
    if (typeof plan === "string") return {kind:"review", reason:plan} as const;
    const segments=plan.referenceSegments;
    const separate=segments?.every(s=>["melee","ranged"].includes(parseRange(s.range).type)) ? segments : undefined;
    const range=plan.range || separate?.[0]?.range || "";
    if (!plan.segRefs?.length || parseRange(range).type === "none")
      return {kind:"review", reason:"引用攻击缺少可用的共同射程。"} as const;
    return {kind:"reference", attack:{...attack, range, referenceSegments:separate, multiHits:plan.multiHits,requirements:plan.requirements,
      ...(attack.segmentCoverage ? {coverage:attack.segmentCoverage,unparsed:undefined,effectSpecs:undefined} : {})}} as const;
  }
  if (attack.effectSpecs?.some(s => s.kind === "push" || s.kind === "pull" || s.kind === "slide"))
    return {kind:"move"} as const;
  return {kind:"review", reason:"此效果需要手动处理。"} as const;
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
