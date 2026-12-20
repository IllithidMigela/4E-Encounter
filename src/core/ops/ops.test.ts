import { describe, it, expect } from "vitest";
import { dispatchOp, allOpsRegistered, OP_KINDS, type OpContext } from "./index";
import type { CoreOp } from "./types";
import { createWorld, addPermanent, getPermanent } from "../world";
import { makeCharacter, makeWall, fixedCellsOf } from "../permanent";
import { makeMap } from "../map";
import type { CharacterData } from "../permanent";

const data = (over: Partial<CharacterData> = {}): CharacterData => ({
  role: "pc",
  hp: 40,
  maxHp: 40,
  bloodied: 20,
  tempHp: 0,
  effects: [],
  resistances: { fire: 5 },
  defenses: { ac: 18, fort: 16, ref: 15, will: 15 },
  speed: 6,
  ...over,
});

const ctx = (): OpContext => {
  const world = createWorld(makeMap(5, 5));
  addPermanent(world, makeCharacter("pc", { x: 0, y: 0 }, data()));
  return { world };
};

describe("ops — 注册表完整性", () => {
  it("14 种指令全部登记", () => {
    expect(allOpsRegistered()).toBe(true);
    expect(OP_KINDS).toHaveLength(14);
  });
  it("14 种指令都能分发且不抛错", () => {
    const samples: CoreOp[] = [
      { op: "roll", expr: "d20" },
      { op: "dealDamage", target: "pc", expr: "1" },
      { op: "heal", target: "pc", amount: 1 },
      { op: "applyCondition", target: "pc", condition: "weakened" },
      { op: "removeCondition", target: "pc", condition: "weakened" },
      { op: "addOngoing", target: "pc", amount: 5 },
      { op: "removeOngoing", target: "pc" },
      { op: "setTempHp", target: "pc", amount: 5 },
      { op: "adjustDefense", target: "pc", defense: "ac", value: 2 },
      { op: "adjustAttack", target: "pc", value: 1 },
      { op: "moveForced", target: "pc", dx: 1, dy: 0 },
      { op: "if", when: "true", then: [] },
      { op: "forEach", over: [], do: [] },
      { op: "manual", raw: "DM 裁定" },
    ];
    const c = ctx();
    for (const op of samples) {
      expect(() => dispatchOp(c, op)).not.toThrow();
    }
  });
});

describe("ops — 可执行指令（接世界）", () => {
  it("dealDamage 走伤害管线并扣血（含抗力）", () => {
    const c = ctx();
    const r = dispatchOp(c, { op: "dealDamage", target: "pc", expr: "11", type: ["fire"] });
    expect(r.applied).toBe(true);
    expect((getPermanent(c.world, "pc")!.data as CharacterData).hp).toBe(34); // 40 − (11−5)
  });
  it("dealDamage 支持 manual 预掷值", () => {
    const c = ctx();
    dispatchOp(c, { op: "dealDamage", target: "pc", expr: "999", type: ["fire"], manual: 11 });
    expect((getPermanent(c.world, "pc")!.data as CharacterData).hp).toBe(34);
  });
  it("heal 不超过上限", () => {
    const c = ctx();
    (getPermanent(c.world, "pc")!.data as CharacterData).hp = 30;
    dispatchOp(c, { op: "heal", target: "pc", amount: 20 });
    expect((getPermanent(c.world, "pc")!.data as CharacterData).hp).toBe(40);
  });
  it("setTempHp 取最高不累加", () => {
    const c = ctx();
    dispatchOp(c, { op: "setTempHp", target: "pc", amount: 10 });
    expect((getPermanent(c.world, "pc")!.data as CharacterData).tempHp).toBe(10);
    dispatchOp(c, { op: "setTempHp", target: "pc", amount: 4 });
    expect((getPermanent(c.world, "pc")!.data as CharacterData).tempHp).toBe(10);
  });
  it("removeCondition 移除状态实例", () => {
    const c = ctx();
    const d = getPermanent(c.world, "pc")!.data as CharacterData;
    d.effects.push({ id: "w1", name: "weakened", kind: "condition", condition: "weakened", expiry: { kind: "permanent" } });
    dispatchOp(c, { op: "removeCondition", target: "pc", condition: "weakened" });
    expect(d.effects).toHaveLength(0);
  });
  it("roll 等存根指令返回未应用但不报错", () => {
    const c = ctx();
    const r = dispatchOp(c, { op: "roll", expr: "d20" });
    expect(r.applied).toBe(false);
    expect(r.reason).toBeDefined();
  });
  it("moveForced 逐格推进，被墙挡住时停在最后一格", () => {
    const c = ctx();
    addPermanent(c.world, makeWall("wall", [{ x: 2, y: 0 }]));
    const r = dispatchOp(c, { op: "moveForced", target: "pc", dx: 3, dy: 0 });
    expect(r.applied).toBe(true);
    expect(fixedCellsOf(getPermanent(c.world, "pc")!)[0]).toEqual({ x: 1, y: 0 });
  });
});
