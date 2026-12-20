import { describe, it, expect } from "vitest";
import { ongoingByType, ongoingTypeFromLabel, parseOngoing } from "./ongoing";

describe("持续伤害解析", () => {
  it("解析带类型的持续伤害", () => {
    expect(parseOngoing(["持续火焰伤害 5"])).toEqual([{ type: "fire", amount: 5 }]);
    expect(parseOngoing(["持续闪电伤害 5"])).toEqual([{ type: "lightning", amount: 5 }]);
  });

  it("无类型持续伤害归到 untyped", () => {
    expect(parseOngoing(["持续伤害 10（无类型）"])).toEqual([{ type: "untyped", amount: 10 }]);
    expect(ongoingTypeFromLabel("")).toBe("untyped");
    expect(ongoingTypeFromLabel("无类型")).toBe("untyped");
  });

  it("忽略普通状态", () => {
    expect(parseOngoing(["虚弱", "dazed", "持续火焰伤害 5"])).toHaveLength(1);
  });

  it("同类型只取最高", () => {
    const merged = ongoingByType([
      { type: "untyped", amount: 10 },
      { type: "untyped", amount: 5 },
    ]);
    expect(merged).toEqual([{ type: "untyped", amount: 10 }]);
  });

  it("不同类型分别保留", () => {
    const merged = ongoingByType([
      { type: "untyped", amount: 5 },
      { type: "lightning", amount: 5 },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.map((e) => e.amount).reduce((a, b) => a + b, 0)).toBe(10);
  });
});
