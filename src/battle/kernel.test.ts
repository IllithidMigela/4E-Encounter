import {applyEffectToCombatant} from "./resolve";
// 基本功能骨架 P0 回归测试（B1~B4）：
// 每个用例对应任务文档第 3 节的一个缺口，先红后绿地锁定修复。
// 夹具只含触发所需字段，避免维护整份 Combatant 快照。
import { describe, it, expect } from "vitest";
import type { Combatant, TargetResolution } from "../types";
import {
  buildPath,
  cellCostOf,
  clearExpiredAuraConditions,
  closeBurstCells,
  computeDamage,
  dealDamageDetailed,
  coverOf,
  dealDamage,
  effectiveMoveLimit,
  rangeStatus,
  remainingSurgesForStats,
  terrainCostFor,
} from "../engine";
import { canAct, canMove, attackAdjustmentsOf, flankingAllyOf, maxActionsPerTurn, saveModOf } from "./conditionRules";
import { resolveCombatantHitDamages, resolveCombatantHitDamagesWithFlow, rollConditionSaves, rollSavesAtTurnEnd, applyCombatantHitDamage } from "./resolve";
import { auraCellsOf } from "./auraRunner";
import { parseDebugCommand } from "./debugCommands";

function mk(cid: string, over: Partial<Combatant> = {}): Combatant {
  return {
    kind: "monster",
    name: cid,
    cid,
    size: 1,
    maxHp: 50,
    bloodied: 25,
    hp: 50,
    tempHp: 0,
    surgeValue: 10,
    ac: 12,
    fort: 12,
    ref: 12,
    will: 12,
    init: 5,
    speed: 6,
    attacks: [],
    pos: { x: 0, y: 0 },
    conditions: [],
    initResult: 5,
    ...over,
  };
}

function mkRes(cid: string, over: Partial<TargetResolution> = {}): TargetResolution {
  return {
    cid,
    name: cid,
    hit: false,
    crit: false,
    fumble: false,
    roll: 5,
    attackBonus: 0,
    modTotal: 0,
    total: 5,
    damageTotal: 0,
    defense: 12,
    defenseLabel: "AC",
    ...over,
  };
}

describe("角色卡同步剩余回复力", () => {
  it("保留场上已消耗数量，并在新上限降低时钳制", () => {
    expect(remainingSurgesForStats({ surgesLeft: 2 }, { surges: 6, surgesLeft: 5 })).toBe(2);
    expect(remainingSurgesForStats({ surgesLeft: 8 }, { surges: 6, surgesLeft: 5 })).toBe(6);
  });

  it("旧棋子缺少剩余次数时采用卡片记录，没有记录才按上限初始化", () => {
    expect(remainingSurgesForStats({}, { surges: 6, surgesLeft: 3 })).toBe(3);
    expect(remainingSurgesForStats({}, { surges: 6 })).toBe(6);
  });
});

describe("P0-1 虚弱在攻击者侧", () => {
  it("攻击者虚弱 → 伤害减半", () => {
    const r = computeDamage(mk("t"), 11, { weakened: true });
    expect(r.actual).toBe(5);
    expect(r.weakenedHalf).toBe(true);
  });

  it("目标虚弱 → 不减伤", () => {
    const r = computeDamage(mk("t", { conditions: ["weakened"] }), 11);
    expect(r.actual).toBe(11);
    expect(r.weakenedHalf).toBe(false);
  });

  it("持续伤害/灵气伤害默认不因目标虚弱减半", () => {
    const r = computeDamage(mk("t", { conditions: ["weakened"] }), 10, { type: "fire" });
    expect(r.actual).toBe(10);
  });
});

