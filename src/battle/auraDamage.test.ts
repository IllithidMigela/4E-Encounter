import {describe,expect,it} from "vitest";
import {parseCreature,parseMonsterLibrary} from "../monsterParse";
import {planPhaseTriggers,resolvePhaseHit} from "../app/phaseTriggers";
import {applyBoundary,planBoundary} from "../app/turnBoundary";
import {defaultAuto} from "../uiPrefs";
import type {Combatant,UndoUnit} from "../types";
import {applyAuraHit,planAuraEntry,resolveActionAuras,resolveAuraEvent} from "./auraRunner";
import {restoreCombatants,snapshotBefore} from "./combatantUndo";
import {rollConditionSaves,type ActionSlot} from "./resolve";
import {readAura} from "./auraSpec";
import {planSegment} from "./selfMove";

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

// samples-auradamage-r2-20261229（MM1）。仅火焰身躯的变体标题有半径证据。
const compound=[
  ["风爪枭熊","恸哭风暴","任何在该灵气内结束回合的敌人受到 5点伤害，且该枭熊以一个自由动作滑移它最多两格。"],
  ["疯狂缚灵","疯狂低语（心灵）","任何在该灵气内结束回合的敌人受到 5 点心灵伤害，且该缚灵滑移它最多两格。"],
  ["黑根树人","肃杀植根（医疗，黯蚀）","任何在该灵气内结束回合的敌人受到 10 点黯蚀伤害。任何在该灵气内结束回合的不死生物盟友恢复 10点生命值。"],
  ["霜泰坦","寒冬吐息（寒冷）","该灵气内的格子对敌人来说是困难地形。此外，任何在该灵气内开始回合的敌人受到 5点寒冷伤害。"],
  ["巫妖勾魂者","死灵气场（黯蚀）","任何在该灵气内结束回合的活体生物受到 10 点黯蚀伤害。每当该巫妖受到光耀伤害时，其灵气解除直到该巫妖下回合结束。"],
] as const;
function compoundHolder(i:number,suffix=" ✦ 灵气 2",raw:string=compound[i][2]):Combatant {
  const [name,title]=compound[i];
  const card=entry(1,suffix,raw);
  const stats=parseCreature({...card,id:name,name,sourceText:card.sourceText.replace(samples[1][2],title)})!;
  return {...stats,cid:"源",team:"红",conditions:[],initResult:0,hp:40,pos:{x:2,y:2}};
}

