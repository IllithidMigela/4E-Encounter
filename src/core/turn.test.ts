import { describe, expect, it } from "vitest";
import {
  defaultEconomy,
  economyFromInit,
  remainingOf,
  resetRoundEconomy,
  resetTurnEconomy,
  useAction,
  type Economy,
} from "./turn";

const fresh = (): Economy => defaultEconomy();

describe("action economy — 初始额度", () => {
  it("默认每回合标准/移动/次要/借机各一次，自由动作无限", () => {
    const e = fresh();
    expect(remainingOf(e, "standard", "turn")).toBe(1);
    expect(remainingOf(e, "move", "turn")).toBe(1);
    expect(remainingOf(e, "minor", "turn")).toBe(1);
    expect(remainingOf(e, "opportunity", "turn")).toBe(1);
    expect(remainingOf(e, "free", "turn")).toBe(-1);
    expect(remainingOf(e, "immediate", "round")).toBe(1);
    expect(remainingOf(e, "action-point", "encounter")).toBe(1);
  });

  it("已用次数换算成剩余额度", () => {
    const e = economyFromInit({ turn: { standard: 1 }, round: { immediate: 1 } });
    expect(remainingOf(e, "standard", "turn")).toBe(0);
    expect(remainingOf(e, "immediate", "round")).toBe(0);
  });

  it("行动点按可用资源计，不按已用次数计", () => {
    const e = economyFromInit({ encounter: { actionPoint: 1 } });
    expect(remainingOf(e, "action-point", "encounter")).toBe(1);
  });
});

describe("action economy — 使用动作", () => {
  it("标准动作用完后再用被拒", () => {
    const e = fresh();
    expect(useAction(e, "pc", { slot: "standard" }).ok).toBe(true);
    const second = useAction(e, "pc", { slot: "standard" });
    expect(second.ok).toBe(false);
    expect(second.rejected).toContain("standard-already-spent");
    expect(remainingOf(e, "standard", "turn")).toBe(0);
  });

  it("三种主动作彼此独立", () => {
    const e = fresh();
    useAction(e, "pc", { slot: "standard" });
    expect(remainingOf(e, "move", "turn")).toBe(1);
    expect(remainingOf(e, "minor", "turn")).toBe(1);
  });

  it("自由动作不限次数", () => {
    const e = fresh();
    expect(useAction(e, "pc", { slot: "free" }).ok).toBe(true);
    expect(useAction(e, "pc", { slot: "free" }).ok).toBe(true);
    expect(remainingOf(e, "free", "turn")).toBe(-1);
  });

  it("自由动作攻击每回合一次，超限同时给待决点", () => {
    const e = economyFromInit({ turn: { freeAttack: 1 } });
    const r = useAction(e, "pc", { slot: "free", attack: true });
    expect(r.ok).toBe(false);
    expect(r.rejected).toContain("free-attack-limit");
    expect(r.pending).toContain("free-attack-over-limit");
  });

  it("行动点换额外标准动作", () => {
    const e = fresh();
    const r = useAction(e, "pc", { slot: "action-point" });
    expect(r.ok).toBe(true);
    expect(remainingOf(e, "standard", "turn")).toBe(2);
    expect(remainingOf(e, "action-point", "encounter")).toBe(0);
  });
});

describe("action economy — 跨回合与即时/借机", () => {
  it("自己回合不能用即时动作", () => {
    const e = fresh();
    const r = useAction(e, "pc", { slot: "immediate", currentTurn: "pc" });
    expect(r.rejected).toContain("immediate-in-own-turn");
  });

  it("即时动作每轮一次，中断与反应共用", () => {
    const e = economyFromInit({ round: { immediate: 1 } });
    const r = useAction(e, "pc", { slot: "immediate", currentTurn: "goblin" });
    expect(r.rejected).toContain("immediate-already-used");
  });

  it("借机动作只在他人回合，且每回合一次", () => {
    const e = fresh();
    expect(useAction(e, "pc", { slot: "opportunity", currentTurn: "pc" }).rejected).toContain(
      "opportunity-in-own-turn",
    );
    expect(useAction(e, "pc", { slot: "opportunity", currentTurn: "goblin" }).ok).toBe(true);
    expect(useAction(e, "pc", { slot: "opportunity", currentTurn: "goblin" }).rejected).toContain(
      "opportunity-already-spent",
    );
  });

  it("新回合重置主动作，不累积", () => {
    const e = fresh();
    useAction(e, "pc", { slot: "standard" });
    useAction(e, "pc", { slot: "move" });
    resetTurnEconomy(e);
    expect(remainingOf(e, "standard", "turn")).toBe(1);
    expect(remainingOf(e, "move", "turn")).toBe(1);
    expect(remainingOf(e, "opportunity", "turn")).toBe(1);
  });

  it("下回合开始恢复即时动作", () => {
    const e = fresh();
    useAction(e, "pc", { slot: "immediate", currentTurn: "goblin" });
    expect(remainingOf(e, "immediate", "round")).toBe(0);
    resetRoundEconomy(e);
    expect(remainingOf(e, "immediate", "round")).toBe(1);
  });
});

describe("action economy — 突袭轮", () => {
  it("被突袭者不能行动，连自由动作也不行", () => {
    const e = fresh();
    const r = useAction(e, "goblin", { slot: "free", surprised: true, inSurpriseRound: true });
    expect(r.rejected).toContain("surprised-cannot-act");
  });

  it("未突袭者在突袭轮只能一个主动作", () => {
    const e = economyFromInit({ turn: { standard: 1 } });
    const r = useAction(e, "pc", { slot: "move", inSurpriseRound: true, currentTurn: "pc" });
    expect(r.rejected).toContain("surprise-single-action");
  });

  it("突袭轮不能花行动点", () => {
    const e = fresh();
    const r = useAction(e, "pc", { slot: "action-point", inSurpriseRound: true, currentTurn: "pc" });
    expect(r.rejected).toContain("no-action-point-in-surprise");
  });

  it("突袭轮在他人回合仍可用即时动作", () => {
    const e = fresh();
    const r = useAction(e, "pc", { slot: "immediate", inSurpriseRound: true, currentTurn: "goblin" });
    expect(r.ok).toBe(true);
    expect(remainingOf(e, "immediate", "round")).toBe(0);
  });
});
