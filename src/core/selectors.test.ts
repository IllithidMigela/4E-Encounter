import { describe, expect, it } from "vitest";
import { makeMap } from "./map";
import {
  makeAura,
  makeCharacter,
  makeDifficultTerrain,
  makeWall,
  makeZone,
  type CharacterData,
} from "./permanent";
import { neverExpire } from "./expiry";
import { addPermanent, createWorld } from "./world";
import { tokenById, tokensAt, worldViewFromWorld } from "./selectors";

function pcData(overrides: Partial<CharacterData> = {}): CharacterData {
  return {
    role: "pc",
    hp: 18,
    maxHp: 30,
    bloodied: 15,
    tempHp: 5,
    effects: [
      { id: "e1", name: "迟缓", kind: "condition", condition: "slowed", expiry: neverExpire() },
      { id: "e2", name: "持续火焰 5", kind: "ongoing", amount: 5, types: ["fire"], expiry: neverExpire() },
    ],
    defenses: { ac: 17, fort: 14, ref: 15, will: 13 },
    speed: 6,
    surges: 8,
    size: 1,
    ...overrides,
  };
}

function sampleWorld() {
  const world = createWorld(makeMap(6, 6));
  world.map.obstacles.add("5,5");
  world.map.difficult.add("1,1");
  world.map.sightBlocking.add("2,2");
  world.map.transparent.add("3,3");
  world.time = { round: 2, step: 4 };
  addPermanent(world, makeCharacter("pc", { x: 1, y: 2 }, pcData(), "瓦伦"));
  addPermanent(world, makeCharacter("m1", { x: 3, y: 3 }, pcData({ role: "monster", hp: 0, maxHp: 20, bloodied: 10, tempHp: 0 }), "哥布林"));
  addPermanent(world, makeWall("wall", [{ x: 5, y: 5 }]));
  addPermanent(world, makeDifficultTerrain("mud", [{ x: 1, y: 1 }]));
  addPermanent(world, makeZone("zone", [{ x: 2, y: 2 }, { x: 2, y: 3 }], neverExpire()));
  addPermanent(world, makeAura("aura", "pc", 1));
  return world;
}

describe("worldViewFromWorld", () => {
  it("投影时间、版本与地图集合", () => {
    const view = worldViewFromWorld(sampleWorld());
    expect(view.round).toBe(2);
    expect(view.step).toBe(4);
    expect(view.version).toBeGreaterThan(0);
    expect(view.map).toMatchObject({ width: 6, height: 6 });
    expect(view.map.obstacles).toEqual(["5,5"]);
    expect(view.map.difficult).toEqual(["1,1"]);
    expect(view.map.sightBlocking).toEqual(["2,2"]);
    expect(view.map.transparent).toEqual(["3,3"]);
  });

  it("角色投影出血量、状态与位置", () => {
    const view = worldViewFromWorld(sampleWorld());
    const pc = tokenById(view, "pc")!;
    expect(pc).toMatchObject({
      name: "瓦伦",
      role: "pc",
      hp: 18,
      maxHp: 30,
      tempHp: 5,
      bloodied: false,
      dead: false,
      conditions: ["slowed"],
      cell: { x: 1, y: 2 },
    });
    // 持续伤害不是状态，不进 conditions
    expect(pc.conditions).not.toContain("ongoing");
  });

  it("怪物 hp≤0 视为死亡；PC 要跌到负重伤值才算死亡", () => {
    const view = worldViewFromWorld(sampleWorld());
    expect(tokenById(view, "m1")!.dead).toBe(true);
    expect(tokenById(view, "pc")!.dead).toBe(false);

    const world = sampleWorld();
    const pc = world.permanents.get("pc")!;
    (pc.data as CharacterData).hp = -15;
    expect(tokenById(worldViewFromWorld(world), "pc")!.dead).toBe(true);
  });

  it("按 tokenOrder 排列棋子行", () => {
    const view = worldViewFromWorld(sampleWorld(), { tokenOrder: ["m1", "pc"] });
    expect(view.tokens.map((t) => t.id)).toEqual(["m1", "pc"]);
  });

  it("灵气按持有者当前位置展开为实际覆盖格", () => {
    const view = worldViewFromWorld(sampleWorld());
    const aura = view.terrain.find((t) => t.id === "aura")!;
    expect(aura.kind).toBe("aura");
    expect(aura.followsId).toBe("pc");
    expect(aura.radius).toBe(1);
    expect(aura.cells).toContain("1,2");
    expect(aura.cells).toContain("0,1");
    expect(aura.cells).toContain("2,3");
    expect(aura.cells).not.toContain("3,3");
  });

  it("固定物的格子原样投影，地图外的跟随目标返回空", () => {
    const view = worldViewFromWorld(sampleWorld());
    expect(view.terrain.find((t) => t.id === "zone")!.cells).toEqual(["2,2", "2,3"]);
    expect(view.terrain.find((t) => t.id === "wall")!.cells).toEqual(["5,5"]);

    const world = sampleWorld();
    world.permanents.delete("pc");
    expect(worldViewFromWorld(world).terrain.find((t) => t.id === "aura")!.cells).toEqual([]);
  });

  it("tokensAt 返回该格全部棋子", () => {
    const view = worldViewFromWorld(sampleWorld());
    expect(tokensAt(view, { x: 1, y: 2 }).map((t) => t.id)).toEqual(["pc"]);
    expect(tokensAt(view, { x: 4, y: 4 })).toEqual([]);
  });
});
