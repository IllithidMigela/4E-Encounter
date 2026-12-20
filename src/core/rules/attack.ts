/**
 * 攻击判定（万律书 ch6/进行攻击、自动命中、自动失手、重击）。
 *
 * 规则要点：
 * - 总数 = d20 + 攻击加值；总数 ≥ 防御即命中，否则失手。
 * - 自然 1 自动失手（即使加值够）。
 * - 自然 20 自动命中；但只有“总数仍 ≥ 防御”时才升级为重击。
 *
 * 战斗优势（+2）与掩护（部分 −2 / 超级 −5）属于加值来源，
 * 由调用方算进 attackBonus，或用本函数外的修正处理，避免规则散落。
 */
export type AttackOutcome = "hit" | "miss" | "crit";

export interface AttackRoll {
  d20: number;
  attackBonus: number;
  defense: number;
}

export function resolveAttack(roll: AttackRoll): AttackOutcome {
  if (roll.d20 === 1) return "miss";
  const total = roll.d20 + roll.attackBonus;
  if (roll.d20 === 20) {
    return total >= roll.defense ? "crit" : "hit";
  }
  return total >= roll.defense ? "hit" : "miss";
}
