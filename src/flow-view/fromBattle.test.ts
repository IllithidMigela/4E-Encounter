import { describe, expect, it } from "vitest";
import type { Combatant, LogEntry, Zone } from "../types";
import { worldViewFromWorld } from "../core/selectors";
import {
  buildBattleFlow,
  flowNodesFromLog,
  pendingFromBattle,
  worldFromBattle,
  type BattleFlowInput,
} from "./fromBattle";

function combatant(overrides: Partial<Combatant> & { cid: string; name: string }): Combatant {
  return {
    kind: "pc",
    size: 1,
    maxHp: 30,
    bloodied: 15,
    hp: 24,
    tempHp: 0,
    surgeValue: 7,
    ac: 17,
    fort: 14,
    ref: 15,
    will: 13,
    init: 3,
    speed: 6,
    attacks: [],
    pos: { x: 1, y: 2 },
    conditions: [],
    initResult: null,
    ...overrides,
  };
}

function entry(overrides: Partial<LogEntry> & { id: number; text: string }): LogEntry {
  return { time: "12:00", tone: "normal", ...overrides };
}

function baseInput(): BattleFlowInput {
  return {
    combatants: [
      combatant({ cid: "pc", name: "瓦伦" }),
      combatant({ cid: "m1", name: "哥布林", kind: "monster", pos: { x: 3, y: 3 } }),
    ],
    obstacles: new Set(["5,5"]),
    difficult: new Set(["1,1"]),
    fog: {},
    water: new Set(["2,1"]),
    chasm: new Set(["4,4"]),
    traps: new Set(["0,0"]),
    zones: [],
    mapCols: 6,
    mapRows: 6,
    turnOrder: ["m1", "pc"],
    turnIndex: 0,
    round: 2,
    log: [],
    pendingOA: null,
  };
}

describe("worldFromBattle", () => {
  it("快照保留层级，1 HP 玩家和普通怪物仍按原重伤线投影", () => {
    const input = baseInput();
    const one = { hp:1, maxHp:1, bloodied:1 };
    input.combatants = [
      combatant({ ...one, cid:"pc", name:"玩家" }),
      combatant({ ...one, cid:"m1", name:"普通", kind:"monster" }),
      combatant({ ...one, cid:"m2", name:"杂兵", kind:"monster", tier:"杂兵" }),
    ];
    const {tokens} = worldViewFromWorld(worldFromBattle(input));
    expect(Object.fromEntries(tokens.map(t=>[t.id,t.bloodied]))).toEqual({pc:true,m1:true,m2:false});
  });

  it("棋子按位置与血量投影，顺序跟随先攻", () => {
    const view = worldViewFromWorld(worldFromBattle(baseInput()), { tokenOrder: ["m1", "pc"] });
    expect(view.tokens.map((t) => t.id)).toEqual(["m1", "pc"]);
    expect(view.tokens.find((t) => t.id === "pc")).toMatchObject({
      name: "瓦伦",
      hp: 24,
      maxHp: 30,
      cell: { x: 1, y: 2 },
      dead: false,
    });
    expect(view.round).toBe(2);
  });

  it("大型生物按 size×size 记录占地格", () => {
    const input = baseInput();
    input.combatants = [combatant({ cid: "ogre", name: "食人魔", kind: "monster", size: 2, pos: { x: 2, y: 2 } })];
    const view = worldViewFromWorld(worldFromBattle(input));
    const ogre = view.tokens.find((t) => t.id === "ogre")!;
    expect(ogre.size).toBe(2);
    expect(ogre.cell).toEqual({ x: 2, y: 2 });
    expect(ogre.cells).toEqual([
      { x: 2, y: 2 },
      { x: 3, y: 2 },
      { x: 2, y: 3 },
      { x: 3, y: 3 },
    ]);
  });

  it("水域/坠落/陷阱/区域带地形标记", () => {
    const zone: Zone = {
      id: "z1",
      kind: "zone",
      cells: ["2,2", "2,3"],
      source: { name: "火焰区域", powerKey: "fire" },
      effect: { kind: "manual", raw: "2d6" },
      trigger: "enter",
      ownerCid: "pc",
      createdRound: 1,
      createdTurnIndex: 0,
      duration: "encounter",
    };
    const input = baseInput();
    input.zones = [zone];
    const view = worldViewFromWorld(worldFromBattle(input));
    const byId = Object.fromEntries(view.terrain.map((t) => [t.id, t]));
    expect(byId["battle:water"].data).toMatchObject({ terrain: "water" });
    expect(byId["battle:chasm"].data).toMatchObject({ terrain: "chasm" });
    expect(byId["battle:traps"].data).toMatchObject({ terrain: "trap" });
    expect(byId["zone:z1"]).toMatchObject({ name: "火焰区域", cells: ["2,2", "2,3"] });
  });

  it("迷雾写入障目格（只影响地图行）", () => {
    const input = baseInput();
    input.fog = { "2,2": "heavy", "3,3": "light" };
    const view = worldViewFromWorld(worldFromBattle(input));
    expect(view.map.sightBlocking).toEqual(["2,2", "3,3"]);
  });

  it("灵气预览按持有者位置展开", () => {
    const input = baseInput();
    input.auraView = { attackerId: "pc", radius: 1 };
    const view = worldViewFromWorld(worldFromBattle(input));
    const aura = view.terrain.find((t) => t.id === "battle:aura")!;
    expect(aura.followsId).toBe("pc");
    expect(aura.cells).toContain("1,2");
  });
});

