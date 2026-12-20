import { describe, expect, it } from "vitest";
import type { AttackOption, Combatant, CombatantStats } from "../types";
import {
  buildAttackModel,
  damageProfile,
  expectedDamage,
  extractCapabilities,
  groupSummary,
  hitChance,
  inferDamageFromText,
  initiativeWinProb,
  neededLabel,
  roundsToDefeat,
} from "./calc";
import {
  adjustMonsterLevel,
  allowedBoostCount,
  difficultyOf,
  encounterBudget,
  encounterLevelFromXp,
  encounterXp,
  evaluateEncounter,
  evaluateTemplate,
  monsterXp,
  normalizeBoosts,
  partyLevelOf,
  soloHpMult,
  templateAttackFallback,
  templateDefenses,
  templateHp,
  tierHpMult,
  tierXpFactor,
} from "./assess";

function atk(over: Partial<AttackOption> = {}): AttackOption {
  return {
    key: "a1",
    name: "爪击",
    kind: "standard",
    range: "近战1",
    target: "一个生物",
    attack: 10,
    defense: "ac",
    damageExpr: "1d8+4",
    effectText: "",
    ...over,
  };
}

type Target = Pick<Combatant, "ac" | "fort" | "ref" | "will" | "resistances" | "vulnerabilities" | "immunities" | "insubstantial">;
function target(over: Partial<Target> = {}): Target {
  return { ac: 20, fort: 18, ref: 18, will: 17, ...over };
}

describe("演算 · 命中概率", () => {
  it("d20+加值 对防御；天然 1 必失手、天然 20 必命中且重击", () => {
    // +10 对 AC 20：需掷 10+ → 10..19 十面普通命中 + 天然 20 重击 = 55%
    const h = hitChance(10, 20);
    expect(h.need).toBe(10);
    expect(h.pHit).toBeCloseTo(0.55);
    expect(h.pNormal).toBeCloseTo(0.5);
    expect(h.pCrit).toBeCloseTo(0.05);
    expect(h.pMiss).toBeCloseTo(0.45);

    // 加值再高也有 5% 失手（天然 1）
    expect(hitChance(30, 10).pHit).toBeCloseTo(0.95);
    expect(hitChance(30, 10).need).toBe(-20);
    expect(neededLabel(-20)).toContain("2+");

    // 只有天然 20 能命中
    const only20 = hitChance(0, 21);
    expect(only20.pHit).toBeCloseTo(0.05);
    expect(only20.pNormal).toBe(0);
    expect(neededLabel(only20.need)).toBe("仅天然 20");

    // 恰好 20 可命中（非重击面 20 之外无普通命中）
    expect(hitChance(0, 20).pHit).toBeCloseTo(0.05);
    expect(hitChance(0, 19).pHit).toBeCloseTo(0.1);
  });

  it("情境调整直接作用于攻击骰", () => {
    expect(hitChance(10, 20, { mod: 2 }).pHit).toBeCloseTo(0.65); // 战斗优势 +2
    expect(hitChance(10, 20, { mod: -2 }).pHit).toBeCloseTo(0.45); // 掩护/隐蔽 -2
    expect(hitChance(10, 20, { mod: -5 }).pHit).toBeCloseTo(0.30); // 超级掩护 -5：有效 +5，需 15+ → 5 面 + 天然20
  });

  it("双骰取高：命中率 1-(1-p)²，重击率为至少一枚天然 20", () => {
    const single = hitChance(10, 20);
    const dbl = hitChance(10, 20, { doubleRoll: true });
    expect(dbl.pHit).toBeCloseTo(1 - (1 - single.pHit) ** 2);
    expect(dbl.pCrit).toBeCloseTo(1 - 0.95 ** 2);
    expect(dbl.pNormal).toBeCloseTo(dbl.pHit - dbl.pCrit);
    expect(dbl.pMiss).toBeCloseTo(single.pMiss ** 2);
  });
});

describe("演算 · 伤害表达式", () => {
  it("解析 期望/最低/最高 与 重击取满", () => {
    const d = damageProfile("2d6+4");
    expect(d.parsed).toBe(true);
    expect(d.min).toBe(6);
    expect(d.avg).toBeCloseTo(11);
    expect(d.max).toBe(16);
    expect(d.crit).toBe(16);
    expect(d.hasCritExpr).toBe(false);

    const c = damageProfile("2d6+4", "3d6+8");
    expect(c.hasCritExpr).toBe(true);
    expect(c.crit).toBe(26);

    expect(damageProfile("若干").parsed).toBe(false);
    expect(damageProfile("3 火焰").avg).toBe(3);
  });
});

