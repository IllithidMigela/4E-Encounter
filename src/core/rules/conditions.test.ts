import { describe, it, expect } from "vitest";
import {
  attackPenaltyFromConditions,
  cannotActCode,
  conditionFromEffect,
  savedCondition,
} from "./conditions";

describe("状态攻击修正", () => {
  it("倒地 -2", () => {
    expect(
      attackPenaltyFromConditions({ conditions: ["prone"], targetId: "ogre" }),
    ).toBe(2);
  });

  it("束缚 -2", () => {
    expect(
      attackPenaltyFromConditions({ conditions: ["restrained"], targetId: "ogre" }),
    ).toBe(2);
  });

  it("被标记攻击非标记者 -2，攻击标记者不减", () => {
    expect(
      attackPenaltyFromConditions({
        conditions: ["marked"],
        targetId: "ogre",
        markedBy: "ogre2",
      }),
    ).toBe(2);
    expect(
      attackPenaltyFromConditions({
        conditions: ["marked"],
        targetId: "ogre2",
        markedBy: "ogre2",
      }),
    ).toBe(0);
  });

  it("没有结构化标记来源时不套用被标记减值", () => {
    expect(
      attackPenaltyFromConditions({ conditions: ["marked"], targetId: "ogre" }),
    ).toBe(0);
  });

  it("多个状态减值相加", () => {
    expect(
      attackPenaltyFromConditions({
        conditions: ["prone", "restrained"],
        targetId: "ogre",
      }),
    ).toBe(4);
  });
});

describe("无法行动", () => {
  it("失去意识优先于震慑", () => {
    expect(cannotActCode(["unconscious"])).toBe("unconscious-cannot-act");
    expect(cannotActCode(["stunned"])).toBe("stunned-cannot-act");
    expect(cannotActCode(["unconscious", "stunned"])).toBe("unconscious-cannot-act");
    expect(cannotActCode(["prone"])).toBeNull();
  });
});

describe("效果文本与豁免对抗", () => {
  it("从效果文本识别状态", () => {
    expect(conditionFromEffect("再次施加虚弱")).toBe("weakened");
    expect(conditionFromEffect("再次施加晕眩")).toBe("dazed");
    expect(conditionFromEffect("晕眩")).toBe("dazed");
    expect(conditionFromEffect("失去意识")).toBe("unconscious");
    expect(conditionFromEffect("获得 6 点临时生命值")).toBeUndefined();
  });

  it("从豁免对抗文本识别要移除的状态", () => {
    expect(savedCondition("晕眩（豁免终止）")).toBe("dazed");
    expect(savedCondition("持续火焰伤害 5")).toBeUndefined();
  });
});
