import {resolveCombatantHitDamagesWithFlow as resolveFlowHits} from "./resolve";
import { dealDamage, heal, shortRest, longRest } from "../engine";
// 阶段 0 重构的纯函数单测：锁定「改前/改后行为一致」，防后续抽取回归。
// 夹具构造仅含触发所必需字段，避免维护一份巨型 Combatant 快照。
import { describe, it, expect } from "vitest";
import type { AttackOption, Combatant } from "../types";
import { advanceActor, expiredConditionTargets, settleTurnStart, rollEndSaves, forcedStep } from "./turn";
import { applyCombatantHitDamage, hitDamageLogText, attackRollLogText, objectHitLogText, objectImmuneLogText, resolveCombatantHitDamages, splitAttackSpecs, collectHitReactions, hasMountableEffect, rollDeathSave } from "./resolve";
import { applyOaDamage, type OAProvoker, type OAResult } from "./triggers";
import { specsToApplyTarget } from "./triggers";
import { applyEffectToCombatant, rollConditionSaves } from "./resolve";
import { timedEffects } from "../monsterParse";

describe("DUR-01 / DUR-05 命中状态期限",()=>{
  const apply=(c:Combatant,suffix:string,sourceId="A",activeId="A")=>{
    const specs=timedEffects("目标虚弱"+suffix,"hit","施法者");
    const t=specsToApplyTarget(c,specs,"同名棋子",{sourceId,activeId})!;
    return applyEffectToCombatant(c,t);
  };
  it("不将目标、其他人、无期限或豁免终止认作来源回合",()=>{
    for(const text of ["直到其下回合结束","直到该旁观者下回合结束","","直到你下回合开始"]){
      expect(apply(mk("B"),text).condUntil?.weakened).toEqual({at:"end",manualRemoval:true});
    }
    expect(apply(mk("B"),"（豁免终止）").condUntil?.weakened?.saveOn).toBe("end");
  });
  it("回合外施加及同源刷新只等一次，豁免成功不删定时状态",()=>{
    const saved=apply(mk("B"),"（豁免终止）");
    const once=apply(saved,"直到你的下一回合结束","A","B");
    const twice=apply(once,"直到该施法者下回合结束","A","B");
    const {next}=rollConditionSaves(twice,()=>20,0,"end");
    expect(next.conditions).toEqual(["weakened"]);
    expect(next.condUntil?.weakened).toMatchObject({source:"A",phase:1});
    expect(expiredConditionTargets([next],"A","end")[0].conditions).toEqual([]);
    const [stillSaving]=expiredConditionTargets([twice],"A","end");
    expect(stillSaving.condUntil?.weakened?.saveOn).toBe("end");
  });
  it("原有手动状态留给 DM",()=>{
    const b=apply(mk("B",{conditions:["weakened"]}),"直到你下回合结束","A","B");
    expect(expiredConditionTargets([b],"A","end")[0].conditions).toEqual(["weakened"]);
  });
});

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

function mkPower(name: string): AttackOption {
  return { key: name, name, kind: "standard", range: "近战1", target: "一个生物", attack: 0, defense: "ac", damageExpr: "1d10", effectText: "" };
}

function mkOa(over: Partial<OAResult>): OAResult {
  const provoker: OAProvoker = { enemyCid: "e1", power: mkPower("借机斩"), atIndex: 0, fromCell: { x: 1, y: 1 } };
  return {
    provoker,
    enemyName: "矮人",
    d20: 12,
    attackBonus: 5,
    markedBonus: 0,
    total: 17,
    hit: true,
    crit: false,
    fumble: false,
    defense: 12,
    defenseLabel: "AC",
    damage: 8,
    applied: true,
    ...over,
  };
}

