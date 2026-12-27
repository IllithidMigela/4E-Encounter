import {readFileSync} from "node:fs";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,expect,it,vi} from "vitest";
import {parseCreature,type Entry} from "../monsterParse";
import {RollHistory} from "../rollHistory";
import {defaultAuto} from "../uiPrefs";
import type {AttackOption,Combatant,TurnResponse,UndoUnit} from "../types";
import {assertJson,resultOf} from "./actionStack";
import {snapshotBefore,restoreCombatants} from "./combatantUndo";
import {answerExtra,extraPrompt,restoreExtra,startExtra,type ExtraRoot} from "./extraAttack";
import {hitEvent,type ExtraScene} from "./extraStrike";
import {readPowerPause,type PowerPause} from "./powerPause";
import {applyResponses,damageResponseEvents,readRule,type ResponseEvent} from "./turnResponse";
import {ExtraAttackPanel} from "./TurnStartOrderDialog";
import CombatantDetail from "./CombatantDetail";

afterEach(()=>vi.restoreAllMocks());
const moment={encounter:"enc",branch:"main",version:1,round:1,phase:"action",active:"a"};
function root(events:ResponseEvent[],actor="a",id="paid"):ExtraRoot {
  return {record:{id,actor,key:"base",moment:{...moment,active:actor,round:events[0]?.round??1},outcome:"resolved",
    targets:events.map(e=>e.cid),charges:[{role:"original",actor,key:"base",before:0,after:1,limit:1}]},events};
}
const scene=(...units:Combatant[]):ExtraScene=>({units,cols:10,rows:10,walls:new Set(),enforce:true,noMod:false,manual:false});
const ref:AttackOption={key:"ref",name:"试验攻击",kind:"standard",range:"近战 1",attack:7,defense:"ac",
  damageExpr:"1d6+3",effectText:"测试说明",target:"一个生物",freq:"随意"};
const onHit:TurnResponse={event:"hit",target:"enemy",when:{source:"holder"},limit:"round",
  effects:[{op:"attack",key:"ref",target:"event"}],duration:"keep"};
function token(cid:string,x:number,team="blue",rule?:TurnResponse):Combatant {
  const attacks=rule?[ref,{...ref,key:"trigger",name:"反击特性",kind:"trait" as const,freq:undefined,
    effectText:"测试原文",attack:null,turnResponse:rule}]:[];
  return {kind:"monster",name:"单位"+cid,cid,pos:{x,y:2},size:1,maxHp:40,hp:40,tempHp:0,bloodied:20,
    ac:15,fort:17,ref:13,will:12,init:0,speed:6,initResult:0,conditions:[],team,attacks,surgeValue:10};
}
const hit=hitEvent("b","a",1,"近战 1");
const fixed={target:"b",input:{d20:12,damage:8}};

it("纯数据一 · 命中追加一次，父步骤保留费用，伤害、状态与计次一起撤回重放",()=>{
  const a=token("a",2,"red",onHit),b=token("b",3);
  a.attacks[0]={...ref,effectSpecs:[{kind:"prone",condition:"prone",when:"hit",raw:"倒地"}]};
  a.powerUses={base:1};
  a.actionBudget={standard:false,move:true,minor:true};
  const input={...scene(a,b),manual:true};
  const waiting=startExtra(root([hit]),input);
  expect(waiting.action.steps.map(s=>[s.kind,s.parent])).toEqual([["attack",null],["extraAttack","paid"]]);
  expect(waiting.changes).toEqual([]);
  const settled=answerExtra(waiting.action,input,fixed);
  expect(settled.action.steps).toHaveLength(0);
  expect(resultOf(settled.action,"paid")).toMatchObject({status:"success"});
  expect(resultOf(settled.action,"extra-1")).toMatchObject({status:"success",value:{attacks:[{hit:true,damage:8}]}});
  expect(settled.action.paid).toEqual(root([hit]).record.charges);
  expect(settled.changes[0]).toMatchObject({powerUses:{base:1},actionBudget:{standard:false},
    turnResponseHistory:{trigger:{count:1,round:1}}});
  expect(settled.changes[1]).toMatchObject({hp:32,conditions:["prone"]});
  expect(settled.logs[0].dice?.map(e=>e.total)).toEqual([12,8]);
  expect(settled.receipts[0]).toMatchObject({source:"a",actionId:"paid",result:{hpLoss:8}});
  const unit:UndoUnit={id:1,label:"一次",before:{},round:1};
  for(const c of settled.changes)snapshotBefore(unit,input.units,c.cid);
  const restored=restoreCombatants(settled.changes,new Map(Object.entries(unit.before)),new Map());
  expect(restored).toEqual(input.units);
  const redo=answerExtra(waiting.action,{...input,units:restored},fixed);
  expect(redo.changes).toEqual(settled.changes);
  expect(redo.logs.map(l=>l.text)).toEqual(settled.logs.map(l=>l.text));
  expect(startExtra(root([hit],"a","other"),scene(...settled.changes)).logs).toEqual([]);
  expect(startExtra(root([{...hit,round:2}],"a","later"),{...input,units:settled.changes}).action.steps).toHaveLength(2);
});

