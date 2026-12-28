import {describe,expect,it} from "vitest";
import {parseCreature,parseMonsterLibrary} from "../monsterParse";
import {planPhaseTriggers,resolvePhaseHit} from "../app/phaseTriggers";
import {applyBoundary,planBoundary} from "../app/turnBoundary";
import {defaultAuto} from "../uiPrefs";
import type {Combatant,UndoUnit} from "../types";
import {applyAuraHit,planAuraEntry,resolveAuraEvent} from "./auraRunner";
import {restoreCombatants,snapshotBefore} from "./combatantUndo";
import {rollConditionSaves} from "./resolve";

// samples-auradamage-20261229 的 MM1、MM2 原文。样本没有半径，范围和生命值仅为战场测试输入。
const samples=[
  ["MM2","凤羽鸟","凤凰高温（火焰）","所有进入该灵气或在其内开始回合的生物受到 5 点火焰伤害。"],
  ["MM","巴洛炎魔","火焰身躯（火焰）","任何在该灵气内开始回合的敌人受到 10火焰伤害，在该巴洛炎魔重伤时则为 20火焰伤害。"],
  ["MM","蛇群","集群攻击（毒素）","在该灵气内结束回合的敌人受到 10 点毒素伤害。"],
  ["MM","巴布魔","护体粘液（强酸）","任何在该灵气内以近战攻击命中该巴布魔的敌人受到 5 点强酸伤害。"],
  ["MM","食腐虫腐烂者","剧毒恶臭（毒素）","任何在该灵气内开始回合的敌人受到 5 毒素伤害且迟缓（豁免终止两者）。"],
  ["MM","狂战魔","剧毒恶臭（毒素）","任何在该灵气内进行攻击的敌人受到 10 点毒素伤害，在该狂战魔重伤期间则为 20点毒素伤害。"],
] as const;
function entry(i:number,suffix:string,body:string=samples[i][3]) {
  const [source,name,title]=samples[i];
  return {source,name,id:name,category:"",tags:[],sourceText:
    '<div>生命值 40；重伤 20</div><div class="bold bg-power">'+title+suffix+
    '</div><div class="description">'+body+'</div>'};
}
function holder(i:number,suffix=" ✦ 灵气 2",body?:string):Combatant {
  return {...parseCreature(entry(i,suffix,body))!,cid:"源",team:"红",conditions:[],initResult:0,hp:40,pos:{x:2,y:2}};
}
const target:Combatant={...holder(0),cid:"目标",name:"受试者",attacks:[],team:"蓝",pos:{x:3,y:2}};
const field=(h:Combatant,t=target)=>({combatants:[h,t],cols:10,rows:10,blocked:new Set<string>()});
const phase=(h:Combatant,at:"start"|"end",t=target)=>
  planPhaseTriggers(at,t.cid,[h,t],10,10,new Set(),defaultAuto().trigger)!.hits;
function checkUndo(before:Combatant,after:Combatant) {
  const unit:UndoUnit={id:1,round:1,label:"灵气伤害",before:{}};
  snapshotBefore(unit,[before],before.cid);
  expect(restoreCombatants([after],new Map(Object.entries(unit.before)),new Map())[0]).toEqual(before);
}