describe("advanceActor", () => {
  it("跳过已死棋子，停在第一个存活者（不跨轮）", () => {
    const a = mk("a");
    const b = mk("b", { hp: -30 });
    const c = mk("c");
    const r = advanceActor([a, b, c], ["a", "b", "c"], 0, 1); // 当前为 a，下一 b 已死 → 应跳到未跨轮点的 c
    expect(r.cid).toBe("c");
    expect(r.nextIndex).toBe(2);
    expect(r.wrapped).toBe(false);
    expect(r.newRound).toBe(1);
  });

  it("不跨轮：走到下一位存活者，轮数不变", () => {
    const a = mk("a");
    const b = mk("b");
    const r = advanceActor([a, b], ["a", "b"], 0, 3);
    expect(r.cid).toBe("b");
    expect(r.wrapped).toBe(false);
    expect(r.newRound).toBe(3);
  });

  it("跨轮：从末位前进到首位 → wrapped 且轮数 +1", () => {
    const a = mk("a");
    const b = mk("b");
    const r = advanceActor([a, b], ["a", "b"], 1, 2);
    expect(r.cid).toBe("a");
    expect(r.wrapped).toBe(true);
    expect(r.newRound).toBe(3);
  });

  it("turnOrder 为空时安全返回", () => {
    const r = advanceActor([], [], 0, 1);
    expect(r.cid).toBe("");
    expect(r.wrapped).toBe(false);
  });
});

describe("expiredConditionTargets", () => {
  const marked = mk("m", { conditions: ["marked"] as Combatant["conditions"], condUntil: { marked: { at: "end", source: "m" } } });

  it("轮到持有者回合边界 → 移除对应到期状态并返回该棋子", () => {
    const cleared = expiredConditionTargets([marked], "m", "end");
    expect(cleared.length).toBe(1);
    expect(cleared[0].conditions).not.toContain("marked");
    expect(cleared[0].condUntil?.marked).toBeUndefined();
  });

  it("未轮到持有者边界 → 无变化", () => {
    const cleared = expiredConditionTargets([marked], "other", "end");
    expect(cleared.length).toBe(0);
  });
});

describe("settleTurnStart", () => {
  it("再生回血 + 持续伤害结算，且 ongoingOnly/curState 语义正确", () => {
    const c = mk("x", { hp: 40, regeneration: 5, ongoingDamage: [{ type: "fire", value: 4, saveOn: "end" }] });
    const s = settleTurnStart(c);
    expect(s.regenHealed).toBe(5);
    expect(s.ongoingTotal).toBe(4);
    expect(s.ongoingParts).toContain("持续火焰伤害 4");
    // 仅持续伤害 on 原态（死亡判定）
    expect(s.ongoingOnly.hp).toBe(36);
    // 再生+持续伤害 最终（死亡豁免状态判定）
    expect(s.curState.hp).toBe(41);
  });

  it("无再生/无持续伤害时零值", () => {
    const c = mk("x");
    const s = settleTurnStart(c);
    expect(s.regenHealed).toBe(0);
    expect(s.ongoingTotal).toBe(0);
    expect(s.ongoingParts).toHaveLength(0);
  });

  it("生命值为 0 或更低时再生不生效（万律）", () => {
    const c = mk("x", { hp: 0, regeneration: 5 });
    const s = settleTurnStart(c);
    expect(s.regenHealed).toBe(0);
    expect(s.curState.hp).toBe(0);

    const dying = mk("x", { hp: -3, regeneration: 5 });
    const s2 = settleTurnStart(dying);
    expect(s2.regenHealed).toBe(0);
    expect(s2.curState.hp).toBe(-3);
  });

  it("先伤害后再生：伤害把生命压到 ≤0 时再生不再救回", () => {
    // PC 才记录负血；怪物会被钳到 0
    const c = mk("x", { kind: "pc", hp: 4, regeneration: 5, ongoingDamage: [{ type: "fire", value: 6, saveOn: "end" }] });
    const s = settleTurnStart(c, undefined, "damage-first");
    expect(s.ongoingOnly.hp).toBe(-2);
    expect(s.regenHealed).toBe(0);
    expect(s.curState.hp).toBe(-2);
  });

  it("先伤害后再生：伤害未致死时随后正常回血", () => {
    const c = mk("x", { hp: 10, regeneration: 5, ongoingDamage: [{ type: "fire", value: 4, saveOn: "end" }] });
    const s = settleTurnStart(c, undefined, "damage-first");
    expect(s.regenHealed).toBe(5);
    expect(s.curState.hp).toBe(11);
  });
});