describe("MM1 定值伤害与独立附加规则",()=>{
  it.each([" ✦ ",""])("火焰身躯标题分隔符「%s」按持有者当前重伤同时变更半径和伤害",separator=>{
    const header=separator+"灵气 2（在该巴洛炎魔处于重伤时则为灵气 3）";
    const h=holder(1,header),far={...target,pos:{x:5,y:2}};
    expect(h.attacks[0]).toMatchObject({coverage:"fully",range:"灵气 2",bloodiedAuraRadius:3,
      auraDamage:{events:["targetStart"],amount:10,type:"fire",ownerBloodiedValue:20}});
    expect(phase(h,"start",far)).toEqual([]);
    expect(phase(h,"start")).toMatchObject([{dmg:10}]);
    const hurt={...h,hp:20};
    const [hit]=phase(hurt,"start",far);
    expect(resolvePhaseHit({...hit,owner:h},"turnStart",[far.cid],0).skipped).toBe(true);
    const after=resolvePhaseHit(hit,"turnStart",[far.cid],0).next;
    expect(after.hp).toBe(20);
    checkUndo(far,after);
    expect(phase({...hurt,hp:21},"start",far)).toEqual([]);
    expect(holder(1,header.replace("巴洛炎魔","敌人")).attacks[0].bloodiedAuraRadius).toBeUndefined();
  });
  it.each([""," ✦ 灵气"])("蛇群未写半径「%s」保留结束时点，不推断覆盖格",suffix=>{
    const h=holder(2,suffix),p=h.attacks[0];
    expect(p).toMatchObject({coverage:"partial",range:"",auraDamage:{events:["targetEnd"],target:"enemy",amount:10,type:"poison"}});
    expect(p.unparsed?.join("")).toContain("缺灵气半径");
    expect(readAura(p,h.name)).toMatchObject({events:["targetEnd"],effect:{kind:"damage",amount:10}});
    expect(phase(h,"end")).toEqual([]);
  });
  it.each(compound.map(([name],i)=>[i,name] as const))("%i %s 缺半径仍保留伤害及限制",(i)=>{
    const h=compoundHolder(i,"");
    expect(h.attacks[0]).toMatchObject({coverage:"partial",range:"",auraDamage:{amount:[5,5,10,5,10][i]}});
    expect(h.attacks[0].unparsed?.join("")).toContain("缺灵气半径");
    expect(phase(h,"start")).toEqual([]);
    expect(phase(h,"end")).toEqual([]);
  });
  it.each([0,1])("滑移附效 %i 仅扣一次伤害，位移交 DM",i=>{
    const h=compoundHolder(i);
    expect(h.attacks[0].coverage).toBe("partial");
    expect(h.attacks[0].unparsed?.join("")).toContain(compound[i][2].split("且")[1]);
    expect(phase(h,"start")).toEqual([]);
    const hits=phase(h,"end");
    expect(hits).toHaveLength(1);
    expect(hits[0].type).toBe(i===0?undefined:"psychic");
    const {next,logs}=resolvePhaseHit(hits[0],"turnEnd",[target.cid],0);
    expect(next).toMatchObject({hp:35,pos:target.pos});
    expect(logs.some(l=>l.text.includes("DM") && l.text.includes("滑移"))).toBe(true);
    checkUndo(target,next);
  });
  it("肃杀植根分开判定敌人与不死盟友，互换阵营与效果后仍可结算和撤回",()=>{
    for (const swap of [false,true]) {
      const raw=compound[2][2];
      const h=compoundHolder(2,undefined,swap?raw.replace("盟友","敌人").replace("敌人","盟友"):raw);
      const ally={...target,team:swap?"蓝":"红",hp:18,species:"不死生物"};
      const enemy={...target,team:swap?"红":"蓝"};
      expect(h.attacks[0].coverage).toBe("fully");
      expect(phase(h,"end",enemy)).toMatchObject([{kind:"auraDamage",type:"necrotic",dmg:10}]);
      expect(phase(h,"end",{...ally,species:"人类"})).toEqual([]);
      const hits=phase(h,"end",ally);
      expect(hits).toMatchObject([{kind:"auraHeal",heal:10}]);
      const healed=resolvePhaseHit(hits[0],"turnEnd",[ally.cid],0).next;
      expect(healed.hp).toBe(28);
      checkUndo(ally,healed);
      const hurt=resolvePhaseHit(phase(h,"end",enemy)[0],"turnEnd",[enemy.cid],0).next;
      expect(hurt.hp).toBe(30);
      checkUndo(enemy,hurt);
    }
  });
  it("寒冬吐息只增加敌人走入覆盖格的移动消耗，开始回合另结算寒冷伤害",()=>{
    const h=compoundHolder(3),difficult=new Set<string>();
    expect(h.attacks[0]).toMatchObject({coverage:"fully",auraDifficultFor:"enemy"});
    const move=(actor:Combatant,source=h,mode:"walk"|"fly"="walk")=>planSegment(actor,mode,2,{x:4,y:2},
      {cols:10,rows:10,combatants:[source,actor],obstacles:new Set(),traps:new Set(),water:new Set(),chasm:new Set(),fog:{},difficult});
    expect(move(target)).toMatchObject({cost:2});
    expect(move({...target,team:h.team})).toMatchObject({cost:1});
    expect(move(target,{...h,hp:0})).toMatchObject({cost:1});
    expect(move(target,h,"fly")).toMatchObject({cost:1});
    expect(difficult.size).toBe(0);
    expect(phase(h,"end")).toEqual([]);
    const [hit]=phase(h,"start");
    expect(hit).toMatchObject({type:"cold",dmg:5});
    expect(resolvePhaseHit(hit,"turnStart",[target.cid],0).next.hp).toBe(35);
  });
  it("死灵气场只伤活体，光耀伤害后解除及恢复时限交 DM",()=>{
    const h=compoundHolder(4);
    expect(h.attacks[0]).toMatchObject({coverage:"partial",auraDamage:{condition:{creature:"活体"}}});
    expect(h.attacks[0].unparsed?.join("")).toContain(compound[4][2].split("。")[1]);
    expect(phase(h,"end",{...target,species:"不死生物"})).toEqual([]);
    expect(phase(h,"end",{...target,species:undefined})).toEqual([]);
    const [hit]=phase(h,"end",{...target,species:"人类",team:h.team});
    expect(hit).toMatchObject({type:"necrotic",dmg:10});
    expect(resolvePhaseHit(hit,"turnEnd",[target.cid],0).next.hp).toBe(30);
  });
  it("不从限制、例外或未知附句中截取无条件伤害",()=>{
    for (const suffix of ["，但仅限重伤时。","。每轮只能受到一次该伤害。","，且倒地。"]) {
      const h=compoundHolder(0,undefined,compound[0][2].split("，")[0]+suffix);
      expect(h.attacks[0].coverage).toBe("manual");
      expect(phase(h,"end")).toEqual([]);
    }
  });
});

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

