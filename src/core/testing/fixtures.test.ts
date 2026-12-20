import { describe, it, expect } from "vitest";
import { FIXTURE_GROUPS } from "./types";
import { ALL_FIXTURES, OUT_OF_SCOPE, REQUIRED_RULES } from "./fixtures";
import { coverageReport, formatManifest, formatPendingRulings, validateFixtures } from "./runScenario";

describe("P0 规则样本", () => {
  it("样本字段完整、编号唯一、覆盖键合法", () => {
    expect(validateFixtures()).toEqual([]);
  });

  it("每组场景都有样本", () => {
    expect(coverageReport().missingGroups).toEqual([]);
  });

  it("每一条必覆盖规则都至少有一个样本认领", () => {
    expect(coverageReport().missingRules).toEqual([]);
  });

  it("每个样本都有万律书或需求文档作为依据", () => {
    const bad = ALL_FIXTURES.filter(
      (fixture) => !fixture.basis.some((item) => item.source === "万律书" || item.source === "核心需求"),
    ).map((fixture) => fixture.id);
    expect(bad).toEqual([]);
  });

  it("待裁定项都写明了要裁定什么", () => {
    const bad = coverageReport()
      .pendingRulings.filter((fixture) => !fixture.ruling?.trim())
      .map((fixture) => fixture.id);
    expect(bad).toEqual([]);
    expect(formatPendingRulings()).not.toContain("undefined");
  });

  it("战斗范围外的内容有明确清单", () => {
    expect(OUT_OF_SCOPE.length).toBeGreaterThan(0);
    for (const item of OUT_OF_SCOPE) {
      expect(item.area.trim()).not.toBe("");
      expect(item.bookRef.trim()).not.toBe("");
      expect(item.reason.trim()).not.toBe("");
    }
  });

  it("规则点清单不是空的", () => {
    for (const group of FIXTURE_GROUPS) {
      expect(REQUIRED_RULES[group].length).toBeGreaterThan(0);
    }
  });

  it("样本清单可以正常生成", () => {
    const manifest = formatManifest();
    for (const fixture of ALL_FIXTURES) {
      expect(manifest).toContain(fixture.id);
    }
    expect(manifest).toContain("动作经济");
    expect(manifest).toContain("突袭轮");
  });
});
