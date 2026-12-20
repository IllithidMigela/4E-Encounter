import { describe, expect, it } from "vitest";
import { forcedSteps, voluntarySteps, type MoveContext } from "./move";
import { enteredPermanents } from "./enter";

const ctx = (over: Partial<MoveContext> = {}): MoveContext => ({
  blockers: new Set<string>(),
  difficult: new Set<string>(),
  occupied: new Set<string>(),
  ...over,
});

const start = { x: 0, y: 0 };

describe("主动移动", () => {
  it("步行逐格前进，遇到障碍停下", () => {
    const c = ctx({ blockers: new Set(["2,0"]) });
    const r = voluntarySteps(start, [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }], "walk", c);
    expect(r.position).toEqual({ x: 1, y: 0 });
    expect(r.stopped).toBe(true);
    expect(r.reason).toBe("blocked");
  });

  it("困难地形让步行多花 1 格", () => {
    const c = ctx({ difficult: new Set(["1,0"]) });
    const r = voluntarySteps(start, [{ x: 1, y: 0 }, { x: 2, y: 0 }], "walk", c);
    expect(r.cost).toBe(3);
  });

  it("快步无视困难地形", () => {
    const c = ctx({ difficult: new Set(["1,0"]) });
    const r = voluntarySteps(start, [{ x: 1, y: 0 }], "shift", c);
    expect(r.cost).toBe(1);
  });

  it("速度用尽后停下", () => {
    const c = ctx();
    const r = voluntarySteps(start, [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }], "walk", c, 2);
    expect(r.position).toEqual({ x: 2, y: 0 });
    expect(r.reason).toBe("speed");
  });

  it("不能进入被其他生物占据的格", () => {
    const c = ctx({ occupied: new Set(["1,0"]) });
    const r = voluntarySteps(start, [{ x: 1, y: 0 }], "walk", c);
    expect(r.position).toEqual(start);
    expect(r.reason).toBe("occupied");
  });

  it("传送直接落到终点，不经过路径", () => {
    const c = ctx({ blockers: new Set(["1,0"]) });
    const r = voluntarySteps(start, [{ x: 1, y: 0 }, { x: 5, y: 5 }], "teleport", c);
    expect(r.position).toEqual({ x: 5, y: 5 });
    expect(r.steps).toEqual([{ x: 5, y: 5 }]);
    expect(r.cost).toBe(0);
  });
});

describe("被迫移动", () => {
  it("无视困难地形", () => {
    const c = ctx({ difficult: new Set(["1,0", "2,0"]) });
    const r = forcedSteps(start, [{ x: 1, y: 0 }, { x: 2, y: 0 }], c);
    expect(r.position).toEqual({ x: 2, y: 0 });
    expect(r.cost).toBe(0);
  });

  it("被墙挡住时停在最后一格", () => {
    const c = ctx({ blockers: new Set(["2,0"]) });
    const r = forcedSteps(start, [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }], c);
    expect(r.position).toEqual({ x: 1, y: 0 });
    expect(r.stopped).toBe(true);
  });
});

describe("进入检测", () => {
  it("报告路径经过的永久物覆盖格", () => {
    const items = [
      { id: "zone-1", cells: [{ x: 1, y: 0 }] },
      { id: "zone-2", cells: [{ x: 9, y: 9 }] },
    ];
    expect(enteredPermanents([{ x: 1, y: 0 }], items)).toEqual(["zone-1"]);
  });
});
