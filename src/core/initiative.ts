/**
 * 先攻顺序（万律书 ch6/先攻顺序）。
 * 由高到低排序；平局时先攻调整值高的先行动；仍相同则用 id 做稳定兜底
 * （万律书：掷骰或抛硬币决定——样本里用确定性次序便于断言）。
 */
export interface InitiativeEntry {
  id: string;
  initiative: number;
  modifier?: number;
}

export function initiativeOrder(entries: readonly InitiativeEntry[]): string[] {
  return [...entries]
    .sort(
      (a, b) =>
        b.initiative - a.initiative ||
        (b.modifier ?? 0) - (a.modifier ?? 0) ||
        a.id.localeCompare(b.id),
    )
    .map((e) => e.id);
}