describe("演算 · 期望伤害", () => {
  it("普通期望 = 普通命中×均伤 + 重击×重击伤害", () => {
    // 纯数值 10（无骰）：命中 55%、重击 5%
    const out = expectedDamage([], atk({ attack: 10, damageExpr: "10" }), target({ ac: 20 }));
    expect(out.computable).toBe(true);
    expect(out.expected).toBeCloseTo(0.5 * 10 + 0.05 * 10);
    expect(out.expectedRaw).toBeCloseTo(out.expected);
  });

  it("失手半伤：先应用抗力/易伤再取半（D-089）", () => {
    const raw = expectedDamage([], atk({ attack: 10, damageExpr: "10", halfDamageOnMiss: true }), target({ ac: 20 }));
    // 0.5*10 + 0.05*10 + 0.45*5 = 7.75
    expect(raw.expected).toBeCloseTo(0.5 * 10 + 0.05 * 10 + 0.45 * 5);

    const resisted = expectedDamage(
      [],
      atk({ attack: 10, damageExpr: "10", halfDamageOnMiss: true }),
      target({ ac: 20, resistances: { fire: 5 }, vulnerabilities: { fire: 2 } }),
    );
    // 无类型伤害不吃火焰抗力/易伤：仍 7.75
    expect(resisted.expected).toBeCloseTo(7.75);

    const typed = expectedDamage(
      [],
      atk({ attack: 10, damageExpr: "10", halfDamageOnMiss: true, damageType: "fire" }),
      target({ ac: 20, resistances: { fire: 5 } }),
    );
    // 普通/重击：10-5=5；失手半伤：floor((10-5)/2)=2
    expect(typed.expected).toBeCloseTo(0.5 * 5 + 0.05 * 5 + 0.45 * 2);
  });

  it("免疫、虚体与易伤按目标属性修正", () => {
    const immune = expectedDamage([], atk({ damageExpr: "10", damageType: "fire" }), target({ immunities: ["fire"] }));
    expect(immune.expected).toBe(0);

    const insub = expectedDamage([], atk({ attack: 10, damageExpr: "10" }), target({ ac: 20, insubstantial: true }));
    // 每次受伤减半：普通 5、重击 5
    expect(insub.expected).toBeCloseTo(0.5 * 5 + 0.05 * 5);

    const vuln = expectedDamage([], atk({ attack: 10, damageType: "cold", damageExpr: "10" }), target({ ac: 20, vulnerabilities: { cold: 3 } }));
    expect(vuln.expected).toBeCloseTo(0.5 * 13 + 0.05 * 13);
  });

  it("多重攻击按段分别结算：multiHits 与 multiRefs", () => {
    const two = atk({ attack: 10, damageExpr: "10", multiHits: 2 });
    const m = buildAttackModel(two, [two]);
    expect(m.damaging).toBe(true);
    expect(m.segments.length).toBe(2);
    const out = expectedDamage([two], m, target({ ac: 20 }));
    expect(out.segments).toBe(2);
    expect(out.expected).toBeCloseTo(2 * (0.5 * 10 + 0.05 * 10));

    const claw = atk({ key: "claw", name: "爪击", attack: 10, damageExpr: "10" });
    const multi = atk({ key: "double", name: "双重爪击", attack: null, damageExpr: "", multiRefs: [{ name: "爪击", count: 2 }] });
    const mm = buildAttackModel(multi, [claw, multi]);
    expect(mm.damaging).toBe(true);
    expect(mm.segments.length).toBe(2);
    expect(mm.attackBonus).toBe(10);
  });

  it("结构化伤害为空时，仅从命中文本开头的即时伤害保守推断", () => {
    expect(inferDamageFromText(atk({ damageExpr: "", hit: "15点毒素伤害，且目标迟缓" }))).toBe("15");
    expect(inferDamageFromText(atk({ damageExpr: "", hit: "2d12 + 9伤害。" }))).toBe("2d12+9");
    expect(inferDamageFromText(atk({ damageExpr: "", hit: "目标受到10点火焰伤害" }))).toBe("10");
    // 持续伤害不是命中即时伤害
    expect(inferDamageFromText(atk({ damageExpr: "", hit: "目标受到20点持续毒素伤害且虚弱" }))).toBeNull();
    // 条件性伤害（每次豁免失败 / 后续触发）不推断
    expect(inferDamageFromText(atk({ damageExpr: "", hit: "目标被支配（豁免终止） 每次豁免失败：目标受到15点心灵伤害" }))).toBeNull();
    expect(inferDamageFromText(atk({ damageExpr: "", hit: "该食人魔推动目标一格并击倒它。然后该食人魔快步一格。该食人魔可以造成 1d8伤害" }))).toBeNull();
    // 推断出的伤害照常参与期望，并带 inferred 标记
    const a = atk({ damageExpr: "", hit: "6伤害，以及 2 点持续毒素伤害（豁免终止）" });
    const m = buildAttackModel(a, [a]);
    expect(m.damaging).toBe(true);
    expect(m.segments[0].damage.inferred).toBe(true);
    const out = expectedDamage([a], m, target({ ac: 20 }));
    expect(out.expected).toBeCloseTo(0.5 * 6 + 0.05 * 6);
  });

  it("攻击加值随等级或伤害无法解析时标记为不可计算", () => {
    const varAtk = atk({ attack: null, attackVar: true });
    const mv = buildAttackModel(varAtk, [varAtk]);
    expect(mv.damaging).toBe(false);
    expect(expectedDamage([varAtk], mv, target()).computable).toBe(false);

    const badDmg = atk({ damageExpr: "见描述" });
    expect(expectedDamage([badDmg], badDmg, target()).computable).toBe(false);

    const trait = atk({ attack: null, damageExpr: "", kind: "trait" });
    const mt = buildAttackModel(trait, [trait]);
    expect(mt.rollable).toBe(false);
    expect(expectedDamage([trait], mt, target()).issue).toContain("无攻击骰");
  });

  it("击杀轮数：总生命 ÷ 每轮期望", () => {
    expect(roundsToDefeat(10, 45)).toBeCloseTo(4.5);
    expect(roundsToDefeat(0, 45)).toBeNull();
    expect(roundsToDefeat(10, 0)).toBeNull();
  });
});

describe("演算 · 先攻胜率（附录1 口径）", () => {
  it("同位先攻对称 50%；加值更高胜率更高；平手按加值高者先", () => {
    expect(initiativeWinProb(5, 5)).toBeCloseTo(0.5);
    expect(initiativeWinProb(10, 4)).toBeGreaterThan(0.5);
    expect(initiativeWinProb(4, 10)).toBeLessThan(0.5);
    expect(initiativeWinProb(10, 4) + initiativeWinProb(4, 10)).toBeCloseTo(1);
    // 差 1 点时，平手骰面里 5% 由加值高者获胜 → 略高于 50%
    expect(initiativeWinProb(6, 5)).toBeGreaterThan(0.5);
  });

  it("取10：把骰面视为 10 后重算", () => {
    const take = initiativeWinProb(4, 0, { takeTen: true });
    // 我方总计恒为 14；对方 d20+0 大于 14 才先手（15..20 共 6 面）；等于 14 时我方加值高先手 → 14/20=70%
    expect(take).toBeCloseTo(14 / 20);
  });
});