it("纯数据二 · 击杀者改选另一个敌人，未命中也消耗遭遇次数，旁观者无权追击",()=>{
  const rule:TurnResponse={...onHit,event:"hpZero",limit:"encounter",effects:[{op:"attack",key:"ref",target:"enemy"}]};
  const a=token("a",2,"red",rule),b=token("b",3),c=token("c",1),d=token("d",4,"red",rule);
  a.attacks[1].freq="遭遇";
  const input={...scene(a,{...b,hp:0},c,d),manual:true};
  const e=damageResponseEvents(b,input.units[1],1,50,"a");
  expect(e.at(-1)).toMatchObject({type:"hpZero",source:"a"});
  const waiting=startExtra(root(e),input);
  expect(extraPrompt(waiting.action)?.targets.map(t=>t.id)).toEqual(["c"]);
  const result=answerExtra(waiting.action,input,{target:"c",input:{d20:1}});
  expect(result.logs[0].text).toContain("未命中");
  expect(result.changes).toHaveLength(1);
  expect(result.changes[0]).toMatchObject({cid:"a",powerUses:{trigger:1},turnResponseHistory:{trigger:{count:1}}});
  expect(result.action.paid.map(c=>c.role)).toEqual(["original","extra"]);
  expect(startExtra(root(e.map(x=>({...x,round:2})),"a","second"),scene(result.changes[0],...input.units.slice(1))).logs).toEqual([]);
});

it("纯数据三 · 首次重伤的反击指向致伤者，非本回合行动者。治疗后再跨线不重发",()=>{
  const rule:TurnResponse={event:"firstBloodied",target:"holder",when:{source:"enemy",bloodied:true},
    action:"immediate",duration:"keep",effects:[{op:"attack",key:"ref",target:"source"}]};
  const a=token("a",2,"red",rule),b=token("b",3),c=token("c",1);
  const after={...a,hp:19};
  const events=damageResponseEvents(a,after,1,21,"b");
  const field=new Map([[a.cid,after],[b.cid,b],[c.cid,c]]);
  events.forEach(e=>applyResponses(e,field,undefined,true));
  const input=scene(...field.values());
  const wait=startExtra(root(events,"c"),input);
  expect(extraPrompt(wait.action)?.targets).toEqual([{id:"b",name:b.name}]);
  const result=answerExtra(wait.action,input,fixed);
  expect(result.changes[0].actionBudget?.immediate).toBe(false);
  expect(result.changes[1]).toMatchObject({cid:"b",hp:32});
  const again=damageResponseEvents({...field.get("a")!,hp:36},after,2,17,"c");
  expect(again.map(e=>e.type)).toEqual(["takeDamage","bloodied"]);
  expect(damageResponseEvents(a,{...a,tempHp:0},1,6,"b").map(e=>e.type)).toEqual(["takeDamage"]);
  expect(damageResponseEvents({...a,tier:"杂兵"},{...after,tier:"杂兵"},1,21,"b").map(e=>e.type)).toEqual(["takeDamage"]);
});

