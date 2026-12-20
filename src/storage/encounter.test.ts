import { describe, expect, it } from "vitest";
import { makeMap } from "../core/map";
import { neverExpire } from "../core/expiry";
import { makeAura, makeCharacter, makeDifficultTerrain, makeWall, makeZone, type CharacterData } from "../core/permanent";
import { addPermanent, createWorld } from "../core/world";
import { makeFlowNode } from "../core/nodes";
import { createBranchList, forkAt } from "../core/branch";
import type { Combatant } from "../types";
import {
  ENCOUNTER_FORMAT,
  deserializeWorld,
  loadEncounterFile,
  saveEncounterFile,
  serializeWorld,
} from "./encounter";

function sampleWorld() {
  const world = createWorld(makeMap(5, 4));
  world.map.obstacles.add("4,3");
  world.map.transparent.add("2,2");
  world.map.sightBlocking.add("1,1");
  world.map.difficult.add("0,0");
  world.map.water.add("3,1");
  world.map.chasm.add("2,3");
  world.map.traps.add("1,3");
  world.time = { round: 2, step: 7 };
  addPermanent(world, makeCharacter("pc", { x: 1, y: 2 }, {
    role: "pc",
    hp: 18,
    maxHp: 30,
    bloodied: 15,
    tempHp: 5,
    effects: [{ id: "e1", name: "迟缓", kind: "condition", condition: "slowed", expiry: neverExpire() }],
    defenses: { ac: 17, fort: 14, ref: 15, will: 13 },
    speed: 6,
  }, "瓦伦"));
  addPermanent(world, makeWall("wall", [{ x: 4, y: 3 }]));
  addPermanent(world, makeDifficultTerrain("mud", [{ x: 0, y: 0 }]));
  addPermanent(world, makeZone("zone", [{ x: 2, y: 1 }], neverExpire()));
  addPermanent(world, makeAura("aura", "pc", 2));
  return world;
}

function nodes() {
  return [
    makeFlowNode({ id: "n1", round: 1, actorId: "pc", label: "回合开始", undoUnitId: 1 }),
    makeFlowNode({ id: "n2", round: 1, actorId: "pc", targetIds: ["m1"], label: "攻击" }),
  ];
}

describe("存档往返", () => {
  it("世界 → JSON → 世界，序列化结果完全一致", () => {
    const world = sampleWorld();
    const before = serializeWorld(world);
    const json = saveEncounterFile({ world, nodes: nodes(), branches: [], savedAt: "2026-01-01T00:00:00.000Z" });
    const result = loadEncounterFile(json);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.file.format).toBe(ENCOUNTER_FORMAT);
    expect(result.file.savedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(result.file.nodes.map((n) => n.id)).toEqual(["n1", "n2"]);
    expect(serializeWorld(result.world)).toEqual(before);
    // Map/Set 确实被还原成运行时类型
    expect(result.world.map.obstacles).toBeInstanceOf(Set);
    expect(result.world.permanents).toBeInstanceOf(Map);
    expect(result.world.time).toEqual({ round: 2, step: 7 });
  });

  it("角色运行时数据（血量/状态/临时生命）完整保留", () => {
    const json = saveEncounterFile({ world: sampleWorld(), nodes: nodes(), branches: [] });
    const result = loadEncounterFile(json);
    if (!result.ok) throw new Error(result.error);
    const data = result.world.permanents.get("pc")!.data as CharacterData;
    expect(data.hp).toBe(18);
    expect(data.tempHp).toBe(5);
    expect(data.effects[0].condition).toBe("slowed");
  });

  it("分支与节点一起保存", () => {
    const list = createBranchList(nodes());
    const { list: forked } = forkAt(list, "n1", sampleWorld());
    const json = saveEncounterFile({ world: sampleWorld(), nodes: nodes(), branches: forked.branches });
    const result = loadEncounterFile(json);
    if (!result.ok) throw new Error(result.error);
    expect(result.file.branches).toHaveLength(2);
    expect(result.file.branches[1].nodes.map((n) => n.id)).toEqual(["n1"]);
  });

  it("deserializeWorld 还原 7 个地图集合", () => {
    const world = deserializeWorld(serializeWorld(sampleWorld()));
    expect([...world.map.obstacles]).toEqual(["4,3"]);
    expect([...world.map.transparent]).toEqual(["2,2"]);
    expect([...world.map.sightBlocking]).toEqual(["1,1"]);
    expect([...world.map.difficult]).toEqual(["0,0"]);
    expect([...world.map.water]).toEqual(["3,1"]);
    expect([...world.map.chasm]).toEqual(["2,3"]);
    expect([...world.map.traps]).toEqual(["1,3"]);
  });
});