describe("演算 · 能力归类与群体摘要", () => {
  it("从攻击文本与语义效果提取能力并保留来源", () => {
    const attacks: AttackOption[] = [
      atk({ key: "a", name: "震慑重击", effectText: "目标被震慑直到其下回合结束" }),
      atk({ key: "b", name: "火焰喷吐", range: "近程爆发3", target: "爆发范围内的所有敌人", damageType: "fire", effectText: "造成 5 点持续伤害（豁免终止）" }),
      atk({ key: "c", name: "战吼", kind: "minor", attack: null, damageExpr: "", effectText: "你与所有盟友在攻击骰上获得 +2 加值，并恢复 10 点生命值" }),
      atk({ key: "e", name: "治愈之言", kind: "minor", range: "近程爆发5", target: "爆发范围内的一个盟友", attack: null, damageExpr: "", effectText: "目标恢复 2d6+8 点生命值" }),
      atk({ key: "d", name: "保护", kind: "immediate", attack: null, damageExpr: "", effectText: "目标获得 5 点抗性，持续到其下回合结束" }),
    ];
    const caps = extractCapabilities(attacks);
    const byKey = Object.fromEntries(caps.map((c) => [c.key, c.powers]));
    expect(byKey.hardControl).toContain("震慑重击");
    expect(byKey.ongoing).toContain("火焰喷吐");
    expect(byKey.area).toContain("火焰喷吐");
    expect(byKey.heal).toContain("战吼");
    expect(byKey.heal).toContain("治愈之言");
    expect(byKey.defense).toContain("保护");
    // 纯治疗的近程爆发是辅助范围，不算范围攻击
    expect(byKey.area).not.toContain("治愈之言");
  });

  it("群体摘要：人数、总生命、平均防御与先攻", () => {
    const list = [
      { maxHp: 40, ac: 18, fort: 16, ref: 15, will: 14, init: 4 },
      { maxHp: 60, ac: 20, fort: 18, ref: 17, will: 16, init: 6 },
    ];
    const s = groupSummary(list);
    expect(s.count).toBe(2);
    expect(s.totalHp).toBe(100);
    expect(s.avgAc).toBe(19);
    expect(s.avgInit).toBe(5);
    expect(groupSummary([]).count).toBe(0);
  });
});

function libMonster(over: Partial<CombatantStats> & { attacks: AttackOption[] }): CombatantStats {
  return {
    kind: "monster",
    name: "样本怪",
    level: 5,
    tier: "",
    role: "蛮战",
    maxHp: 60,
    bloodied: 30,
    hp: 60,
    tempHp: 0,
    surgeValue: 15,
    ac: 17,
    fort: 17,
    ref: 17,
    will: 17,
    init: 4,
    speed: 6,
    size: 1,
    ...over,
  } as CombatantStats;
}

function pc(over: Partial<Combatant> & { attacks: AttackOption[] }): Combatant {
  return {
    cid: "p1",
    name: "测试玩家",
    kind: "pc",
    level: 5,
    pos: null,
    conditions: [],
    initResult: null,
    maxHp: 50,
    bloodied: 25,
    hp: 50,
    tempHp: 0,
    surgeValue: 12,
    ac: 18,
    fort: 16,
    ref: 15,
    will: 14,
    init: 5,
    speed: 6,
    size: 1,
    ...over,
  } as Combatant;
}

function monster(over: Partial<Combatant> & { attacks: AttackOption[] }): Combatant {
  return {
    cid: "m1",
    name: "测试怪",
    kind: "monster",
    pos: null,
    conditions: [],
    initResult: null,
    level: 5,
    role: "蛮战",
    maxHp: 60,
    bloodied: 30,
    hp: 60,
    tempHp: 0,
    surgeValue: 15,
    ac: 17,
    fort: 17,
    ref: 17,
    will: 17,
    init: 4,
    speed: 6,
    size: 1,
    ...over,
  } as Combatant;
}

const monsterAtk = atk({ name: "重击", attack: 12, defense: "ac", damageExpr: "1d6+5" });
const lib = [
  libMonster({ name: "样本A", maxHp: 60, attacks: [monsterAtk] }),
  libMonster({ name: "样本B", maxHp: 64, attacks: [monsterAtk] }),
  libMonster({ name: "杂兵C", tier: "杂兵", maxHp: 15, attacks: [monsterAtk] }),
];

/* ---------- 旧有：概率、伤害、能力、先攻 ---------- */

describe("演算 · 命中概率", () => {
  it("d20+加值 对防御；天然 1 必失手、天然 20 必命中且重击", () => {
    const h = hitChance(10, 20);
    expect(h.need).toBe(10);
    expect(h.pHit).toBeCloseTo(0.55);
    expect(h.pNormal).toBeCloseTo(0.5);
    expect(h.pCrit).toBeCloseTo(0.05);
    expect(h.pMiss).toBeCloseTo(0.45);

    expect(hitChance(30, 10).pHit).toBeCloseTo(0.95);
    expect(hitChance(30, 10).need).toBe(-20);
    expect(neededLabel(-20)).toContain("2+");

    const only20 = hitChance(0, 21);
    expect(only20.pHit).toBeCloseTo(0.05);
    expect(only20.pNormal).toBe(0);
    expect(neededLabel(only20.need)).toBe("仅天然 20");

    expect(hitChance(0, 20).pHit).toBeCloseTo(0.05);
    expect(hitChance(0, 19).pHit).toBeCloseTo(0.1);
  });

  it("情境调整直接作用于攻击骰", () => {
    expect(hitChance(10, 20, { mod: 2 }).pHit).toBeCloseTo(0.65);
    expect(hitChance(10, 20, { mod: -2 }).pHit).toBeCloseTo(0.45);
    expect(hitChance(10, 20, { mod: -5 }).pHit).toBeCloseTo(0.3);
  });

  it("双骰取高：命中率 1-(1-p)²，重击率为至少一枚天然 20", () => {
    const single = hitChance(10, 20);
    const dbl = hitChance(10, 20, { doubleRoll: true });
    expect(dbl.pHit).toBeCloseTo(1 - (1 - single.pHit) ** 2);
    expect(dbl.pCrit).toBeCloseTo(1 - 0.95 ** 2);
    expect(dbl.pNormal).toBeCloseTo(dbl.pHit - dbl.pCrit);
    expect(dbl.pMiss).toBeCloseTo(single.pMiss ** 2);
  });
});

