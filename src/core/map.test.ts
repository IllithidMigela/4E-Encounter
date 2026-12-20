import { describe, it, expect } from "vitest";
import { makeMap, hasLineOfEffect, hasLineOfSight, gridDistance, cellKey, type Point } from "./map";

const at = (x: number, y: number): Point => ({ x, y });

describe("map — 效果线与视线", () => {
  it("无障碍时 LoE 与 LoS 都通", () => {
    const m = makeMap(10, 10);
    expect(hasLineOfEffect(m, at(0, 0), at(5, 0))).toBe(true);
    expect(hasLineOfSight(m, at(0, 0), at(5, 0))).toBe(true);
  });

  it("墙阻挡效果线与视线（火球也打不过墙）", () => {
    const m = makeMap(10, 10);
    m.obstacles.add(cellKey(2, 0));
    expect(hasLineOfEffect(m, at(0, 0), at(5, 0))).toBe(false);
    expect(hasLineOfSight(m, at(0, 0), at(5, 0))).toBe(false);
  });

  it("雾挡视线但不挡效果线（黑暗房间里仍能被火球命中）", () => {
    const m = makeMap(10, 10);
    m.sightBlocking.add(cellKey(2, 0));
    m.sightBlocking.add(cellKey(3, 0));
    expect(hasLineOfEffect(m, at(0, 0), at(5, 0))).toBe(true);
    expect(hasLineOfSight(m, at(0, 0), at(5, 0))).toBe(false);
  });

  it("透明墙挡效果线但不挡视线（看得见却打不到）", () => {
    const m = makeMap(10, 10);
    m.transparent.add(cellKey(2, 0));
    expect(hasLineOfEffect(m, at(0, 0), at(5, 0))).toBe(false);
    expect(hasLineOfSight(m, at(0, 0), at(5, 0))).toBe(true);
  });

  it("对角直线被中间障碍格挡住", () => {
    const m = makeMap(10, 10);
    m.obstacles.add(cellKey(2, 2));
    expect(hasLineOfEffect(m, at(0, 0), at(4, 4))).toBe(false);
  });

  it("gridDistance 用切比雪夫距离", () => {
    expect(gridDistance(at(0, 0), at(3, 4))).toBe(4);
    expect(gridDistance(at(2, 2), at(2, 2))).toBe(0);
  });
});
