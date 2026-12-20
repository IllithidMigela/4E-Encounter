import { describe, it, expect } from "vitest";
import { addPermanent, createWorld, getPermanent } from "../core/world";
import { makeMap } from "../core/map";
import { makeWall } from "../core/permanent";
import {
  characterPermanentId,
  clearCharacterPositions,
  positionsFromWorld,
  replaceCharacterPositions,
  setCharacterPosition,
} from "./characterWorld";

describe("characterWorld — 角色位置往返", () => {
  it("放置角色后从世界读回位置，永久物元数据正确", () => {
    const world = createWorld(makeMap(6, 6));

    const next = setCharacterPosition(world, "c1", { x: 2, y: 3 });

    expect(world.permanents.size).toBe(0); // 不修改入参
    expect(positionsFromWorld(next)).toEqual(new Map([["c1", { x: 2, y: 3 }]]));
    const perm = getPermanent(next, characterPermanentId("c1"));
    expect(perm?.kind).toBe("character");
    expect(perm?.expiry.kind).toBe("permanent");
    expect(perm?.cells).toEqual({ kind: "cells", cells: [{ x: 2, y: 3 }] });
  });

  it("移动角色只改位置，不改变入参 World 的旧位置", () => {
    const world = createWorld(makeMap(6, 6));
    const atStart = setCharacterPosition(world, "c1", { x: 1, y: 1 });

    const moved = setCharacterPosition(atStart, "c1", { x: 4, y: 5 });

    expect(positionsFromWorld(atStart).get("c1")).toEqual({ x: 1, y: 1 });
    expect(positionsFromWorld(moved).get("c1")).toEqual({ x: 4, y: 5 });
  });

  it("位置未变时不产生新 World、不增加版本", () => {
    const world = createWorld(makeMap(6, 6));
    const placed = setCharacterPosition(world, "c1", { x: 2, y: 2 });
    const v = placed.version;

    const same = setCharacterPosition(placed, "c1", { x: 2, y: 2 });

    expect(same).toBe(placed);
    expect(same.version).toBe(v);
  });

  it("按体型记录 size×size 占地格，位置仍取锚点格", () => {
    const world = createWorld(makeMap(6, 6));

    const next = setCharacterPosition(world, "ogre", { x: 2, y: 2 }, 2);

    const perm = getPermanent(next, characterPermanentId("ogre"));
    expect(perm?.cells).toEqual({
      kind: "cells",
      cells: [
        { x: 2, y: 2 },
        { x: 3, y: 2 },
        { x: 2, y: 3 },
        { x: 3, y: 3 },
      ],
    });
    expect(positionsFromWorld(next).get("ogre")).toEqual({ x: 2, y: 2 });
  });

  it("只改体型不改锚点时也会重建占地格", () => {
    const world = createWorld(makeMap(6, 6));
    const small = setCharacterPosition(world, "ogre", { x: 2, y: 2 }, 1);

    const big = setCharacterPosition(small, "ogre", { x: 2, y: 2 }, 2);

    const perm = getPermanent(big, characterPermanentId("ogre"));
    expect(perm?.cells.kind === "cells" ? perm.cells.cells.length : 0).toBe(4);
  });

  it("pos=null 移除角色永久物", () => {
    const world = createWorld(makeMap(6, 6));
    const placed = setCharacterPosition(world, "c1", { x: 2, y: 2 });

    const cleared = setCharacterPosition(placed, "c1", null);

    expect(getPermanent(cleared, characterPermanentId("c1"))).toBeUndefined();
    expect(positionsFromWorld(cleared).has("c1")).toBe(false);
  });

  it("清空只删应用层角色，保留墙与内核永久物", () => {
    const world = createWorld(makeMap(6, 6));
    addPermanent(world, makeWall("wall-1", [{ x: 0, y: 0 }]));
    addPermanent(world, { ...makeWall("kernel-char", [{ x: 5, y: 5 }]), kind: "character" }); // 无 app 前缀

    const withChars = setCharacterPosition(setCharacterPosition(world, "c1", { x: 1, y: 1 }), "c2", { x: 2, y: 2 });
    const cleared = clearCharacterPositions(withChars);

    expect(positionsFromWorld(cleared).size).toBe(0);
    expect(getPermanent(cleared, "wall-1")).toBeDefined();
    expect(getPermanent(cleared, "kernel-char")).toBeDefined();
  });

  it("整体替换时清掉旧角色并忽略 null 位置，保留其它永久物", () => {
    const world = createWorld(makeMap(6, 6));
    addPermanent(world, makeWall("wall-1", [{ x: 0, y: 0 }]));
    const old = replaceCharacterPositions(world, [
      ["c1", { x: 1, y: 1 }],
      ["c2", { x: 2, y: 2 }],
    ]);

    const next = replaceCharacterPositions(old, [
      ["c2", { x: 4, y: 4 }],
      ["c3", null],
    ]);

    expect(positionsFromWorld(next)).toEqual(new Map([["c2", { x: 4, y: 4 }]]));
    expect(getPermanent(next, characterPermanentId("c1"))).toBeUndefined();
    expect(getPermanent(next, "wall-1")).toBeDefined();
  });
});
