// 武器伤害骰的「等级」换算：体型、专长、职业特性让武器伤害骰提升/降低一级时，
// 按 4E 官方阶梯换骰（PHB 220 / Rules Compendium 270「武器与体型 Weapons and Size」）：
//   单手武器：1d4 → 1d6 → 1d8 → 1d10 → 1d12 → 2d6 → 2d8 → 2d10
//   双手武器：1d8 → 2d4 → 1d10 → 1d12 → 2d6 → 2d8 → 2d10
// 例：大型火巨人的长剑 1d8 → 1d10；大型木棍 1d8 → 2d4。
//
// 双手阶梯从 1d8 起算，绞索（1d4）、双头剑（1d6）这类小骰双手武器不在其中；
// 它们退回单手阶梯（1d4/1d6/1d8/1d10…），保证 ± 两端都能继续走。
// 阶梯之外的自定义骰（如 3d6）不做换算，由调用方禁用按钮。

export const ONE_HANDED_DAMAGE_DICE = ["1d4", "1d6", "1d8", "1d10", "1d12", "2d6", "2d8", "2d10"];
export const TWO_HANDED_DAMAGE_DICE = ["1d8", "2d4", "1d10", "1d12", "2d6", "2d8", "2d10"];

/** 骰子写法归一化（去空白、转小写），用于查阶梯；不改变展示用的原文。 */
export function normalizeDamageDie(dice: string | undefined): string {
  return (dice ?? "").replace(/\s+/g, "").toLowerCase();
}

/** 武器类别是否算双手武器（含双头武器；「多用」武器仍是单手武器，走单手阶梯）。 */
export function isTwoHandedWeapon(category: string | undefined): boolean {
  return /双手|双头/.test(category ?? "");
}

export interface DamageDieLadder {
  ladder: string[];
  index: number; // 基础骰在该阶梯中的位置
  twoHanded: boolean; // true = 命中双手阶梯（供提示文案区分）
}

/** 取某把武器的伤害骰阶梯与基础骰位置；骰子不在官方阶梯内时返回 undefined。 */
export function damageDieLadder(dice: string | undefined, category: string | undefined): DamageDieLadder | undefined {
  const die = normalizeDamageDie(dice);
  if (!die) return undefined;
  if (isTwoHandedWeapon(category)) {
    const i = TWO_HANDED_DAMAGE_DICE.indexOf(die);
    if (i >= 0) return { ladder: TWO_HANDED_DAMAGE_DICE, index: i, twoHanded: true };
  }
  const j = ONE_HANDED_DAMAGE_DICE.indexOf(die);
  if (j >= 0) return { ladder: ONE_HANDED_DAMAGE_DICE, index: j, twoHanded: false };
  // 单手武器若用到了只有双手阶梯才有的骰（如 2d4），仍按阶梯继续走
  const k = TWO_HANDED_DAMAGE_DICE.indexOf(die);
  if (k >= 0) return { ladder: TWO_HANDED_DAMAGE_DICE, index: k, twoHanded: true };
  return undefined;
}

/** 提升/降低若干级后的伤害骰；超出阶梯两端时取端点，骰子不在阶梯内则原样返回。 */
export function shiftDamageDie(dice: string | undefined, step: number, category: string | undefined): string {
  const info = damageDieLadder(dice, category);
  if (!info) return dice ?? "";
  const idx = Math.max(0, Math.min(info.ladder.length - 1, info.index + Math.round(step)));
  return info.ladder[idx];
}

/** 以基础骰为 0 级，返回可用的最低/最高调整级数（按钮禁用边界）。 */
export function damageDieStepRange(dice: string | undefined, category: string | undefined): { min: number; max: number } | undefined {
  const info = damageDieLadder(dice, category);
  if (!info) return undefined;
  return { min: -info.index, max: info.ladder.length - 1 - info.index };
}

/** 调整级数的展示文案：+1 / −2 / 0。 */
export function formatDieStep(step: number): string {
  if (!step) return "0";
  return (step > 0 ? "+" : "−") + Math.abs(step);
}
