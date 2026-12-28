import {readFileSync} from "node:fs";
import {expect,it} from "vitest";
import {parseCreature,type Entry} from "../src/monsterParse";
import {damageRoll,hitDamageTotal,riderRoll} from "../src/attackDamagePreview";
import {bonusExpression,chooseHitDamage} from "../src/battle/hitState";
import {applySegmentEffects} from "../src/battle/segmentEffects";
import {shiftOrder} from "../src/battle/grantedAction";
import {adjacentOrigins,planTeleportStep,teleportSequence} from "../src/battle/selfMove";
import {powerAction,powerEntry} from "../src/battle/powerEntry";
import {specsToApplyTarget} from "../src/battle/triggers";
import {attackAdjustmentsOf} from "../src/battle/conditionRules";
import {applyEffectToCombatant,freshActionBudget,resolveCombatantHitDamagesWithFlow} from "../src/battle/resolve";
import {snapshotBefore,restoreCombatants} from "../src/battle/combatantUndo";
import {recheckAttack} from "../src/battle/recheckAttack";
import type {Combatant,TargetResolution,UndoUnit} from "../src/types";

const library:Entry[]=JSON.parse(readFileSync("public/data/creature.json","utf8"));
function card(source:"MM"|"MM2",name:string,title:string,edit?:(s:string)=>string) {
  const entries=library.filter(e=>e.source===source && e.name===name && !e.ddiId);
  expect(entries).toHaveLength(1);
  const [entry]=entries;
  const sourceText=edit ? edit(entry.sourceText) : entry.sourceText;
  if (edit) expect(sourceText).not.toBe(entry.sourceText);
  const actor:Combatant={...parseCreature({...entry,sourceText})!,cid:name,initResult:null,conditions:[],
    pos:{x:1,y:2},actionBudget:freshActionBudget()};
  const power=actor.attacks.find(a=>a.name.split("（")[0]===title)!;
  if (!edit) expect(power).toMatchObject({coverage:"fully"});
  return {actor,power};
}
function board(...combatants:Combatant[]) {
  return {combatants,cols:20,rows:10,obstacles:new Set<string>(),traps:new Set<string>(),
    chasm:new Set<string>(),difficult:new Set<string>(),water:new Set<string>(),fog:{}};
}

it.each([["MM","巴布魔","凶残绑架",7],["MM2","猎天使","隔绝移位",5]] as const)(
  "%s %s 先移动目标，再按新位置选邻接格，两步共用费用和撤回",(book,name,title,distance)=>{
    const {actor,power}=card(book,name,title);
    const {actor:target}=card("MM","地精杀手","短剑");
    target.pos={x:1+actor.size,y:2};
    target.conditions=["stunned"];
    const field=board(actor,target);
    const undo:UndoUnit={id:1,label:title,round:1,before:{}};
    const order=teleportSequence(power,actor.cid,target.cid,true)!;
    const dest={x:target.pos.x+distance,y:2};
    expect(typeof planTeleportStep(order,{...dest,x:dest.x+1},field)).toBe("string");
    field.obstacles.add(dest.x+",2");
    expect(typeof planTeleportStep(order,dest,field)).toBe("string");
    field.obstacles.clear();
    const first=planTeleportStep(order,dest,field);
    if (typeof first==="string") throw Error(first);
    expect(first.mover.cid).toBe(target.cid);
    snapshotBefore(undo,field.combatants,actor.cid);
    snapshotBefore(undo,field.combatants,target.cid);
    const moved={...target,pos:dest};
    const after=board(actor,moved);
    const highlighted=adjacentOrigins(moved,actor.size,after.cols,after.rows);
    expect(highlighted.has((dest.x-actor.size)+",2")).toBe(true);
    expect(highlighted.has(dest.x+",2")).toBe(false);
    expect(planTeleportStep(first.next!,{x:1,y:4},after)).toMatch(/邻接/);
    const second=planTeleportStep(first.next!,{x:dest.x-actor.size,y:2},after);
    if (typeof second==="string") throw Error(second);
    expect(second.mover.cid).toBe(actor.cid);
    expect(second.next).toBeUndefined();
    const action=powerAction(actor,power,true)!;
    expect(action.budget?.[action.slot]).toBe(false);
    const end=[{...actor,actionBudget:action.budget!,pos:second.to},moved];
    expect(restoreCombatants(end,new Map(Object.entries(undo.before)),new Map())).toEqual([actor,target]);
  });

it("凶残绑架限邻接生物，战斗优势只给来源并跳过本回合末",()=>{
  const {actor,power}=card("MM","巴布魔","凶残绑架");
  expect(powerEntry(power,actor.attacks).kind).toBe("targetEffect");
  const {actor:target}=card("MM","地精杀手","短剑");
  target.pos={x:3,y:2};
  expect(recheckAttack(power.range,actor,target,new Set())).toMatch(/超出/);
  target.pos.x=2;
  expect(recheckAttack(power.range,actor,target,new Set())).toBeUndefined();
  const effect=specsToApplyTarget(target,power.effectSpecs!,undefined,{sourceId:actor.cid,activeId:actor.cid})!;
  const next=applyEffectToCombatant(target,effect);
  expect(next.effects).toMatchObject([{advantageFor:actor.cid,manualTimer:{owner:actor.cid,at:"end",skip:true}}]);
  const bonus=(attacker:Combatant)=>attackAdjustmentsOf({attacker,targets:[next],rangeType:"melee"}).total;
  expect(bonus(actor)).toBe(2);
  expect(bonus({...actor,cid:"另一只"})).toBe(0);
});