describe("P0-2/P0-3/P1-6 伤害管线", () => {
  it("火焰抗力 5：11 火焰 → 实扣 6", () => {
    const r = computeDamage(mk("t", { resistances: { fire: 5 } }), 11, { type: "fire" });
    expect(r.actual).toBe(6);
    expect(r.resisted).toBe(5);
  });

  it("火焰免疫 → 实扣 0", () => {
    const r = computeDamage(mk("t", { immunities: ["fire"] }), 11, { type: "fire" });
    expect(r.immune).toBe(true);
    expect(r.actual).toBe(0);
  });

  it("全伤害抗力（all）生效", () => {
    const r = computeDamage(mk("t", { resistances: { all: 5 } }), 11, { type: "fire" });
    expect(r.actual).toBe(6);
  });

  it("全伤害易伤（all）生效", () => {
    const r = computeDamage(mk("t", { vulnerabilities: { all: 5 } }), 11, { type: "fire" });
    expect(r.actual).toBe(16);
  });

  it("攻击命中时伤害类型一路传到 dealDamage（临时生命吸收顺序不变）", () => {
    const t = mk("t", { resistances: { fire: 5 }, tempHp: 3 });
    const dealt = dealDamage(t, 11, { type: "fire" });
    expect(dealt).toBe(3); // 11-5=6，临时生命吸收 3，剩余 3
    expect(t.tempHp).toBe(0);
    expect(t.hp).toBe(47);
  });

  it("虚体减半依然在目标侧", () => {
    const r = computeDamage(mk("t", { insubstantial: true }), 11);
    expect(r.actual).toBe(5);
    expect(r.insubHalf).toBe(true);
  });

  it("关闭伤害修正（noMod）→ 抗力/易伤/虚弱/虚体都不生效", () => {
    const r = computeDamage(mk("t", { resistances: { fire: 5 }, insubstantial: true }), 11, { type: "fire", noMod: true, weakened: true });
    expect(r.actual).toBe(11);
  });

  it("命中伤害结算使用一次管线，不重复减半（虚体只减一次）", () => {
    const t = mk("t", { insubstantial: true });
    const out = applyCombatantHitDamage(t, 11, () => null);
    expect(out.dealt).toBe(5);
    expect(out.next.hp).toBe(45);
  });
});

describe("P0-4 失手一半伤害", () => {
  it("未命中但带半伤标记 → 仍扣一半（再走目标侧修正）", () => {
    const t = mk("t", { resistances: { fire: 2 } });
    const out = resolveCombatantHitDamages(
      [mkRes("t", { hit: false, half: true, damageTotal: 8 })],
      () => t,
      () => null,
      { type: "fire" },
    );
    expect(out).toHaveLength(1);
    expect(out[0].dealt).toBe(6); // 8 - 2
    expect(out[0].c.hp).toBe(44);
  });

  it("未命中且无半伤标记 → 不结算", () => {
    const out = resolveCombatantHitDamages([mkRes("t", { hit: false, damageTotal: 8 })], () => mk("t"), () => null);
    expect(out).toHaveLength(0);
  });
});

describe("P0-5 状态豁免终止", () => {
  it("回合结束豁免 ≥10 移除状态，<10 保留", () => {
    const c = mk("t", { conditions: ["stunned", "dazed"], condUntil: { stunned: { at: "end", saveOn: "end" }, dazed: { at: "end", saveOn: "end" } } });
    const rolls = [9, 10];
    let i = 0;
    const out = rollConditionSaves(c, () => rolls[i++]);
    expect(out.next.conditions).toContain("stunned");
    expect(out.next.conditions).not.toContain("dazed");
    expect(out.success).toBe(1);
    expect(out.next.condUntil?.stunned).toBeDefined();
    expect(out.next.condUntil?.dazed).toBeUndefined();
  });

  it("豁免修正（saveMods）进入 d20 总值", () => {
    const c = mk("t", { conditions: ["slowed"], condUntil: { slowed: { at: "end", saveOn: "end" } } });
    const out = rollConditionSaves(c, () => 12, -4);
    expect(out.success).toBe(0); // 12-4=8 <10
    expect(out.next.conditions).toContain("slowed");
  });

  it("持续伤害豁免也读取 saveMods", () => {
    const c = mk("t", { ongoingDamage: [{ type: "fire", value: 5, saveOn: "end" }] });
    const bad = rollSavesAtTurnEnd(c, () => 13, -4);
    expect(bad.success).toBe(0);
    const good = rollSavesAtTurnEnd(c, () => 14, -4);
    expect(good.success).toBe(1);
  });

  it("stateExpire 不按时间清除「豁免终止」状态（只能靠豁免）", () => {
    const c = mk("t", { conditions: ["stunned"], condUntil: { stunned: { at: "end", saveOn: "end" } }, pos: null });
    const out = clearExpiredAuraConditions([c], "t", "end");
    expect(out[0].conditions).toContain("stunned");
  });

  it("saveMods 从已挂载效果汇总", () => {
    const c = mk("t", { effects: [{ kind: "buff", label: "豁免-4", saveMods: -4 }] });
    expect(saveModOf(c)).toBe(-4);
  });
});

