import { cellKey, type Point } from "../map";

/**
 * 进入检测（P3a）：移动路径经过了哪些永久物（区域/灵气/陷阱）的覆盖格。
 * 这里只报告“进去了”，具体效果（伤害、豁免、触发）在 P3c 结算。
 */

export interface Enterable {
  id: string;
  cells?: readonly Point[];
}

export function enteredPermanents(path: readonly Point[], items: readonly Enterable[]): string[] {
  if (path.length === 0 || items.length === 0) return [];
  const touched = new Set(path.map((p) => cellKey(p.x, p.y)));
  return items
    .filter((item) => (item.cells ?? []).some((c) => touched.has(cellKey(c.x, c.y))))
    .map((item) => item.id);
}
