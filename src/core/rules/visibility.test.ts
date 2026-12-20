import { describe, it, expect } from "vitest";
import { concealmentOf, concealmentPenalty } from "./visibility";

describe("visibility — 隐蔽程度", () => {
  it("轻度障目 → 部分隐蔽 −2（不需要邻近）", () => {
    expect(concealmentOf({ targetObscured: "light", distance: 5 })).toBe("partial");
    expect(concealmentPenalty({ targetObscured: "light", distance: 5 })).toBe(-2);
  });

  it("重度障目且邻近 → 部分隐蔽 −2", () => {
    expect(concealmentPenalty({ targetObscured: "heavy", distance: 1 })).toBe(-2);
  });

  it("重度障目且不邻近 → 全隐蔽 −5", () => {
    expect(concealmentPenalty({ targetObscured: "heavy", distance: 2 })).toBe(-5);
  });

  it("完全障目 → 全隐蔽 −5", () => {
    expect(concealmentPenalty({ targetObscured: "total", distance: 1 })).toBe(-5);
  });

  it("隐形 → 全隐蔽 −5", () => {
    expect(concealmentPenalty({ invisible: true, distance: 1 })).toBe(-5);
  });

  it("无障目 → 无减值", () => {
    expect(concealmentPenalty({ distance: 3 })).toBe(0);
  });

  it("区域威能与近程威能不受隐蔽影响", () => {
    expect(concealmentPenalty({ targetObscured: "total", distance: 2, powerKind: "area" })).toBe(0);
    expect(concealmentPenalty({ targetObscured: "total", distance: 2, powerKind: "close" })).toBe(0);
    expect(concealmentPenalty({ targetObscured: "total", distance: 2, powerKind: "ranged" })).toBe(-5);
  });
});
