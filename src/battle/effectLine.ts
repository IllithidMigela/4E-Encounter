import type { Point } from "../engine";

// 以格为单位裁剪线段。闭区间保留擦角和共线接触，格边墙视为宽或高为零的矩形。
export function firstWallHit(a: Point, b: Point, walls: ReadonlySet<string>): Point | null {
  let first = Infinity;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const key of walls) {
    const match = /^([VH]?)(\d+),(\d+)$/.exec(key);
    if (!match) continue;
    const x = Number(match[2]), y = Number(match[3]);
    let enter = 0, exit = 1;
    function clip(start: number, delta: number, low: number, high: number) {
      if (delta === 0) return start >= low && start <= high;
      const t0 = (low - start) / delta, t1 = (high - start) / delta;
      enter = Math.max(enter, Math.min(t0, t1));
      exit = Math.min(exit, Math.max(t0, t1));
      return enter <= exit + 1e-10;
    }
    if (clip(a.x, dx, x, x + (match[1] === "V" ? 0 : 1)) &&
        clip(a.y, dy, y, y + (match[1] === "H" ? 0 : 1))) {
      first = Math.min(first, enter);
    }
  }
  return Number.isFinite(first) ? { x: a.x + first * dx, y: a.y + first * dy } : null;
}