describe("演算 · 伤害表达式", () => {
  it("解析 期望/最低/最高 与重击取满", () => {
    const d = damageProfile("2d6+4");
    expect(d.parsed).toBe(true);
    expect(d.min).toBe(6);
    expect(d.avg).toBeCloseTo(11);
    expect(d.max).toBe(16);
    expect(d.crit).toBe(16);
    expect(d.hasCritExpr).toBe(false);

    const c = damageProfile("2d6+4", "3d6+8");
    expect(c.hasCritExpr).toBe(true);
    expect(c.crit).toBe(26);

    expect(damageProfile("若干").parsed).toBe(false);
    expect(damageProfile("3 火焰").avg).toBe(3);
  });
});

describe("演算 · 期望伤害", () => {
  it("普通期望 = 普通命中×均伤 + 重击×重击伤害", () => {
    const out = expectedDamage([], atk({ attack: 10, damageExpr: "10" }), target({ ac: 20 }));
    expect(out.computable).toBe(true);
    expect(out.expected).toBeCloseTo(0.5 * 10 + 0.05 * 10);
    expect(out.expectedRaw).toBeCloseTo(out.expected);
  });

  it("失手半伤：先应用抗力/易伤再取半（D-089）", () => {
    const raw = expectedDamage([], atk({ attack: 10, damageExpr: "10", halfDamageOnMiss: true }), target({ ac: 20 }));
    expect(raw.expected).toBeCloseTo(0.5 * 10 + 0.05 * 10 + 0.45 * 5);

    const resisted = expectedDamage(
      [],
      atk({ attack: 10, damageExpr: "10", halfDamageOnMiss: true }),
      target({ ac: 20, resistances: { fire: 5 }, vulnerabilities: { fire: 2 } }),
    );
    expect(resisted.expected).toBeCloseTo(7.75);
  });
});

describe("演算 · 能力归类与先攻", () => {
  it("从威能文本/效果提取能力标签", () => {
    const caps = extractCapabilities([
      atk({ name: "震慑打击", effectText: "目标被震慑", effectSpecs: [{ kind: "condition", condition: "stunned" } as never] }),
      atk({ name: "火焰吐息", effectText: "持续伤害 5", range: "近程爆发2", damageExpr: "2d6" }),
    ]);
    expect(caps.some((c) => c.key === "hardControl")).toBe(true);
    expect(caps.some((c) => c.key === "ongoing")).toBe(true);
  });

  it("先攻胜率：同加值约 50%，加值高者更高；取10", () => {
    expect(initiativeWinProb(5, 5)).toBeCloseTo(0.5);
    expect(initiativeWinProb(8, 4)).toBeGreaterThan(0.55);
    expect(initiativeWinProb(4, 8)).toBeLessThan(0.4);
    // 取10 把骰面固定为 10：对高先攻对手（+8）反而更差：总计 14，对手 +8 需 b≥7 即先手 → 胜率 5/20
    expect(initiativeWinProb(4, 8, { takeTen: true })).toBeCloseTo(5 / 20);
  });

  it("击杀轮数与群体摘要；空列表不除零", () => {
    expect(roundsToDefeat(10, 100)).toBeCloseTo(10);
    expect(roundsToDefeat(0, 100)).toBeNull();
    expect(roundsToDefeat(10, 0)).toBeNull();

    const s = groupSummary([
      { maxHp: 50, ac: 18, fort: 16, ref: 15, will: 14, init: 4 },
      { maxHp: 60, ac: 20, fort: 18, ref: 17, will: 16, init: 6 },
    ]);
    expect(s.count).toBe(2);
    expect(s.totalHp).toBe(110);
    expect(s.avgAc).toBe(19);
    expect(groupSummary([]).count).toBe(0);
  });

  it("inferDamageFromText 只接受命中文本开头的即时伤害", () => {
    expect(inferDamageFromText(atk({ hit: "2d6+5 的伤害，目标被击倒" }))).toBe("2d6+5");
    expect(inferDamageFromText(atk({ hit: "目标持续受到 5 点火焰伤害" }))).toBeNull();
  });

  it("buildAttackModel 分段与不可计算标注", () => {
    const m = buildAttackModel(atk({ multiHits: 2 }), []);
    expect(m.segments.length).toBe(2);
    const noDmg = buildAttackModel(atk({ damageExpr: "" }), []);
    expect(noDmg.damaging).toBe(false);
  });
});

/* ---------- 模板（《城主手册》口径） ---------- */

