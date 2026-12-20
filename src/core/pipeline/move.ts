import { cellKey, type Point } from "../map";

/**
 * 移动（P3a）：把“从哪走到哪”拆成逐格路径，逐格判断能不能站。
 *
 * 主动移动与被迫移动分开：
 * - 主动移动（步行/快步/爬行）：花速度，困难地形对步行加价，快步无视困难地形。
 * - 被迫移动（拉近/推离/滑动）：不花速度、无视困难地形、也不触发借机动作。
 * - 传送：直接落点，不经过路径。
 *
 * 本步只回答“最终停在哪、经过哪些格、花了多少速度”，
 * 借机触发交给 oa.ts，进入区域/灵气交给 enter.ts。
 */

export type MovementKind =
  | "walk"
  | "shift"
  | "crawl"
  | "stand-up"
  | "forced-pull"
  | "forced-push"
  | "forced-slide"
  | "teleport";

export interface MoveContext {
  /** 地图边界判定；没有地图时不限制。 */
  inBounds?: (p: Point) => boolean;
  /** 阻挡移动的格（障碍地形、墙）。 */
  blockers: ReadonlySet<string>;
  /** 困难地形格。 */
  difficult: ReadonlySet<string>;
  /** 其他生物/障碍占据的格（调用方已按对方体型 size×size 展开）。 */
  occupied: ReadonlySet<string>;
  /** 移动者自身体型（占地 size×size）；未传时按 1×1 处理。 */
  moverSize?: number;
}

export type MoveStopReason = "blocked" | "occupied" | "out-of-bounds" | "speed";

export interface MoveOutcome {
  /** 最终位置（被挡住时停在最后一格）。 */
  position: Point;
  /** 实际走过的格（不含起点）。 */
  steps: Point[];
  /** 主动移动花掉的速度；被迫移动/传送恒为 0。 */
  cost: number;
  stopped: boolean;
  reason?: MoveStopReason;
}

const none: MoveOutcome = { position: { x: 0, y: 0 }, steps: [], cost: 0, stopped: false };

function passability(p: Point, ctx: MoveContext): MoveStopReason | null {
  if (ctx.inBounds && !ctx.inBounds(p)) return "out-of-bounds";
  const size = ctx.moverSize ?? 1;
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const key = cellKey(p.x + dx, p.y + dy);
      if (ctx.blockers.has(key)) return "blocked";
      if (ctx.occupied.has(key)) return "occupied";
    }
  }
  return null;
}

/** 被迫移动：逐格停；无视困难地形与速度，不触发借机动作。 */
export function forcedSteps(start: Point, path: readonly Point[], ctx: MoveContext): MoveOutcome {
  if (path.length === 0) return { ...none, position: { ...start } };
  let position: Point = { ...start };
  const steps: Point[] = [];
  let reason: MoveStopReason | undefined;
  for (const p of path) {
    const bad = passability(p, ctx);
    if (bad) {
      reason = bad;
      break;
    }
    position = { ...p };
    steps.push(position);
  }
  return { position, steps, cost: 0, stopped: reason !== undefined, reason };
}

/** 主动移动：步行受困难地形影响，快步无视困难地形，爬行每格 2。 */
export function voluntarySteps(
  start: Point,
  path: readonly Point[],
  mode: MovementKind,
  ctx: MoveContext,
  maxCost = Number.POSITIVE_INFINITY,
): MoveOutcome {
  if (mode === "stand-up" || path.length === 0) {
    return { ...none, position: { ...start } };
  }

  if (mode === "teleport") {
    const dest = path[path.length - 1];
    const bad = passability(dest, ctx);
    if (bad) return { position: { ...start }, steps: [], cost: 0, stopped: true, reason: bad };
    return { position: { ...dest }, steps: [{ ...dest }], cost: 0, stopped: false };
  }

  let position: Point = { ...start };
  const steps: Point[] = [];
  let cost = 0;
  let reason: MoveStopReason | undefined;

  for (const p of path) {
    const bad = passability(p, ctx);
    if (bad) {
      reason = bad;
      break;
    }
    let stepCost = 1;
    if (mode === "walk") stepCost = ctx.difficult.has(cellKey(p.x, p.y)) ? 2 : 1;
    else if (mode === "crawl") stepCost = 2;
    else if (mode === "shift") stepCost = 1; // 快步无视困难地形
    if (cost + stepCost > maxCost) {
      reason = "speed";
      break;
    }
    cost += stepCost;
    position = { ...p };
    steps.push(position);
  }

  return { position, steps, cost, stopped: reason !== undefined, reason };
}