it("改关系与操作组合 · 盟友归零后终止其状态并反击致伤者，距离、阵营、重查和放弃生效",()=>{
  const rule:TurnResponse={event:"hpZero",target:"ally",when:{range:1,source:"enemy"},duration:"keep",
    effects:[{op:"removeCondition",conditions:["dazed"]},{op:"attack",key:"ref",target:"source",maxAttacks:2}]};
  const a=token("a",2,"red",rule),b=token("b",3),ally=token("c",1,"red");
  ally.hp=0;ally.conditions=["dazed"];
  const event:ResponseEvent={type:"hpZero",round:1,cid:ally.cid,hp:0,source:b.cid};
  const input={...scene(a,b,ally),manual:true};
  expect(startExtra(root([{...event,source:undefined}]),input).changes).toEqual([]);
  expect(startExtra(root([event]),scene(a,b,{...ally,pos:{x:9,y:2}})).logs).toEqual([]);
  const waiting=startExtra(root([event]),input);
  const skip=answerExtra(waiting.action,input,"decline");
  expect(skip.logs).toEqual([]);
  expect(skip.changes).toEqual([]);
  expect(skip.action.diceRefs).toEqual([]);
  expect(resultOf(skip.action,"extra-1")).toEqual({status:"declined"});
  expect(()=>answerExtra(waiting.action,scene(a,{...b,pos:null},ally),fixed)).toThrow();
  const result=answerExtra(waiting.action,input,fixed);
  expect(result.changes[1].hp).toBe(24);
  expect(result.changes[2].conditions).toEqual([]);
  expect(result.changes[0].turnResponseHistory?.trigger.count).toBe(1);
});

it("自动单目标不暂停，伤害受临时生命约束。嵌套子攻击恢复时不重掷上一击",()=>{
  const other:TurnResponse={...onHit,event:"takeDamage",target:"holder",when:{source:"enemy"},action:"immediate",
    effects:[{op:"attack",key:"ref",target:"source"}]};
  const a=token("a",2,"red",onHit),b=token("b",3,"blue",other);
  b.tempHp=3;
  const input=scene(a,b);
  const spy=vi.spyOn(Math,"random").mockReturnValue(.65);
  const first=startExtra(root([hit]),input);
  expect(first.action.steps.map(s=>s.kind)).toEqual(["attack","extraAttack","extraAttack"]);
  expect(first.changes[1].tempHp).toBe(0);
  assertJson(first.action);
  const saved=JSON.parse(JSON.stringify(first.action));
  spy.mockImplementation(()=>{throw Error("不应重掷")});
  expect(restoreExtra(saved,input).logs).toEqual(first.logs);
  const result=answerExtra(saved,input,"decline");
  expect(result.changes).toEqual(first.changes);
  expect(result.action.results.map(r=>r.id)).toEqual(["damage","extra-2","extra-1","paid"]);
  saved.input.answers[0].rolls[0][0].total=999;
  expect(()=>restoreExtra(saved,input)).toThrow();
});

