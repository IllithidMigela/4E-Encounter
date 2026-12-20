import { describe, expect, it } from "vitest";
import {
  advanceTo,
  createWorld,
  deriveAttackBonus,
  deriveDefense,
  deriveSpeed,
  executeWorkflow,
  listTimePoints,
  rollExpr,
  rollSave,
} from "./runtime";
import type { Workflow } from "./types";

const src = (owner: "source" | "target", offset: number) => ({ kind: "turn", owner, phase: "end", offset }) as const;

describe("状态实例：多来源各自到期", () => {
  it("同一状态来自两个来源时，各自按自己的时点消失", () => {
    let w = createWorld();
    const wf1: Workflow = {
      id: "a", name: "迟缓到施加者下回合结束", trigger: "onHit",
      steps: [{ op: "applyCondition", target: "$target", condition: "slowed", expires: src("source", 1) }],
    };
    const wf2: Workflow = {
      id: "b", name: "迟缓到施加者本回合结束", trigger: "onHit",
      steps: [{ op: "applyCondition", target: "$target", condition: "slowed", expires: src("source", 0) }],
    };
    w = executeWorkflow(w, wf1, { source: "pc1", target: "m1" }).world;
    w = executeWorkflow(w, wf2, { source: "m2", target: "m1" }).world;
    expect(w.tokens.m1.states).toHaveLength(2);

    const r1 = advanceTo(w, "r1:m2:end");
    expect(r1.world.tokens.m1.states).toHaveLength(1);
    expect(r1.world.tokens.m1.states[0].source).toBe("pc1");
    expect(r1.trace[0].changes[0].kind).toBe("stateRemoved");

    const r2 = advanceTo(r1.world, "r2:pc1:end");
    expect(r2.world.tokens.m1.states).toHaveLength(0);
  });

  it("同源重复施加按 refresh 刷新，而不是堆叠", () => {
    let w = createWorld();
    const wf: Workflow = {
      id: "a", name: "x", trigger: "onHit",
      steps: [{ op: "applyCondition", target: "$target", condition: "slowed", expires: src("source", 1) }],
    };
    w = executeWorkflow(w, wf, { source: "pc1", target: "m1" }).world;
    w = executeWorkflow(w, wf, { source: "pc1", target: "m1" }).world;
    expect(w.tokens.m1.states).toHaveLength(1);
  });

  it("豁免终止不会被时点推进清掉，只能靠豁免成功", () => {
    let w = createWorld();
    const wf: Workflow = {
      id: "a", name: "x", trigger: "onHit",
      steps: [{ op: "applyCondition", target: "$target", condition: "slowed", expires: { kind: "save" } }],
    };
    w = executeWorkflow(w, wf, { source: "pc1", target: "m1" }).world;
    w = advanceTo(w, "r2:pc1:end").world;
    expect(w.tokens.m1.states).toHaveLength(1);

    const fail = rollSave(w, "m1", 3);
    expect(fail.success).toBe(false);
    expect(fail.world.tokens.m1.states).toHaveLength(1);

    const ok = rollSave(fail.world, "m1", 12);
    expect(ok.success).toBe(true);
    expect(ok.world.tokens.m1.states).toHaveLength(0);
    expect(ok.trace.rolls?.[0].manual).toBe(true);
  });
});

describe("特例优于通则，核心规则只读", () => {
  it("迟缓按核心规则变为 2；特例覆盖为 4，且只作用于指定棋子", () => {
    let w = createWorld();
    const wf: Workflow = {
      id: "a", name: "x", trigger: "onHit",
      steps: [{ op: "applyCondition", target: "$target", condition: "slowed", expires: { kind: "permanent" } }],
    };
    w = executeWorkflow(w, wf, { source: "pc1", target: "m1" }).world;
    w = executeWorkflow(w, wf, { source: "pc1", target: "m2" }).world;

    const before = deriveSpeed(w, "m1");
    expect(before.value).toBe(2);
    expect(before.chain.every((n) => n.layer === "core")).toBe(true);

    w.specials.push({ id: "iceAdapt", name: "冰原适应", layer: "special", overrides: "slowed.speed", scope: ["m1"], when: { has: "slowed" }, set: { speed: 4 }, sourceText: "该怪物迟缓时速度仍为4" });
    const after = deriveSpeed(w, "m1");
    expect(after.value).toBe(4);
    const sp = after.chain.find((n) => n.layer === "special");
    expect(sp?.label).toContain("冰原适应");
    expect(after.chain.find((n) => n.op === "rule")?.status).toBe("skipped");

    // 未被特例覆盖的核心规则保持不变
    expect(deriveSpeed(w, "m2").value).toBe(2);
  });
});