describe("rollDeathSave", () => {
  it("天然 20 + 有回复力：花费回复力、脱离濒死仍保留失败", () => {
    const c = mk("x", { kind: "pc", hp: -5, deathSaveFails: 2, surgesLeft: 1, surgeValue: 10 });
    const r = rollDeathSave(c, () => 20);
    expect(r.outcome).toBe("revive");
    expect(r.surgeUsed).toBe(true);
    expect(r.next.hp).toBe(10);
    expect(r.next.surgesLeft).toBe(0);
    expect(r.next.deathSaveFails).toBe(2);
    expect(r.fails).toBe(2);
  });

  it("天然 20 + 无回复力：视为豁免成功，保留已累计的失败数", () => {
    const c = mk("x", { kind: "pc", hp: -5, deathSaveFails: 2, surgesLeft: 0, surgeValue: 10 });
    const r = rollDeathSave(c, () => 20);
    expect(r.outcome).toBe("success");
    expect(r.surgeUsed).toBe(false);
    expect(r.fails).toBe(2);
    expect(r.next.hp).toBe(-5);
    expect(r.next.deathSaveFails).toBe(2);
  });
});

describe("rollEndSaves", () => {
  it("无持续伤害 → hasOngoing=false 短路", () => {
    const c = mk("x");
    const r = rollEndSaves(c, () => 10);
    expect(r.hasOngoing).toBe(false);
    expect(r.rolls).toHaveLength(0);
    expect(r.next).toBe(c);
  });

  it("逐项豁免：失败保留、成功移除，统计成功数", () => {
    const c = mk("x", { ongoingDamage: [{ type: "fire", value: 4, saveOn: "end" }, { type: "poison", value: 3, saveOn: "end" }] });
    const rolls = [5, 12]; // fire 失败 / poison 成功
    const r = rollEndSaves(c, () => rolls.shift()!);
    expect(r.hasOngoing).toBe(true);
    expect(r.success).toBe(1);
    expect(r.rolls).toHaveLength(2);
    expect(r.next.ongoingDamage).toHaveLength(1);
    expect(r.next.ongoingDamage![0].type).toBe("fire");
  });

  it("回合结束只掷 saveOn=end 的持续伤害；saveOn=start 留给回合开始", () => {
    const c = mk("x", {
      ongoingDamage: [
        { type: "fire", value: 4, saveOn: "end" },
        { type: "poison", value: 3, saveOn: "start" },
      ],
    });
    const r = rollEndSaves(c, () => 12);
    expect(r.rolls).toHaveLength(1);
    expect(r.rolls[0].label).toContain("火焰");
    expect(r.next.ongoingDamage?.some((od) => od.saveOn === "start")).toBe(true);
    expect(r.next.ongoingDamage?.some((od) => od.saveOn === "end")).toBe(false);
  });

  it("只有 saveOn=start 时回合结束视为无可豁免", () => {
    const c = mk("x", { ongoingDamage: [{ type: "poison", value: 3, saveOn: "start" }] });
    const r = rollEndSaves(c, () => 12);
    expect(r.hasOngoing).toBe(false);
    expect(r.next).toBe(c);
  });
});

