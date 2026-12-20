import { describe, it, expect } from "vitest";
import {
  makeCharacter,
  makeWall,
  makeDifficultTerrain,
  makeHazardousTerrain,
  makeZone,
  makeAura,
  makeTrap,
  makeObject,
  fixedCellsOf,
  auraCoverage,
} from "./permanent";
import { expireAt, neverExpire } from "./expiry";
import { makeMap, gridDistance } from "./map";

describe("permanent — 工厂与占格", () => {
  it("墙同时挡效果线与视线", () => {
    const w = makeWall("wall", [{ x: 1, y: 1 }]);
    expect(w.influence.blocksEffect).toBe(true);
    expect(w.influence.blocksSight).toBe(true);
    expect(w.expiry.kind).toBe("permanent");
    expect(fixedCellsOf(w)).toEqual([{ x: 1, y: 1 }]);
  });
  it("困难地形只标 difficult，不挡线", () => {
    const d = makeDifficultTerrain("d", [{ x: 0, y: 0 }]);
    expect(d.influence.difficult).toBe(true);
    expect(d.influence.blocksEffect).toBeUndefined();
  });
  it("危险地形含 difficult + hazardous", () => {
    const h = makeHazardousTerrain("h", [{ x: 0, y: 0 }]);
    expect(h.influence.hazardous).toBe(true);
    expect(h.influence.difficult).toBe(true);
  });
  it("区域占格固定，带消失条件", () => {
    const z = makeZone("z", [{ x: 2, y: 2 }], expireAt({ round: 2, step: 0 }));
    expect(z.kind).toBe("zone");
    expect(fixedCellsOf(z)).toHaveLength(1);
    expect(z.expiry.kind).toBe("time");
  });
  it("灵气是 follows 形态，不存固定格", () => {
    const a = makeAura("aura1", "pc", 1);
    expect(a.cells.kind).toBe("follows");
    expect(a.cells.kind === "follows" && a.cells.radius).toBe(1);
    expect(fixedCellsOf(a)).toEqual([]);
  });
  it("角色占当前格，运行时数据挂在 data", () => {
    const c = makeCharacter("pc", { x: 3, y: 3 }, {
      hp: 40, maxHp: 40, bloodied: 20, tempHp: 0, effects: [],
      defenses: { ac: 18, fort: 16, ref: 15, will: 15 }, speed: 6,
    });
    expect(fixedCellsOf(c)).toEqual([{ x: 3, y: 3 }]);
    expect((c.data as { hp: number }).hp).toBe(40);
  });
  it("陷阱/物体默认永不消失", () => {
    expect(makeTrap("t", [{ x: 0, y: 0 }]).expiry).toEqual(neverExpire());
    expect(makeObject("o", [{ x: 0, y: 0 }]).expiry).toEqual(neverExpire());
  });
});

describe("permanent — 灵气覆盖格", () => {
  const map = makeMap(5, 5);
  it("半径 1 覆盖中心 + 8 邻格（切比雪夫）", () => {
    const cells = auraCoverage({ x: 2, y: 2 }, 1, map);
    expect(cells).toHaveLength(9);
    expect(cells.every((p) => gridDistance(p, { x: 2, y: 2 }) <= 1)).toBe(true);
  });
  it("贴边时不越界", () => {
    const cells = auraCoverage({ x: 0, y: 0 }, 1, map);
    expect(cells).toHaveLength(4); // (0,0)(1,0)(0,1)(1,1)
    expect(cells.every((p) => p.x >= 0 && p.y >= 0)).toBe(true);
  });
  it("半径 0 只含中心", () => {
    expect(auraCoverage({ x: 1, y: 1 }, 0, map)).toEqual([{ x: 1, y: 1 }]);
  });
});