describe("骰子：随机与手填等价", () => {
  it("支持 NdM+K 解析与确定性 rng", () => {
    expect(rollExpr("1d8+4", () => 0.999).value).toBe(12);
    expect(rollExpr("2d6", () => 0).value).toBe(2);
  });

  it("手填出目覆盖随机，并在 trace 标记 manual", () => {
    const w = createWorld();
    const wf: Workflow = {
      id: "a", name: "冰霜之爪", trigger: "onHit",
      steps: [{ op: "dealDamage", target: "$target", expr: "1d8+4", type: ["cold"], manual: 9 }],
    };
    const r = executeWorkflow(w, wf, { source: "pc1", target: "m1" });
    expect(r.world.tokens.m1.hp).toBe(21);
    expect(r.trace[0].rolls?.[0]).toEqual({ expr: "1d8+4", value: 9, manual: true });
  });
});

describe("工作流组合", () => {
  it("forEach 对多个目标分别结算并留下子轨迹", () => {
    const w = createWorld();
    const wf: Workflow = {
      id: "a", name: "冰霜之爪", trigger: "onHit",
      steps: [
        { op: "forEach", over: ["m1", "m2"], do: [
          { op: "dealDamage", target: "$target", expr: "1d8+4", manual: 7 },
          { op: "applyCondition", target: "$target", condition: "slowed", expires: { kind: "save" } },
        ] },
      ],
    };
    const r = executeWorkflow(w, wf, { source: "pc1" });
    expect(r.world.tokens.m1.hp).toBe(23);
    expect(r.world.tokens.m2.hp).toBe(17);
    expect(r.world.tokens.m1.states).toHaveLength(1);
    expect(r.trace[0].children).toHaveLength(4);
  });

  it("AI 自定义状态条目进入状态表，层级为 special，不污染核心状态", () => {
    const w = createWorld();
    const wf: Workflow = {
      id: "a", name: "x", trigger: "effect",
      steps: [{ op: "applyCondition", target: "$target", condition: "icebound", expires: src("target", 1) }],
    };
    const r = executeWorkflow(w, wf, { source: "pc1", target: "m1" });
    expect(r.world.conditions.icebound.layer).toBe("special");
    expect(r.world.conditions.slowed.layer).toBe("core");
  });

  it("时点表可列出，供 UI 直接引用", () => {
    const w = createWorld();
    const pts = listTimePoints(w, 1);
    expect(pts.map((p) => p.id)).toContain("r1:m1:end");
    expect(pts[0].order).toBeLessThan(pts[pts.length - 1].order);
  });
});

