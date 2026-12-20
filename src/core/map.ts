import { effectLine } from "../battle/effectLine";
/**
 * P1 新内核：地图与格线算法（纯函数）。
 *
 * 关键区分（万律书 ch3/视线、ch3/效果线）：
 * - 效果线（LoE）：障碍地形（墙等）阻挡。雾、黑暗不阻挡效果线。
 * - 视线（LoS）：障碍地形 + 障目格（雾、黑暗）都阻挡。
 * 所以"看得见"不代表"打得到"（透明墙挡 LoE 不挡 LoS），反之亦然。
 *
 * 布雷森汉姆直线算法从旧 engine.ts 的 losBlocked 移植，端点取整。
 */

export interface Point {
  x: number;
  y: number;
}

/** 地图。格子用 "x,y" 字符串作键。 */
export interface GridMap {
  width: number;
  height: number;
  /** 障碍格：阻挡移动、效果线与视线（石墙、岩石等）。 */
  obstacles: Set<string>;
  /** 障目格：阻挡视线但不阻挡效果线（雾、黑暗等）。 */
  sightBlocking: Set<string>;
  /** 透明墙：阻挡效果线但不阻挡视线（力场墙等）。 */
  transparent: Set<string>;
  /** 困难地形格：移动多花 1 格（不影响 LoE/LoS）。 */
  difficult: Set<string>;
  /** 水域格：无游泳/飞行时移动多花 1 格（与困难地形独立，便于区分渲染与规则）。 */
  water: Set<string>;
  /** 坠落地形（深渊）格：阻挡非飞行移动；不阻挡效果线与视线。 */
  chasm: Set<string>;
  /** 陷阱格：静态地形标记，供物体目标等逻辑使用。 */
  traps: Set<string>;
}

export const cellKey = (x: number, y: number) => `${x},${y}`;

export function inBounds(map: GridMap, p: Point): boolean {
  return p.x >= 0 && p.y >= 0 && p.x < map.width && p.y < map.height;
}

/** 切比雪夫距离（D&D 4E 格距）。 */
export function gridDistance(a: Point, b: Point): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/**
 * a→b 之间（不含起点 a）是否存在命中 blocked 集合的格子。
 * 端点 b 算入（终点格若是障碍，视为被挡）。
 */
function lineHitsBlocked(a: Point, b: Point, blocked: Set<string>): boolean {
  let x0 = Math.round(a.x);
  let y0 = Math.round(a.y);
  const x1 = Math.round(b.x);
  const y1 = Math.round(b.y);
  const ox = x0;
  const oy = y0;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    if ((x0 !== ox || y0 !== oy) && blocked.has(cellKey(x0, y0))) return true;
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
  return false;
}

/** 有效果线：起点到目标之间没有障碍格，也没有透明墙。 */
export function hasLineOfEffect(map: GridMap, a: Point, b: Point, sizeA=1, sizeB=1): boolean {
  return !!effectLine(a,b,new Set([...map.obstacles,...map.transparent]),sizeA,sizeB);
}

/** 有视线：起点到目标之间没有障碍格，也没有障目格。透明墙不挡视线。 */
export function hasLineOfSight(map: GridMap, a: Point, b: Point): boolean {
  const opaque = new Set([...map.obstacles].filter(key => !key.startsWith("FT") && !map.obstacles.has("T"+key)));
  if (!effectLine(a,b,opaque) || lineHitsBlocked(a, b, opaque)) return false;
  if (lineHitsBlocked(a, b, map.sightBlocking)) return false;
  return true;
}

export function makeMap(width: number, height: number): GridMap {
  return {
    width,
    height,
    obstacles: new Set<string>(),
    sightBlocking: new Set<string>(),
    transparent: new Set<string>(),
    difficult: new Set<string>(),
    water: new Set<string>(),
    chasm: new Set<string>(),
    traps: new Set<string>(),
  };
}
