import { describe, it, expect } from "vitest";
import { createWorld, addPermanent, getPermanent } from "../core/world";
import { makeMap } from "../core/map";
import { makeWall } from "../core/permanent";
import { replaceZones, zonesFromWorld } from "./zoneWorld";
import type { Zone } from "../types";

const makeTestZone = (id: string, name: string, cells: string[]): Zone => ({
  id,
  kind: "zone",
  cells,
  source: { name, powerKey: `pw-${id}` },
  effect: { kind: "manual", raw: `${name} 效果` },
  trigger: "enter",
  ownerCid: "pc-1",
  createdRound: 1,
  createdTurnIndex: 0,
  duration: "untilOwnerTurnEnd",
});

describe("zoneWorld — 区域永久物往返", () => {
  it("两个区域往返后字段与顺序一致，且不修改入参 World", () => {
    const world = createWorld(makeMap(6, 6));
    const a = makeTestZone("a", "火焰区域", ["1,1", "1,2"]);
    const b = makeTestZone("b", "冰霜区域", ["3,3"]);

    const next = replaceZones(world, [a, b]);

    expect(world.permanents.size).toBe(0);
    expect(next.permanents.size).toBe(2);
    expect(zonesFromWorld(next)).toEqual([a, b]);
    // 永久物元数据：固定 id 前缀、名称、不自动过期
    const perm = getPermanent(next, "app:zone:a");
    expect(perm?.kind).toBe("zone");
    expect(perm?.name).toBe("火焰区域");
    expect(perm?.expiry.kind).toBe("permanent");
    expect(perm?.cells).toEqual({ kind: "cells", cells: [{ x: 1, y: 1 }, { x: 1, y: 2 }] });
  });

  it("再次替换成一个区域时清掉旧区域，保留非区域永久物与内核区域", () => {
    const world = createWorld(makeMap(6, 6));
    addPermanent(world, makeWall("wall-1", [{ x: 0, y: 0 }]));
    addPermanent(world, { ...makeWall("kernel-zone", [{ x: 5, y: 5 }]), kind: "zone" }); // 无 data.zone 的内核区域

    const a = makeTestZone("a", "火焰区域", ["1,1"]);
    const b = makeTestZone("b", "冰霜区域", ["2,2"]);
    const withTwo = replaceZones(world, [a, b]);

    const c = makeTestZone("c", "雷霆区域", ["4,4"]);
    const withOne = replaceZones(withTwo, [c]);

    expect(zonesFromWorld(withOne)).toEqual([c]);
    expect(getPermanent(withOne, "app:zone:a")).toBeUndefined();
    expect(getPermanent(withOne, "app:zone:b")).toBeUndefined();
    expect(getPermanent(withOne, "wall-1")).toBeDefined();
    expect(getPermanent(withOne, "kernel-zone")).toBeDefined();
  });

  it("空数组清空全部应用层区域", () => {
    const world = createWorld(makeMap(6, 6));
    const withZones = replaceZones(world, [makeTestZone("a", "火焰区域", ["1,1"])]);

    const cleared = replaceZones(withZones, []);

    expect(zonesFromWorld(cleared)).toEqual([]);
    expect(cleared.permanents.size).toBe(0);
  });

  it("每次替换都会让 version 增加", () => {
    const world = createWorld(makeMap(6, 6));
    const v0 = world.version;
    const once = replaceZones(world, [makeTestZone("a", "火焰区域", ["1,1"])]);
    expect(once.version).toBe(v0 + 1);
    const twice = replaceZones(once, []);
    expect(twice.version).toBe(once.version + 1);
  });
});
