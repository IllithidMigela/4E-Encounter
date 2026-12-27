import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ActiveEffect, AttackOption, Combatant } from "../types";
import { defModOf, effectiveMoveLimit } from "../engine";
import { attackModOf, damageModOf } from "./conditionRules";
import { effectiveStatsOf, effectText } from "./effectiveStats";
import { PowerValues, StatValue } from "./StatValue";
import { judged, tickNotes } from "./ManualAttack";
import { applyEffectToCombatant } from "./resolve";
import { settleOABatch, specsToApplyTarget } from "./triggers";
import { applyAuraHit, auraCheckView, auraEnterDetect, withoutExpiredAuras } from "./auraRunner";

const token = (cid: string, x = 3): Combatant => ({
  cid, name:cid, kind:"pc", size:1, pos:{x,y:2}, conditions:[], attacks:[],
  hp:40, maxHp:40, bloodied:20, tempHp:0, surgeValue:10, init:2, initResult:2,
  ac:18, fort:16, ref:15, will:14, speed:6,
});
const power: AttackOption = {key:"p", name:"检定", kind:"standard", range:"近战1", target:"一个生物",
  attack:7, defense:"ac", damageExpr:"1d8+3", effectText:""};
const boost: ActiveEffect = {kind:"buff", label:"鼓舞", source:"甲", duration:"豁免终止",
  defMods:{ac:2, fort:-1, ref:3, will:1}, atkMods:2, dmgMods:-3};
const target = token("目标");
const renderAC = (c:Combatant) => renderToStaticMarkup(<StatValue stat={effectiveStatsOf(c).ac}/>);

it("四防取高、攻加、伤害和速度逐项与既有规则一致，来源保留原值", () => {
  const c:Combatant = {...target,effects:[boost,
    {kind:"buff",label:"乙",bonusType:"power",defMods:{ac:2}},
    {kind:"buff",label:"丙",bonusType:"power",defMods:{ac:4}}]};
  const stats = effectiveStatsOf(c,7);
  for (const k of ["ac","fort","ref","will"] as const) {
    expect(stats[k]).toMatchObject({base:c[k],delta:defModOf(c,k),effective:c[k]+defModOf(c,k)});
  }
  expect(stats.ac.effective).toBe(24);
  expect(stats.ac.parts.map(p=>p.value)).toEqual([2,2,4]);
  expect(stats.attack).toMatchObject({base:7,effective:9,delta:attackModOf(c)});
  expect(stats.damage).toMatchObject({base:0,effective:-3,delta:damageModOf(c)});
  expect(stats.damage.parts).toEqual([{source:"甲",value:-3,duration:"豁免终止"}]);
  expect(effectText(boost)).toContain("攻击骰+2、伤害骰-3 · 豁免终止");
  for (const actor of [c,{...c,kind:"monster" as const},{...c,summoned:true,summonerCid:"甲"}]) {
    const html = renderToStaticMarkup(<PowerValues power={power} stats={effectiveStatsOf(actor)} />);
    expect(html).toContain('class="es-stat-up">+9↑');
    expect(html).toContain('1d8+3 <span class="es-stat-down">-3↓');
    expect(html).not.toContain("甲");
  }
  expect(power.attack).toBe(7);
});

it("奔跑、迟缓、定身和重叠状态遵循实际移动上限", () => {
  const running:ActiveEffect = {kind:"buff",label:"疾行",runSpeed:true,untilNextTurn:true};
  const cases: [Combatant["conditions"],ActiveEffect[],number][] = [
    [[],[running],8], [["slowed"],[],2], [["immobilized"],[],0],
    [["slowed"],[running],2], [["restrained","prone"],[running],0],
  ];
  for (const [conditions,effects,expected] of cases) {
    const c = {...target,conditions,effects};
    expect(effectiveStatsOf(c).speed).toMatchObject({
      base:6,delta:effectiveMoveLimit(c)-c.speed,effective:expected,
    });
  }
  expect(effectText(running)).toBe("疾行 · 速度+2 · 直到下回合开始");
});

it("相抵不标色，两条效果仍独立显示，按持有者和目标的计时分别到期", () => {
  const c:Combatant = {...target,effects:[
    {kind:"note",label:"格挡",source:"甲",defMods:{ac:2},manualTimer:{source:"a",owner:"a",at:"end",skip:true}},
    {kind:"buff",label:"破甲",defMods:{ac:-2},manualTimer:{source:"b",owner:target.cid,at:"end",skip:false}},
  ]};
  expect(renderAC(c)).toBe("18");
  expect(c.effects?.map(effectText)).toEqual(["甲 · 格挡 · AC+2 · 持有者下回合结束","破甲 · AC-2 · 目标回合结束"]);
  const skipped = tickNotes(c,"a","end");
  expect(skipped.effects).toHaveLength(2);
  const after = tickNotes(skipped,target.cid,"end");
  expect(renderAC(after)).toContain("20↑");
  expect(renderAC(tickNotes(after,"a","end"))).toBe("18");
  expect(renderAC(tickNotes(skipped,"a","end"))).toContain("16↓");
});

