import {expect,it} from "vitest";
import {parseCreature} from "./monsterParse";
import {applySegmentEffects} from "./battle/segmentEffects";
import {attackModOf,saveModOf} from "./battle/conditionRules";
import {planBoundary,applyBoundary} from "./app/turnBoundary";
import {defaultAuto} from "./uiPrefs";
import {releaseGrab,toggleCondition} from "./engine";
import {snapshotBefore,restoreCombatants} from "./battle/combatantUndo";
import {finishConditionSave,rollConditionSaves,removeConditions} from "./battle/resolve";
import {settleTurnEndWithFlow} from "./battle/turnFlow";
import {pendingSaves,manualHints} from "./battle/ManualDesk";
import {markDone} from "./battle/ManualTurn";
import type {AttackOption,Combatant,TargetResolution,UndoUnit} from "./types";

// samples-duration-r2-20261229 白名单原文，仅补 HTML、动作栏和频率。
const cards=[
  ["MM1","夺心魔无形者","吸脑（医疗）","攻击：近战 1（一个被该夺心魔擒抱的生物）+21 vs. 强韧 命中：6d6 + 20伤害，且目标晕眩直到它不再被擒抱。若该攻击使目标的生命值降为 0或更低，则目标死亡且该夺心魔恢复 15点生命值。"],
  ["MM3","罗丝的化身","穿刺蛛腿（毒素）","触发：一个敌人移动到一个邻接该罗丝的化身的格子。攻击（直觉打断）：近战 1（触发的敌人）+30 vs. AC 命中：2d6 + 4伤害，且目标被擒抱。直到该擒抱终止，目标受到 10 点持续毒素伤害。"],
  ["MM1","冰亚空","寒冰制裁","触发：一个被该亚空标记的敌人进行一次目标不包括该亚空的攻击。攻击（借机动作）：近战 1（触发的敌人）+18 vs. AC 命中：2d8 + 5伤害，且目标虚弱直到其下回合结束。"],
  ["MM2","幽魂军团兵","战斗幻觉（心灵，必击）","攻击：远程 10/20 +16 vs. 意志 命中：2d8 + 6心灵伤害，且目标耳聋并被支配（豁免终止两者）。在目标被支配期间，该幽魂军团兵融入目标，从视野中消失。该幽魂军团兵在这种状态下不能攻击或被攻击。当目标豁免成功时；该幽魂军团兵出现在一个邻接目标的格子。直到遭遇结束，目标对历史的呼唤的历史检定获得+5加值。"],
  ["MM2","人类秘教先知","扭曲感知（幻术，法器，心灵）","攻击：远程 20（一个生物）+22 vs. 意志 命中：2d6 + 7心灵伤害，且直到该人类秘教先知下回合结束，目标迟缓且攻击骰和豁免受到-2减值。"],
  ["MM1","夺心魔无形者","蒙心冲击（幻术，心灵）","攻击：近程冲击 5（范围内所有敌人）+21 vs. 意志 命中：3d8 + 7心灵伤害，且目标晕眩（豁免终止）。 失手：一半伤害。"],
  ["MM1","大地泰坦","大地震动","攻击：近程爆发 2（范围内所有敌人）+19 vs. 强韧 命中：3d12 + 6伤害，且目标震慑直到该泰坦下回合结束。失手：一半伤害。"],
  ["MM1","老年蓝龙","雷鸣霹雳（雷鸣）","攻击：区域 20 爆发 3（范围内所有生物）+25 vs. 强韧 命中：4d6 + 12雷鸣伤害，且目标震慑直到该龙下回合结束。失手：一半伤害，且目标晕眩直到该龙下回合结束。"],
  ["MM1","狗头人龙盾卫士","肮脏战术（武器）","攻击：近战 1（一个生物）+5 vs. 反射 命中：2d6 + 7伤害，且目标定身直到该狗头人下回合结束。失手：一半伤害，且目标迟缓直到该狗头人下回合结束。"],
  ["MM1","吸血鬼领主","支配凝视（魅惑）","攻击：射程 5（一个生物）+17 vs. 意志 命中：目标被支配直到该吸血鬼下回合结束。"],
  ["MM1","土巨怪迷惑者","震慑凝视","攻击：近战冲击 5（范围内所有敌人）+18 vs. 意志 命中：目标震慑直到该土巨怪下回合结束。"],
] as const;

