/**
 * 遭遇世界（第一阶段地形 + 区域）：同一个 World 是
 * obstacles/difficult/water/chasm/traps 与 zones 的唯一真源。
 *
 * App 仍按原签名使用 Set/数组与函数式 setter；这里把两者桥接到 World 上。
 * 地形尺寸变化时重建 GridMap，并丢弃越界格（不报错）。
 * 涂色（cellColors）、fog、objects 等不是永久物，不在此 World 内。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { makeMap, type GridMap } from "../core/map";
import { createWorld, type World } from "../core/world";
import type { Zone } from "../types";
import { replaceZones, zonesFromWorld } from "./zoneWorld";

type TerrainField = "obstacles" | "difficult" | "water" | "chasm" | "traps";

export type TerrainInput = Set<string> | ((prev: Set<string>) => Set<string>);
export type TerrainSetter = (next: TerrainInput) => void;
export type ZoneInput = Zone[] | ((prev: Zone[]) => Zone[]);
export type ZoneSetter = (next: ZoneInput) => void;

export interface EncounterWorld {
  /** 唯一 World 快照：位置等新迁入的账本从这里读。 */
  world: World;
  /** 以纯函数方式更新同一个 World（返回新 World，不原地改）。 */
  updateWorld: (fn: (world: World) => World) => void;
  obstacles: Set<string>;
  difficult: Set<string>;
  water: Set<string>;
  chasm: Set<string>;
  traps: Set<string>;
  zones: Zone[];
  setObstacles: TerrainSetter;
  setDifficult: TerrainSetter;
  setWater: TerrainSetter;
  setChasm: TerrainSetter;
  setTraps: TerrainSetter;
  setZones: ZoneSetter;
}

function inRange(key: string, cols: number, rows: number): boolean {
  if (/^[TL]/.test(key)) key = key.slice(1);
  if(validEdge(key,cols,rows))return true;
  const [xs, ys] = key.split(",");
  const x = Number(xs);
  const y = Number(ys);
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < cols && y < rows;
}

/** 按新尺寸重建地图，尽量保留仍在界内的格。 */
function resizeMap(prev: GridMap, cols: number, rows: number): GridMap {
  const keep = (set: Set<string>) => {
    const next = new Set<string>();
    for (const k of set) if (inRange(k, cols, rows)) next.add(k);
    return next;
  };
  return {
    width: cols,
    height: rows,
    obstacles: keep(prev.obstacles),
    sightBlocking: keep(prev.sightBlocking),
    transparent: keep(prev.transparent),
    difficult: keep(prev.difficult),
    water: keep(prev.water),
    chasm: keep(prev.chasm),
    traps: keep(prev.traps),
  };
}

export function useEncounterWorld(cols: number, rows: number): EncounterWorld {
  const [world, setWorld] = useState<World>(() => createWorld(makeMap(cols, rows)));

  // 尺寸变化 → 重建 GridMap（保留界内地形）
  useEffect(() => {
    if (cols <= 0 || rows <= 0) return;
    setWorld((prev) => {
      if (prev.map.width === cols && prev.map.height === rows) return prev;
      return { ...prev, map: resizeMap(prev.map, cols, rows), version: prev.version + 1 };
    });
  }, [cols, rows]);

  // 通用 World 更新入口：位置等桥接模块用它写同一个世界。
  const updateWorld = useCallback((fn: (world: World) => World) => {
    setWorld((prev) => fn(prev));
  }, []);

  // 兼容 setter：接受 Set 或 updater，写回 world.map[field]，不改原 world。
  const update = useCallback((field: TerrainField, next: TerrainInput) => {
    setWorld((prev) => {
      const current = prev.map[field];
      const resolved = typeof next === "function" ? next(current) : next;
      if (resolved === current) return prev;
      const map: GridMap = { ...prev.map };
      map[field] = new Set(resolved);
      if (field === "obstacles") for (const key of map.obstacles) {
        if (key.startsWith("T") && !map.obstacles.has(key.slice(1))) map.obstacles.delete(key);
      }
      return { ...prev, map, version: prev.version + 1 };
    });
  }, []);

  const setObstacles = useCallback((next: TerrainInput) => update("obstacles", next), [update]);
  const setDifficult = useCallback((next: TerrainInput) => update("difficult", next), [update]);
  const setWater = useCallback((next: TerrainInput) => update("water", next), [update]);
  const setChasm = useCallback((next: TerrainInput) => update("chasm", next), [update]);
  const setTraps = useCallback((next: TerrainInput) => update("traps", next), [update]);

  // 兼容 setZones：接受 Zone[] 或 updater，区域永久物整体替换，不改原 world。
  const setZones = useCallback((next: ZoneInput) => {
    setWorld((prev) => {
      const current = zonesFromWorld(prev);
      const resolved = typeof next === "function" ? next(current) : next;
      if (resolved === current) return prev;
      return replaceZones(prev, resolved);
    });
  }, []);

  // 地形 Set 按各自 map 字段缓存：区域/永久物变化时 world 变但 map 字段引用不变 → 投影身份稳定。
  const obstacles = useMemo(() => new Set(world.map.obstacles), [world.map.obstacles]);
  const difficult = useMemo(() => new Set(world.map.difficult), [world.map.difficult]);
  const water = useMemo(() => new Set(world.map.water), [world.map.water]);
  const chasm = useMemo(() => new Set(world.map.chasm), [world.map.chasm]);
  const traps = useMemo(() => new Set(world.map.traps), [world.map.traps]);
  const zones = useMemo(() => zonesFromWorld(world), [world]);

  return useMemo(
    () => ({
      world,
      updateWorld,
      obstacles,
      difficult,
      water,
      chasm,
      traps,
      zones,
      setObstacles,
      setDifficult,
      setWater,
      setChasm,
      setTraps,
      setZones,
    }),
    [world, updateWorld, obstacles, difficult, water, chasm, traps, zones, setObstacles, setDifficult, setWater, setChasm, setTraps, setZones],
  );
}
import {validEdge} from "../battle/edgeWall";