describe("伤害管线", () => {
  it("多类型抗力取覆盖全类型的最低值，易伤取最高值，临时生命先吸收", () => {
    const w = createWorld();
    Object.assign(w.tokens.m1, {
      tempHp: 4,
      resistances: { fire: 5, cold: 3 },
      vulnerabilities: { fire: 2, cold: 1 },
    });
    const wf: Workflow = {
      id: "damage", name: "冰火打击", trigger: "onHit",
      steps: [{ op: "dealDamage", target: "$target", expr: "1d10+2", type: ["fire", "cold"], manual: 12 }],
    };
    const r = executeWorkflow(w, wf, { source: "pc1", target: "m1" });
    expect(r.trace[0].damage).toMatchObject({ raw: 12, resisted: 3, vulnBonus: 2, actual: 11, absorbed: 4 });
    expect(r.world.tokens.m1.tempHp).toBe(0);
    expect(r.world.tokens.m1.hp).toBe(23);
    expect(r.trace[0].changes.map((c) => c.kind)).toEqual(["tempHp", "hp"]);
  });

  it("免疫直接归零，虚弱与虚体依次减半，临时生命取较高值", () => {
    let w = createWorld();
    w.tokens.m1.immunities = ["fire"];
    w.tokens.m1.insubstantial = true;
    const immune: Workflow = {
      id: "immune", name: "火焰", trigger: "onHit",
      steps: [{ op: "dealDamage", target: "$target", expr: "20", type: ["fire"] }],
    };
    let r = executeWorkflow(w, immune, { source: "pc1", target: "m1" });
    expect(r.world.tokens.m1.hp).toBe(30);
    expect(r.trace[0].damage).toMatchObject({ immune: true, actual: 0 });

    const setup: Workflow = {
      id: "setup", name: "虚弱与临时生命", trigger: "effect",
      steps: [
        { op: "applyCondition", target: "$source", condition: "weakened", expires: { kind: "permanent" } },
        { op: "setTempHp", target: "$target", amount: 8 },
        { op: "setTempHp", target: "$target", amount: 4 },
        { op: "dealDamage", target: "$target", expr: "9", type: ["cold"] },
      ],
    };
    r = executeWorkflow(r.world, setup, { source: "pc1", target: "m1" });
    expect(r.world.tokens.m1.tempHp).toBe(6);
    expect(r.world.tokens.m1.hp).toBe(30);
    expect(r.trace[3].damage).toMatchObject({ raw: 9, weakenedHalf: true, insubHalf: true, actual: 2, absorbed: 2 });
  });
});

describe("持续伤害实例", () => {
  it("同类型只保留较高值，回合开始分别结算，成功豁免统一移除", () => {
    const w = createWorld();
    const wf: Workflow = {
      id: "ongoing", name: "冰火侵蚀", trigger: "onHit",
      steps: [
        { op: "addOngoing", target: "$target", amount: 5, type: ["fire"], expires: { kind: "save" } },
        { op: "addOngoing", target: "$target", amount: 3, type: ["fire"], expires: { kind: "save" } },
        { op: "addOngoing", target: "$target", amount: 4, type: ["cold"], expires: { kind: "save" } },
      ],
    };
    let r = executeWorkflow(w, wf, { source: "pc1", target: "m1" });
    expect(r.world.tokens.m1.ongoing).toHaveLength(2);
    expect(r.trace[1].status).toBe("skipped");

    const tick = advanceTo(r.world, "r1:m1:start");
    expect(tick.world.tokens.m1.hp).toBe(21);
    expect(tick.trace.map((n) => n.op)).toEqual(["ongoingDamage", "ongoingDamage"]);

    const saved = rollSave(tick.world, "m1", 12);
    expect(saved.success).toBe(true);
    expect(saved.world.tokens.m1.ongoing).toHaveLength(0);
    expect(saved.trace.changes.filter((c) => c.kind === "ongoing")).toHaveLength(2);
  });

  it("在到期回合开始先移除再结算，不会多跳一次伤害", () => {
    const w = createWorld();
    const wf: Workflow = {
      id: "timed", name: "燃烧一轮", trigger: "onHit",
      steps: [{ op: "addOngoing", target: "$target", amount: 5, type: ["fire"], expires: { kind: "turn", owner: "target", phase: "start", offset: 1 } }],
    };
    const applied = executeWorkflow(w, wf, { source: "pc1", target: "m1" });
    const first = advanceTo(applied.world, "r1:m1:start");
    expect(first.world.tokens.m1.hp).toBe(25);
    expect(first.world.tokens.m1.ongoing).toHaveLength(1);

    const expired = advanceTo(first.world, "r2:m1:start");
    expect(expired.world.tokens.m1.hp).toBe(25);
    expect(expired.world.tokens.m1.ongoing).toHaveLength(0);
    expect(expired.trace.map((n) => n.op)).toEqual(["expireOngoing"]);
  });

  it("removeOngoing 可按类型移除，也可清空全部", () => {
    const w = createWorld();
    const wf: Workflow = {
      id: "remove", name: "扑灭火焰", trigger: "effect",
      steps: [
        { op: "addOngoing", target: "$target", amount: 5, type: ["fire"], expires: { kind: "permanent" } },
        { op: "addOngoing", target: "$target", amount: 4, type: ["cold"], expires: { kind: "permanent" } },
        { op: "removeOngoing", target: "$target", type: ["fire"] },
      ],
    };
    let r = executeWorkflow(w, wf, { source: "pc1", target: "m1" });
    expect(r.world.tokens.m1.ongoing.map((o) => o.type)).toEqual([["cold"]]);
    r = executeWorkflow(r.world, {
      id: "clear", name: "移除全部", trigger: "effect",
      steps: [{ op: "removeOngoing", target: "$target" }],
    }, { source: "pc1", target: "m1" });
    expect(r.world.tokens.m1.ongoing).toHaveLength(0);
  });
});