function parse(index:number) {
  const [source,name,title,raw]=cards[index];
  const section=raw.includes("触发：")?"触发动作":"标准动作";
  return parseCreature({source,name,id:name,category:"creature",tags:[],
    sourceText:'<div>生命值 100</div><div class="bg-category">'+section+'</div>'+
      '<div class="bold bg-power">'+title+' ✦ 随意</div><div class="description">'+raw+'</div>'})!.attacks[0];
}
function unit(cid:string) {
  return {cid,name:"同名",size:1,kind:"monster",hp:100,maxHp:100,bloodied:50,tempHp:0,
    conditions:[],attacks:[],pos:{x:0,y:0}} as unknown as Combatant;
}
const source=unit("a"),target=unit("b");
function mount(p:AttackOption,c=target,hit=true,active=source,actor=source) {
  const changed=new Map<string,Combatant>();
  applySegmentEffects([{cid:c.cid,hit,crit:false} as TargetResolution],changed,[actor,c],actor,active.cid,p);
  return changed.get(c.cid)??c;
}
function boundary(c:Combatant,active=target,at:"start"|"end"="end",value=10,expected=0) {
  const input={turnOrder:[active.cid],turnIndex:0,round:1,combatants:active.cid===c.cid?[c]:[c,active],
    mapCols:10,mapRows:5,obstacles:new Set<string>(),zones:[],settings:{auto:defaultAuto(),manualMode:false}};
  const initial=planBoundary(input,at);
  const plan=initial?.kind==="prompt"?planBoundary(input,at,{order:initial.items.map(i=>i.id),declined:[]}):initial;
  if (plan?.kind!=="ready") throw Error("未进入回合边界");
  let count=0;
  const result=applyBoundary(plan,1,(_,modifier=0)=>{
    count++;
    return {expr:"1d20",value,manual:false,modifier,total:value+modifier} as ReturnType<typeof import("./battle/saveRoll").saveRoll>;
  });
  expect(count).toBe(expected);
  return result.combatants.find(x=>x.cid===c.cid)!;
}

it.each([
  [6,"stunned",undefined],[7,"stunned","dazed"],[8,"immobilized","slowed"],
  [9,"dominated",undefined],[10,"stunned",undefined]
] as const)("简称自称 #%i 保持 fully，命中及失手均等来源下回合结束",(i,hit,miss)=>{
  const p=parse(i);
  expect(p.coverage).toBe("fully");
  expect(p.effectSpecs?.map(s=>[s.when,s.condition,s.untilSourceEnd])).toEqual([
    ["hit",hit,true],...(miss?[["miss",miss,true]]:[])]);
  for (const success of [true,false]) {
    const applied=mount(p,target,success);
    const key=success?hit:miss;
    expect(applied.conditions).toEqual(key?[key]:[]);
    if (!key) continue;
    const now=boundary(applied,source);
    expect(boundary(now).conditions).toEqual([key]);
    expect(boundary(now,source).conditions).toEqual([]);
  }
});

it("寒冰制裁在目标回合触发，跳过本回合结束",()=>{
  const p=parse(2);
  const c=mount(p,target,true,target);
  expect(c.condUntil?.weakened).toMatchObject({source:target.cid,phase:2,untilTargetEnd:true});
  expect(boundary(c,source).conditions).toEqual(["weakened"]);
  expect(boundary(boundary(c)).conditions).toEqual([]);
  expect(boundary(mount(p)).conditions).toEqual([]);
});

it("扭曲感知的迟缓、攻击和豁免减值同时到期",()=>{
  const p=parse(4);
  expect(p.coverage).toBe("fully");
  const c=boundary(boundary(mount(p),source));
  expect(c.conditions).toEqual(["slowed"]);
  expect([attackModOf(c),saveModOf(c)]).toEqual([-2,-2]);
  const expired=boundary(c,source);
  expect(expired.conditions).toEqual([]);
  expect([attackModOf(expired),saveModOf(expired)]).toEqual([0,0]);
});

