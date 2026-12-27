/**
 * 生命值变化的纯函数（P1 抽出，供 resolve.ts 与 ops 共用，保证口径唯一）。
 *
 * 口径（决策记录 D-010 / Q-003，用户确认 B：全程记负血）：
 * - PC：projected = hp − 实际扣血；一律如实记录（可为负），降到负的重伤值即致死。
 * - 怪物：一律归 0 即死（不需要负血）。
 * - 临时生命在所有修正之后吸收，取最高、不累加（ad-18）。
 */

type CreatureTier = { kind?: string; tier?: string };

/** 只认怪物层级。1 HP 也可能属于玩家或普通单位。 */
export function isMinion(c: CreatureTier): boolean {
  return c.kind === "monster" && c.tier === "杂兵";
}

/** 仅判断重伤线。需要存活的状态、触发和显示仍按各自的零血规则处理。 */
export function isBloodied(c: CreatureTier & { hp: number; bloodied: number }): boolean {
  return !isMinion(c) && c.hp <= c.bloodied;
}

export interface HpApplyInput {
  hp: number;
  tempHp: number;
  /** 伤害管线所有修正之后、临时生命吸收之前的数值。 */
  afterMods: number;
  isPc: boolean;
  bloodied: number;
}

export interface HpApplyResult {
  hp: number;
  tempHp: number;
  absorbed: number;
  lethal: boolean;
}

export function applyDamageToHp(i: HpApplyInput): HpApplyResult {
  const absorbed = Math.min(i.tempHp, i.afterMods);
  const toHp = i.afterMods - absorbed;
  const projected = i.hp - toHp;
  if (i.isPc) {
    // 冒险者：持续记录当前生命值（含负值），降到负的重伤值即死亡。
    return { hp: projected, tempHp: i.tempHp - absorbed, absorbed, lethal: projected <= -i.bloodied };
  }
  // 怪物：生命值归 0 即死亡，不记录负值。
  return { hp: Math.max(0, projected), tempHp: i.tempHp - absorbed, absorbed, lethal: projected <= 0 };
}

export function applyHealing(hp: number, maxHp: number, amount: number): number {
  // 濒死（负血）受治疗时从 0 起算：-5 治疗 10 → 10（万律：治疗濒死者视为 0 生命值起算）。
  return Math.min(maxHp, Math.max(0, hp) + amount);
}

/** 临时生命取最高、不累加（ad-18）。 */
export function grantTempHp(current: number, gain: number): number {
  return Math.max(current, gain);
}