// samples-auradamage-r3-20261229，MM1。仅在结算层测试中另外提供明确的半径。
const tickText="任何在该灵气内受到持续火焰伤害的敌人受到 5 点额外火焰伤害。";
const traits=[
  ["蛇群","集群攻击（毒素）","在该灵气内结束回合的敌人受到 10 点毒素伤害。"],
  ["火巨灵灰烬领主","炙热之魂（火焰）",tickText],
  ["火巨灵焰刃","炙热之魂（火焰）",tickText],
  ["疾鼠群","集群攻击","任何在该灵气内结束回合的生物受到 4点伤害，且该疾鼠群可以以一个自由动作滑移它一格。"],
  ["怯魔小仆","恶心瘴气","每当敌人在该灵气内进行标准动作或移动动作时，它受到 2点伤害。多个恶心瘴气灵气叠加， 最多能造成 10点伤害。"],
] as const;
function trait(i:number,freq="随意",text:string=traits[i][2],section="特性",title:string=traits[i][1]):Combatant {
  const [name]=traits[i];
  const card={source:"MM",name,id:name,category:"",tags:[],sourceText:
    '<div>生命值 40；重伤 20</div><div class="bg-category">'+section+'</div>'+
    '<div class="bold bg-power">{{$:/dnd/images/aura}}'+title+'✦'+freq+'</div><div class="description">'+text+'</div>'};
  return {...parseCreature(card)!,cid:"源",team:"红",conditions:[],initResult:0,hp:40,pos:{x:2,y:2}};
}
function startWithTick(h:Combatant,t:Combatant,aura=true,ongoing=true) {
  const auto=defaultAuto();
  auto.turn.manualOrder=false;
  auto.turn.ongoing=ongoing;
  auto.trigger.aura=aura;
  const input={combatants:[t,h],turnOrder:[t.cid,h.cid],turnIndex:0,round:1,
    mapCols:10,mapRows:10,obstacles:new Set<string>(),zones:[],settings:{auto,manualMode:false}};
  const initial=planBoundary(input,"start");
  if (!ongoing) expect(initial).toMatchObject({kind:"prompt",items:[{manual:true}]});
  const plan=!ongoing && initial?.kind==="prompt" ?
    planBoundary(input,"start",{order:initial.items.map(item=>item.id),declined:[]}) : initial;
  if (plan?.kind!=="ready") throw Error("不应额外排入一条独立的灵气伤害");
  return applyBoundary(plan,1,()=>{throw Error("不应掷骰");}).combatants[0];
}