describe("P0-6 状态约束动作经济", () => {
  it("震慑/无助/失去意识/石化/支配不能行动", () => {
    for (const k of ["stunned", "helpless", "unconscious", "petrified", "dominated"] as const) {
      expect(canAct(mk("a", { conditions: [k] })).ok, k).toBe(false);
    }
    expect(canAct(mk("a")).ok).toBe(true);
  });

  it("晕眩每回合只能做一个动作", () => {
    expect(maxActionsPerTurn(mk("a", { conditions: ["dazed"] }))).toBe(1);
    expect(maxActionsPerTurn(mk("a"))).toBe(Infinity);
  });

  it("定身/束缚不能移动；震慑也不能移动", () => {
    expect(canMove(mk("a", { conditions: ["immobilized"] })).ok).toBe(false);
    expect(canMove(mk("a", { conditions: ["restrained"] })).ok).toBe(false);
    expect(canMove(mk("a", { conditions: ["stunned"] })).ok).toBe(false);
    expect(canMove(mk("a")).ok).toBe(true);
  });
});

describe("P0-7 迟缓 = 速度变为 2", () => {
  it("速度 8 的迟缓生物可用移动力为 2", () => {
    expect(effectiveMoveLimit(mk("a", { speed: 8, conditions: ["slowed"] }))).toBe(2);
  });
  it("速度 1 的迟缓生物保持 1", () => {
    expect(effectiveMoveLimit(mk("a", { speed: 1, conditions: ["slowed"] }))).toBe(1);
  });
  it("眩晕/震慑等无法行动时移动力为 0", () => {
    expect(effectiveMoveLimit(mk("a", { conditions: ["stunned"] }))).toBe(0);
  });
});

describe("P0-9 战斗优势/夹击/标记/倒地/隐蔽", () => {
  it("倒地攻击者 -2、倒地目标对近战提供战斗优势、对远程形成 -2", () => {
    const atk = mk("a", {pos:{x:0,y:0}});
    const target = mk("t", { pos:{x:3,y:0}, conditions: ["prone"] });
    const melee = attackAdjustmentsOf({ attacker: atk, targets: [target], rangeType: "melee" });
    expect(melee.parts.some((p) => p.key === "combatAdv")).toBe(true);
    const ranged = attackAdjustmentsOf({ attacker: atk, targets: [target], rangeType: "ranged" });
    expect(ranged.parts.some((p) => p.key === "targetProne" && p.value === -2)).toBe(true);
    const proneAtk = attackAdjustmentsOf({ attacker: mk("p", { conditions: ["prone"] }), targets: [mk("t")], rangeType: "melee" });
    expect(proneAtk.parts.some((p) => p.key === "prone" && p.value === -2)).toBe(true);
  });

  it("被标记攻击者攻击非标记来源 -2，攻击标记来源无减值", () => {
    const atk = mk("a", { conditions: ["marked"], condUntil: { marked: { at: "end", source: "标记者" } } });
    const other = attackAdjustmentsOf({ attacker: atk, targets: [mk("t")], rangeType: "melee" });
    expect(other.parts.some((p) => p.key === "marked" && p.value === -2)).toBe(true);
    const marker = attackAdjustmentsOf({ attacker: atk, targets: [mk("t", { name: "标记者" })], rangeType: "melee" });
    expect(marker.parts.some((p) => p.key === "marked")).toBe(false);
  });

  it("夹击：两名盟友位于目标两侧 → 自动战斗优势", () => {
    const a = mk("a", { pos: { x: 0, y: 1 } });
    const ally = mk("b", { pos: { x: 2, y: 1 } });
    const t = mk("t", { team:"enemy", pos: { x: 1, y: 1 } });
    expect(flankingAllyOf(a, t, [a, ally, t])?.cid).toBe("b");
    const adj = attackAdjustmentsOf({ attacker: a, targets: [t], rangeType: "melee", flanking: { t: true } });
    expect(adj.parts.some((p) => p.key === "combatAdv" && /夹击/.test(p.label))).toBe(true);
  });

  it("目盲不能夹击", () => {
    const a = mk("a", { pos: { x: 0, y: 1 }, conditions: ["blinded"] });
    const ally = mk("b", { pos: { x: 2, y: 1 } });
    const t = mk("t", { team:"enemy", pos: { x: 1, y: 1 } });
    expect(flankingAllyOf(a, t, [a, ally, t])).toBeNull();
  });

  it("迷雾中的目标给远程攻击隐蔽减值", () => {
    const adj = attackAdjustmentsOf({ attacker: mk("a"), targets: [mk("t")], rangeType: "ranged", conceal: { t: "partial" } });
    expect(adj.parts.some((p) => p.key === "conceal" && p.value === -2)).toBe(true);
    const heavy = attackAdjustmentsOf({ attacker: mk("a"), targets: [mk("t")], rangeType: "ranged", conceal: { t: "total" } });
    expect(heavy.parts.some((p) => p.key === "totalConceal" && p.value === -5)).toBe(true);
  });
});