describe("forcedStep", () => {
  it("无障碍时该方向最远可达为 maxDist，本步目标为邻格", () => {
    const r = forcedStep(mk("m", { pos: { x: 2, y: 2 } }), { dx: 1, dy: 0 }, 5, 20, 20, new Set(), []);
    expect(r.reach).toBe(5);
    expect(r.to).toEqual({ x: 3, y: 2 });
  });

  it("中途障碍截止可达数，但本步目标仍为邻格", () => {
    const r = forcedStep(mk("m", { pos: { x: 2, y: 2 } }), { dx: 1, dy: 0 }, 5, 20, 20, new Set(["4,2"]), []);
    expect(r.reach).toBe(1); // 第 1 步 {3,2} 通，第 2 步 {4,2} 堵
    expect(r.to).toEqual({ x: 3, y: 2 });
  });

  it("首步就被其它棋子占据 → 不可达", () => {
    const other = mk("o", { pos: { x: 3, y: 2 } });
    const r = forcedStep(mk("m", { pos: { x: 2, y: 2 } }), { dx: 1, dy: 0 }, 5, 20, 20, new Set(), [other]);
    expect(r.reach).toBe(0);
  });

  it("出界不可达", () => {
    const r = forcedStep(mk("m", { pos: { x: 19, y: 2 } }), { dx: 1, dy: 0 }, 1, 20, 20, new Set(), []);
    expect(r.reach).toBe(0);
  });

  it("首步跨越边框墙体（格边墙）不可达，沿墙方向不受影响", () => {
    // 格边键与格键共用 obstacles：V3,2 是 (2,2) 与 (3,2) 之间的竖边
    const r = forcedStep(mk("m", { pos: { x: 2, y: 2 } }), { dx: 1, dy: 0 }, 5, 20, 20, new Set(["V3,2"]), []);
    expect(r.reach).toBe(0);
    const along = forcedStep(mk("m", { pos: { x: 2, y: 2 } }), { dx: 0, dy: 1 }, 5, 20, 20, new Set(["V3,2"]), []);
    expect(along.reach).toBe(5);
  });

  it("大型棋子推离时逐占格判断跨墙，中途被墙截断", () => {
    // size=2 占据 (2,2)(3,2)(2,3)(3,3)；向右推离第一步就跨 V4,2/V4,3
    const big = mk("b", { pos: { x: 2, y: 2 }, size: 2 });
    expect(forcedStep(big, { dx: 1, dy: 0 }, 3, 20, 20, new Set(["V4,2", "V4,3"]), []).reach).toBe(0);
    // 单段墙的端点也不能斜穿
    expect(forcedStep(big, { dx: 1, dy: 1 }, 3, 20, 20, new Set(["V4,2"]), []).reach).toBe(0);
  });
});

describe("applyCombatantHitDamage", () => {
  const noShield = () => null as number | null;

  it("普通命中：扣血满额，absorbed=0，不致死", () => {
    const r = applyCombatantHitDamage(mk("v", { hp: 30 }), 12, noShield);
    expect(r.next.hp).toBe(18);
    expect(r.dealt).toBe(12);
    expect(r.absorbed).toBe(0);
    expect(r.died).toBe(false);
  });

  it("临时生命吸收：dealt 只含落到生命的伤害，absorbed=被吸收量", () => {
    const r = applyCombatantHitDamage(mk("v", { hp: 30, tempHp: 5 }), 12, noShield);
    expect(r.dealt).toBe(7); // 12 中 5 被 tempHp 吸收，7 算生命伤害
    expect(r.absorbed).toBe(5);
    expect(r.next.hp).toBe(23);
  });

  it("主人守护减半：注入 halfDamage 返回护盾，只承受一半", () => {
    const r = applyCombatantHitDamage(mk("v", { hp: 30 }), 20, () => 10);
    expect(r.dealt).toBe(10);
    expect(r.next.hp).toBe(20);
    expect(r.absorbed).toBe(10);
  });

  it("怪物致死判定（hp≤0）", () => {
    const r = applyCombatantHitDamage(mk("v", { hp: 6, bloodied: 3 }), 25, noShield);
    expect(r.died).toBe(true);
    expect(r.next.hp).toBeLessThanOrEqual(0);
  });

  it("PC 濒死（0 至 -bloodied）不死，至 -bloodied 才判定死亡", () => {
    const pc = (hp: number) => mk("p", { kind: "pc", hp, bloodied: 10, maxHp: 40 });
    // 生命 5，命中 10 → HP -5（在 -bloodied=-10 之上）→ 濒死但未死
    expect(applyCombatantHitDamage(pc(5), 10, noShield).died).toBe(false);
    // 生命 1，命中 12 → HP -11 ≤ -10 → 死亡
    expect(applyCombatantHitDamage(pc(1), 12, noShield).died).toBe(true);
  });
});