describe("演算 · 模板防御、类型与生命（城主手册口径）", () => {
  it("AC = 14 + 等级 + 职能修正；NAD = 12 + 等级", () => {
    expect(templateDefenses({ level: 5, role: "游击", tier: "normal", boosts: [] })).toEqual({ ac: 19, fort: 17, ref: 17, will: 17 });
    expect(templateDefenses({ level: 5, role: "控制", tier: "normal", boosts: [] }).ac).toBe(19);
    expect(templateDefenses({ level: 5, role: "护卫", tier: "normal", boosts: [] }).ac).toBe(21);
    expect(templateDefenses({ level: 5, role: "蛮战", tier: "normal", boosts: [] }).ac).toBe(17);
    expect(templateDefenses({ level: 5, role: "远程", tier: "normal", boosts: [] }).ac).toBe(17);
    expect(templateDefenses({ level: 5, role: "", tier: "normal", boosts: [] }).ac).toBe(19);
    // 去掉「（头目）」副标签后仍按职能修正
    expect(templateDefenses({ level: 8, role: "护卫（头目）", tier: "normal", boosts: [] }).ac).toBe(24);
  });

  it("精英：三项防御（含 AC）+2；独战：四项防御 +2；普通无加成", () => {
    expect(allowedBoostCount("normal")).toBe(0);
    expect(allowedBoostCount("elite")).toBe(3);
    expect(allowedBoostCount("solo")).toBe(4);
    // 精英强制含 AC：即使只传 fort/ref 也会把 AC 补进来
    expect(normalizeBoosts("elite", ["fort", "ref"])).toEqual(["ac", "fort", "ref"]);
    expect(normalizeBoosts("elite", ["ac", "will"])).toEqual(["ac", "will", "fort"]);
    expect(normalizeBoosts("solo", [])).toEqual(["ac", "fort", "ref", "will"]);
    expect(normalizeBoosts("normal", ["ac", "fort"])).toEqual([]);

    const elite = templateDefenses({ level: 5, role: "蛮战", tier: "elite", boosts: ["ac", "ref", "will"] });
    expect(elite).toEqual({ ac: 19, fort: 17, ref: 19, will: 19 });
    const solo = templateDefenses({ level: 5, role: "护卫", tier: "solo", boosts: [] });
    expect(solo).toEqual({ ac: 23, fort: 19, ref: 19, will: 19 });
    // 普通怪即使传了 boosts 也不享受
    expect(templateDefenses({ level: 10, role: "控制", tier: "normal", boosts: ["ac", "fort"] })).toEqual({ ac: 24, fort: 22, ref: 22, will: 22 });
  });

  it("生命倍率：精英 ×2；独战 ×4（10 级及以下）/ ×5（11 级起）", () => {
    expect(tierHpMult("normal", 5)).toBe(1);
    expect(tierHpMult("elite", 5)).toBe(2);
    expect(tierHpMult("solo", 10)).toBe(4);
    expect(tierHpMult("solo", 11)).toBe(5);
    expect(soloHpMult(5)).toBe(4);
    expect(soloHpMult(15)).toBe(5);
  });

  it("模板生命优先取怪物库中位，无样本按职能公式兜底并标注来源", () => {
    const info = templateHp(lib, 5, "蛮战", "normal");
    expect(info.source).toBe("library");
    expect(info.count).toBe(2);
    expect(info.baseHp).toBe(62);
    expect(info.hp).toBe(62);
    expect(templateHp(lib, 5, "蛮战", "elite").hp).toBe(124);
    expect(templateHp(lib, 5, "蛮战", "solo").hp).toBe(248);

    const empty = templateHp([], 5, "蛮战", "normal");
    // 手册公式：10 + 体质调整 2 + 5×10 = 62
    expect(empty.source).toBe("formula");
    expect(empty.count).toBe(0);
    expect(empty.hp).toBe(62);
    // 无职能用默认 8 / 8
    expect(templateHp([], 5, "", "normal").hp).toBe(8 + 2 + 5 * 8);

    // 11 级独战 ×5
    const lib11 = [libMonster({ level: 11, maxHp: 80, attacks: [monsterAtk] }), libMonster({ level: 11, maxHp: 84, attacks: [monsterAtk] }), libMonster({ level: 11, maxHp: 82, attacks: [monsterAtk] })];
    const solo11 = templateHp(lib11, 11, "蛮战", "solo");
    expect(solo11.baseHp).toBe(82);
    expect(solo11.hp).toBe(410);
  });

  it("模板攻击兜底按职能表：攻击 = 等级 + 偏移，伤害取普通/高列", () => {
    const bruiser = templateAttackFallback(5, "蛮战");
    expect(bruiser.attack).toBe(8);
    expect(bruiser.damageExpr).toBe("2d8+4");
    const soldier = templateAttackFallback(5, "护卫");
    expect(soldier.attack).toBe(12);
    expect(soldier.defense).toBe("ac");
    expect(soldier.damageExpr).toBe("1d10+4");
    const blank = templateAttackFallback(8, "");
    expect(blank.attack).toBe(13);
    expect(blank.damageExpr).toBe("2d6+5");
  });
});