describe("flowNodesFromLog", () => {
  it("旧记录名称重叠不能误关联，显式 ID 优先", () => {
    const cs = [combatant({cid:"a",name:"地精"}),combatant({cid:"b",name:"地精勇士"})];
    const log = entry({id:1,text:"战士命中地精勇士"});
    expect(flowNodesFromLog([log],cs,1)[0].targetIds).toBeUndefined();
    expect(flowNodesFromLog([{...log,targetIds:["b"]}],cs,1)[0].targetIds).toEqual(["b"]);
  });
  it("日志映射为节点：阶段→类型、轮次、行动者、撤回单元", () => {
    const nodes = flowNodesFromLog(
      [
        entry({ id: 1, text: "瓦伦 的回合开始", round: 1, turnCid: "pc", phase: "start" }),
        entry({ id: 2, text: "瓦伦 攻击 哥布林，命中 8 点", round: 1, turnCid: "pc", phase: "action", targetIds: ["m1"], undo: 7 }),
        entry({ id: 3, text: "哥布林 借机攻击 瓦伦", round: 1, turnCid: "m1", phase: "interrupt" }),
        entry({ id: 4, text: "瓦伦 结束回合", round: 1, turnCid: "pc", phase: "end" }),
      ],
      [combatant({ cid: "pc", name: "瓦伦" }), combatant({ cid: "m1", name: "哥布林" })],
      1,
    );
    expect(nodes.map((n) => n.kind)).toEqual(["turn-start", "action", "trigger", "turn-end"]);
    expect(nodes[1].actorId).toBe("pc");
    expect(nodes[1].targetIds).toEqual(["m1"]);
    expect(nodes[1].undoUnitId).toBe(7);
    expect(nodes[2].trigger).toMatchObject({ code: "interrupt" });
    expect(nodes[0].targetIds).toBeUndefined();
  });

  it("只保留最近 N 条，未标轮次的用当前轮", () => {
    const log = Array.from({ length: 10 }, (_, i) => entry({ id: i + 1, text: `第 ${i + 1} 条`, round: 1 }));
    const nodes = flowNodesFromLog(log, [], 5, 3);
    expect(nodes.map((n) => n.id)).toEqual(["log-8", "log-9", "log-10"]);
    const noRound = flowNodesFromLog([entry({ id: 1, text: "无轮次" })], [], 5);
    expect(noRound[0].round).toBe(5);
  });
});

describe("pendingFromBattle", () => {
  it("借机待决点带行动者与目标名", () => {
    const input = baseInput();
    input.pendingOA = { kind: "move", mover: input.combatants[0], provokers: [{ enemyCid: "m1" }] };
    expect(pendingFromBattle(input)).toEqual([
      { code: "opportunity-attack", label: "移动离开威胁格：是否结算借机攻击", actor: "pc", target: "哥布林" },
    ]);
  });

  it("没有借机时为空", () => {
    expect(pendingFromBattle(baseInput())).toEqual([]);
  });
});

describe("buildBattleFlow", () => {
  it("一次产出投影、节点、待决点与名字表", () => {
    const input = baseInput();
    input.log = [entry({ id: 1, text: "瓦伦 攻击 哥布林", round: 2, turnCid: "pc", phase: "action" })];
    const flow = buildBattleFlow(input);
    expect(flow.names).toEqual({ pc: "瓦伦", m1: "哥布林" });
    expect(flow.nodes).toHaveLength(1);
    expect(flow.pending).toEqual([]);
    expect(flow.world.tokens).toHaveLength(2);
  });
});