describe("hitDamageLogText", () => {
  it("杂兵吸收全部伤害仍健康，归零直接死亡", () => {
    const target = {kind:"monster" as const, tier:"杂兵", hp:1, maxHp:1, bloodied:1};
    expect(hitDamageLogText("目标", 1, 1, target, [])).toMatch(/HP 1\/1$/);
    expect(hitDamageLogText("目标", 1, 0, {...target,hp:0}, [])).toContain("HP 0/1（死亡）");
  });

  it("健康：无吸收/掷骰注记、无伤势后缀", () => {
    expect(hitDamageLogText("兽人", 12, 0, {kind:"monster", hp:30, maxHp:50, bloodied:25}, [])).toBe("兽人 受到 12 点伤害，HP 30/50");
  });

  it("含掷骰注记与临时生命吸收注记", () => {
    expect(hitDamageLogText("兽人", 12, 5, {kind:"monster", hp:23, maxHp:50, bloodied:5}, ["1d8+4"])).toBe(
      "兽人 受到 12 点伤害（5 点被临时生命吸收）（骰子：1d8+4），HP 23/50",
    );
  });

  it("伤势推导：濒死(hp≤0) 优先于 重伤(hp≤bloodied)", () => {
    expect(hitDamageLogText("怪物", 25, 0, {kind:"monster", hp:-5, maxHp:40, bloodied:10}, [])).toBe("怪物 受到 25 点伤害，HP -5/40（濒死）");
    expect(hitDamageLogText("怪物", 25, 0, {kind:"monster", hp:8, maxHp:40, bloodied:10}, [])).toBe("怪物 受到 25 点伤害，HP 8/40（重伤）");
  });
});

describe("attackRollLogText", () => {
  const base = {
    attackerName: "法师",
    targetName: "兽人",
    power: "火球术",
    crit: false,
    fumble: false,
    roll: 10,
    attackBonus: 8,
    modTotal: 0,
    total: 18,
    defenseLabel: "AC",
    defense: 16,
    hit: true,
  };

  it("单段命中：读数模板 + 结尾【威能名】", () => {
    expect(attackRollLogText(base)).toBe("法师 对 兽人：d20 10 +8 = 18 vs AC 16，【火球术】命中。");
  });

  it("单段未命中 + 调整值注记", () => {
    expect(attackRollLogText({ ...base, hit: false, modTotal: 2 })).toBe(
      "法师 对 兽人：d20 10 +8 +2（调整值） = 18 vs AC 16，【火球术】未命中。",
    );
  });

  it("多重攻击分段：开头【威能名】+ 段名，结尾直接命中", () => {
    expect(attackRollLogText({ ...base, seg: { n: 2, name: "2 段" } })).toBe("法师 对 兽人【火球术】第2段（2 段）：d20 10 +8 = 18 vs AC 16，命中。");
    expect(attackRollLogText({ ...base, seg: { n: 1, name: "横扫" } })).toBe("法师 对 兽人【火球术】第1段（横扫）：d20 10 +8 = 18 vs AC 16，命中。");
  });

  it("重击：固定⭐文案（单段/分段）", () => {
    expect(attackRollLogText({ ...base, crit: true })).toBe("⚡ 法师 对 兽人 掷出天然20，【火球术】重击命中！");
    expect(attackRollLogText({ ...base, crit: true, seg: { n: 2, name: "2 段" } })).toBe("⚡ 法师 对 兽人 第2段掷出天然20，【火球术】重击命中！");
  });

  it("失手：固定✗文案", () => {
    expect(attackRollLogText({ ...base, fumble: true })).toBe("✗ 法师 对 兽人 掷出天然1，【火球术】失手！");
  });
});