describe("演算 · 模板推演 evaluateTemplate", () => {
  it("单人击杀轮数、承伤、情景区间、数量与折损系数", () => {
    const player = pc({ attacks: [atk({ attack: 10, damageExpr: "1d8+4" })] });
    const r = evaluateTemplate({ pcs: [player], library: lib, level: 5, role: "蛮战", tier: "normal", boosts: [] });
    expect(r.attackSampleCount).toBe(2);
    expect(r.attackSource).toBe("library");
    expect(r.hp).toBe(62);
    expect(r.defenses.ac).toBe(17);
    const p = r.players[0];
    // 玩家 +10 vs AC17：需 7+ → 普通 13 面 .65、重击 .05；期望 = .65×8.5 + .05×12 = 6.125
    expect(p.dpr.baseline).toBeCloseTo(6.125);
    expect(p.killRounds.baseline).toBeCloseTo(62 / 6.125);
    // 怪物 +12 vs AC18：需 6+ → 期望 = .7×8.5 + .05×11 = 6.5
    expect(p.taken.baseline).toBeCloseTo(6.5);
    expect(p.takenSingle.baseline).toBeCloseTo(6.5);
    expect(p.surviveRounds.baseline).toBeCloseTo(50 / 6.5);
    expect(p.risk).toBe("danger");
    expect(p.killRounds.optimistic!).toBeLessThan(p.killRounds.baseline!);
    expect(p.killRounds.pessimistic!).toBeGreaterThan(p.killRounds.baseline!);
    expect(p.taken.optimistic!).toBeLessThan(p.taken.baseline!);
    expect(p.taken.pessimistic!).toBeGreaterThan(p.taken.baseline!);
    // 玩家乐观：攻击 +2 → 需 5+ .75、伤害×1.2 → (.75×8.5 + .05×12)×1.2
    expect(p.dpr.optimistic).toBeCloseTo((0.75 * 8.5 + 0.05 * 12) * 1.2);
    expect(r.teamKillRounds.baseline).toBeCloseTo(62 / 6.125);
  });

  it("数量 ×2：总生命翻倍、清场轮数翻倍、集火承伤翻倍，单只承伤不变", () => {
    const player = pc({ attacks: [atk({ attack: 10, damageExpr: "1d8+4" })] });
    const one = evaluateTemplate({ pcs: [player], library: lib, level: 5, role: "蛮战", tier: "normal", boosts: [] });
    const two = evaluateTemplate({ pcs: [player], library: lib, level: 5, role: "蛮战", tier: "normal", boosts: [], count: 2 });
    expect(two.hp).toBe(one.hp);
    expect(two.totalHp).toBe(one.hp * 2);
    expect(two.teamKillRounds.baseline).toBeCloseTo(one.teamKillRounds.baseline! * 2);
    expect(two.players[0].taken.baseline).toBeCloseTo(one.players[0].taken.baseline! * 2);
    expect(two.players[0].takenSingle.baseline).toBeCloseTo(one.players[0].taken.baseline!);
    expect(two.players[0].surviveRounds.baseline).toBeCloseTo((one.players[0].surviveRounds.baseline ?? 0) / 2);
    // 数量被夹在 1–20
    expect(evaluateTemplate({ pcs: [player], library: lib, level: 5, role: "蛮战", tier: "normal", boosts: [], count: 0 }).count).toBe(1);
  });

  it("覆盖率、折损系数、手动生命与安全档", () => {
    const player = pc({ maxHp: 200, attacks: [atk({ attack: 10, damageExpr: "1d8+4" })] });
    // 玩家战斗优势覆盖 100% = 始终 +2：+12 vs AC17 → 需 5+ .75
    const cov = evaluateTemplate({ pcs: [player], library: lib, level: 5, role: "蛮战", tier: "normal", boosts: [], playerCoverage: 1 });
    expect(cov.players[0].dpr.baseline).toBeCloseTo(0.75 * 8.5 + 0.05 * 12);
    // 覆盖率 50% 线性加权
    const half = evaluateTemplate({ pcs: [player], library: lib, level: 5, role: "蛮战", tier: "normal", boosts: [], playerCoverage: 0.5 });
    expect(half.players[0].dpr.baseline).toBeCloseTo((6.125 + (0.75 * 8.5 + 0.05 * 12)) / 2);
    // 有效输出率 50%
    const eff = evaluateTemplate({ pcs: [player], library: lib, level: 5, role: "蛮战", tier: "normal", boosts: [], teamEfficiency: 0.5 });
    expect(eff.players[0].dpr.baseline).toBeCloseTo(6.125 * 0.5);
    expect(eff.players[0].killRounds.baseline).toBeCloseTo((62 / 6.125) * 2);
    // 怪物有效行动率 50%
    const mEff = evaluateTemplate({ pcs: [player], library: lib, level: 5, role: "蛮战", tier: "normal", boosts: [], monsterEfficiency: 0.5 });
    expect(mEff.players[0].taken.baseline).toBeCloseTo(3.25);
    // 手动生命
    const hpOver = evaluateTemplate({ pcs: [player], library: lib, level: 5, role: "蛮战", tier: "normal", boosts: [], hpOverride: 124 });
    expect(hpOver.hp).toBe(124);
    expect(hpOver.players[0].killRounds.baseline).toBeCloseTo(124 / 6.125);
    // 200 血：击杀 124/6.125≈20.24 / 单只可撑 200/6.5≈30.77 → 比值 0.66 → 吃力
    expect(hpOver.players[0].risk).toBe("strained");
  });

  it("怪物库为空：攻击与生命按手册公式兜底并明确标注，不编造 0", () => {
    const player = pc({ attacks: [atk({ attack: 10, damageExpr: "1d8+4" })] });
    const r = evaluateTemplate({ pcs: [player], library: [], level: 5, role: "蛮战", tier: "elite", boosts: ["ac", "fort", "ref"], hpOverride: 100 });
    expect(r.attackSource).toBe("table");
    expect(r.attackSampleCount).toBe(0);
    expect(r.hpSource).toBe("formula");
    expect(r.hp).toBe(100); // 手动覆盖
    // 兜底攻击：+8 vs AC18 → 需 10+ → .5×13 + .05×20 = 7.5（2d8+4 均 13 满 20）
    expect(r.players[0].takenSingle.baseline).toBeCloseTo(7.5);
    expect(r.players[0].taken.baseline).toBeCloseTo(7.5);
    // 精英 +2 后 AC = 17+2=19
    expect(r.defenses.ac).toBe(19);
    // 不手动改生命：公式 62 × 2 = 124
    const auto = evaluateTemplate({ pcs: [player], library: [], level: 5, role: "蛮战", tier: "elite", boosts: [] });
    expect(auto.hp).toBe(124);
    expect(auto.hpSource).toBe("formula");
  });

  it("没有玩家或玩家没有攻击时：结果为 null 而非 0", () => {
    const empty = evaluateTemplate({ pcs: [], library: lib, level: 5, role: "蛮战", tier: "normal", boosts: [] });
    expect(empty.players.length).toBe(0);
    expect(empty.teamDpr.baseline).toBe(0);
    expect(empty.teamKillRounds.baseline).toBeNull();

    const mute = pc({ attacks: [] });
    const r = evaluateTemplate({ pcs: [mute], library: lib, level: 5, role: "蛮战", tier: "normal", boosts: [] });
    expect(r.players[0].dpr.baseline).toBeNull();
    expect(r.players[0].killRounds.baseline).toBeNull();
    expect(r.teamKillRounds.baseline).toBeNull();
    expect(r.players[0].taken.baseline).not.toBeNull(); // 承伤仍可算
  });
});

