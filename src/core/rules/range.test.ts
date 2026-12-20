import { describe, it, expect } from "vitest";
import { parseRange, tokenDistance, centerOf, rangeStatus } from "./range";
import { makeMap, cellKey } from "../map";

describe("range — parseRange", () => {
  it("近战 / 远程 / 射程", () => {
    expect(parseRange("近战 1")).toEqual({ type: "melee", dist: 1 });
    expect(parseRange("远程 10")).toEqual({ type: "ranged", dist: 10 });
    expect(parseRange("射程 10")).toEqual({ type: "ranged", dist: 10 });
  });
  it("近程爆发 / 冲击", () => {
    expect(parseRange("近程爆发 5")).toEqual({ type: "close", dist: 5 });
    expect(parseRange("近程冲击 3")).toEqual({ type: "close", dist: 3, areaSize: 3, areaKind: "blast" });
  });
  it("区域爆发 / 范围 / 纯区域", () => {
    expect(parseRange("区域 10 内爆发 5")).toEqual({ type: "area", dist: 10, areaSize: 5, areaKind: "burst" });
    expect(parseRange("范围 3")).toEqual({ type: "area", dist: 3, areaSize: 3, areaKind: "burst" });
    expect(parseRange("区域 2")).toEqual({ type: "area", dist: 2, areaSize: 2, areaKind: "burst" });
  });
  it("无法解析 → none", () => {
    expect(parseRange("个人")).toEqual({ type: "none", dist: 0 });
  });
});

describe("range — 距离与中心", () => {
  it("centerOf 大型棋子取中心", () => {
    expect(centerOf({ x: 0, y: 0 }, 2)).toEqual({ x: 0.5, y: 0.5 });
    expect(centerOf({ x: 3, y: 3 }, 1)).toEqual({ x: 3, y: 3 });
  });
  it("tokenDistance 大型取最近占用格", () => {
    // 2x2 占 (0,0)(1,0)(0,1)(1,1)，目标 (3,0)：最近格 (1,0) 距离 2
    expect(tokenDistance({ x: 0, y: 0 }, 2, { x: 3, y: 0 }, 1)).toBe(2);
  });
});

describe("range — rangeStatus", () => {
  it("射程内 ok，射程外不 ok", () => {
    const map = makeMap(10, 10);
    expect(rangeStatus("远程 5", { x: 0, y: 0 }, { x: 2, y: 0 }, map)?.ok).toBe(true);
    expect(rangeStatus("近战 1", { x: 0, y: 0 }, { x: 2, y: 0 }, map)?.ok).toBe(false);
  });
  it("中间有墙 → 效果线被挡（losBlocked）", () => {
    const map = makeMap(10, 10);
    map.obstacles.add(cellKey(1, 0));
    const r = rangeStatus("远程 5", { x: 0, y: 0 }, { x: 2, y: 0 }, map);
    expect(r?.losBlocked).toBe(true);
  });
  it("无法解析或未放置 → null", () => {
    const map = makeMap(5, 5);
    expect(rangeStatus("个人", { x: 0, y: 0 }, { x: 1, y: 1 }, map)).toBeNull();
    expect(rangeStatus("远程 5", null, { x: 1, y: 1 }, map)).toBeNull();
  });
});
