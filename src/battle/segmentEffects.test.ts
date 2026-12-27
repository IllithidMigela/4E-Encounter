import {readFileSync} from "node:fs";
import {it,expect} from "vitest";
import {parseCreature,type Entry} from "../monsterParse";
import {planAttack} from "../attackPlan";
import {detectPowerOA} from "./triggers";
import {segmentRule,segmentViolation} from "./segmentTargets";
import {powerEntry} from "./powerEntry";
import {applySegmentEffects} from "./segmentEffects";
import {resolveCombatantHitDamagesWithFlow} from "./resolve";
import type {AttackOption,AttackSegment,Combatant,TargetResolution} from "../types";

const library:Entry[]=JSON.parse(readFileSync("public/data/creature.json","utf8"));
function card(source:"MM"|"MM2",name:string) {
  const entries=library.filter(e=>e.source===source && e.name===name);
  expect(entries).toHaveLength(1);
  return parseCreature(entries[0])!.attacks;
}
function plan(attacks:AttackOption[],power:AttackOption,targets=1) {
  const route=powerEntry(power,attacks);
  if(route.kind!=="reference")throw Error(route.kind);
  const result=planAttack(route.attack,attacks,targets);
  if(typeof result==="string")throw Error(result);
  return result.segRefs!;
}
const unit=(cid:string)=>({cid,name:cid,kind:"monster",hp:100,tempHp:0,maxHp:100,bloodied:50,
  conditions:[],resistances:{radiant:5},ac:30,fort:30,ref:30,will:30} as unknown as Combatant);
function settle(segments:Pick<AttackSegment,"hit"|"damage"|"effectSpecs"|"damageType">[][]) {
  const actor=unit("source");
  const units=segments.map((_,i)=>unit(String(i)));
  const targets=segments.map((row,i)=>({cid:units[i].cid,hit:row.some(s=>s.hit),
    damageTotal:row.reduce((n,s)=>n+(s.damage??0),0),
    segments:row.map(s=>({...s,fullDamage:s.damage??0}))} as TargetResolution));
  const {outcomes}=resolveCombatantHitDamagesWithFlow(targets,id=>units.find(c=>c.cid===id),()=>null,actor);
  const changed=new Map(outcomes.map(h=>[h.c.cid,h.c]));
  applySegmentEffects(targets,changed,units,actor,actor.cid);
  expect(units).toEqual(segments.map((_,i)=>unit(String(i))));
  return units.map(c=>changed.get(c.cid)??c);
}

it("MM2 尼卡魔从原卡继承重击、两段独立伤害和持续伤害，同类型只取最高",()=>{
  const attacks=card("MM2","尼卡魔");
  const power=attacks.find(a=>a.name==="邪锋")!;
  expect(powerEntry(power,attacks)).toMatchObject({kind:"reference",attack:{coverage:"fully"}});
  const refs=plan(attacks,power);
  expect(refs).toMatchObject(Array(2).fill({label:"邪斧",attackBonus:27,defense:"ac",damageExpr:"2d8+5",
    critExpr:"3d8+21",effectSpecs:[{kind:"ongoing",value:5,saveOn:"end",when:"hit"}]}));
  const hits=refs.map((s,i)=>({...s,hit:true,damage:13+i}));
  expect(settle([hits])[0]).toMatchObject({hp:73,ongoingDamage:[{value:5,saveOn:"end"}]});
  const [a,b]=settle([[hits[0]],[{...hits[1],hit:false,damage:0}]]);
  expect(a.hp).toBe(87);
  expect(b.ongoingDamage).toBeUndefined();
  expect(b.hp).toBe(100);
});

it("同一路径换为三段、两个目标及命中束缚，逐段计算光耀抗力",()=>{
  const attacks=card("MM2","尼卡魔");
  const power=attacks.find(a=>a.name==="邪锋")!;
  const child=attacks.find(a=>a.name==="邪斧")!;
  const refs=plan([{...child,damageType:"radiant",effectSpecs:[
    {kind:"condition",condition:"restrained",when:"hit",saveOn:"end",raw:"目标受缚"}]}],
    {...power,multiRefs:[{name:child.name,count:3}]},2);
  const hits=refs.map(s=>({...s,hit:true,damage:15}));
  const result=settle([[hits[0],hits[2]],[hits[1]]]);
  expect(result.map(c=>c.hp)).toEqual([80,90]);
  for (const c of result) expect(c).toMatchObject({conditions:["restrained"],condUntil:{restrained:{saveOn:"end"}}});
});

it("MM1 编号表独立选择，拒绝同段、重复目标、超界及未获支持的条款",()=>{
  const attacks=card("MM","眼魔暴君");
  const power=attacks.find(a=>a.name==="眼魔射线")!;
  expect(powerEntry(power,attacks).kind).toBe("reference");
  expect(power.segmentOptions).toHaveLength(10);
  expect(power.effectSpecs).toBeUndefined();
  expect(power.unparsed).toHaveLength(5);
  for (const choices of [[0],[1,1],[1,10],[5,1],[8,9],[0,2,3]])
    expect(typeof planAttack(power,attacks,2,choices)).toBe("string");
  expect(segmentViolation(segmentRule(power),["a","a"],()=>undefined)).toContain("不同目标");
  const selected=planAttack(power,attacks,2,[0,1]);
  if(typeof selected==="string")throw Error(selected);
  expect(selected.segRefs).toMatchObject([
    {attackBonus:24,defense:"ref",damageExpr:"3d10+11",damageType:"radiant",effectSpecs:[]},
    {attackBonus:24,defense:"fort",damageExpr:"2d8+9",damageType:undefined,
      effectSpecs:[{kind:"ongoing",type:"necrotic",value:10,saveOn:"end"}]}
  ]);
  const [a,b]=settle(selected.segRefs!.map(s=>[{...s,hit:true,damage:20}]));
  expect([a.hp,b.hp]).toEqual([85,80]);
  expect(a.ongoingDamage).toBeUndefined();
  expect(b.ongoingDamage).toEqual([{type:"necrotic",value:10,saveOn:"end"}]);
  const variant=attacks.find(a=>a.name==="眼魔射线狂怒")!;
  expect(variant).toMatchObject({requiresBloodied:true,multiHits:4,noOpportunity:true,freq:"充能6"});
  expect(planAttack(variant,attacks,4,[2,3,4,1])).toMatchObject({segRefs:[
    {defense:"will",effectSpecs:[{condition:"unconscious"}]},
    {effectSpecs:[{kind:"slide",value:4}]},{effectSpecs:[{condition:"restrained"}]},
    {effectSpecs:[{kind:"ongoing"}]}]});
});

it("同一相邻威胁者，仅移除豁免借机字段就恢复借机",()=>{
  const attacks=card("MM","眼魔暴君");
  const actor={...unit("a"),team:"A",pos:{x:2,y:2},size:1,attacks};
  const enemy={...unit("b"),team:"B",pos:{x:3,y:2},size:1,
    attacks:[{...attacks.find(a=>a.name==="啮咬")!,range:"近战1"}]};
  const ctx={combatants:[actor,enemy],cols:10,rows:10,obstacles:new Set<string>()};
  for(const a of attacks.filter(a=>a.segmentOptions)) {
    expect(detectPowerOA(actor,a,ctx)).toHaveLength(0);
    expect(detectPowerOA(actor,{...a,noOpportunity:false},ctx)).toHaveLength(1);
  }
});