describe("objectHitLogText / objectImmuneLogText", () => {
  it("对象命中：HP 按 0 钳制，未毁为 warn", () => {
    const r = objectHitLogText("木门", 30, 50, 60);
    expect(r).toEqual({ text: "木门 受到 30 点伤害，HP 20/60", level: "warn", hp: 20 });
  });
  it("对象摧毁：HP 归 0 且标注，level=crit", () => {
    const r = objectHitLogText("木门", 80, 50, 60);
    expect(r).toEqual({ text: "木门 受到 80 点伤害，HP 0/60，被破坏摧毁！", level: "crit", hp: 0 });
  });
  it("免疫文案：意志→对抗意志的攻击，其余按类型标签", () => {
    expect(objectImmuneLogText("石像", "will", undefined)).toBe("石像 免疫对抗意志的攻击，不受影响。");
    expect(objectImmuneLogText("石像", "ac", "fire")).toBe("石像 免疫火焰伤害，不受影响。");
    expect(objectImmuneLogText("石像", "ac", "unknown")).toBe("石像 免疫该类型伤害，不受影响。");
  });
});

describe("resolveCombatantHitDamages", () => {
  const noShield = () => null as number | null;
  const mkTarget = (cid: string, over: Partial<import("../types").TargetResolution> = {}) => ({
    cid, name: cid, hit: false, crit: false, fumble: false, roll: 10, attackBonus: 5,
    modTotal: 0, total: 15, damageTotal: 0, defense: 14, defenseLabel: "AC", ...over,
  });
  const combatants = [
    { cid: "a", hp: 30, bloodied: 5 },
    { cid: "b", hp: 8, bloodied: 5 },
  ].map((x) => mk(x.cid, { hp: x.hp, bloodied: x.bloodied }));
  const find = (cid: string) => combatants.find((c) => c.cid === cid);

  it.each([[5,0,5],[0,5,10],[0,0,8]])("失手半伤先处理抗力 %i 易伤 %i 再减半", (res,vul,expected)=>{
    const target=mk("victim",{hp:35,tempHp:2,resistances:{all:res},vulnerabilities:{all:vul}});
    const row=mkTarget("victim",{half:true,halfAfterMods:true,damageTotal:16});
    const direct=resolveCombatantHitDamages([row],()=>target,noShield)[0];
    const flow=resolveFlowHits([row],()=>target,noShield,mk("source")).outcomes[0];
    for(const out of [direct,flow]){
      expect(out.result.actual).toBe(expected);
      expect(out.c.hp).toBe(35-expected+2);
      expect(out.c.tempHp).toBe(0);
    }
    const legacy=mkTarget("victim",{half:true,damageTotal:8});
    expect(resolveFlowHits([legacy],()=>target,noShield,mk("source"),{noMod:true}).outcomes[0].result.actual).toBe(8);
    expect(resolveFlowHits([row],()=>target,noShield,mk("source"),{noMod:true}).outcomes[0].result.actual).toBe(8);
  });

  it("多段一命中一半伤，抗力逐段适用，临时生命只吸收一次",()=>{
    const target=mk("victim",{hp:35,tempHp:3,resistances:{all:5}});
    const segments=[true,false].map((hit,i)=>({...mkTarget("victim"),n:i+1,hit,fullDamage:16,damage:hit?16:8,damageParts:[]}));
    const row=mkTarget("victim",{hit:true,damageTotal:32,segments});
    const direct=resolveCombatantHitDamages([row],()=>target,noShield)[0];
    const flow=resolveFlowHits([row],()=>target,noShield,mk("source"));
    expect(flow.trace).toHaveLength(2);
    for(const outcome of [direct,flow.outcomes[0]]){
      expect(outcome.result).toMatchObject({resisted:10,actual:16,absorbed:3});
      expect(outcome.c.hp).toBe(22);
    }
  });
  it("只收命中且伤害>0 的目标", () => {
    const out = resolveCombatantHitDamages(
      [
        mkTarget("a", { hit: true, damageTotal: 10 }),
        mkTarget("a", { cid: "miss", hit: false, damageTotal: 20 }), // 未命中
        mkTarget("a", { cid: "zero", hit: true, damageTotal: 0 }), // 0 伤
        mkTarget("a", { cid: "gone", hit: true, damageTotal: 10 }), // 找不到战斗员
      ],
      find,
      noShield,
    );
    expect(out).toHaveLength(1);
    expect(out[0].t.cid).toBe("a");
    expect(out[0].c.hp).toBe(20);
    expect(out[0].dealt).toBe(10);
    expect(out[0].died).toBe(false);
  });

  it("致死判定落到结果", () => {
    const out = resolveCombatantHitDamages([mkTarget("b", { hit: true, damageTotal: 99 })], find, noShield);
    expect(out[0].died).toBe(true);
  });
});