it("隔绝移位命中可以不造成光耀伤害，失手只瞬移使用者五格",()=>{
  const {actor,power}=card("MM2","猎天使","隔绝移位");
  expect(power).toMatchObject({optionalDamage:true,damageExpr:"2d8+10",damageType:"radiant"});
  const {actor:target}=card("MM","地精杀手","短剑");
  for (const waive of [false,true]) {
    const result={cid:target.cid,hit:true,damageTotal:hitDamageTotal(power,waive,16)} as TargetResolution;
    const {outcomes}=resolveCombatantHitDamagesWithFlow([result],()=>target,()=>null,actor,{type:power.damageType});
    expect(outcomes.length).toBe(waive?0:1);
    expect(teleportSequence(power,actor.cid,result.cid,result.hit)?.steps).toHaveLength(2);
  }
  const miss=teleportSequence(power,actor.cid,"目标",false)!;
  expect(miss.steps).toEqual([{when:"miss",mover:"source",destination:{distance:5}}]);
  expect(planTeleportStep(miss,{x:6,y:2},board(actor))).toMatchObject({next:undefined});
  expect(typeof planTeleportStep(miss,{x:7,y:2},board(actor))).toBe("string");
});

it("匕首有优势才另掷 1d6，短剑改用 2d6+5，快步按栏目区分",()=>{
  const {actor,power}=card("MM","半身人盗贼","匕首");
  const {actor:target,power:sword}=card("MM","地精杀手","短剑");
  expect(power.damageExpr).toBe("2d4+5");
  for (const ca of [true,false]) {
    const expr=bonusExpression(power,actor,target,ca);
    expect(expr).toBe(ca?"1d6":undefined);
    expect(riderRoll(power,true,false,()=>undefined,expr)?.value).toBe(ca?6:undefined);
    const rolled=riderRoll(power,false,false,()=>4,expr);
    expect(hitDamageTotal(power,true,9,rolled?.value)).toBe(ca?13:9);
    const choice=chooseHitDamage(sword,target,actor,{...board(actor,target),combatAdvantage:ca});
    expect(choice.expr).toBe(ca?"2d6+5":"1d6+5");
    expect(damageRoll({damageExpr:choice.expr!},true,()=>null).total).toBe(ca?17:11);
    expect(shiftOrder(power,actor.cid,ca)?.rule.shift).toBe(1);
    expect(shiftOrder(sword,target.cid,ca)?.rule.shift).toBe(ca?1:undefined);
  }
});

it("啮咬只读取命中前四种状态，命中才定身，效果栏快步最多三格",()=>{
  const {actor,power}=card("MM","深渊食尸鬼","啮咬");
  const {actor:target}=card("MM","地精杀手","短剑");
  expect(power.damageExpr).toBe("3d8+10");
  expect(bonusExpression(power,actor,target,true)).toBeUndefined();
  for (const key of ["immobilized","restrained","stunned","unconscious"] as const)
    expect(bonusExpression(power,actor,{...target,conditions:[key]},false)).toBe("1d8+3");
  const expr=bonusExpression(power,actor,{...target,conditions:["stunned","immobilized"]},true);
  expect(hitDamageTotal(power,false,34,riderRoll(power,true,false,()=>undefined,expr)?.value)).toBe(45);
  for (const hit of [true,false]) {
    const changes=new Map<string,Combatant>();
    applySegmentEffects([{cid:target.cid,hit,crit:false} as TargetResolution],changes,[actor,target],actor,actor.cid,power);
    expect(changes.get(target.cid)?.condUntil?.immobilized?.saveOn).toBe(hit?"end":undefined);
    expect(shiftOrder(power,actor.cid,hit)?.rule.shift).toBe(3);
  }
});

it.each([["该巴布魔瞬移","该敌人瞬移"],["邻接它的生物","邻接它的重伤生物"],
  ["的格子。","的格子并攻击。"],["给该巴布魔","给盟友"]])("凶残绑架改写 %s 为 %s 不拆句",(a,b)=>{
  const {actor,power}=card("MM","巴布魔","凶残绑架",s=>s.replace(a,b));
  expect(power.teleports).toBeUndefined();
  expect(powerEntry(power,actor.attacks).kind).toBe("review");
});

it.each([["然后该猎天使","然后目标"],["邻接目标的空间","邻接重伤目标的空间"],
  ["失手：该猎天使瞬移 5格。","失手：该猎天使瞬移 5格并攻击。"]])("隔绝移位改写 %s 为 %s 保留裁决",(a,b)=>{
  const {power}=card("MM2","猎天使","隔绝移位",s=>s.replace(a,b));
  expect(power.teleports).toBeUndefined();
  expect(power.optionalDamage).toBeUndefined();
});