it("V5 连续裁决 · 第二次选目标前可保存，恢复不重掷、不重复支付，篡改则拒绝",()=>{
  const rule:TurnResponse={...onHit,effects:[{op:"attack",key:"ref",target:"enemy"}]};
  const a=token("a",2,"red",rule),b=token("b",3),c=token("c",1);
  const power={...ref,key:"base",freq:"遭遇",damageExpr:"0"};
  a.attacks.push({...a.attacks[1],key:"again"},power);
  const input=scene({...a,powerUses:{base:1}},b,c);
  const first=root([hit]);
  const book=new RollHistory();
  book.input(JSON.stringify(["攻击","b",1]),12);
  first.parent={attack:power,targets:[{cid:"b",name:b.name,hit:true,crit:false,fumble:false,attackBonus:7,modTotal:0,
    total:19,defense:15,defenseLabel:"AC",damageTotal:0,roll:12}],d20:12,attackBonus:7,modTotal:0,total:19,
    damageTotal:0,damageParts:[],damageExpr:"0",rangeText:"",isEffect:false,
    dice:book.history().map(e=>({...e,actor:"a",power:"base"}))};
  const spy=vi.spyOn(Math,"random").mockReturnValue(.01);
  const next=answerExtra(startExtra(first,input).action,input,{target:"b",input:undefined});
  expect(extraPrompt(next.action)?.key).toBe("again");
  assertJson(next.action);
  const auto=defaultAuto();
  const snapshot={version:1,round:1,turnIndex:0,turnOrder:["a"],phase:"action",combatants:input.units,
    map:{cols:10,rows:10},obstacles:[]};
  const saved:PowerPause={version:5,unit:{id:1,round:1,label:"连续响应",before:{a,b},powerRecord:first.record},
    auto,frame:{rangeText:"",forced:false},action:next.action,draft:{target:"c",d20:"",damage:""}};
  spy.mockImplementation(()=>{throw Error("恢复不应重掷")});
  const reload=()=>readPowerPause(JSON.parse(JSON.stringify(saved)),snapshot,[],auto);
  const restored=reload();
  if (restored?.kind!=="extra") throw Error("第二次暂停未恢复");
  expect(restored.draft.target).toBe("c");
  const done=answerExtra(restored.action,input,"decline");
  expect(done.logs).toEqual(next.logs);
  expect(done.action.paid).toEqual(first.record.charges);
  expect(done.changes[0].turnResponseHistory?.trigger.count).toBe(1);
  saved.draft.target="a";
  expect(reload()).toBeNull();
  saved.draft.target="c";
  saved.action.input.events=[];
  expect(reload()).toBeNull();
  saved.action.input.events=[hit];
  saved.action.input.answers[0].rolls[0][0].total=20;
  expect(reload()).toBeNull();
});

it("子攻击的受伤响应先停下。交 DM 只记录待办，未应用的资源变化不写入回执",()=>{
  const a=token("a",2,"red",onHit),b=token("b",3);
  b.damageTrigger={id:"获得临时生命",event:"takeDamage",when:{recipient:"holder"},effect:{op:"setTempHp",amount:2}};
  const input=scene(a,b);
  vi.spyOn(Math,"random").mockReturnValue(.65);
  const waiting=startExtra(root([hit]),input);
  expect(extraPrompt(waiting.action)?.source).toContain("获得临时生命");
  const done=answerExtra(waiting.action,input,"review");
  expect(done.logs[1].text).toContain("待 DM 裁决");
  expect(done.changes[1]).toMatchObject({tempHp:0,damageTrigger:b.damageTrigger});
  expect(done.receipts[0].triggers).toBeUndefined();
});

it("数据边界 · 无效字段、无限次数、重复攻击、未知引用和充能一律不猜",()=>{
  for(const change of [{when:{source:()=>true}},{limit:"perDay"},{action:"anything"},
    {effects:[{op:"attack",key:"",target:"enemy"}]},{effects:[...onHit.effects,...onHit.effects]},
    ...[0,1.5,Number.NaN,999].map(maxAttacks=>({effects:[{...onHit.effects[0],maxAttacks}]}))])
    expect(readRule({...onHit,...change} as TurnResponse)).toBeUndefined();
  const a=token("a",2,"red",onHit),b=token("b",3);
  for (const attacks of [[...a.attacks,ref],[a.attacks[1]],[{...ref,freq:"充能 5,6"},a.attacks[1]],
    [{...ref,target:"一个或两个生物"},a.attacks[1]]]){
    const input=scene({...a,attacks},b);
    const wait=startExtra(root([hit]),input);
    expect(extraPrompt(wait.action)?.reason).toBeTruthy();
    expect(wait.changes).toEqual([]);
    expect(answerExtra(wait.action,input,"review").logs[0].text).toContain("待 DM 裁决");
    expect(answerExtra(wait.action,input,"decline").logs).toEqual([]);
  }
});

