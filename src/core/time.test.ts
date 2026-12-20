import { describe, expect, it } from "vitest";
import {
  activeCombatant,
  advanceTurn,
  compareTime,
  createTurnState,
  endEncounter,
  isSurpriseRound,
  SURPRISE_ROUND,
} from "./time";

describe("时间点", () => {
  it("按轮、再按步比较先后", () => {
    expect(compareTime({ round: 1, step: 2 }, { round: 1, step: 1 })).toBeGreaterThan(0);
    expect(compareTime({ round: 2, step: 0 }, { round: 1, step: 9 })).toBeGreaterThan(0);
    expect(compareTime({ round: 1, step: 1 }, { round: 1, step: 1 })).toBe(0);
  });
});

describe("回合状态 — 常规遭遇", () => {
  it("没有突袭时直接从第 1 轮开始", () => {
    const s = createTurnState({ order: ["pc", "goblin"] });
    expect(s.round).toBe(1);
    expect(s.phase).toBe("normal");
    expect(isSurpriseRound(s)).toBe(false);
    expect(activeCombatant(s)).toBe("pc");
  });

  it("按先攻顺序推进，一轮走完进入下一轮", () => {
    let s = createTurnState({ order: ["pc", "goblin"] });
    s = advanceTurn(s);
    expect(activeCombatant(s)).toBe("goblin");
    s = advanceTurn(s);
    expect(s.round).toBe(2);
    expect(activeCombatant(s)).toBe("pc");
  });
});

describe("回合状态 — 突袭轮", () => {
  it("记为第 0 轮，被突袭者不进入行动顺序", () => {
    const s = createTurnState({ order: ["pc", "goblin"], hasSurprise: true, surprised: ["goblin"] });
    expect(s.round).toBe(SURPRISE_ROUND);
    expect(s.phase).toBe("surprise");
    expect(isSurpriseRound(s)).toBe(true);
    expect(s.order).toEqual(["pc"]);
    expect(activeCombatant(s)).toBe("pc");
  });

  it("突袭轮结束后恢复完整顺序并进入第 1 轮", () => {
    let s = createTurnState({ order: ["pc", "goblin"], hasSurprise: true, surprised: ["goblin"] });
    s = advanceTurn(s);
    expect(s.round).toBe(1);
    expect(s.phase).toBe("normal");
    expect(s.order).toEqual(["pc", "goblin"]);
    expect(activeCombatant(s)).toBe("pc");
  });

  it("全员被突袭时突袭轮无人可行动", () => {
    let s = createTurnState({ order: ["pc", "goblin"], hasSurprise: true, surprised: ["pc", "goblin"] });
    expect(activeCombatant(s)).toBeUndefined();
    s = advanceTurn(s);
    expect(s.round).toBe(1);
    expect(activeCombatant(s)).toBe("pc");
  });
});

describe("回合状态 — 结束遭遇", () => {
  it("结束后没有行动者，再推进也不变", () => {
    let s = endEncounter(createTurnState({ order: ["pc"] }));
    expect(s.phase).toBe("ended");
    expect(activeCombatant(s)).toBeUndefined();
    const again = advanceTurn(s);
    expect(again).toEqual(s);
  });
});

describe("回合推进与经济配合", () => {
  it("两个角色轮流行动，能跑完一整轮并回到起点", () => {
    const order = ["pc", "goblin"];
    let s = createTurnState({ order });
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      seen.push(activeCombatant(s) as string);
      s = advanceTurn(s);
    }
    expect(seen).toEqual(["pc", "goblin", "pc", "goblin"]);
    expect(s.round).toBe(3);
    expect(activeCombatant(s)).toBe("pc");
  });
});