describe("MM1 特性中的灵气伤害",()=>{
  it.each(traits.map(([name],i)=>[i,name] as const))("%i %s 随意不代表半径",i=>{
    const h=trait(i),p=h.attacks[0];
    expect(p).toMatchObject({kind:"aura",range:"",coverage:"partial",auraDamage:{amount:[10,5,5,4,2][i]}});
    expect(p.unparsed?.join("")).toContain("缺灵气半径");
    expect(readAura(p,h.name)).toMatchObject({mode:"auto",events:p.auraDamage!.events});
    expect(phase(h,"end")).toEqual([]);
    expect(resolveActionAuras("move",target,field(h)).next).toBe(target);
  });
  it("蛇群只在特性分区读作随意灵气，不跳过动作或频率限制",()=>{
    expect(trait(0).attacks[0].auraDamage).toMatchObject({events:["targetEnd"],target:"enemy",type:"poison",amount:10});
    expect(trait(0,"随意",undefined,"标准动作").attacks[0].kind).toBe("standard");
    for (const freq of ["遭遇","随意（一轮一次）"]) expect(trait(0,freq).attacks[0].auraDamage).toBeUndefined();
  });
  it("疾鼠群同时影响敌我，滑移只提示 DM",()=>{
    const h=trait(3,"灵气 2");
    expect(h.attacks[0]).toMatchObject({coverage:"partial",auraDamage:{events:["targetEnd"],target:"any",amount:4}});
    expect(trait(3).attacks[0].unparsed?.join("")).toContain("可以以一个自由动作滑移它一格");
    for (const team of ["蓝","红"]) {
      const t={...target,team};
      const [hit]=phase(h,"end",t);
      const {next,logs}=resolvePhaseHit(hit,"turnEnd",[t.cid],0);
      expect(next).toMatchObject({hp:36,pos:t.pos});
      expect(logs.some(l=>l.text.includes("DM") && l.text.includes("滑移"))).toBe(true);
      checkUndo(t,next);
    }
  });
  const burn:Combatant={...target,ongoingDamage:[{type:"火焰",value:8,saveOn:"end"}],tempHp:1,resistances:{fire:3}};
  it.each([1,2])("持续火焰实际结算时才增强，同一伤害只算一次抗力 %i",i=>{
    const h=trait(i,"灵气 2");
    expect(h.attacks[0]).toMatchObject({coverage:"fully",auraDamage:{events:["ongoingDamage"],target:"enemy",
      condition:{inside:true,ongoingType:"fire"},type:"fire",amount:5}});
    expect(phase(h,"start",burn)).toEqual([]);
    const after=startWithTick(h,burn);
    expect(after).toMatchObject({hp:31,ongoingDamage:burn.ongoingDamage});
    checkUndo(burn,after);
    expect(startWithTick(h,burn,false).hp).toBe(36);
    expect(startWithTick(h,burn,true,false).hp).toBe(40);
    expect(startWithTick(h,{...burn,immunities:["fire"]}).hp).toBe(40);
    expect(startWithTick(h,{...burn,resistances:{fire:8}}).hp).toBe(40);
    expect(startWithTick(h,{...burn,team:h.team}).hp).toBe(36);
    expect(startWithTick(h,{...burn,pos:{x:7,y:2}}).hp).toBe(36);
    expect(startWithTick(trait(i),burn).hp).toBe(36);
    expect(startWithTick(h,{...burn,ongoingDamage:[{type:"cold",value:8,saveOn:"end"}]}).hp).toBe(33);
  });
  it("换为盟友持续寒冷，仍走相同的回合结算和撤回",()=>{
    const h=trait(1,"灵气 2",tickText.replace("敌人","盟友").replaceAll("火焰","寒冷"),"特性","寒气");
    const t:Combatant={...target,team:h.team,ongoingDamage:[{type:"cold",value:4,saveOn:"end"}]};
    const after=startWithTick(h,t);
    expect(after.hp).toBe(31);
    checkUndo(t,after);
  });
  it("标准与移动动作分别计次，六个来源封顶 10，次要和攻击事件不误触",()=>{
    const h=trait(4,"灵气 2");
    expect(h.attacks[0].auraDamage).toMatchObject({events:["standardAction","moveAction"],target:"enemy",amount:2,stackCap:10});
    const owners=Array.from({length:6},(_,i)=>({...h,cid:"源"+i,pos:{x:2+i%3,y:1+2*Math.floor(i/3)}}));
    const run=(slot:ActionSlot,t=target,list:Combatant[]=owners)=>resolveActionAuras(slot,t,{...field(h),combatants:[...list,t]});
    expect(run("standard",target,[h]).next.hp).toBe(38);
    const one=run("standard");
    expect(one.next.hp).toBe(30);
    expect(one.logs).toHaveLength(1);
    checkUndo(target,one.next);
    const two=run("move",one.next);
    expect(two.next.hp).toBe(20);
    checkUndo(one.next,two.next);
    expect(run("minor").next).toBe(target);
    expect(run("free").next).toBe(target);
    expect(run("opportunity").next).toBe(target);
    expect(run("move",{...target,tempHp:3}).next).toMatchObject({hp:33,tempHp:0});
    expect(run("move",{...target,team:h.team}).next.hp).toBe(40);
    expect(run("move",target,[{...h,hp:0},{...h,cid:"远",pos:{x:8,y:2}}]).next).toBe(target);
    expect(resolveAuraEvent("attack",target,field(h)).next).toBe(target);
    const other=trait(4,"灵气 2",traits[4][2].replaceAll("恶心瘴气","烟雾"),"特性","烟雾");
    expect(run("move",target,[...owners,other]).next.hp).toBe(28);
  });
  it("不截取未知附加限制或指向别的灵气的封顶句",()=>{
    for (const raw of [traits[4][2]+"每轮仅一次。",traits[4][2].replace("恶心瘴气","别的"),tickText+"但仅限重伤时。"]) {
      expect(trait(4,"灵气 2",raw).attacks[0].auraDamage).toBeUndefined();
    }
  });
});