/* ---------- XP 预算与遭遇等级 ---------- */

describe("演算 · 遭遇 XP 与等级（城主手册·第四章）", () => {
  it("单怪 XP：卡面优先，否则标准 XP × 类型倍率", () => {
    expect(monsterXp({ level: 5, tier: "" })).toBe(200);
    expect(monsterXp({ level: 5, tier: "精英" })).toBe(400);
    expect(monsterXp({ level: 5, tier: "杂兵" })).toBe(50);
    expect(monsterXp({ level: 5, tier: "强者" })).toBe(1000);
    expect(monsterXp({ level: 7, tier: "精英", xp: 650 })).toBe(650);
    expect(monsterXp({})).toBe(0);
    expect(tierXpFactor("独战")).toBe(5);
    expect(tierXpFactor("")).toBe(1);
    expect(tierXpFactor("杂兵")).toBe(0.25);
  });

  it("遭遇等级 = 人均 XP 能达到的最高标准怪等级（手册 2,200/5 人 = 9 级遭遇）", () => {
    expect(encounterLevelFromXp(1000, 5)).toBe(5);
    expect(encounterLevelFromXp(2200, 5)).toBe(9);
    expect(encounterLevelFromXp(2500, 5)).toBe(10);
    expect(encounterLevelFromXp(1600, 4)).toBe(9);
    expect(encounterLevelFromXp(1200, 4)).toBe(7);
    expect(encounterLevelFromXp(50, 5)).toBe(0);
    expect(encounterLevelFromXp(0, 5)).toBeNull();
    expect(encounterLevelFromXp(1000, 0)).toBeNull();
    expect(encounterBudget(7, 4)).toBe(300 * 4);
    expect(encounterBudget(10, 5)).toBe(2500);
  });

  it("难度分档：简单 −1~−2 / 标准 0~+1 / 困难 +2~+4 / 超纲 +5 起", () => {
    expect(difficultyOf(5, 5).label).toBe("标准");
    expect(difficultyOf(6, 5).label).toBe("标准");
    expect(difficultyOf(7, 5).label).toBe("困难");
    expect(difficultyOf(9, 5).label).toBe("困难");
    expect(difficultyOf(10, 5).key).toBe("deadly");
    expect(difficultyOf(4, 5).label).toBe("简单");
    expect(difficultyOf(3, 5).label).toBe("简单");
    expect(difficultyOf(2, 5).key).toBe("trivial");
    expect(difficultyOf(null, 5).key).toBe("na");
    expect(difficultyOf(5, null).key).toBe("na");
  });

  it("队伍等级取中位数；遭遇 XP 求和", () => {
    expect(partyLevelOf([{ level: 5 }, { level: 5 }, { level: 6 }, { level: 5 }])).toBe(5);
    expect(partyLevelOf([])).toBeNull();
    expect(encounterXp([
      { level: 7, tier: "精英" },
      { level: 7, tier: "精英" },
      { level: 3, tier: "杂兵" },
    ])).toBe(600 + 600 + 38);
  });
});

/* ---------- 整场遭遇评估 ---------- */

