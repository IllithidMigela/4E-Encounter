import { describe, it, expect } from "vitest";
import { applyDamageToHp, applyHealing, grantTempHp } from "./hp";

describe("hp — applyDamageToHp（D-010 / Q-003：全程记负血）", () => {
  it("PC 掉到 0 以下如实记负血（fm-10：5−8 → −3，仍濒死）", () => {
    const r = applyDamageToHp({ hp: 5, tempHp: 0, afterMods: 8, isPc: true, bloodied: 20 });
    expect(r.hp).toBe(-3);
    expect(r.lethal).toBe(false);
  });
  it("PC 单次致死记负血（fm-14：5−30 → −25）", () => {
    const r = applyDamageToHp({ hp: 5, tempHp: 0, afterMods: 30, isPc: true, bloodied: 20 });
    expect(r.hp).toBe(-25);
    expect(r.lethal).toBe(true);
  });
  it("PC 已是负血，累计伤害到负的重伤值即死亡（Q-003）", () => {
    const r = applyDamageToHp({ hp: -3, tempHp: 0, afterMods: 12, isPc: true, bloodied: 15 });
    expect(r.hp).toBe(-15);
    expect(r.lethal).toBe(true);
  });
  it("怪物归 0 即死", () => {
    const r = applyDamageToHp({ hp: 3, tempHp: 0, afterMods: 8, isPc: false, bloodied: 30 });
    expect(r.hp).toBe(0);
    expect(r.lethal).toBe(true);
  });
  it("临时生命在修正后吸收（ad-24：60 / temp3 / afterMods7 → hp56 temp0）", () => {
    const r = applyDamageToHp({ hp: 60, tempHp: 3, afterMods: 7, isPc: false, bloodied: 30 });
    expect(r.tempHp).toBe(0);
    expect(r.absorbed).toBe(3);
    expect(r.hp).toBe(56);
  });
  it("无修正伤害原样扣", () => {
    const r = applyDamageToHp({ hp: 40, tempHp: 0, afterMods: 6, isPc: true, bloodied: 20 });
    expect(r.hp).toBe(34);
  });
});

describe("hp — 治疗与临时生命", () => {
  it("applyHealing 不超过上限", () => {
    expect(applyHealing(30, 40, 20)).toBe(40);
    expect(applyHealing(0, 40, 10)).toBe(10);
  });
  it("濒死（负血）受治疗从 0 起算", () => {
    expect(applyHealing(-4, 40, 10)).toBe(10);
    expect(applyHealing(-15, 40, 6)).toBe(6);
    expect(applyHealing(-4, 40, 100)).toBe(40);
  });
  it("grantTempHp 取最高不累加（ad-18）", () => {
    expect(grantTempHp(3, 10)).toBe(10);
    expect(grantTempHp(10, 4)).toBe(10);
  });
});