it("隐藏目标的面板、日志、详情共用遮蔽，不带原文、骰值身份或来源",()=>{
  const a=token("a",2,"red",onHit),b={...token("b",3),rosterHidden:true};
  const input={...scene(a,b),manual:true};
  const {action}=startExtra(root([hit]),input);
  const panel=renderToStaticMarkup(createElement(ExtraAttackPanel,{action,draft:{d20:"",damage:""},edit:()=>{},decide:()=>{}}));
  const done=answerExtra(action,input,fixed);
  const noop=()=>{};
  const detail=renderToStaticMarkup(createElement(CombatantDetail,{c:done.changes[0],all:done.changes,onClose:noop,
    onApplyDamageTo:noop,onApplyHealTo:noop,onPatchCid:noop,onToggleCondition:noop}));
  expect(panel+JSON.stringify(done.logs)).not.toMatch(/测试原文|反击特性|单位a|单位b|试验攻击/);
  expect(detail).toContain("隐藏特性");
  expect(detail).not.toContain("测试原文");
});

// 只解析有出处的真卡。场地、阵营和初始 HP 是测试设置，不替换任何威能正文。
const books:Record<string,string>={"兽人格乌什之眼":"MM","死亡使者龙巫妖":"MM","远古蓝龙":"MM",
  "迪洛矮人狂热者":"MM3","苏哨兵":"MM3","苏伏击者":"MM3","幼年青足龙蛇":"MM2","半兽人伤疤领主":"MM2",
  "牛头人战士":"MM","冰巨魔":"MM2","巨魔蔓藤语者":"MM2","苏王":"MM3"};
const originals:Entry[]=JSON.parse(readFileSync("public/data/creature.json","utf8")).filter((c:Entry)=>
  Object.hasOwn(books,c.name) && c.source===books[c.name] && (!c.ddiId || (Array.isArray(c.books) && c.books.includes(c.source))));
function real(name:string) {
  const entry=originals.find(c=>c.name===name)!;
  expect(entry.source).toBe(books[name]);
  const card=parseCreature(entry)!;
  return {...card,cid:"r",team:"red",initResult:1,conditions:[],pos:{x:2,y:2}} as Combatant;
}
it.each([
  ["牛头人战士","凶残","hpZero"],["兽人格乌什之眼","死亡打击","hpZero"],
  ["冰巨魔","疯狂打击","bloodied"],["巨魔蔓藤语者","疯狂打击","bloodied"],
  ["幼年青足龙蛇","撕爪反击","hit"],["半兽人伤疤领主","负伤反击","firstBloodied"],
  ["苏哨兵","部族狂怒","firstBloodied"],["苏伏击者","部族狂怒","firstBloodied"],
  ["苏王","部族狂怒","firstBloodied"],["迪洛矮人狂热者","疯狂杀戮","bloodied"],
])("逐条核对原卡 %s · %s 的引用、命中、实际扣血和计次",(name,power,event)=>{
  const owner=real(name),enemy=token("b",1),ally=token("ally",3,"red");
  const p=owner.attacks.find(a=>a.name===power)!;
  expect(p.turnResponse?.event).toBe(event);
  const victim=p.turnResponse?.target==="ally"?ally:p.turnResponse?.target==="enemy"?enemy:owner;
  const active=victim===enemy?owner.cid:enemy.cid;
  const hp=event==="hpZero"?0:victim.bloodied;
  const events=event==="hit"?[hitEvent(owner.cid,active,1,"近战 1")]:
    damageResponseEvents(victim,{...victim,hp},1,victim.hp-hp,active);
  if(event!=="hit")victim.hp=hp;
  const input={...scene(owner,enemy,ally),manual:true};
  vi.spyOn(Math,"random").mockReturnValue(.5);
  const waiting=startExtra(root(events,active),input);
  const prompt=extraPrompt(waiting.action);
  expect(prompt?.targets.map(t=>t.id)).toEqual(["b"]);
  expect(!!prompt?.reason).toBe(name==="迪洛矮人狂热者");
  const done=answerExtra(waiting.action,input,{target:"b",input:{d20:12}});
  expect(done.changes.find(c=>c.cid==="r")?.turnResponseHistory?.[p.key].count).toBe(1);
  expect(done.receipts[0].result.hpLoss).toBeGreaterThan(0);
  expect(done.changes.find(c=>c.cid==="b")?.hp).toBe(enemy.hp-done.receipts[0].result.hpLoss);
});