describe("防御、攻击修正与条件联动", () => {
  it("不同修正独立进入求值链，并在各自时点到期", () => {
    const w = createWorld();
    w.tokens.m1.defenses = { ac: 15, fort: 12, ref: 13, will: 14 };
    const wf: Workflow = {
      id: "mods", name: "防御与攻击修正", trigger: "effect",
      steps: [
        { op: "adjustDefense", target: "$target", defense: "ac", value: 2, expires: src("source", 0), origin: "盾墙" },
        { op: "adjustDefense", target: "$target", defense: "all", value: 1, expires: src("source", 0), origin: "守护" },
        { op: "adjustAttack", target: "$target", value: -2, expires: src("source", 0), origin: "胆怯" },
      ],
    };
    const r = executeWorkflow(w, wf, { source: "pc1", target: "m1" });
    expect(deriveDefense(r.world, "m1", "ac").value).toBe(18);
    expect(deriveDefense(r.world, "m1", "fort").value).toBe(13);
    expect(deriveAttackBonus(r.world, "m1", 7).value).toBe(5);
    expect(deriveDefense(r.world, "m1", "ac").chain.filter((n) => n.op === "modifier")).toHaveLength(2);

    const expired = advanceTo(r.world, "r1:pc1:end");
    expect(expired.world.tokens.m1.modifiers).toHaveLength(0);
    expect(deriveDefense(expired.world, "m1", "ac").value).toBe(15);
    expect(deriveAttackBonus(expired.world, "m1", 7).value).toBe(7);
  });

  it("all/any 可组合状态与生命条件，并选择正确分支", () => {
    let w = createWorld();
    const setup: Workflow = {
      id: "states", name: "准备状态", trigger: "effect",
      steps: [
        { op: "applyCondition", target: "$target", condition: "slowed", expires: { kind: "permanent" } },
        { op: "applyCondition", target: "$target", condition: "prone", expires: { kind: "permanent" } },
      ],
    };
    w = executeWorkflow(w, setup, { source: "pc1", target: "m1" }).world;
    w = executeWorkflow(w, setup, { source: "pc1", target: "m2" }).world;
    w.tokens.m2.states = w.tokens.m2.states.filter((s) => s.condition !== "prone");
    const wf: Workflow = {
      id: "if", name: "组合条件", trigger: "effect",
      steps: [{
        op: "if",
        when: { all: [{ has: "slowed" }, { any: [{ has: "prone" }, { hpBelow: 10 }] }] },
        then: [{ op: "dealDamage", target: "$target", expr: "3" }],
        else: [{ op: "dealDamage", target: "$target", expr: "7" }],
      }],
    };
    w = executeWorkflow(w, wf, { source: "pc1", target: "m1" }).world;
    w = executeWorkflow(w, wf, { source: "pc1", target: "m2" }).world;
    expect(w.tokens.m1.hp).toBe(27);
    expect(w.tokens.m2.hp).toBe(17);
  });

  it("锚点固定施加时的轮次，推进世界后下回合不会漂移", () => {
    const w = createWorld();
    const wf: Workflow = {
      id: "anchor", name: "固定下回合", trigger: "effect",
      steps: [{ op: "applyCondition", target: "$target", condition: "slowed", expires: src("source", 1) }],
    };
    const applied = executeWorkflow(w, wf, { source: "pc1", target: "m1" });
    expect(applied.world.tokens.m1.states[0].expires).toMatchObject({ baseRound: 1, offset: 1 });
    const later = advanceTo(applied.world, "r2:pc1:start");
    expect(later.world.tokens.m1.states).toHaveLength(1);
    const expired = advanceTo(later.world, "r2:pc1:end");
    expect(expired.world.tokens.m1.states).toHaveLength(0);
  });
});