describe("定值灵气伤害",()=>{
  it.each(samples.map((s,i)=>[i,s[1]] as const))("%i %s 缺范围只记录规则，唯一同书同卡同正文的半径才生效",(i,name)=>{
    const [source,,title,raw]=samples[i];
    const card=entry(i,"");
    const ref={book:source==="MM"?"MM1":source,bookMatched:true,id:name,powers:[{name:title,text:title+"\n灵气 2；"+raw}]};
    const missing=holder(i,"");
    expect(missing.attacks[0]).toMatchObject({kind:"aura",coverage:"partial",range:"",auraDamage:{amount:[5,10,10,5,5,10][i]}});
    expect(missing.attacks[0].unparsed?.join("")).toContain("半径");
    expect(phase(missing,"start")).toEqual([]);
    for (const refs of [[ref,ref],[{...ref,book:"MM3"}],[{...ref,id:"其他"}],[{...ref,bookMatched:false}],
      [{...ref,powers:[{name:title,text:title+"灵气 2；"+raw+"附加条件"}]}]]) {
      expect(parseMonsterLibrary([card],{},refs)[0].attacks[0].range).toBe("");
    }
    const [resolved]=parseMonsterLibrary([card],{},[ref]);
    expect(resolved.attacks[0]).toMatchObject({range:"灵气 2",coverage:i<3?"fully":"partial",
      auraRangeEvidence:ref.powers[0].text,auraDamage:holder(i).attacks[0].auraDamage});
  });

  it("凤羽鸟的内联半径、进入和回合开始均适用于盟友，范围内移动不重复扣血",()=>{
    const h=holder(0,"灵气 2"),t={...target,team:h.team,resistances:{fire:2}};
    expect(h.attacks[0]).toMatchObject({kind:"aura",coverage:"fully",auraDamage:{
      events:["enter","targetStart"],target:"any",amount:5,type:"fire"}});
    const [step]=planAuraEntry(t,{x:5,y:2},{x:4,y:2},field(h,t),t.cid);
    const entered=applyAuraHit(t,step.hit);
    expect(entered.hp).toBe(37);
    checkUndo(t,entered);
    expect(planAuraEntry(t,{x:4,y:2},t.pos!,field(h,t),t.cid)).toEqual([]);
    const [hit]=phase(h,"start",entered);
    expect(resolvePhaseHit(hit,"turnStart",[t.cid],0).next.hp).toBe(34);
    expect(phase(h,"end")).toEqual([]);
  });
  it("巴洛炎魔开始时按来源当前重伤取值，蛇群只在结束时扣毒素伤害",()=>{
    const fire=holder(1),poison=holder(2);
    expect(fire.attacks[0].auraDamage).toMatchObject({amount:10,type:"fire",ownerBloodiedValue:20});
    const [hit]=phase(fire,"start");
    expect(hit.dmg).toBe(10);
    expect(resolvePhaseHit({...hit,owner:{...fire,hp:20}},"turnStart",[target.cid],0).next.hp).toBe(20);
    expect(phase(poison,"start")).toEqual([]);
    expect(phase(poison,"end",{...target,team:poison.team})).toEqual([]);
    const t={...target,tempHp:1,resistances:{poison:3}};
    const [end]=phase(poison,"end",t);
    expect(end).toMatchObject({dmg:10,type:"poison"});
    const after=resolvePhaseHit(end,"turnEnd",[t.cid],0).next;
    expect(after.hp).toBe(34);
    checkUndo(t,after);
  });
  it("巴布魔只反击范围内近战命中自己的敌人，未知类型和多段留给 DM",()=>{
    const h=holder(3),t={...target,resistances:{acid:2}};
    const run=(range:string,hit=true,cid=h.cid,actor:Combatant=t,multi=false)=>
      resolveAuraEvent("attack",actor,field(h,actor),actor,undefined,multi,{range,targets:[{cid,hit}]});
    expect(h.attacks[0]).toMatchObject({coverage:"partial",auraDamage:{amount:5,type:"acid",condition:{hitOwner:"melee"}}});
    const after=run("近战 1").next;
    expect(after.hp).toBe(37);
    checkUndo(t,after);
    for (const out of [run("远程 2"),run("近程爆发 1"),run("近战1",false),run("近战1",true,"其他"),
      run("近战1",true,h.cid,{...t,team:h.team}),run("近战5",true,h.cid,{...t,pos:{x:6,y:2}})]) {
      expect(out.next.hp).toBe(40);
      expect(out.logs).toEqual([]);
    }
    expect(run("").logs.join("")).toContain("缺攻击类型");
    expect(run("近战1",true,h.cid,t,true).next).toBe(t);
    expect(phase(h,"start")).toEqual([]);
  });
  it("只改目标关系和伤害类型也能结算，无法认定被命中者时不扣血",()=>{
    const raw=samples[3][3].replace("敌人","盟友").replace("强酸","火焰");
    const t={...target,team:"红",resistances:{fire:1}};
    const run=(h:Combatant)=>resolveAuraEvent("attack",t,field(h,t),t,undefined,false,
      {range:"近战 1",targets:[{cid:h.cid,hit:true}]});
    const after=run(holder(3," ✦ 灵气 2",raw)).next;
    expect(after.hp).toBe(36);
    checkUndo(t,after);
    const unknown=holder(3," ✦ 灵气 2",raw.replace("该巴布魔","该目标"));
    expect(unknown.attacks[0].coverage).toBe("partial");
    expect(unknown.attacks[0].unparsed?.join("")).toContain("命中对象");
    expect(run(unknown).next).toBe(t);
  });
  it("狂战魔的攻击事件无论命中与否都扣毒素伤害，只有来源重伤才提高",()=>{
    const h=holder(5);
    expect(h.attacks[0]).toMatchObject({coverage:"partial",auraDamage:{
      amount:10,type:"poison",ownerBloodiedValue:20,events:["attack"]}});
    const run=(owner:Combatant,hit:boolean)=>resolveAuraEvent("attack",target,field(owner),target,undefined,false,
      {range:"远程 5",targets:[{cid:"其他",hit}]}).next;
    expect(run(h,false).hp).toBe(30);
    expect(run({...h,hp:20},true).hp).toBe(20);
    const plain=holder(5," ✦ 灵气 2",samples[5][3].split("，")[0]+"。");
    expect(run(plain,false).hp).toBe(30);
  });
  it("食腐虫立即扣毒素伤害并加迟缓，豁免只清迟缓，不凭空增加持续伤害",()=>{
    const h=holder(4);
    expect(h.attacks[0].unparsed?.join("")).toContain("两者");
    const hits=phase(h,"start");
    expect(hits.map(hit=>hit.kind)).toEqual(["auraDamage","auraCondition"]);
    const auto=defaultAuto();
    auto.turn.manualOrder=false;
    const input={combatants:[target,h],turnOrder:[target.cid,h.cid],turnIndex:0,round:1,
      mapCols:10,mapRows:10,obstacles:new Set<string>(),zones:[],settings:{auto,manualMode:false}};
    const prompt=planBoundary(input,"start");
    if (prompt?.kind!=="prompt") throw Error("同一目标的伤害和迟缓应先确认顺序");
    const plan=planBoundary(input,"start",{order:prompt.items.map(item=>item.id),declined:[]});
    if (plan?.kind!=="ready") throw Error("回合队列未就绪");
    const after=applyBoundary(plan,1,()=>{throw Error("不应掷骰");}).combatants[0];
    expect(after).toMatchObject({hp:35,conditions:["slowed"],condUntil:{slowed:{saveOn:"end"}}});
    expect(after.ongoingDamage).toBeUndefined();
    expect(rollConditionSaves(after,()=>10).next).toMatchObject({hp:35,conditions:[]});
    checkUndo(target,after);
  });
});