it("MM3 原卡 · 使敌重伤仅选原目标，前置快步不代走。盟友首次重伤另选合法敌人",()=>{
  const d=real("迪洛矮人狂热者"),b=token("b",3),c=token("c",1),ally=token("friend",4,"red");
  const events=damageResponseEvents(b,{...b,hp:19},1,21,d.cid);
  const input=scene(d,{...b,hp:19},c);
  const waiting=startExtra(root(events,d.cid),input);
  expect(extraPrompt(waiting.action)).toMatchObject({targets:[{id:"b"}],reason:expect.stringContaining("前置")});
  const done=answerExtra(waiting.action,input,fixed);
  expect(done.changes[0].actionBudget?.freeAttack).toBe(false);
  expect(done.changes[0].pos).toEqual(d.pos);
  expect(done.logs[0].text).toContain("12+19=31");
  const guard=real("苏哨兵");
  const field=scene(guard,{...ally,hp:19},b,c);
  const injury=damageResponseEvents(ally,field.units[1],1,21,b.cid);
  const request=startExtra(root(injury,"b"),field);
  expect(extraPrompt(request.action)?.targets.map(t=>t.id)).toEqual(["b","c"]);
  expect(answerExtra(request.action,field,fixed).logs[0].text).toContain("12+15=27");
  expect(startExtra(root(injury),scene(guard,{...ally,hp:19,pos:{x:6,y:2}},b,c)).logs).toEqual([]);
});

it("MM1 原卡 · 自身归零一次基本攻击，首次重伤的充能喷吐只开裁决",()=>{
  const c=real("兽人格乌什之眼"), b=token("b",3);
  const e=damageResponseEvents(c,{...c,hp:0},1,c.hp,"b");
  const field={...scene({...c,hp:0},b),manual:true};
  const wait=startExtra(root(e,"b"),field);
  expect(extraPrompt(wait.action)?.title).toContain("矛");
  expect(answerExtra(wait.action,field,fixed).logs[0].text).toContain("12+10=22");
  for (const name of ["死亡使者龙巫妖","远古蓝龙"]) {
    const dragon=real(name);
    const event:ResponseEvent={type:"firstBloodied",cid:"r",round:1,source:"b"};
    const result=startExtra(root([event],"b"),scene({...dragon,hp:dragon.bloodied},b));
    expect(extraPrompt(result.action)?.reason).toContain("充能");
    expect(result.changes).toEqual([]);
  }
});

it("手动父攻击的裁决框不给保存按钮，但必须把不能暂停的原因写在面板上",()=>{
  const a=token("a",2,"red",onHit),b=token("b",3);
  const {action}=startExtra(root([hit]),{...scene(a,b),manual:true});
  const blocked=renderToStaticMarkup(createElement(ExtraAttackPanel,{action,draft:{d20:"",damage:""},
    edit:()=>{},decide:()=>{},pauseBlocked:"手动结算不支持暂停"}));
  expect(blocked).not.toContain("保存并暂停");
  expect(blocked).toContain("手动结算不支持暂停");
  const askable=renderToStaticMarkup(createElement(ExtraAttackPanel,{action,draft:{d20:"",damage:""},
    edit:()=>{},decide:()=>{},pause:async()=>true}));
  expect(askable).toContain("保存并暂停");
  expect(askable).not.toContain("手动结算不支持暂停");
});

it("MM2 原卡 · 仅被近战命中时可反击致伤者，未命中不触发，主动方不是攻击者",()=>{
  const dragon=real("幼年青足龙蛇"), b=token("b",4), data=scene(dragon,b);
  const run=(range:string)=>startExtra(root([hitEvent("r","b",1,range)],"b"),data);
  expect(extraPrompt(run("远程 5").action)).toBeNull();
  expect(extraPrompt(startExtra(root([]),data).action)).toBeNull();
  const waiting=run("近战 1");
  expect(extraPrompt(waiting.action)?.targets).toEqual([{id:"b",name:b.name}]);
  expect(answerExtra(waiting.action,data,fixed).logs[0].text).toContain("12+15=27");
});