function sampleCombatant(cid: string): Combatant {
  return {
    kind: "pc",
    name: cid,
    cid,
    size: 1,
    maxHp: 30,
    bloodied: 15,
    hp: 18,
    tempHp: 2,
    surgeValue: 7,
    ac: 17,
    fort: 14,
    ref: 15,
    will: 13,
    init: 2,
    speed: 6,
    attacks: [],
    pos: { x: 1, y: 2 },
    conditions: ["slowed"],
    initResult: 9,
    actionBudget: { standard: true, move: false, minor: true },
    actionPoints: 1,
    apUsedThisRound: true,
  };
}

describe("回合/行动经济/参战者往返", () => {
  it("回合指针、行动经济与参战者状态随世界一起保存和恢复", () => {
    const world = createWorld(makeMap(4, 4));
    world.turn = { order: ["a", "b"], index: 1, round: 3, phase: "action" };
    world.economy.set("a", {
      actionBudget: { standard: true, move: false, minor: true },
      actionPoints: 2,
      apUsedThisRound: true,
    });
    world.combatants = [sampleCombatant("a")];

    const result = loadEncounterFile(saveEncounterFile({ world, nodes: nodes(), branches: [] }));
    if (!result.ok) throw new Error(result.error);

    expect(result.world.turn).toEqual(world.turn);
    expect(result.world.economy.get("a")).toEqual(world.economy.get("a"));
    expect(result.world.combatants).toEqual(world.combatants);
    expect(serializeWorld(result.world)).toEqual(serializeWorld(world));
  });

  it("旧存档缺少新增字段时按空默认恢复", () => {
    const raw = JSON.parse(saveEncounterFile({ world: sampleWorld(), nodes: nodes(), branches: [] }));
    delete raw.world.turn;
    delete raw.world.economy;
    delete raw.world.combatants;

    const result = loadEncounterFile(JSON.stringify(raw));
    if (!result.ok) throw new Error(result.error);

    expect(result.world.turn).toEqual({ order: [], index: 0, round: 1, phase: "start" });
    expect(result.world.economy.size).toBe(0);
    expect(result.world.combatants).toEqual([]);
  });
});

describe("存档校验", () => {
  it("拒绝非 JSON 与非本格式", () => {
    expect(loadEncounterFile("{")).toMatchObject({ ok: false });
    expect(loadEncounterFile(JSON.stringify({ format: "other" }))).toMatchObject({
      ok: false,
      error: "不是 FightFlow 遭遇存档",
    });
  });

  it("版本不一致时拒绝加载", () => {
    const json = JSON.stringify({ format: ENCOUNTER_FORMAT, version: 99 });
    const result = loadEncounterFile(json);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("版本");
  });

  it("缺少世界/节点/分支时拒绝", () => {
    const base = { format: ENCOUNTER_FORMAT, version: 1 };
    expect(loadEncounterFile(JSON.stringify(base)).ok).toBe(false);
    expect(loadEncounterFile(JSON.stringify({ ...base, world: { permanents: [] } })).ok).toBe(false);
  });
});

it.each([
  {map:null}, {map:{width:-1,height:0}}, {map:{width:2,height:2,water:4}},
  {permanents:[null]}, {permanents:[{id:"x"},{id:"x"}]}, {economy:[null]},
])("损坏的世界数据返回校验错误 %j", patch => {
  const world = {map:{width:1,height:1},permanents:[],...patch};
  const raw = JSON.stringify({format:ENCOUNTER_FORMAT,version:1,world,nodes:[],branches:[]});
  expect(loadEncounterFile(raw)).toMatchObject({ok:false});
});
