// 旧档 L 为横墙，LV 为竖墙。命中区与墙的显示宽度一致。
export function lowWallAt(x: number, y: number) {
  const dx = Math.abs(x - Math.floor(x) - .5);
  const dy = Math.abs(y - Math.floor(y) - .5);
  if (Math.min(dx, dy) > .13) return null;
  return dx < dy ? "LV" : "L";
}

export function placeLowWall(prev: Set<string>, cell: string, axis: "L" | "LV", apply = false) {
  if (prev.has(cell) && !prev.has("T" + cell)) return prev;
  const next = new Set(prev);
  next.delete("L" + cell);
  next.delete("LV" + cell);
  next.delete("T" + cell);
  next.delete(cell);
  if (apply || !prev.has(axis + cell)) next.add(axis + cell);
  return next;
}
