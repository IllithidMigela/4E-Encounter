import { describe, it, expect } from "vitest";
import { hasCondition, expiredEffects, pruneExpired, type ActiveEffect } from "./state";
import type { Expiry } from "./expiry";
import { expireAt, neverExpire, expireOnSave } from "./expiry";

const cond = (id: string, condition: string, expiry: Expiry = neverExpire()): ActiveEffect => ({
  id, name: condition, kind: "condition", condition, expiry,
});

describe("state — ActiveEffect", () => {
  it("hasCondition 按 condition 关键词查", () => {
    const effects = [cond("w", "weakened"), cond("d", "deafened")];
    expect(hasCondition(effects, "weakened")).toBe(true);
    expect(hasCondition(effects, "dying")).toBe(false);
  });
  it("expiredEffects / pruneExpired 只清理时间到期的，保留 save 与永久", () => {
    const effects: ActiveEffect[] = [
      cond("a", "到点消失", expireAt({ round: 2, step: 0 })),
      cond("b", "豁免结束", expireOnSave("end", 10)),
      cond("c", "永久", neverExpire()),
    ];
    const expired = expiredEffects(effects, { round: 2, step: 0 });
    expect(expired.map((e) => e.id)).toEqual(["a"]);
    const rest = pruneExpired(effects, { round: 2, step: 0 });
    expect(rest.map((e) => e.id)).toEqual(["b", "c"]);
  });
  it("未到点不清理", () => {
    const effects = [cond("a", "x", expireAt({ round: 5, step: 0 }))];
    expect(pruneExpired(effects, { round: 2, step: 0 })).toHaveLength(1);
  });
});