describe("P0-10 水域/深渊/友军", () => {
  it("水域每格消耗 2 点移动力", () => {
    const cost = cellCostOf(new Set(), new Set(["1,0"]));
    expect(cost(1, 0)).toBe(2);
    expect(cost(0, 0)).toBe(1);
  });

  it("游泳速度忽略水域额外消耗", () => {
    const cost = terrainCostFor(mk("s", { movementModes: { swim: true } }), new Set(), new Set(["1,0"]));
    expect(cost(1, 0)).toBe(1);
  });

  it("飞行无视困难地形与水域", () => {
    const cost = terrainCostFor(mk("f", { movementModes: { fly: true } }), new Set(["1,0"]), new Set(["1,0"]));
    expect(cost(1, 0)).toBe(1);
  });
});

describe("P0-11 效果线", () => {
  it("近战也校验效果线（墙后目标不可近战）", () => {
    const a = { x: 0, y: 0 };
    const b = { x: 2, y: 0 };
    const wall = new Set(["1,0"]);
    const r = rangeStatus("近战1", a, b, wall, 1, 1);
    expect(r?.losBlocked).toBe(true);
  });

  it("近程爆发不包含创造者自身空间", () => {
    const cells = closeBurstCells({ x: 5, y: 5 }, 2, 1, 20, 20);
    expect(cells.has("5,5")).toBe(false);
    expect(cells.has("6,5")).toBe(false);
    expect(cells.has("4,5")).toBe(true);
  });
});

describe("验收场景三：地形与效果线", () => {
  it("深渊（加入阻挡集）普通移动不可进入", () => {
    // 3×1 地图：中间格是深渊，无法绕过
    const blocked = new Set(["1,0"]);
    const bp = buildPath({ x: 0, y: 0 }, { x: 2, y: 0 }, 6, 3, 1, blocked, blocked);
    expect(bp.limited).toBe(true);
    expect(bp.path.length).toBe(0);
  });

  it("墙后目标掩护等级 > 0（部分/超级掩护）", () => {
    const r = coverOf({ x: 0, y: 1 }, 1, { x: 2, y: 1 }, 1, new Set(["1,1"]));
    expect(r.blocked).toBeGreaterThan(0);
    expect(["partial", "superior", "total"]).toContain(r.cover);
  });

  it("灵气格按效果线过滤：墙后格不计入灵气", () => {
    const holder = mk("h", { pos: { x: 0, y: 0 } });
    const aura = { key: "a", name: "灵气", kind: "aura" as const, range: "灵气2", target: "敌人", attack: null, defense: "ac" as const, damageExpr: "", effectText: "" };
    const cells = auraCellsOf(holder, aura, 10, 10, new Set(["1,0", "1,1"]));
    expect(cells.has("2,0")).toBe(false);
    expect(cells.has("0,2")).toBe(true);
  });
});

