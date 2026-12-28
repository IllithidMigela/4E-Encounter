import {readFileSync} from "node:fs";
import {it,expect} from "vitest";
import {parseCreature,type Entry} from "../monsterParse";
import {applySegmentEffects} from "./segmentEffects";
import {tickNotes} from "./ManualAttack";
import {attackAdjustmentsOf} from "./conditionRules";
import {beforeSelfMove,planSelfMove,planSegment} from "./selfMove";
import {visionBetween} from "./vision";
import type {AttackOption,Combatant,TargetResolution} from "../types";

const entries:Entry[]=JSON.parse(readFileSync("public/data/creature.json","utf8"));
function original(book:"MM"|"MM2"|"MM3",card:string,power:string){
  const rows=entries.filter(c=>c.name===card && c.source===book && !c.ddiId);
  expect(rows).toHaveLength(1);
  const p=parseCreature(rows[0])!.attacks.find(a=>a.name===power)!;
  expect(p.coverage).toBe("fully");
  return p;
}
const unit=(cid:string,x:number)=>({name:cid,cid,team:cid,kind:"monster",hp:100,conditions:[],
  pos:{x,y:0},size:1} as unknown as Combatant);
const actor=unit("a",0);
const field={cols:5,rows:1,obstacles:new Set<string>(),difficult:new Set<string>(),traps:new Set<string>(),
  chasm:new Set<string>(),water:new Set<string>(),fog:{},combatants:[actor,unit("b",1)]};
function settle(p:AttackOption,t:Combatant,hit=true,crit=false) {
  const changed=new Map<string,Combatant>();
  applySegmentEffects([{cid:t.cid,hit,crit} as TargetResolution],changed,[t],actor,actor.cid,p);
  return changed.get(t.cid)??t;
}

it("暗炎只压制隐形收益，提供战优，来源下回合末恢复原有隐形",()=>{
  const p=original("MM","蛛化精灵织影者","暗炎");
  const t=unit("b",2);
  t.effects=[{kind:"other",label:"隐形"}];
  const sight=(c:Combatant)=>visionBetween({pos:actor.pos!,size:1,unit:actor},
    {pos:c.pos!,size:1,unit:c},new Set(),{"2,0":"light"});
  const adj=(c:Combatant)=>attackAdjustmentsOf({attacker:actor,targets:[c],rangeType:"ranged",conceal:{b:"total"}}).total;
  expect(settle(p,t,false)).toBe(t);
  const after=settle(p,t);
  expect([sight(t).conceal,adj(t),sight(after).conceal,adj(after)]).toEqual(["total",-5,undefined,2]);
  const now=tickNotes(after,"a","end");
  expect(adj(now)).toBe(2);
  expect(adj(tickNotes(now,"a","end"))).toBe(-5);
  expect(adj(settle(original("MM2","费尔伯格血熊","月火"),t))).toBe(0);
});
it("月火施加标记，快步解除自身标记并穿敌格，落点不能重叠",()=>{
  const t=settle(original("MM2","费尔伯格猎手","月火"),actor);
  expect(t.conditions).toContain("marked");
  const p=original("MM3","亚巨人粗暴者","跳跃机动");
  expect(planSelfMove(t,p,{x:1,y:0},field)).toEqual(expect.any(String));
  expect(planSelfMove(t,p,{x:3,y:0},field)).toMatchObject({kind:"shift",budget:{move:false}});
  expect(beforeSelfMove(t,p).next).toMatchObject({conditions:[],condUntil:{}});
  expect(t.conditions).toEqual(["marked"]);
});
it("移动禁令按种类拦截，不扣动作",()=>{
  const t=unit("b",3);
  for(const [p,mode] of [[original("MM3","高等地元素","击打"),"shift"],
    [original("MM2","神佣兵惩罚者","惩罚者之鞭（闪电）"),"teleport"]] as const){
    const after=settle(p,t);
    expect(planSegment(after,mode,1,{x:4,y:0},field)).toEqual(expect.any(String));
    expect(planSegment(t,mode,1,{x:4,y:0},field)).toMatchObject({dist:1});
  }
});
it("心灵冲击的晕眩与支配互斥，同一次攻击逐目标判断",()=>{
  const p=original("MM","夺心魔奴隶主","心灵冲击（心灵）");
  const t=unit("b",1);
  expect(settle(p,t).conditions).toEqual(["dazed"]);
  expect(settle(p,t,true,true).conditions).toEqual(["dominated"]);
});
