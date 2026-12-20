/**
 * 状态对判定的修正（万律书 ch6 状态）。
 *
 * 只做“能确定算出来”的部分：
 * - 攻击方状态减值：倒地 −2、束缚 −2、被标记且攻击非标记者 −2；
 * - 无法行动：失去意识、震慑；
 * - 豁免成功时该移除哪个状态；
 * - 效果文本里写了哪个状态。
 *
 * 目盲“不能获得战斗优势”这类规则由调用方结合战斗优势标志处理。
 */

/** 攻击方状态带来的减值（正数，调用方从攻击骰总数里减去）。 */
export interface AttackConditionInput {
  conditions: readonly string[];
  /** 本次攻击的目标 id。 */
  targetId: string;
  /** 标记来源 id；没有结构化标记来源时不套用被标记减值。 */
  markedBy?: string;
}

export function attackPenaltyFromConditions(input: AttackConditionInput): number {
  let penalty = 0;
  if (input.conditions.includes("prone")) penalty += 2;
  if (input.conditions.includes("restrained")) penalty += 2;
  if (
    input.conditions.includes("marked") &&
    input.markedBy !== undefined &&
    input.targetId !== input.markedBy
  ) {
    penalty += 2;
  }
  return penalty;
}

export type CannotActCode = "unconscious-cannot-act" | "stunned-cannot-act";

/** 失去意识优先于震慑；两者都会让生物无法进行动作。 */
export function cannotActCode(conditions: readonly string[]): CannotActCode | null {
  if (conditions.includes("unconscious")) return "unconscious-cannot-act";
  if (conditions.includes("stunned")) return "stunned-cannot-act";
  return null;
}

/** 中文状态词 → 内核关键词。按从长到短排列，避免短词抢先匹配。 */
const CONDITION_WORDS: ReadonlyArray<readonly [string, string]> = [
  ["失去意识", "unconscious"],
  ["被突袭", "surprised"],
  ["被标记", "marked"],
  ["目盲", "blinded"],
  ["晕眩", "dazed"],
  ["震慑", "stunned"],
  ["定身", "immobilized"],
  ["束缚", "restrained"],
  ["迟缓", "slowed"],
  ["虚弱", "weakened"],
  ["倒地", "prone"],
];

/** 效果文本里出现的第一个状态关键词（cd-08/cd-11/cd-13）。 */
export function conditionFromEffect(text: string): string | undefined {
  for (const [word, condition] of CONDITION_WORDS) {
    if (text.includes(word)) return condition;
  }
  return undefined;
}

/** 豁免对抗文本里出现的状态关键词（cd-12）。 */
export function savedCondition(against: string): string | undefined {
  return conditionFromEffect(against);
}