describe("B5 调试指令解析", () => {
  it("解析 add / hp / temp / cond / terrain / help", () => {
    expect(parseDebugCommand("add 地精 3")).toMatchObject({ kind: "add", name: "地精", count: 3 });
    expect(parseDebugCommand("hp 地精 20")).toMatchObject({ kind: "hp", name: "地精", value: 20, relative: false });
    expect(parseDebugCommand("hp 地精 -5")).toMatchObject({ kind: "hp", name: "地精", value: -5, relative: true });
    expect(parseDebugCommand("temp 地精 8")).toMatchObject({ kind: "temp", name: "地精", value: 8 });
    expect(parseDebugCommand("cond 地精 stunned on")).toMatchObject({ kind: "cond", name: "地精", condition: "stunned", on: true });
    expect(parseDebugCommand("terrain water 3,4")).toMatchObject({ kind: "terrain", tool: "water", cell: { x: 3, y: 4 } });
    expect(parseDebugCommand("help")).toMatchObject({ kind: "help" });
    expect(parseDebugCommand("nonsense")).toMatchObject({ kind: "error" });
  });
});

describe("FightFlow 战斗伤害适配", () => {
  it("手填伤害不再随机，抗力与临时生命沿用旧结算结果", () => {
    const attacker = mk("a");
    const target = mk("t", { resistances: { fire: 5 }, tempHp: 3 });
    const r = resolveCombatantHitDamagesWithFlow(
      [mkRes("t", { hit: true, damageTotal: 11 })],
      () => target,
      () => null,
      attacker,
      { type: "fire" },
    );
    expect(r.outcomes[0]).toMatchObject({ dealt: 3, absorbed: 8, died: false, half: false });
    expect(r.outcomes[0].c.hp).toBe(47);
    expect(r.outcomes[0].c.tempHp).toBe(0);
    expect(r.outcomes[0].result).toMatchObject({ raw: 11, resisted: 5, actual: 6, absorbed: 3 });
    expect(r.trace[0].rolls?.[0]).toEqual({ expr: "11", value: 11, manual: true });
    expect(target.hp).toBe(50);
  });

  it("主人半伤先于工作流，攻击者虚弱只再减半一次", () => {
    const attacker = mk("a", { conditions: ["weakened"] });
    const target = mk("t");
    const r = resolveCombatantHitDamagesWithFlow(
      [mkRes("t", { hit: true, damageTotal: 20 })],
      () => target,
      () => 10,
      attacker,
      { weakened: true },
    );
    expect(r.outcomes[0].c.hp).toBe(45);
    expect(r.outcomes[0].result).toMatchObject({ raw: 10, actual: 5, weakenedHalf: true });
    expect(r.trace[0].detail).toContain("虚弱减半");
  });

  it("PC 濒死受伤只扣血，不增加死亡豁免失败，并同步濒死状态", () => {
    const attacker = mk("a");
    const target = mk("t", { kind: "pc", hp: 0, deathSaveFails: 1 });
    const r = resolveCombatantHitDamagesWithFlow(
      [mkRes("t", { hit: true, damageTotal: 5 })],
      () => target,
      () => null,
      attacker,
    );
    expect(r.outcomes[0].c).toMatchObject({ hp: -5, deathSaveFails: 1 });
    expect(r.outcomes[0].c.conditions).toEqual(expect.arrayContaining(["dying", "unconscious", "helpless", "prone"]));
    expect(r.outcomes[0].died).toBe(false);
  });

  it("失手半伤标记与 noMod 开关穿过适配层", () => {
    const attacker = mk("a", { conditions: ["weakened"] });
    const target = mk("t", { resistances: { fire: 5 }, insubstantial: true });
    const r = resolveCombatantHitDamagesWithFlow(
      [mkRes("t", { hit: false, half: true, damageTotal: 9 })],
      () => target,
      () => null,
      attacker,
      { type: "fire", noMod: true, weakened: true },
    );
    expect(r.outcomes[0]).toMatchObject({ dealt: 9, half: true });
    expect(r.outcomes[0].result).toMatchObject({ raw: 9, resisted: 0, actual: 9, weakenedHalf: false, insubHalf: false });
  });
});