describe("splitAttackSpecs", () => {
  const s = (over: Partial<import("../types").EffectSpec> & { kind: import("../types").EffectSpec["kind"] }) => over as import("../types").EffectSpec;
  it("按 when 拆命中/失手，推拉滑单列", () => {
    const all = [
      s({ kind: "condition", when: "hit" }),
      s({ kind: "mark", when: "miss" }),
      s({ kind: "ongoing" }), // 恒生效
      s({ kind: "push", when: "hit" }),
      s({ kind: "slide" }), // 恒定强制移动
    ];
    const { hitSpecs, missSpecs, fmSpecs } = splitAttackSpecs(all);
    // hitSpecs：非 miss（condition-hit, ongoing, push-hit, slide）
    expect(hitSpecs.map((x) => x.kind)).toEqual(["condition", "ongoing", "push", "slide"]);
    // missSpecs：非 hit（mark-miss, ongoing, slide）
    expect(missSpecs.map((x) => x.kind)).toEqual(["mark", "ongoing", "slide"]);
    // fmSpecs：命中段里的推拉滑（push-hit, slide）
    expect(fmSpecs.map((x) => x.kind)).toEqual(["push", "slide"]);
  });
  it("空列表安全", () => {
    const out = splitAttackSpecs([]);
    expect(out.hitSpecs).toHaveLength(0);
    expect(out.missSpecs).toHaveLength(0);
    expect(out.fmSpecs).toHaveLength(0);
  });
});

describe("collectHitReactions", () => {
  const mkT = (cid: string, name: string): import("../types").TargetResolution => ({
    cid, name, hit: true, crit: false, fumble: false, roll: 10, attackBonus: 5,
    modTotal: 0, total: 15, damageTotal: 10, defense: 14, defenseLabel: "AC",
  });
  const mkOutcome = (t: import("../types").TargetResolution, c: Combatant, dealt: number, died: boolean) => ({
    t,
    c,
    dealt,
    absorbed: 0,
    died,
    result: { raw: dealt, immune: false, resisted: 0, vulnBonus: 0, weakenedHalf: false, insubHalf: false, actual: dealt, absorbed: 0 },
    half: false,
  });
  it("仅收集存活命中者的反应，跳过死亡目标", () => {
    const hurt = [
      mkOutcome(mkT("a", "A"), mk("a", { hp: 30 }), 5, false),
      mkOutcome(mkT("b", "B"), mk("b", { hp: -5 }), 20, true), // 死亡
    ];
    const reactions = collectHitReactions(hurt, (target) => [`r-${target.cid}`]);
    expect(reactions).toEqual(["r-a"]);
  });
  it("空/全伤亡安全", () => {
    expect(collectHitReactions([], () => ["x"])).toEqual([]);
    const hurt = [mkOutcome(mkT("b", "B"), mk("b", { hp: 0 }), 20, false)];
    expect(collectHitReactions(hurt, () => ["x"])).toEqual([]);
  });
});

