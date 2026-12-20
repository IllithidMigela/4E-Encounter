import { describe, expect, it } from "vitest";
import { resolveAttack } from "./attack";

describe("攻击判定", () => {
  it("总数等于防御即命中", () => {
    expect(resolveAttack({ d20: 11, attackBonus: 7, defense: 18 })).toBe("hit");
  });
  it("总数低于防御失手", () => {
    expect(resolveAttack({ d20: 10, attackBonus: 7, defense: 18 })).toBe("miss");
  });
  it("自然 20 自动命中，但总数不足防御时不重击", () => {
    expect(resolveAttack({ d20: 20, attackBonus: 0, defense: 30 })).toBe("hit");
  });
  it("自然 20 且总数达到防御才重击", () => {
    expect(resolveAttack({ d20: 20, attackBonus: 7, defense: 18 })).toBe("crit");
  });
  it("自然 1 自动失手，即使加值足够", () => {
    expect(resolveAttack({ d20: 1, attackBonus: 30, defense: 18 })).toBe("miss");
  });
});
