import type { Expiry } from "./expiry";
import { expiredByTime } from "./expiry";
import type { TimePoint } from "./time";

/**
 * 一个“正在生效”的效果实例：挂在永久物上的状态、临时生命、持续伤害等。
 * 静态资料（威能原文）不复制进来，只存运行时数据与消失条件。
 */
export type EffectKind = "condition" | "tempHp" | "ongoing" | "defense" | "attack" | "other";

export interface ActiveEffect {
  /** 实例 id，便于精确移除。 */
  id: string;
  /** 显示名，如“虚弱（直到你下回合结束）”。 */
  name: string;
  kind: EffectKind;
  /** condition 类：状态关键词（如 "weakened"、"dying"）。 */
  condition?: string;
  /** tempHp / ongoing 的数值。 */
  amount?: number;
  /** ongoing 伤害类型数组。 */
  types?: string[];
  expiry: Expiry;
  /** 来源永久物 id 或资料引用（仅展示/追溯用）。 */
  sourceRef?: string;
  /** 该种类特有的运行时字段。 */
  data?: Record<string, unknown>;
}

export function hasCondition(effects: ReadonlyArray<ActiveEffect>, condition: string): boolean {
  return effects.some((e) => e.kind === "condition" && e.condition === condition);
}

/** 列出在 now 时点因时间到期而应清理的效果（不修改原数组）。 */
export function expiredEffects(effects: ReadonlyArray<ActiveEffect>, now: TimePoint): ActiveEffect[] {
  return effects.filter((e) => expiredByTime(e.expiry, now));
}

/** 返回移除到期效果后的新数组。 */
export function pruneExpired(effects: ReadonlyArray<ActiveEffect>, now: TimePoint): ActiveEffect[] {
  return effects.filter((e) => !expiredByTime(e.expiry, now));
}