describe("演算 · 整场遭遇评估 evaluateEncounter", () => {
  const pcAtk = atk({ name: "长剑", attack: 11, damageExpr: "1d8+7" });
  const fourPcs = [
    pc({ cid: "p1", name: "战士", attacks: [pcAtk] }),
    pc({ cid: "p2", name: "法师", maxHp: 38, ac: 16, attacks: [atk({ name: "射线", attack: 10, defense: "ref", damageExpr: "2d8+6" })] }),
    pc({ cid: "p3", name: "牧师", attacks: [atk({ name: "锤", attack: 9, damageExpr: "1d8+5" })] }),
    pc({ cid: "p4", name: "盗贼", attacks: [atk({ name: "匕首", attack: 12, damageExpr: "1d6+6" })] }),
  ];
  const twoElites = [
    monster({ cid: "m1", name: "精英A", level: 7, tier: "精英", role: "蛮战", ac: 22, fort: 24, ref: 19, will: 21, maxHp: 152, xp: 600, attacks: [atk({ name: "劈砍", attack: 12, damageExpr: "2d6+5" })] }),
    monster({ cid: "m2", name: "精英B", level: 7, tier: "精英", role: "蛮战", ac: 22, fort: 24, ref: 19, will: 21, maxHp: 152, xp: 600, attacks: [atk({ name: "劈砍", attack: 12, damageExpr: "2d6+5" })] }),
  ];

  it("5 级 4 人队 vs 2 只 7 级精英：等级 7 困难、总生命与集火轮数自洽", () => {
    const r = evaluateEncounter({ pcs: fourPcs, monsters: twoElites });
    expect(r.partyLevel).toBe(5);
    expect(r.xpTotal).toBe(1200);
    expect(r.encounterLevel).toBe(7);
    expect(r.budgetAtLevel).toBe(1200);
    expect(r.difficulty.label).toBe("困难");
    expect(r.totalMonsterHp).toBe(304);
    expect(r.issues).toEqual([]);
    expect(r.teamDpr.baseline).toBeGreaterThan(0);
    expect(r.teamKillRounds.baseline).toBeCloseTo(304 / r.teamDpr.baseline);
    expect(r.teamKillRounds.optimistic!).toBeLessThan(r.teamKillRounds.baseline!);
    expect(r.teamKillRounds.pessimistic!).toBeGreaterThan(r.teamKillRounds.baseline!);
    // 每名玩家都有输出，且主目标名是两只怪之一
    for (const p of r.players) {
      expect(p.dpr.baseline).not.toBeNull();
      expect(["精英A", "精英B"]).toContain(p.targetName);
    }
    // 最危险的人：法师血最少（38），被两只精英集火的承伤被算出
    expect(r.focusName).toBeTruthy();
    expect(r.focusTaken.baseline).not.toBeNull();
    expect(r.focusTaken.baseline!).toBeGreaterThan(0);
    const fp = r.players.find((p) => p.cid === r.focusCid)!;
    expect(r.focusSurviveRounds.baseline).toBeCloseTo(fp.maxHp / r.focusTaken.baseline!);
    // 逐怪清场合计与全队轮数同一数量级
    for (const m of r.monsters) {
      expect(m.xp).toBe(600);
      expect(m.teamDpr).not.toBeNull();
      expect(m.killRounds).toBeCloseTo(m.maxHp / m.teamDpr!);
      expect(m.threatTo).toBeTruthy();
    }
    // 两套逐怪输出合计应等于全队总输出（同目标无重复攻击）
    const sumPerMonster = r.monsters.reduce((s, m) => s + (m.teamDpr ?? 0), 0);
    expect(sumPerMonster).toBeCloseTo(r.teamDpr.baseline * 2);
  });

  it("显式假设：有效输出率/行动率与战斗优势覆盖率按定义改变结果", () => {
    const base = evaluateEncounter({ pcs: fourPcs, monsters: twoElites });
    const halfOut = evaluateEncounter({ pcs: fourPcs, monsters: twoElites, teamEfficiency: 0.5 });
    expect(halfOut.teamDpr.baseline).toBeCloseTo(base.teamDpr.baseline * 0.5);
    expect(halfOut.teamKillRounds.baseline).toBeCloseTo(base.teamKillRounds.baseline! * 2);
    const halfAct = evaluateEncounter({ pcs: fourPcs, monsters: twoElites, monsterEfficiency: 0.5 });
    expect(halfAct.focusTaken.baseline).toBeCloseTo(base.focusTaken.baseline! * 0.5);
    expect(halfAct.focusSurviveRounds.baseline).toBeCloseTo(base.focusSurviveRounds.baseline! * 2);
    const adv = evaluateEncounter({ pcs: fourPcs, monsters: twoElites, playerCoverage: 1 });
    expect(adv.teamDpr.baseline).toBeGreaterThan(base.teamDpr.baseline);
    // 确定性：同一输入两次结果完全相同
    expect(evaluateEncounter({ pcs: fourPcs, monsters: twoElites })).toEqual(base);
  });

  it("空数据 / 无可用攻击：返回 null 与原因，不按 0 当作结论", () => {
    const none = evaluateEncounter({ pcs: [], monsters: [] });
    expect(none.difficulty.key).toBe("na");
    expect(none.teamKillRounds.baseline).toBeNull();
    expect(none.focusCid).toBeNull();
    expect(none.issues.join("|")).toContain("没有玩家棋子");
    expect(none.issues.join("|")).toContain("没有怪物棋子");

    const mutePc = pc({ cid: "mute", name: "哑巴", attacks: [] });
    const noAtkMonster = monster({ cid: "m9", name: "木桩", attacks: [] });
    const r = evaluateEncounter({ pcs: [mutePc], monsters: [noAtkMonster] });
    expect(r.teamDpr.baseline).toBe(0);
    expect(r.teamKillRounds.baseline).toBeNull();
    expect(r.players[0].dpr.baseline).toBeNull();
    expect(r.players[0].taken.baseline).toBeNull();
    expect(r.monsters[0].teamDpr).toBeNull();
    expect(r.issues.join("|")).toContain("这些玩家没有可自动计算的攻击：哑巴");
    expect(r.issues.join("|")).toContain("这些怪物没有可自动计算的攻击：木桩");
  });

  it("集火打倒与爆发风险：高伤害怪物可在清场前击倒玩家", () => {
    const weak = pc({ cid: "p1", name: "脆皮", maxHp: 10, attacks: [atk({ attack: 1, damageExpr: "1" })] });
    const big = monster({ cid: "m1", name: "巨怪", level: 5, maxHp: 999, attacks: [atk({ attack: 30, damageExpr: "20" })] });
    const r = evaluateEncounter({ pcs: [weak], monsters: [big] });
    expect(r.players[0].downedBeforeClear).toBe(true);
    expect(r.downedBeforeClear).toBe(1);
    expect(r.burstRisk).toBe(true);
    expect(r.focusName).toBe("脆皮");
  });

  it("adjustMonsterLevel 按手册升降级：攻击与四防 ±1、生命按职能成长", () => {
    const m = twoElites[0];
    const up = adjustMonsterLevel(m, 1);
    expect(up.level).toBe(8);
    expect(up.ac).toBe(23);
    expect(up.fort).toBe(25);
    expect(up.ref).toBe(20);
    expect(up.will).toBe(22);
    expect(up.maxHp).toBe(152 + 10); // 蛮战每级 +10
    expect(up.attacks[0].attack).toBe(13);
    const down = adjustMonsterLevel(m, -1);
    expect(down.level).toBe(6);
    expect(down.maxHp).toBe(152 - 10);
    expect(down.attacks[0].attack).toBe(11);
    // 升降回去后防御/攻击回到原值
    expect(adjustMonsterLevel(up, -1).ac).toBe(m.ac);
    // 最低 1 级 / 最高 30 级夹取
    expect(adjustMonsterLevel(monster({ level: 1, attacks: [] }), -1).level).toBe(1);
    expect(adjustMonsterLevel(monster({ level: 30, attacks: [] }), 1).level).toBe(30);
    // 无等级不调整
    const noLv = { ...m, level: undefined };
    expect(adjustMonsterLevel(noLv, 1)).toBe(noLv);
  });
});
