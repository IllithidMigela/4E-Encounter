import type { Combatant } from "../types";
import type { GridMap, Point } from "./map";
import type { CharacterData, Permanent } from "./permanent";
import { auraCoverage, characterFootprint, fixedCellsOf } from "./permanent";
import { permanentCellsKey } from "./permanent";
import { TIME_ZERO, compareTime, type TimePoint } from "./time";

/** 战斗阶段（与界面一致：开始 → 动作 → 结束）。 */
export type WorldPhase = "start" | "action" | "end";

/** 回合指针：先攻顺序 / 当前行动者下标 / 轮次 / 阶段。 */
export interface WorldTurn {
  order: string[];
  index: number;
  round: number;
  phase: WorldPhase;
}

/** 单个角色本回合的动作预算（标准/移动/次要/借机/即时是否还可用；自由攻击额度）。 */
export interface WorldActionBudget {
  standard: boolean;
  move: boolean;
  minor: boolean;
  /** 借机动作（每次自己回合开始恢复） */
  opportunity?: boolean;
  /** 即时动作（中断/反应共用，每次自己回合开始恢复） */
  immediate?: boolean;
  /** 本回合「以自由动作使用攻击威能」的额度 */
  freeAttack?: boolean;
}

/** 单个角色的行动经济：动作预算 / 行动点余额 / 本回合是否已用过行动点。 */
export interface WorldEconomy {
  actionBudget?: WorldActionBudget;
  actionPoints?: number;
  apUsedThisRound?: boolean;
}

/**
 * 世界（执行方案 4.2）：唯一真源。地图、全部永久物、时间、回合指针、行动经济、版本号。
 * 骰子 / 节点 / 待决点 / 分支在后续阶段加入字段，不破坏现有结构。
 *
 * 写入口：P2 起统一走意图；P1 骨架先提供直接的增删移函数，每个写操作都 bump version。
 */
export interface World {
  map: GridMap;
  permanents: Map<string, Permanent>;
  time: TimePoint;
  /** 回合指针（第 4 阶段迁入）：先攻顺序、当前下标、轮次、阶段。 */
  turn: WorldTurn;
  /** 行动经济（第 4 阶段迁入）：cid → 动作预算/行动点。 */
  economy: Map<string, WorldEconomy>;
  /** 参战者完整运行时状态（第 5 阶段迁入）：HP/状态/效果/攻击/队伍等。 */
  combatants: Combatant[];
  version: number;
}

export function createWorld(map: GridMap): World {
  return {
    map,
    permanents: new Map(),
    time: { ...TIME_ZERO },
    turn: { order: [], index: 0, round: 1, phase: "start" },
    economy: new Map(),
    combatants: [],
    version: 0,
  };
}

export function getPermanent(world: World, id: string): Permanent | undefined {
  return world.permanents.get(id);
}

export function addPermanent(world: World, perm: Permanent): World {
  world.permanents.set(perm.id, perm);
  world.version++;
  return world;
}

export function removePermanent(world: World, id: string): World {
  world.permanents.delete(id);
  world.version++;
  return world;
}

/** 解析某个永久物当前实际覆盖的格子（灵气会实时跟随持有者）。 */
export function coveredCellsOf(world: World, perm: Permanent): Point[] {
  if (perm.cells.kind === "cells") return [...perm.cells.cells];
  const followed = world.permanents.get(perm.cells.followsId);
  if (!followed) return [];
  const center = fixedCellsOf(followed)[0];
  if (!center) return [];
  return auraCoverage(center, perm.cells.radius, world.map);
}

/** 占据某格的全部永久物（含灵气覆盖到此格）。 */
export function permanentsAt(world: World, cell: Point): Permanent[] {
  const key = permanentCellsKey(cell);
  const out: Permanent[] = [];
  for (const perm of world.permanents.values()) {
    if (coveredCellsOf(world, perm).some((p) => permanentCellsKey(p) === key)) {
      out.push(perm);
    }
  }
  return out;
}

/** 移动角色永久物到新锚点格；保留体型占地（大型生物仍是 size×size）。 */
export function moveCharacter(world: World, id: string, to: Point): World {
  const perm = world.permanents.get(id);
  if (!perm || perm.kind !== "character") return world;
  const oldCount = perm.cells.kind === "cells" ? perm.cells.cells.length : 0;
  const dataSize = (perm.data as CharacterData | undefined)?.size;
  const size = typeof dataSize === "number" ? dataSize : Math.max(1, Math.round(Math.sqrt(oldCount || 1)));
  perm.cells = { kind: "cells", cells: characterFootprint(to, size) };
  world.version++;
  return world;
}

/** 推进时间到 now；到期的永久物（灵气/区域等）会被移除。返回被移除的 id。 */
export function advanceTime(world: World, now: TimePoint): string[] {
  if (compareTime(now, world.time) < 0) {
    throw new Error("时间不能倒流");
  }
  world.time = { ...now };
  const expired: string[] = [];
  for (const perm of world.permanents.values()) {
    if (perm.expiry.kind === "permanent") continue;
    // 用纯函数判定（避免 import 循环）：time 类到点即移除；anyOf 中任一 time 条件到点也移除。
    const timedOut =
      perm.expiry.kind === "time"
        ? compareTime(now, perm.expiry.at) >= 0
        : perm.expiry.kind === "anyOf"
          ? perm.expiry.conditions.some((c) => c.kind === "time" && compareTime(now, c.at) >= 0)
          : false;
    if (timedOut) expired.push(perm.id);
  }
  for (const id of expired) world.permanents.delete(id);
  world.version++;
  return expired;
}

export function bumpVersion(world: World): World {
  world.version++;
  return world;
}
