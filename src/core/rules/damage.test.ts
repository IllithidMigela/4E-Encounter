import { describe, it, expect } from "vitest";
import { resolveDamage, applyTempHp, type DamageDefenses } from "./damage";

/**
 * 直接用 P0 样本 ad-09 ~ ad-24 的期望值当断言，让伤害管线成为 P0 的验收尺子。
 * 每条注释里的 [ad-XX] 对应 src/core/testing/fixtures/attackDamage.ts。
 */
describe("resolveDamage — P0 attack-damage 样本", () => {
  it("[ad-09] 火焰抗力 5：11 → 6", () => {
    expect(resolveDamage({ resistances: { fire: 5 } }, { amount: 11, types: ["fire"] }).afterMods).toBe(6);
  });

  it("[ad-10] 火焰易伤 5：11 → 16", () => {
    expect(resolveDamage({ vulnerabilities: { fire: 5 } }, { amount: 11, types: ["fire"] }).afterMods).toBe(16);
  });

  it("[ad-11] 免疫火焰：11 → 0 且标记 immune", () => {
    const r = resolveDamage({ immunities: ["fire"] }, { amount: 11, types: ["fire"] });
    expect(r.afterMods).toBe(0);
    expect(r.immune).toBe(true);
  });

  it("[ad-12] 同类抗力取最高：fire 5 + all 10 → 11 扣 10 = 1", () => {
    const r = resolveDamage({ resistances: { fire: 5, all: 10 } }, { amount: 11, types: ["fire"] });
    expect(r.resisted).toBe(10);
    expect(r.afterMods).toBe(1);
  });

  it("[ad-13] 抗力与易伤相抵：res 5 + vul 10 → 净 +5，11 → 16", () => {
    const r = resolveDamage(
      { resistances: { fire: 5 }, vulnerabilities: { fire: 10 } },
      { amount: 11, types: ["fire"] },
    );
    expect(r.resisted).toBe(5);
    expect(r.vulnBonus).toBe(10);
    expect(r.afterMods).toBe(16);
  });

  it("[ad-14] 先加易伤再减半：16 + 5 = 21 → 10", () => {
    const r = resolveDamage(
      { vulnerabilities: { cold: 5 } },
      { amount: 16, types: ["cold"], attackerWeakened: true },
    );
    expect(r.vulnBonus).toBe(5);
    expect(r.halvedWeakened).toBe(true);
    expect(r.afterMods).toBe(10);
  });

  it("[ad-15] 虚体减半：11 → 5", () => {
    const r = resolveDamage({ insubstantial: true }, { amount: 11 });
    expect(r.halvedInsubstantial).toBe(true);
    expect(r.afterMods).toBe(5);
  });

  it("[ad-16] 虚弱只削攻击伤害：attackerWeakened → 11 → 5", () => {
    expect(resolveDamage({}, { amount: 11, attackerWeakened: true }).afterMods).toBe(5);
  });

  it("[ad-19] 组合抗力全覆盖取最低：10/5 → 扣 5，15 → 10", () => {
    const r = resolveDamage(
      { resistances: { lightning: 10, thunder: 5 } },
      { amount: 15, types: ["lightning", "thunder"] },
    );
    expect(r.resisted).toBe(5);
    expect(r.afterMods).toBe(10);
  });

  it("[ad-20] 组合抗力缺一种就无效：15 → 15", () => {
    const r = resolveDamage(
      { resistances: { lightning: 10 } },
      { amount: 15, types: ["lightning", "thunder"] },
    );
    expect(r.resisted).toBe(0);
    expect(r.afterMods).toBe(15);
  });

  it("[ad-21] 组合易伤沾边即加：10 + 5 → 15", () => {
    expect(
      resolveDamage({ vulnerabilities: { fire: 5 } }, { amount: 10, types: ["fire", "radiant"] }).afterMods,
    ).toBe(15);
  });

  it("[ad-22] 只免疫组合中的一种：不免整次，10 → 10", () => {
    const r = resolveDamage({ immunities: ["fire"] }, { amount: 10, types: ["fire", "radiant"] });
    expect(r.immune).toBe(false);
    expect(r.afterMods).toBe(10);
  });

  it("[ad-23] 无视抗力只绕抗力不绕免疫", () => {
    // 有抗力 10：无视后扣全额 11
    const pierce = resolveDamage(
      { resistances: { fire: 10 } },
      { amount: 11, types: ["fire"], ignoreResistance: true },
    );
    expect(pierce.resisted).toBe(0);
    expect(pierce.afterMods).toBe(11);
    // 有免疫：无视抗力也碰不到免疫，仍为 0
    const immune = resolveDamage(
      { immunities: ["fire"] },
      { amount: 11, types: ["fire"], ignoreResistance: true },
    );
    expect(immune.immune).toBe(true);
    expect(immune.afterMods).toBe(0);
  });

  it("[ad-24] 顺序：抗力 → 虚体减半 → 临时生命", () => {
    const target: DamageDefenses = { resistances: { fire: 5 }, insubstantial: true };
    const r = resolveDamage(target, { amount: 20, types: ["fire"] });
    expect(r.resisted).toBe(5); // 20 - 5 = 15
    expect(r.halvedInsubstantial).toBe(true); // 15 → 7
    expect(r.afterMods).toBe(7);
    const after = applyTempHp({ tempHp: 3, hp: 60 }, r.afterMods);
    expect(after.tempHp).toBe(0);
    expect(after.hp).toBe(56); // 60 - (7 - 3)
  });

  it("[ad-17] 临时生命先被扣除：11 伤害，temp 3 → hp 60→52", () => {
    const r = resolveDamage({}, { amount: 11 });
    const after = applyTempHp({ tempHp: 3, hp: 60 }, r.afterMods);
    expect(after.absorbed).toBe(3);
    expect(after.tempHp).toBe(0);
    expect(after.hp).toBe(52);
  });

  it("无类型伤害不受具体类型抗力影响，但受 all 影响", () => {
    expect(resolveDamage({ resistances: { fire: 5 } }, { amount: 11 }).afterMods).toBe(11);
    expect(resolveDamage({ resistances: { all: 5 } }, { amount: 11 }).afterMods).toBe(6);
  });

  it("全免疫覆盖无类型与组合伤害", () => {
    expect(resolveDamage({ immunities: ["all"] }, { amount: 11, types: ["fire", "cold"] }).immune).toBe(true);
    expect(resolveDamage({ immunities: ["all"] }, { amount: 11 }).immune).toBe(true);
  });

  it("noMod 关闭一切修正", () => {
    const r = resolveDamage(
      { resistances: { fire: 100 }, immunities: ["fire"], insubstantial: true },
      { amount: 11, types: ["fire"], attackerWeakened: true, noMod: true },
    );
    expect(r.afterMods).toBe(11);
    expect(r.immune).toBe(false);
  });
});
