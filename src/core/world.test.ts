import { describe, it, expect } from "vitest";
import {
  createWorld,
  addPermanent,
  removePermanent,
  getPermanent,
  coveredCellsOf,
  permanentsAt,
  moveCharacter,
  advanceTime,
} from "./world";
import { makeMap } from "./map";
import { makeCharacter, makeWall, makeZone, makeAura } from "./permanent";
import { expireAt, expireAnyOf, expireOnSave } from "./expiry";

const charData = () => ({
  hp: 40, maxHp: 40, bloodied: 20, tempHp: 0, effects: [] as never[],
  defenses: { ac: 18, fort: 16, ref: 15, will: 15 }, speed: 6,
});

describe("world — 增删与版本", () => {
  it("新建世界版本 0、无永久物", () => {
    const w = createWorld(makeMap(5, 5));
    expect(w.version).toBe(0);
    expect(w.permanents.size).toBe(0);
  });
  it("每次写操作版本 +1", () => {
    const w = createWorld(makeMap(5, 5));
    addPermanent(w, makeWall("wall", [{ x: 1, y: 1 }]));
    expect(w.version).toBe(1);
    expect(getPermanent(w, "wall")).toBeDefined();
    removePermanent(w, "wall");
    expect(w.version).toBe(2);
    expect(getPermanent(w, "wall")).toBeUndefined();
  });
});

describe("world — 占格与灵气跟随", () => {
  it("permanentsAt 能找到该格的墙", () => {
    const w = createWorld(makeMap(5, 5));
    addPermanent(w, makeWall("wall", [{ x: 1, y: 1 }]));
    expect(permanentsAt(w, { x: 1, y: 1 }).map((p) => p.id)).toContain("wall");
    expect(permanentsAt(w, { x: 2, y: 2 })).toHaveLength(0);
  });
  it("灵气实时跟随持有者：移动源后覆盖格跟着变", () => {
    const w = createWorld(makeMap(5, 5));
    addPermanent(w, makeCharacter("pc", { x: 2, y: 2 }, charData()));
    addPermanent(w, makeAura("aura", "pc", 1));
    // 源在 (2,2)：(3,2) 在灵气内
    expect(coveredCellsOf(w, getPermanent(w, "aura")!).some((p) => p.x === 3 && p.y === 2)).toBe(true);
    expect(permanentsAt(w, { x: 3, y: 2 }).map((p) => p.id)).toContain("aura");
    // 移到 (0,0)
    moveCharacter(w, "pc", { x: 0, y: 0 });
    expect(permanentsAt(w, { x: 3, y: 2 }).map((p) => p.id)).not.toContain("aura");
    expect(permanentsAt(w, { x: 1, y: 0 }).map((p) => p.id)).toContain("aura");
  });
  it("移动大型角色时保留 size×size 占地", () => {
    const w = createWorld(makeMap(5, 5));
    addPermanent(w, makeCharacter("ogre", { x: 1, y: 1 }, { ...charData(), size: 2 }, "食人魔"));
    moveCharacter(w, "ogre", { x: 0, y: 0 });
    expect(getPermanent(w, "ogre")!.cells).toEqual({
      kind: "cells",
      cells: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 1 },
        { x: 1, y: 1 },
      ],
    });
  });
});

describe("world — 时间推进与到期", () => {
  it("到点的区域被移除，墙保留", () => {
    const w = createWorld(makeMap(5, 5));
    addPermanent(w, makeWall("wall", [{ x: 0, y: 0 }]));
    addPermanent(w, makeZone("zone", [{ x: 1, y: 1 }], expireAt({ round: 2, step: 0 })));
    const removed = advanceTime(w, { round: 2, step: 0 });
    expect(removed).toContain("zone");
    expect(getPermanent(w, "zone")).toBeUndefined();
    expect(getPermanent(w, "wall")).toBeDefined();
    expect(w.time).toEqual({ round: 2, step: 0 });
  });
  it("未到点不删除", () => {
    const w = createWorld(makeMap(5, 5));
    addPermanent(w, makeZone("zone", [{ x: 1, y: 1 }], expireAt({ round: 3, step: 0 })));
    expect(advanceTime(w, { round: 2, step: 0 })).toEqual([]);
    expect(getPermanent(w, "zone")).toBeDefined();
  });
  it("anyOf 中任一 time 条件到点也移除", () => {
    const w = createWorld(makeMap(5, 5));
    addPermanent(
      w,
      makeZone("either", [{ x: 1, y: 1 }], expireAnyOf([expireAt({ round: 2, step: 0 }), expireOnSave("end")])),
    );
    expect(advanceTime(w, { round: 1, step: 5 })).toEqual([]);
    expect(getPermanent(w, "either")).toBeDefined();
    expect(advanceTime(w, { round: 2, step: 0 })).toContain("either");
    expect(getPermanent(w, "either")).toBeUndefined();
  });
  it("时间不能倒流", () => {
    const w = createWorld(makeMap(5, 5));
    advanceTime(w, { round: 2, step: 0 });
    expect(() => advanceTime(w, { round: 1, step: 0 })).toThrow();
  });
});
