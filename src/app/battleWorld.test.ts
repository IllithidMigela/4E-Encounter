import { describe, it, expect } from "vitest";
import { createWorld } from "../core/world";
import { makeMap } from "../core/map";
import {
  clearEconomy,
  economyFromCombatant,
  patchEconomies,
  patchEconomy,
  replaceEconomy,
  resolveValue,
  setEconomy,
  setTurn,
} from "./battleWorld";

const budget = (standard: boolean, move: boolean, minor: boolean) => ({ standard, move, minor });

describe("battleWorld — 回合指针", () => {
  it("世界初始回合指针为空顺序、第 1 轮、开始阶段", () => {
    const world = createWorld(makeMap(5, 5));
    expect(world.turn).toEqual({ order: [], index: 0, round: 1, phase: "start" });
  });

  it("setTurn 只改给出的字段并 bump 版本；不修改入参", () => {
    const world = createWorld(makeMap(5, 5));
    const next = setTurn(world, { order: ["a", "b"], index: 1 });

    expect(world.turn.order).toEqual([]);
    expect(next.turn.order).toEqual(["a", "b"]);
    expect(next.turn.index).toBe(1);
    expect(next.turn.round).toBe(1);
    expect(next.version).toBe(world.version + 1);
  });

  it("四项都未变化时原样返回同一个 World", () => {
    const world = createWorld(makeMap(5, 5));
    expect(setTurn(world, { index: 0 })).toBe(world);
  });

  it("resolveValue 同时接受值与更新函数", () => {
    expect(resolveValue(3, 1)).toBe(3);
    expect(resolveValue((prev: number) => prev + 2, 1)).toBe(3);
  });
});

describe("battleWorld — 行动经济", () => {
  it("economyFromCombatant 取出三项字段；setEconomy 写入并按 cid 读回", () => {
    const world = createWorld(makeMap(5, 5));
    const eco = economyFromCombatant({ actionBudget: budget(true, false, true), actionPoints: 2, apUsedThisRound: true });

    const next = setEconomy(world, "a", eco);

    expect(world.economy.size).toBe(0);
    expect(next.economy.get("a")).toEqual(eco);
    expect(next.version).toBe(world.version + 1);
  });

  it("patchEconomy 合并字段，未给出的字段保持原值", () => {
    const world = createWorld(makeMap(5, 5));
    const withPoints = setEconomy(world, "a", { actionPoints: 2, apUsedThisRound: false });
    const afterSpend = patchEconomy(withPoints, "a", { actionBudget: budget(false, true, true) });

    expect(afterSpend.economy.get("a")).toEqual({
      actionPoints: 2,
      apUsedThisRound: false,
      actionBudget: budget(false, true, true),
    });
  });

  it("写入相同内容时不产生新 World", () => {
    const world = createWorld(makeMap(5, 5));
    const first = patchEconomy(world, "a", { actionPoints: 1 });
    expect(patchEconomy(first, "a", { actionPoints: 1 })).toBe(first);
  });

  it("只改借机/反应/自由攻击额度也必须写回（回归：曾被判为未变化而丢失）", () => {
    const full = { standard: true, move: true, minor: true, opportunity: true, immediate: true, freeAttack: true };
    let world = createWorld(makeMap(5, 5));
    world = patchEconomy(world, "a", { actionBudget: full });

    const spentOpportunity = patchEconomy(world, "a", { actionBudget: { ...full, opportunity: false } });
    expect(spentOpportunity).not.toBe(world);
    expect(spentOpportunity.economy.get("a")?.actionBudget?.opportunity).toBe(false);

    const spentImmediate = patchEconomy(world, "a", { actionBudget: { ...full, immediate: false } });
    expect(spentImmediate.economy.get("a")?.actionBudget?.immediate).toBe(false);

    const spentFreeAttack = patchEconomy(world, "a", { actionBudget: { ...full, freeAttack: false } });
    expect(spentFreeAttack.economy.get("a")?.actionBudget?.freeAttack).toBe(false);

    // 新回合恢复满额度同样必须写回
    const reset = patchEconomy(spentOpportunity, "a", { actionBudget: full });
    expect(reset.economy.get("a")?.actionBudget?.opportunity).toBe(true);
  });

  it("patchEconomies 按 cid 批量改预算，保留每人的行动点", () => {
    const world = createWorld(makeMap(5, 5));
    const base = replaceEconomy(world, [
      ["a", { actionPoints: 3 }],
      ["b", { actionPoints: 0 }],
    ]);

    const next = patchEconomies(base, ["a", "b"], (_prev, cid) => ({
      actionBudget: cid === "a" ? budget(true, false, false) : budget(false, false, false),
    }));

    expect(next.economy.get("a")).toEqual({ actionPoints: 3, actionBudget: budget(true, false, false) });
    expect(next.economy.get("b")).toEqual({ actionPoints: 0, actionBudget: budget(false, false, false) });
  });

  it("setEconomy(cid, null) 删除该角色；clearEconomy 清空全部", () => {
    const world = replaceEconomy(createWorld(makeMap(5, 5)), [
      ["a", { actionPoints: 1 }],
      ["b", { actionPoints: 2 }],
    ]);

    const removed = setEconomy(world, "a", null);
    expect(removed.economy.has("a")).toBe(false);
    expect(removed.economy.has("b")).toBe(true);

    expect(clearEconomy(removed).economy.size).toBe(0);
  });
});
