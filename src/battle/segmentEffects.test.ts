import {readFileSync} from "node:fs";
import {it,expect} from "vitest";
import {parseCreature,type Entry} from "../monsterParse";
import {planAttack} from "../attackPlan";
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
function settle(segments:Partial<AttackSegment>[][]) {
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
  expect(power.coverage).toBe("fully");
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