it("同名灵气按来源独立进出，离场、死亡、还原及重载均从当前足迹重建，旧档不猜归属", () => {
  // MM1 深渊食尸鬼，已由 auraSpec.test.ts 按 MM 来源和原文定位。这里只使用该句。
  const aura:AttackOption = {...power,kind:"aura",attack:null,range:"灵气 1",damageExpr:"",
    effectText:"敌人在该灵气内时所有防御受到-2减值。"};
  const owner:Combatant = {...token("a",2),kind:"monster",attacks:[aura]};
  const other = {...owner,cid:"b",pos:{x:4,y:2}};
  const old:ActiveEffect = {kind:"buff",label:"保留",duration:"灵气内",defMods:{ac:1}};
  const unit = {...target,effects:[old]};
  const view = (cs:Combatant[])=>auraCheckView(cs,10,10,new Set());
  const before = [unit,owner,other];
  const snapshot = JSON.stringify(before);
  const inside = view(before);
  // KEY-06：两个持有者各给 -2 只取一份，旧档独立的 +1 仍有效。
  expect(renderAC(inside[0])).toContain("17↓");
  expect(view(inside)[0].effects).toHaveLength(3);
  expect(renderAC(view([inside[0],owner])[0])).toContain("17↓");
  expect(view([{...inside[0],pos:{x:8,y:2}},owner,other])[0].effects).toEqual([old]);
  expect(view([inside[0],{...owner,hp:0}])[0].effects).toEqual([old]);
  expect(view([inside[0]])[0].effects).toEqual([old]);
  expect(JSON.stringify(before)).toBe(snapshot);
  expect(view(JSON.parse(snapshot))).toEqual(inside);
});

const auraPenalty:ActiveEffect = {kind:"buff", label:"压制", source:"甲【压制】",
  aura:{ownerCid:"a",powerKey:"p"}, bonusType:"untyped", defMods:{ac:-2}};

it("同一持有者的同一灵气重复投影只取最低罚值", () => {
  const weaker = {...auraPenalty,defMods:{ac:-1}};
  const c = {...target,effects:[weaker,auraPenalty,{...auraPenalty},weaker]};
  expect(renderAC(c)).toContain("16↓");
});

it("KEY-06：各数值独立择重，不依赖来源名，普通罚值仍按来源结算", () => {
  const a = {...auraPenalty,atkMods:-3,dmgMods:-2,speedMod:-2};
  const b = {...a,source:"乙",aura:{ownerCid:"b",powerKey:"q"},
    defMods:{ac:-3},atkMods:-2,dmgMods:-3,speedMod:-2};
  for (const effects of [[a,b],[b,a],[a,{...b,source:undefined}]]) {
    const c = {...target,effects};
    expect([defModOf(c,"ac"),attackModOf(c),damageModOf(c),effectiveStatsOf(c).speed.delta])
      .toEqual([-3,-3,-3,-2]);
  }
  const ordinary = {...auraPenalty,aura:undefined,defMods:{ac:-1}};
  expect(defModOf({effects:[a,b,ordinary,ordinary]},"ac")).toBe(-4);
  expect(defModOf({effects:[a,b,ordinary,{...ordinary,source:"乙"}]},"ac")).toBe(-5);
});

it("不同来源的无类型灵气加值仍累加，同来源取高", () => {
  const bonus = {...auraPenalty, defMods:{ac:2}};
  const other = {...bonus,source:"乙",aura:{ownerCid:"b",powerKey:"p"}};
  expect(defModOf({effects:[bonus,other,{...bonus,defMods:{ac:3}}]},"ac")).toBe(5);
});

it("同一灵气的无类型加值与罚值分别计算", () => {
  const bonus = {...auraPenalty,defMods:{ac:3}};
  expect(renderAC({...target,effects:[auraPenalty,bonus]})).toContain("19↑");
});

it("回合结束型灵气离开范围继续计时，持有者死亡或离场清除", () => {
  const owner = token("来源",2);
  const aura:AttackOption = {...power,kind:"aura",attack:null,range:"灵气 1",damageExpr:"",
    effectText:"进入灵气的盟友的攻击骰获得+3加值直到持有者回合结束。"};
  const [hit] = auraEnterDetect(target,{x:9,y:9},target.pos!,[{...owner,attacks:[aura]},target],10,10);
  const after = applyAuraHit(target,hit);
  expect(effectiveStatsOf(after).attack.delta).toBe(3);
  const away = {...after,pos:{x:8,y:2}};
  expect(withoutExpiredAuras([away,owner])[0].effects).toEqual(after.effects);
  expect(tickNotes(after,owner.cid,"end").effects).toEqual([]);
  expect(withoutExpiredAuras([away,{...owner,hp:-20}])[0].effects).toEqual([]);
  expect(withoutExpiredAuras([away])[0].effects).toEqual([]);
});

it("规格挂载保留来源，借机与手动检定只计一次", () => {
  const attacker = {...token("甲",2),effects:[boost]};
  const spec = specsToApplyTarget(target,[{kind:"buff",raw:"",label:"护盾",defMods:{ac:2},saveOn:"end"}],"乙")!;
  const c = applyEffectToCombatant(target,spec);
  expect(effectText(c.effects![0])).toBe("乙 · AC+2 · 豁免终止");
  const {results} = settleOABatch([{enemyCid:attacker.cid,power,atIndex:0,fromCell:target.pos!}],c,
    {combatants:[attacker,c],cols:10,rows:10,obstacles:new Set()},{d20:()=>10,damage:()=>1});
  expect(results[0]).toMatchObject({attackBonus:9,total:19,defense:20,hit:false});
  expect(judged({cid:c.cid,condition:"",duration:"keep",damage:"0",total:"19",result:""},c,"ac"))
    .toMatchObject({versus:"AC20",result:"未命中"});
});