describe("hasMountableEffect", () => {
  const t = mk("v", { hp: 20 });

  it("无目标或无效力段 → false", () => {
    expect(hasMountableEffect([], [], () => null)).toBe(false);
    expect(hasMountableEffect([t], [], null as never)).toBe(false);
  });

  it("存在任一目标被应用到 → true", () => {
    const spec = {};
    expect(hasMountableEffect([mk("a", {}), t], [spec as never], (c) => (c.cid === "v" ? { cid: "v" } : null))).toBe(true);
  });

  it("全体目标均不可应用 → false", () => {
    expect(hasMountableEffect([mk("a", {}), mk("b", {})], [{} as never], () => null)).toBe(false);
  });
});

describe("applyOaDamage", () => {
  it("命中伤害累积并保持存活", () => {
    const victim = mk("v", { hp: 20, bloodied: 10 });
    const out = applyOaDamage(victim, [mkOa({ damage: 12 })], "oa");
    expect(out.hits).toHaveLength(1);
    expect(out.next.hp).toBe(8);
    expect(out.died).toBe(false);
    // oa 分支文案不含【威能名】
    expect(out.hits[0].rollText).toContain("借机攻击");
    expect(out.hits[0].rollText).not.toContain("【");
  });

  it("reaction 分支文案含【威能名】", () => {
    const victim = mk("v", { hp: 20 });
    const out = applyOaDamage(victim, [mkOa({ damage: 3 })], "reaction");
    expect(out.hits[0].rollText).toContain("被命中反应【借机斩】");
  });

  it("非 applied 或 0 伤害不结算", () => {
    const victim = mk("v", { hp: 20 });
    const out = applyOaDamage(victim, [mkOa({ applied: false }), mkOa({ damage: 0 })], "oa");
    expect(out.hits).toHaveLength(0);
    expect(out.next.hp).toBe(20);
  });

  it("致死判定（怪物 hp<=0）", () => {
    const victim = mk("v", { hp: 6, bloodied: 3 });
    const out = applyOaDamage(victim, [mkOa({ damage: 25 })], "oa");
    expect(out.died).toBe(true);
    expect(out.next.hp).toBeLessThanOrEqual(0);
  });
});
describe("万律书 · 濒死与死亡",()=>{
  it.each([1,2,9,10,19])("原有一次失败，掷出 %i",value=>{
    const c=mk("pc",{hp:0,deathSaveFails:1});
    const r=rollDeathSave(c,()=>value);
    expect(r.fails).toBe(value<=9?2:1);
    expect(r.dead).toBe(false);
    expect(c.deathSaveFails).toBe(1);
  });
  it("天然 1 仅累加一次，第三次失败才死亡",()=>{
    const c=mk("pc",{hp:0,deathSaveFails:2});
    expect(rollDeathSave(c,()=>1)).toMatchObject({dead:true,fails:3});
    for(const n of [0,1.5,21,NaN])expect(()=>rollDeathSave(c,()=>n)).toThrow();
  });
});

it("濒死与死亡：再次受伤不计失败，治疗后再次濒死延续累计，短休和长休重置",()=>{
  const c=mk("pc",{kind:"pc",hp:-1,maxHp:40,bloodied:20,deathSaveFails:2});
  dealDamage(c,2);
  expect(c).toMatchObject({hp:-3,deathSaveFails:2});
  heal(c,5);
  expect(c).toMatchObject({hp:5,deathSaveFails:2});
  expect(shortRest(c).deathSaveFails).toBe(0);
  expect(longRest(c).deathSaveFails).toBe(0);
  dealDamage(c,5);
  expect(rollDeathSave(c,()=>9)).toMatchObject({dead:true,fails:3});
});

it("短休保留剩余回复力，长休补满；输入不变",()=>{
  const c=mk("pc",{surges:8,surgesLeft:3,hp:5,deathSaveFails:2});
  expect(shortRest(c)).toMatchObject({surgesLeft:3,hp:5,deathSaveFails:0});
  expect(longRest(c)).toMatchObject({surgesLeft:8,hp:c.maxHp,deathSaveFails:0});
  expect(c).toMatchObject({surgesLeft:3,hp:5,deathSaveFails:2});
});
