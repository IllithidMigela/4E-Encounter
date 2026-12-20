import type { GridMap, Point } from "../map";
import { gridDistance, hasLineOfEffect } from "../map";

/**
 * 射程判定（P1 从 engine.ts 移植，语义保持）。
 * 用 map.hasLineOfEffect 做效果线检查（障碍挡效果线；雾不挡）。
 */

export interface RangeInfo {
  type: "melee" | "ranged" | "close" | "area" | "none";
  dist: number;
  areaSize?: number;
  areaKind?: "burst" | "blast";
}

export interface RangeStatus {
  ok: boolean;
  dist: number;
  rangeDist: number;
  label: string;
  losBlocked?: boolean;
}

/** 解析射程描述 → 结构化信息（兼容「远程 10」「射程 10」「区域 10 内爆发 5」等写法）。 */
export function parseRange(range: string): RangeInfo {
  const r = range ?? "";
  let m: RegExpMatchArray | null;
  m = r.match(/近战\s*(\d+)/);
  if (m) return { type: "melee", dist: parseInt(m[1], 10) };
  m = r.match(/远程\s*(\d+)/);
  if (m) return { type: "ranged", dist: parseInt(m[1], 10) };
  m = r.match(/射程\s*(\d+)/);
  if (m) return { type: "ranged", dist: parseInt(m[1], 10) };
  m = r.match(/近程爆发\s*(\d+)/);
  if (m) return { type: "close", dist: parseInt(m[1], 10) };
  m = r.match(/近程冲击\s*(\d+)|近距喷吐\s*(\d+)/);
  if (m) {
    const d = parseInt(m[1] ?? m[2], 10);
    return { type: "close", dist: d, areaSize: d, areaKind: "blast" };
  }
  m = r.match(/区域\s*(\d+)\s*(?:内)?\s*爆发\s*(\d+)/);
  if (m) return { type: "area", dist: parseInt(m[1], 10), areaSize: parseInt(m[2], 10), areaKind: "burst" };
  m = r.match(/区域\s*(\d+)\s*(?:内)?\s*冲击\s*(\d+)/);
  if (m) return { type: "area", dist: parseInt(m[1], 10), areaSize: parseInt(m[2], 10), areaKind: "blast" };
  m = r.match(/范围\s*(\d+)/);
  if (m) {
    const d = parseInt(m[1], 10);
    return { type: "area", dist: d, areaSize: d, areaKind: "burst" };
  }
  m = r.match(/区域\s*(\d+)/);
  if (m) {
    const d = parseInt(m[1], 10);
    return { type: "area", dist: d, areaSize: d, areaKind: "burst" };
  }
  return { type: "none", dist: 0 };
}

/** 占地中心（效果线起终点用；大型棋子左上角≠中心）。 */
export function centerOf(p: Point, size: number): Point {
  return { x: p.x + (size - 1) / 2, y: p.y + (size - 1) / 2 };
}

/** 两枚棋子（左上角 + 占地 size）之间的最小格距：对大型棋子取最近占用格。 */
export function tokenDistance(a: Point, sizeA: number, b: Point, sizeB: number): number {
  let best = Infinity;
  for (let ay = 0; ay < sizeA; ay++) {
    for (let ax = 0; ax < sizeA; ax++) {
      for (let by = 0; by < sizeB; by++) {
        for (let bx = 0; bx < sizeB; bx++) {
          const d = gridDistance({ x: a.x + ax, y: a.y + ay }, { x: b.x + bx, y: b.y + by });
          if (d < best) best = d;
        }
      }
    }
  }
  return best;
}

/** 双方距离是否在射程内；无法判定返回 null。 */
export function rangeStatus(
  rangeStr: string,
  a: Point | null,
  b: Point | null,
  map: GridMap,
  sizeA = 1,
  sizeB = 1,
): RangeStatus | null {
  if (!a || !b) return null;
  const pr = parseRange(rangeStr);
  if (pr.type === "none") return null;
  const gap = tokenDistance(a, sizeA, b, sizeB);
  // 效果线取双方占地中心（与地图预览一致）。
  const losBlocked = !hasLineOfEffect(map, centerOf(a, sizeA), centerOf(b, sizeB));
  const losNote = losBlocked ? "（效果线被障碍遮挡）" : "";
  const ok = gap <= pr.dist;
  if (pr.type === "melee" || pr.type === "ranged") {
    const kind = pr.type === "melee" ? "近战" : "远程";
    return { ok, dist: gap, rangeDist: pr.dist, label: `${kind}范围 ${pr.dist} 格，双方距离 ${gap} 格${losNote}`, losBlocked };
  }
  return { ok, dist: gap, rangeDist: pr.dist, label: `范围 ${pr.dist} 格，双方距离 ${gap} 格${losNote}`, losBlocked };
}