describe("万律书 · 倒地与隐蔽适用攻击种类",()=>{
  it.each(["melee","ranged","close","area"] as const)("%s 独立检查",rangeType=>{
    const attacker=mk("a",{pos:{x:1,y:1}});
    const target=mk("t",{pos:{x:5,y:1},conditions:["prone"]});
    const input={attacker,targets:[target],rangeType,conceal:{t:"partial" as const}};
    const keys=attackAdjustmentsOf(input).parts.map(p=>p.key);
    expect(keys.includes("combatAdv")).toBe(rangeType==="melee");
    expect(keys.includes("conceal")).toBe(["melee","ranged"].includes(rangeType));
    expect(keys.includes("targetProne")).toBe(rangeType==="ranged");
    target.pos={x:2,y:1};
    expect(attackAdjustmentsOf(input).parts.some(p=>p.key==="targetProne")).toBe(false);
  });
});

describe("万律书第六章夹击几何",()=>{
  const t=mk("t",{team:"enemy",pos:{x:3,y:3}});
  const a=mk("a",{pos:{x:2,y:3}});
  const b=mk("b",{pos:{x:4,y:3}});
  it("单格目标八方向两两穷举，只有相对的四组成立",()=>{
    const offsets=[[-1,0],[-1,-1],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1]];
    for(const [x,y] of offsets)for(const [u,v] of offsets){
      const first={...a,pos:{x:3+x,y:3+y}},second={...b,pos:{x:3+u,y:3+v}};
      expect(!!flankingAllyOf(first,t,[first,second,t])).toBe(x===-u && y===-v);
    }
  });
  it("大型盟友以其中一格夹击大型敌人",()=>{
    const ally={...b,size:2,pos:{x:5,y:4}};
    expect(flankingAllyOf(a,{...t,size:2},[a,ally])?.cid).toBe("b");
  });
  it("同队目标、失能或倒下的盟友不提供夹击",()=>{
    expect(flankingAllyOf(a,{...t,team:undefined},[a,b])).toBeNull();
    expect(flankingAllyOf(a,t,[a,{...b,hp:0}])).toBeNull();
    expect(flankingAllyOf(a,t,[a,{...b,conditions:["stunned"]}])).toBeNull();
  });
});

it("保护瞬移落点的震慑与重伤不污染原棋子及撤回快照",()=>{
  const mage=mk("mage",{conditions:["slowed"]});
  const before={...mage};
  Object.freeze(mage.conditions);
  const next=applyEffectToCombatant(mage,{cid:"mage",conditions:["stunned"],damage:30});
  expect(next.conditions).toEqual(expect.arrayContaining(["slowed","stunned","bloodied"]));
  expect(next.hp).toBe(20);
  expect(before.conditions).toEqual(["slowed"]);
  expect(mage.conditions).toEqual(["slowed"]);
  expect(mage.hp).toBe(50);
});

describe("混合伤害包", () => {
  it("抗力须全覆盖，易伤取最高，临时生命只吸收一次", () => {
    const c = mk("t", { tempHp: 4, resistances: { fire: 8, cold: 2, all: 3 },
      vulnerabilities: { fire: 2, cold: 5 } });
    const opts = { type: "火焰 + 寒冰＋fire" };
    const preview = computeDamage(c, 10, opts);
    expect(preview).toMatchObject({ resisted: 3, vulnBonus: 5, actual: 12 });
    expect(dealDamageDetailed(c, 10, opts)).toEqual({ dealt: 8, result: {...preview, absorbed: 4} });
    expect(c).toMatchObject({ hp: 42, tempHp: 0 });
  });
  it("单项抗力或免疫不能抵消混合包，全覆盖免疫优先", () => {
    const c = mk("t", { immunities: ["火焰"], resistances: { cold: 5 } });
    const opts = { type: "fire+cold" };
    expect(computeDamage(c, 10, opts).actual).toBe(10);
    c.immunities?.push("cold");
    expect(computeDamage(c, 10, opts)).toMatchObject({ actual: 0, immune: true });
    expect(computeDamage(c, 11, {...opts, noMod: true, halfAfterMods: true}).actual).toBe(5);
  });
  it("自定义类型保留，抗力最多抵消原伤害", () => {
    const c = mk("t", { resistances: { 星辉: 10 }, vulnerabilities: { 星辉: 3 } });
    expect(computeDamage(c, 4, {type:"星辉"})).toMatchObject({resisted:4, actual:3});
  });
});
