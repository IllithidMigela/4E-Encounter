/**
 * 持续伤害解析（万律书 ch6/持续伤害）。
 *
 * 样本里用中文状态字符串记录持续伤害，例如：
 * - “持续火焰伤害 5”
 * - “持续闪电伤害 5”
 * - “持续伤害 5（无类型）”
 *
 * 结算规则（od-04 / od-05）：
 * - 不同类型各自结算，伤害相加；
 * - 同类型只取最高值，不叠加。
 *
 * 这里只做“从字符串到结构化数据”的解析与归并，不碰生命值。
 */

import type { DamageType } from "./damage";

export interface OngoingEntry {
  type: DamageType;
  amount: number;
}

const TYPE_WORDS: ReadonlyArray<readonly [string, DamageType]> = [
  ["火焰", "fire"],
  ["闪电", "lightning"],
  ["寒冷", "cold"],
  ["寒冰", "cold"],
  ["雷鸣", "thunder"],
  ["强酸", "acid"],
  ["酸", "acid"],
  ["毒素", "poison"],
  ["毒性", "poison"],
  ["黯蚀", "necrotic"],
  ["死灵", "necrotic"],
  ["光耀", "radiant"],
  ["心灵", "psychic"],
  ["力场", "force"],
];

/** 把“火焰 / 无类型 / 空”等中文标签换成伤害类型；未知按无类型处理。 */
export function ongoingTypeFromLabel(label: string): DamageType {
  const text = label.trim();
  if (!text || text.includes("无类型")) return "untyped";
  for (const [word, type] of TYPE_WORDS) {
    if (text.includes(word)) return type;
  }
  return "untyped";
}

/** 从状态字符串里解析出持续伤害条目；不是持续伤害的状态会被忽略。 */
export function parseOngoing(conditions: readonly string[]): OngoingEntry[] {
  const out: OngoingEntry[] = [];
  for (const raw of conditions) {
    const m = /^持续(.*?)伤害\s*(\d+)/.exec(raw.trim());
    if (!m) continue;
    const amount = parseInt(m[2], 10);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    out.push({ type: ongoingTypeFromLabel(m[1]), amount });
  }
  return out;
}

/** 同类型只取最高，不同类型分别保留（od-04 / od-05）。 */
export function ongoingByType(entries: readonly OngoingEntry[]): OngoingEntry[] {
  const best = new Map<DamageType, number>();
  for (const entry of entries) {
    best.set(entry.type, Math.max(best.get(entry.type) ?? 0, entry.amount));
  }
  return [...best].map(([type, amount]) => ({ type, amount }));
}
