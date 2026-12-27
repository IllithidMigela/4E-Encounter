import type { ActiveEffect } from "./state";
import type { Expiry } from "./expiry";
import { neverExpire } from "./expiry";
import type { GridMap, Point } from "./map";
import { cellKey, gridDistance, inBounds } from "./map";

/**
 * 永久物：世界里一切“占格”的东西（执行方案 4.2）。
 * 角色、怪物、魔宠、墙、困难地形、危险地形、区域、灵气、陷阱、物体都是永久物，
 * 都要回答：占哪些格 / 引用哪份资料 / 有什么影响 / 何时消失。
 *
 * 占格用 CellRef 两种形态之一：
 * - cells：固定格集合（墙、区域、角色当前位置）。区域落地时固化覆盖格。
 * - follows：跟随某个永久物 + 半径（灵气实时跟随持有者）。
 */

export type PermanentKind =
  | "character"
  | "wall"
  | "difficultTerrain"
  | "hazardousTerrain"
  | "zone"
  | "aura"
  | "trap"
  | "object";

export type CellRef =
  | { readonly kind: "cells"; readonly cells: readonly Point[] }
  | { readonly kind: "follows"; readonly followsId: string; readonly radius: number };

/** 永久物对世界的影响（触发类影响在 P3 接入，先留扩展位）。 */
export interface Influence {
  blocksEffect?: boolean;
  blocksSight?: boolean;
  difficult?: boolean;
  hazardous?: boolean;
}

/** 角色/怪物的运行时状态（静态资料通过 sourceRef 查，不复制）。 */
export interface CharacterData {
  role?: "pc" | "monster" | "ally" | "npc";
  tier?: string;
  hp: number;
  maxHp: number;
  bloodied: number;
  tempHp: number;
  effects: ActiveEffect[];
  resistances?: Record<string, number>;
  vulnerabilities?: Record<string, number>;
  immunities?: string[];
  defenses: { ac: number; fort: number; ref: number; will: number };
  speed: number;
  surges?: number;
  size?: number;
}

export interface Permanent {
  id: string;
  kind: PermanentKind;
  name?: string;
  cells: CellRef;
  sourceRef?: string;
  influence: Influence;
  expiry: Expiry;
  data?: CharacterData | Record<string, unknown>;
}

const fixedCells = (cells: readonly Point[]): CellRef => ({ kind: "cells", cells });

/**
 * 角色占地格：以锚点（左上格）为起点、size×size 的方形区域。
 * 4E 大型/巨型生物占多格；视角投影、占位判定都读这份格集合。
 */
export function characterFootprint(at: Point, size: number): Point[] {
  const n = Math.max(1, Math.floor(size || 1));
  const out: Point[] = [];
  for (let dy = 0; dy < n; dy++) {
    for (let dx = 0; dx < n; dx++) out.push({ x: at.x + dx, y: at.y + dy });
  }
  return out;
}

export function makeCharacter(id: string, at: Point, data: CharacterData, name?: string): Permanent {
  return { id, kind: "character", name, cells: fixedCells(characterFootprint(at, data.size ?? 1)), influence: {}, expiry: neverExpire(), data };
}
export function makeWall(id: string, cells: readonly Point[]): Permanent {
  return { id, kind: "wall", cells: fixedCells(cells), influence: { blocksEffect: true, blocksSight: true }, expiry: neverExpire() };
}
export function makeDifficultTerrain(id: string, cells: readonly Point[]): Permanent {
  return { id, kind: "difficultTerrain", cells: fixedCells(cells), influence: { difficult: true }, expiry: neverExpire() };
}
export function makeHazardousTerrain(id: string, cells: readonly Point[]): Permanent {
  return { id, kind: "hazardousTerrain", cells: fixedCells(cells), influence: { hazardous: true, difficult: true }, expiry: neverExpire() };
}
export function makeZone(id: string, cells: readonly Point[], expiry: Expiry, influence: Influence = {}): Permanent {
  return { id, kind: "zone", cells: fixedCells(cells), influence, expiry };
}
export function makeAura(id: string, followsId: string, radius: number, influence: Influence = {}): Permanent {
  return { id, kind: "aura", cells: { kind: "follows", followsId, radius }, influence, expiry: neverExpire() };
}
export function makeTrap(id: string, cells: readonly Point[]): Permanent {
  return { id, kind: "trap", cells: fixedCells(cells), influence: { hazardous: true }, expiry: neverExpire() };
}
export function makeObject(id: string, cells: readonly Point[]): Permanent {
  return { id, kind: "object", cells: fixedCells(cells), influence: {}, expiry: neverExpire() };
}

/** 固定占格（cells 形态）的格集合；follows 形态返回空（需世界解析）。 */
export function fixedCellsOf(perm: Permanent): readonly Point[] {
  return perm.cells.kind === "cells" ? perm.cells.cells : [];
}

/**
 * 灵气覆盖格：以 center 为中心、半径内（含中心）的所有地图内格子。
 * 4E 格距用切比雪夫距离；是否包含源格本身：包含（aura 覆盖源所在格）。
 */
export function auraCoverage(center: Point, radius: number, map: GridMap): Point[] {
  const out: Point[] = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const p = { x, y };
      if (gridDistance(p, center) <= radius && inBounds(map, p)) out.push(p);
    }
  }
  return out;
}

export const permanentCellsKey = (p: Point) => cellKey(p.x, p.y);