it("穿刺蛛腿和吸脑沿用同一擒抱，挣脱、手动解除与撤回不残留依赖",()=>{
  const leg=parse(1),drain=parse(0);
  expect(drain.unparsed?.join()).toContain("生命值");
  expect(drain.effectSpecs?.map(s=>s.condition)).toEqual(["dazed"]);
  expect(leg.effectSpecs?.map(s=>s.condition)).toEqual(["grabbed",undefined]);
  expect(mount(leg,target,false)).toBe(target);
  const grabbed=mount(leg);
  expect(grabbed.conditions).toEqual(["grabbed"]);
  expect(grabbed.ongoingDamage).toMatchObject([{value:10,type:"poison",saveOn:"grabEnd",sourceId:source.cid}]);
  expect(mount(drain,grabbed,true,source,unit("other"))).toBe(grabbed);
  expect(mount(drain)).toBe(target);
  const c=mount(drain,grabbed);
  expect(c.conditions).toEqual(["grabbed","dazed"]);
  const hurt=boundary(boundary(c),target,"start");
  expect(hurt.hp).toBe(90);
  expect(releaseGrab(hurt,"other")).toBe(hurt);
  const undo={before:{}} as UndoUnit;
  snapshotBefore(undo,[hurt],hurt.cid);
  const freed=releaseGrab(hurt,source.cid);
  const manual=structuredClone(hurt);
  toggleCondition(manual,"grabbed");
  for (const next of [freed,manual,removeConditions(hurt,["grabbed"]).next]) {
    expect(next.conditions).toEqual([]);
    expect(next.ongoingDamage).toEqual([]);
    expect(boundary(next,target,"start").hp).toBe(90);
  }
  expect(restoreCombatants([freed],new Map(Object.entries(undo.before)),new Map())).toEqual([hurt]);
});

it("战斗幻觉只掷一次，失败保留两者，成功同时解除；后文保留人工裁决",()=>{
  const p=parse(3);
  expect(p.coverage).toBe("partial");
  expect(p.unparsed?.join()).toContain("融入目标");
  expect(p.effectSpecs?.filter(s=>s.condition).map(s=>s.condition)).toEqual(["deafened","dominated"]);
  const c=mount(p);
  expect(c.conditions).toEqual(["deafened","dominated"]);
  const failed=boundary(c,target,"end",9,1);
  expect(failed.conditions).toEqual(c.conditions);
  expect(boundary(failed,target,"end",10,1).conditions).toEqual([]);
  expect(rollConditionSaves(c,()=>10,0,"end")).toMatchObject({success:1,saved:c.conditions,next:{conditions:[]}});
  const other=mount(p,c,true,source,unit("other"));
  let roll=8;
  expect(rollConditionSaves(other,()=>++roll,0,"end").next.conditions).toEqual(c.conditions);
  expect(roll).toBe(10);
});

it("蒙心冲击保留独立豁免和失手半伤",()=>{
  expect(parse(5)).toMatchObject({coverage:"fully",halfDamageOnMiss:true,
    effectSpecs:[{kind:"condition",when:"hit",condition:"dazed",saveOn:"end"}]});
  expect(parse(5).effectSpecs![0].sharedSave).toBeUndefined();
});

it("战斗幻觉在手动待办和 FightFlow 各只有一项，保留其他来源的独立支配",()=>{
  const c=mount(parse(3));
  expect(manualHints([c],c.cid,1)).toHaveLength(1);
  const [group]=pendingSaves(c,1);
  expect(group.keys).toEqual(c.conditions);
  const failed=markDone(c,1,["save:"+group.group]);
  expect(pendingSaves(failed,1)).toEqual([]);
  expect(pendingSaves(failed,2)).toEqual([group]);
  const both=mount(parse(9),c,true,target,unit("other"));
  const saved=finishConditionSave(both,group);
  expect(saved.conditions).toEqual(["dominated"]);
  expect(saved.condUntil?.dominated?.source).toBe("other");
  const flow=(x:Combatant,value:number)=>settleTurnEndWithFlow(x,[x],[x.cid],1,()=>value);
  const attempt=flow(c,9);
  expect(attempt.trace.filter(t=>t.op==="save")).toHaveLength(1);
  const retry=flow(attempt.next,10);
  expect(retry.trace.filter(t=>t.op==="save")).toHaveLength(1);
  expect(retry.next.conditions).toEqual([]);
});
