import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import CombatantDetail from "./CombatantDetail";
import TurnStartOrderDialog from "./TurnStartOrderDialog";
import { initialSelection, playerData } from "./playerRoster";
import { arrange } from "./phaseOrder";
import { applyBoundary, planBoundary } from "../app/turnBoundary";
import { parseCreature, type Entry } from "../monsterParse";
import type { Combatant, TurnResponse, UndoUnit } from "../types";
import { defaultAuto } from "../uiPrefs";
import { restoreCombatants, snapshotBefore } from "./combatantUndo";
import { effectiveStatsOf } from "./effectiveStats";
import { endEncounterEffects } from "./powerEffects";
import { turnResponses } from "./triggers";
import { applyResponses, damageResponseEvents, readRule, responseName, type ResponseEvent } from "./turnResponse";
import { planAuraEntry } from "./auraRunner";
import { dealDamage } from "../engine";

// MM1 分册 050–061，已逐张对照原文。只将这些卡交给解析器。
const names = ["幼年","老年"].flatMap(age=>["白","黑","绿","蓝","红"].map(color=>age+color+"龙"))
  .concat("死亡使者龙巫妖","龙巫妖末日领主");
const entries:Entry[] = JSON.parse(readFileSync("public/data/creature.json","utf8"))
  .filter((c:Entry)=>c.source==="MM" && names.includes(c.name));
function place(entry:Entry,legacy=false):Combatant {
  const card=parseCreature(entry)!;
  // 旧档已经持有上一版的单效果识别结果。新导入的「或」不再生成绑定。
  if (legacy) for (const p of card.attacks) if (p.name==="行动恢复")
    p.turnResponse={event:"turnEnd",target:"holder",when:{},duration:"keep",
      effect:{op:"removeCondition",conditions:["dazed","stunned","dominated"]}};
  return {...card,cid:"holder",initResult:10,pos:{x:1,y:1},team:"red",
    conditions:["dazed","stunned","dominated","prone"]};
}
const original = entries.find(c=>c.name==="幼年白龙")!;
const actor = place(original,true);
const power = actor.attacks.find(p=>p.turnResponse)!;
const field = (c:Combatant,round=1)=>({turnOrder:[c.cid],turnIndex:0,round,combatants:[c],
  mapCols:12,mapRows:12,obstacles:new Set<string>(),zones:[],settings:{auto:defaultAuto(),manualMode:false}});
function settle(input:ReturnType<typeof field>,at:"start"|"end"="end") {
  const plan = planBoundary(input,at);
  if (plan?.kind!=="ready") throw Error("应直接结算");
  return applyBoundary(plan,1,()=>{throw Error("不应掷骰")});
}

function cancelReviews(input:ReturnType<typeof field>,at:"start"|"end"="end"){
  const prompt=planBoundary(input,at);
  if(prompt?.kind!=="prompt")throw Error("应交 DM 裁决");
  expect(prompt.items.length).toBeGreaterThan(0);
  for(const item of prompt.items) expect(item).toMatchObject({response:"review",manual:true,optional:true});
  const ids=prompt.items.map(x=>x.id);
  const plan=planBoundary(input,at,{order:ids,declined:ids});
  if(plan?.kind!=="ready")throw Error("应按原序跳过");
  const result=applyBoundary(plan,1,()=>{throw Error("取消不应掷骰")});
  expect(result.events).toEqual([]);
  expect(result.combatants).toEqual(input.combatants);
  return result;
}

it("十二张 MM1 旧档在正式边界只解除列明的自身状态，按来源记一次",()=>{
  expect(entries.map(e=>e.name).sort()).toEqual([...names].sort());
  for (const entry of entries) {
    const fresh=place(entry);
    expect(fresh.attacks.some(p=>p.turnResponse)).toBe(false);
    expect(fresh.attacks.find(p=>p.name==="行动恢复")?.coverage).toBe("manual");
    cancelReviews(field(fresh));
    const c = place(entry,true);
    const rules = c.attacks.filter(p=>p.turnResponse);
    expect(rules).toHaveLength(1);
    const [p] = rules;
    expect(p.effectText).toMatch(/^每当该龙(巫妖)?(回合结束|结束回合)时，其身上任何晕眩、震慑或被支配效果终止。$/);
    const {combatants:[after],events} = settle(field(c));
    expect(after.conditions).toEqual(["prone"]);
    expect(after.turnResponseHistory?.[p.key].count).toBe(1);
    expect(events.filter(e=>e.kind==="log")).toMatchObject([{text:expect.stringContaining(p.effectText)}]);
    expect(c.conditions).toHaveLength(4);
    expect(after.powerUses).toBeUndefined();
  }
});

it("并行期限和定时灵气一并解除，不留豁免骰，不碰其他来源的无关效果",()=>{
  const c:Combatant = {...actor,condUntil:{
    dazed:{at:"end",saveOn:"end",parallel:[{at:"start",source:"other"}]},
    prone:{at:"start",source:"other"}},
    effects:[
      {kind:"condition",label:"震慑",aura:{ownerCid:"other",powerKey:"a",status:"stunned"},
        manualTimer:{source:"other",owner:"other",at:"end",skip:false}},
      {kind:"note",label:"震慑相关备注",manualTimer:{source:"other",owner:"other",at:"end",skip:false}},
    ]};
  const input = field(c);
  const prompt = planBoundary(input,"end");
  if (prompt?.kind!=="prompt") throw Error("与豁免同时发生，应允许排序");
  expect(c.turnResponseHistory).toBeUndefined();
  const plan = planBoundary(input,"end",{order:prompt.items.map(i=>i.id),declined:[]});
  if (plan?.kind!=="ready") throw Error("应能确认");
  const [after] = applyBoundary(plan,1,()=>{throw Error("已终止的状态不能再豁免")}).combatants;
  expect(after.conditions).toEqual(["prone"]);
  expect(after.condUntil).toEqual({prone:c.condUntil!.prone});
  expect(after.effects).toEqual(c.effects!.slice(1));
});

it("重复绑定、同边界重入、存档重载和整步撤回均不重复计次，下一轮可再触发",()=>{
  const c = {...actor,attacks:[power,power]};
  const undo:UndoUnit = {id:1,round:1,label:"回合结束",before:{}};
  snapshotBefore(undo,[c],c.cid);
  const result = settle(field(c));
  expect(result.trace).toHaveLength(1);
  const saved:Combatant = JSON.parse(JSON.stringify(result.combatants[0]));
  const again = {...saved,conditions:c.conditions};
  expect(settle(field(again)).events).toEqual([]);
  expect(settle(field(again,2)).combatants[0].turnResponseHistory?.[power.key].count).toBe(2);
  const [restored] = restoreCombatants([saved],new Map(Object.entries(undo.before)),new Map());
  expect(restored).toEqual(c);
  expect(settle(field(restored))).toEqual(result);
});

it("未绑定旧档提示裁决，空状态、死亡、非本人、开局、手动模式和关闭自动清除不触发",()=>{
  const old = JSON.parse(JSON.stringify(actor)) as Combatant;
  for (const p of old.attacks) delete p.turnResponse;
  expect(turnResponses({type:"turnEnd",cid:"other",round:1},actor)).toEqual([]);
  expect(settle(field(actor),"start").events).toEqual([]);
  cancelReviews(field(old));
  for (const c of [{...actor,hp:0},{...actor,conditions:[]}]) expect(settle(field(c)).events).toEqual([]);
  const input = field(actor);
  input.settings.manualMode = true;
  expect(settle(input).events).toEqual([]);
  input.settings.manualMode = false;
  input.settings.auto.turn.stateExpire = false;
  expect(settle(input).events).toEqual([]);
  const hidden = settle(field({...actor,rosterHidden:true}));
  expect(JSON.stringify(hidden.trace)).not.toMatch(/行动恢复|晕眩|支配|震慑/);
});

it("换标题、状态子集仍生效，非自身、额外条件、未知状态与复合句整项不接管",()=>{
  const rewrite = (text:string)=>place({...original,sourceText:original.sourceText
    .replace("行动恢复","清醒").replace(power.effectText,text)});
  const c = rewrite("每当该龙结束回合时，其身上任何震慑效果终止。");
  expect(settle(field(c)).combatants[0].conditions).toEqual(["dazed","dominated","prone"]);
  for (const text of [power.effectText.replace("该龙","该盟友"),power.effectText.replace("被支配","魅惑"),
    "若重伤，"+power.effectText,power.effectText+"它获得5点临时生命值。"]) {
    expect(rewrite(text).attacks.some(p=>p.turnResponse)).toBe(false);
  }
});

it("旧四字段仅按原条件继续结算，含未知限制、缺失期限或部分可读时整项拒绝",()=>{
  const legacy = {event:"turnEnd",when:{actor:"holder"},target:"holder",
    effect:{op:"removeCondition",conditions:["stunned"]}};
  const run = (rule:unknown)=>field({...actor,attacks:[{...power,turnResponse:JSON.parse(JSON.stringify(rule))}]});
  expect(settle(run(legacy)).combatants[0].conditions).toEqual(["dazed","dominated","prone"]);
  const current = {...legacy,when:{},duration:"keep"};
  for (const rule of [
    {...legacy,when:{actor:"holder",inLight:true}}, {...legacy,when:{}}, {...legacy,target:"ally"},
    {...current,when:{bloodied:false,inLight:true}}, {...current,when:{creature:"兽人"}},
    {...current,when:null}, {...current,when:{range:-1}}, {...current,event:"enterAura"},
    {...current,event:"turnStart"}, {...current,duration:"turnEnd"}, {...current,limit:1},
    {...current,effect:{op:"removeCondition",conditions:["dazed","charm"]}},
    {...current,effect:{op:"heal",amount:"1d6"}}, {...current,effect:{op:"heal",amount:5,optional:true}},
  ]) {
    if (rule.event==="turnEnd") cancelReviews(run(rule));
    else expect(settle(run(rule)).events).toEqual([]);
  }
});

it("矩阵外的真实 MM1 特性不截取可识别的分句",()=>{
  const other:Entry[] = JSON.parse(readFileSync("public/data/creature.json","utf8"))
    .filter((c:Entry)=>c.source==="MM" && ["双头巨人狂怒歌者","巨魔"].includes(c.name));
  expect(other).toHaveLength(2);
  for (const entry of other) {
    const c = place(entry);
    expect(c.attacks.some(p=>/魅惑效果自动终止|再生在其下回合无效/.test(p.effectText))).toBe(true);
    expect(c.attacks.some(p=>p.turnResponse)).toBe(false);
    if (entry.name==="双头巨人狂怒歌者") cancelReviews(field(c));
    else expect(settle(field(c)).combatants[0]).toEqual(c);
  }
});

// 以下只换 JSON 数据，经过与真实卡相同的正式边界，不代表解析器已能读懂相应原文。
const ally:Combatant = {...actor,attacks:[],cid:"ally",name:"友方",size:1,pos:{x:4,y:1},
  hp:20,bloodied:20,maxHp:40,species:"不死生物",conditions:["bloodied"]};
const enemy:Combatant = {...ally,cid:"enemy",name:"对方",team:"blue"};
const bind = (rule:TurnResponse):Combatant=>({...actor,size:2,
  attacks:[{...power,name:"测试",effectText:"测试数据",turnResponse:JSON.parse(JSON.stringify(rule))}]});
const scene = (holder:Combatant,other:Combatant,active=other,round=1)=>({
  ...field(active,round),combatants:[holder,other],turnOrder:[holder.cid,other.cid],turnIndex:active.cid===holder.cid?0:1,
});
const healing:TurnResponse = {event:"targetEnd",target:"ally",when:{bloodied:true,creature:"不死",range:2},
  effects:[{op:"heal",amount:7}],duration:"keep"};
const slow:TurnResponse = {event:"targetEnd",target:"enemy",when:{},effects:[{op:"condition",condition:"slowed"}],
  duration:"turnEnd"};

it("按行动者相对阵营、重伤线、种类与最近占格筛选，不从场上另选目标",()=>{
  const holder = bind(healing);
  const run = (c:Combatant)=>settle(scene(holder,c));
  for (const c of [enemy,{...ally,cid:"obj:door:2,3"},{...ally,hp:21},{...ally,species:"人类"},{...ally,species:"",category:"",origin:""},
    {...ally,pos:null},{...ally,pos:{x:5,y:1}},{...ally,hp:0}]) expect(run(c).events).toEqual([]);
  expect(run(ally).combatants[1].hp).toBe(27);
  expect(settle(scene(bind(slow),ally)).events).toEqual([]);
  for (const target of ["enemy","ally"] as const)
    expect(settle(field(bind({...slow,target}))).events).toEqual([]);
  expect(settle(scene(bind({...slow,target:"holder"}),ally)).events).toEqual([]);
  const multi = {...scene(holder,ally),combatants:[holder,ally,{...ally,cid:"another"}]};
  expect(settle(multi).combatants.map(c=>c.hp)).toEqual([holder.hp,27,20]);
});

it("只换目标与效果，盟友治疗、敌人迟缓和防御修正均可整步撤回重放",()=>{
  const variants:[TurnResponse,Combatant][] = [[healing,ally],[slow,enemy],
    [{...slow,effects:[{op:"modifier",stat:"ac",value:-3}],duration:"targetTurnEnd"},enemy]];
  for (const [rule,other] of variants) {
    const input = scene(bind(rule),other);
    const result = settle(input);
    const undo:UndoUnit = {id:1,round:1,label:"回合结束",before:{}};
    for (const e of result.events) if (e.kind==="write") snapshotBefore(undo,input.combatants,e.next.cid);
    const [holder,recipient] = result.combatants;
    expect(holder.turnResponseHistory?.[power.key].count).toBe(1);
    expect(holder.hp).toBe(actor.hp);
    expect(recipient.turnResponseHistory).toBeUndefined();
    if (rule.effects[0].op==="heal") expect(recipient.hp).toBe(27);
    if (rule.effects[0].op==="condition") expect(recipient.conditions).toContain("slowed");
    if (rule.effects[0].op==="modifier") expect(effectiveStatsOf(recipient).ac.delta).toBe(-3);
    const restored = restoreCombatants(JSON.parse(JSON.stringify(result.combatants)),new Map(Object.entries(undo.before)),new Map());
    expect(restored).toEqual(input.combatants);
    expect(settle({...input,combatants:restored})).toEqual(result);
  }
});

it("持有者和目标回合末分别到期，遭遇封存保留 keep 和手工同名状态",()=>{
  for (const duration of ["turnEnd","targetTurnEnd","encounter","keep"] as const) {
    const [holder,affected] = settle(scene(bind({...slow,duration}),enemy)).combatants;
    const off = {...holder,attacks:[]};
    const afterHolder = settle(scene(off,affected,off)).combatants[1];
    expect(afterHolder.conditions.includes("slowed")).toBe(duration!=="turnEnd");
    const afterActor = settle(scene(off,afterHolder,afterHolder,2)).combatants[1];
    expect(afterActor.conditions.includes("slowed")).toBe(["keep","encounter"].includes(duration));
    expect(endEncounterEffects(afterActor).conditions.includes("slowed")).toBe(duration==="keep");
  }
  const old:Combatant = {...enemy,conditions:["slowed"]};
  const [,applied] = settle(scene(bind({...slow,duration:"encounter"}),old)).combatants;
  expect(endEncounterEffects(applied).conditions).toEqual(["slowed"]);
});

it("固定修正从数据读正负值，按实际回合到期，刷新在前也不被旧期限删除",()=>{
  for (const stat of ["fort","ref","will","attack","damage","speed"] as const) {
    const value = stat==="speed" ? 2 : -2;
    const rule:TurnResponse = {...slow,effects:[{op:"modifier",stat,value}],duration:"targetTurnEnd"};
    const [holder,affected] = settle(scene(bind(rule),enemy)).combatants;
    expect(effectiveStatsOf(affected)[stat].delta).toBe(value);
    const prompt = planBoundary(scene(holder,affected,affected,2),"end");
    if (prompt?.kind!=="prompt") throw Error("刷新和到期应允许排序");
    const plan = planBoundary(scene(holder,affected,affected,2),"end",
      {order:prompt.items.map(i=>i.id).reverse(),declined:[]});
    if (plan?.kind!=="ready") throw Error("排序确认失败");
    const [next,renewed] = applyBoundary(plan,2,()=>{throw Error()}).combatants;
    expect(renewed.effects).toHaveLength(1);
    expect(effectiveStatsOf(renewed)[stat].delta).toBe(value);
    const expired = settle(scene({...next,attacks:[]},renewed,renewed,3)).combatants[1];
    expect(effectiveStatsOf(expired)[stat].delta).toBe(0);
  }
});

it("同轮重复行动只计一次，连续自动项不打断并在写入前复核重伤",()=>{
  const holder = bind({...healing,when:{}});
  const first = settle(scene(holder,ally)).combatants;
  const input = scene(first[0],first[1]);
  expect(settle(input).events).toEqual([]);
  const second = settle({...input,turnOrder:[holder.cid,ally.cid,ally.cid],turnIndex:2});
  expect(second.combatants[0].turnResponseHistory?.[power.key].count).toBe(1);
  expect(second.combatants[1].hp).toBe(27);
  const both = bind(healing);
  both.attacks.push({...both.attacks[0],key:"second"});
  const battle = scene(both,ally);
  const result = settle(battle);
  expect(result.combatants[1].hp).toBe(27);
  expect(result.combatants[0].turnResponseHistory?.second).toBeUndefined();
  expect(result.trace[1].status).toBe("skipped");
});

it("普通期限先到时仍保留独立的遭遇状态，封存时再清除",()=>{
  const other:Combatant = {...enemy,conditions:["slowed"],condUntil:{slowed:{at:"start"}}};
  const [holder,applied] = settle(scene(bind({...slow,duration:"encounter"}),other)).combatants;
  const [,active] = settle(scene(holder,applied,applied,2),"start").combatants;
  expect(active.condUntil?.slowed).toBeUndefined();
  expect(active.conditions).toContain("slowed");
  expect(endEncounterEffects(active).conditions).not.toContain("slowed");
});

const heal = {op:"heal",amount:5} as const;
const modifier = {op:"modifier",stat:"attack",value:2} as const;
const condition = {op:"condition",condition:"slowed"} as const;
const self:TurnResponse = {event:"turnStart",target:"holder",effects:[heal],duration:"keep"};
const unit = (rule:TurnResponse):Combatant=>({...bind(rule),conditions:[],hp:25,bloodied:20,maxHp:40,tempHp:0});
const noop=()=>{};
const detail=(c:Combatant,all:Combatant[])=>renderToStaticMarkup(createElement(CombatantDetail,{
  c,all,onClose:noop,onApplyDamageTo:noop,onApplyHealTo:noop,onPatchCid:noop,onToggleCondition:noop,
}));
function dispatch(units:Combatant[],events:ResponseEvent[]) {
  const local = new Map(units.map(c=>[c.cid,c])), logs:string[]=[];
  for (const event of events) applyResponses(event,local,text=>logs.push(text));
  return {combatants:[...local.values()],logs};
}

it("整句解析多效果，拒绝不明主语、条件、选择、限次、期限、换目标和未读完的尾句",()=>{
  const parse = (text:string,header="清醒")=>parseCreature({...original,sourceText:original.sourceText
    .replace("行动恢复",header).replace(power.effectText,text)})!.attacks.find(p=>p.turnResponse)?.turnResponse;
  const sentence="每当该龙命中一个敌人时，它的攻击骰获得+2加值，且迟缓并恢复5点生命值。";
  expect(parse(sentence)).toMatchObject({event:"hit",target:"holder",effects:[modifier,condition,heal]});
  expect(parse("当敌人进入该灵气时，该敌人迟缓且攻击骰获得+2加值。","寒光✦灵气2"))
    .toMatchObject({event:"enterAura",target:"enemy",effects:[condition,modifier]});
  for (const [clause,event] of [["开始回合","turnStart"],["回合结束","turnEnd"],["受到伤害","takeDamage"],["生命值降至0","hpZero"]]) {
    expect(parse("当幼年白龙"+clause+"时，它恢复5点生命值。")).toMatchObject({event,effects:[heal]});
  }
  expect(parse("当该龙首次重伤时，它恢复5点生命值。")).toMatchObject({event:"takeDamage",when:{bloodied:true}});
  for(const bad of ["如果该龙","每轮该龙","当该盟友","每当该龙才","当另一条龙"])
    expect(parse(bad+"开始回合时，它恢复5点生命值。")).toBeUndefined();
  for(const tail of ["或迟缓","直到下回合","，选择倒地","，目标迟缓","，且敌人倒地","，若命中则倒地",
    "并获得临时生命","，消耗一个次要动作","，迟缓，目盲，倒地","，且攻击骰获得+2加值直到回合结束"])
    expect(parse("每当该龙开始回合时，它恢复5点生命值"+tail+"。")).toBeUndefined();
});

it("持有者和关系目标四个边界各用自己的行动者，旧五字段按原目标归一",()=>{
  for(const at of ["start","end"] as const) {
    const event=at==="start"?"turnStart":"turnEnd";
    const targetEvent=at==="start"?"targetStart":"targetEnd";
    const holder=unit({...self,event});
    const other=unit({...self,event:targetEvent,target:"ally"});
    expect(settle(scene(holder,ally),at).events).toEqual([]);
    expect(settle(scene(holder,ally,holder),at).combatants[0].hp).toBe(30);
    expect(settle(scene(other,ally,other),at).events).toEqual([]);
    expect(settle(scene(other,ally),at).combatants[1].hp).toBe(25);
    expect(readRule({event,target:"ally",effect:heal,duration:"keep"})).toMatchObject({event:targetEvent,effects:[heal]});
  }
});

it("任一效果非法、额外字段、缺少目标或后续无可解除状态，均不写入或计次",()=>{
  for(const effects of [[],[heal,heal,heal,heal],[heal,null],[heal,{op:"unknown"}],[heal,{...modifier,value:0}],
    [heal,{...condition,target:"enemy"}],[modifier,condition,{...heal,amount:-1}],[condition,{...modifier,duration:"keep"}],
    [heal,{op:"removeCondition",conditions:["dazed"]}]]) {
    const c=unit({...self,effects} as TurnResponse);
    const result=readRule(c.attacks[0].turnResponse) ? settle(field(c),"start") : cancelReviews(field(c),"start");
    expect(result.combatants).toEqual([c]);
    expect(result.events.some(e=>e.kind==="write")).toBe(false);
  }
  const c=unit({...self,event:"hit",effects:[modifier,condition,heal]});
  expect(dispatch([c],[{type:"hit",cid:"missing",source:c.cid,round:1}])).toEqual({combatants:[c],logs:[]});
  expect(readRule({...self,effect:heal} as TurnResponse)).toBeUndefined();
});

it("进入真实灵气范围后按序叠加状态和修正，离开重进不重复，换目标后再入仍去重",()=>{
  const owner=unit({...self,event:"enterAura",target:"enemy",effects:[condition,modifier]});
  owner.attacks[0]={...owner.attacks[0],kind:"aura",range:"灵气2",freq:"灵气2"};
  const units=[owner,enemy,{...enemy,cid:"another"}];
  const map={combatants:units,cols:12,rows:12,blocked:new Set<string>()};
  const enter=(x:number)=>planAuraEntry(enemy,{x,y:1},enemy.pos!,map,enemy.cid);
  expect(enter(3)).toHaveLength(0);
  const [{hit}]=enter(6);
  const event={type:"enterAura",round:1,cid:enemy.cid,auraOwner:hit.owner.cid,power:hit.power} as const;
  const {combatants:[holder,a,b],logs}=dispatch(units,[event,{...event,cid:"another"},event]);
  expect(logs).toHaveLength(2);
  expect(logs[0]).toMatch(/迟缓.*→.*攻击骰\+2/);
  expect(holder.turnResponseHistory?.[power.key].count).toBe(2);
  for(const c of [a,b]) {
    expect(c.conditions).toContain("slowed");
    expect(effectiveStatsOf(c).attack.delta).toBe(2);
    expect(c.effects).toHaveLength(2);
  }
});

it("四种即时触发的状态和修正在详情保留来源、原因与各自期限",()=>{
  for (const [event,reason,duration,expiry] of [
    ["takeDamage","实际受伤","turnEnd","直到持有者下回合结束"],
    ["hit","攻击命中","targetTurnEnd","直到目标下回合结束"],
    ["hpZero","生命归零","encounter","直到遭遇结束"],
    ["enterAura","进入灵气","keep","手动移除"],
  ] as const) {
    const other=event==="hit" || event==="enterAura";
    const owner=unit({event,target:other?"enemy":"holder",effects:[condition,modifier],duration});
    const cid=other?enemy.cid:owner.cid;
    if(event==="hpZero") owner.hp=0;
    if(event==="enterAura") owner.attacks[0].kind="aura";
    const trigger:ResponseEvent=event==="enterAura"?{type:event,cid,round:1,auraOwner:owner.cid,power:owner.attacks[0]}:
      event==="hit"?{type:event,cid,round:1,source:owner.cid}:
      event==="hpZero"?{type:event,cid,round:1,hp:0}:{type:event,cid,round:1,hpLoss:3,amount:3,beforeHp:28};
    const {combatants,logs}=dispatch([owner,enemy],[trigger]);
    const target=combatants[other?1:0];
    const html=detail(target,combatants);
    const source=owner.name+"【测试】 · "+reason;
    expect(html).toContain("迟缓 · "+expiry+" · "+source);
    expect(html).toContain(source+" · 攻击骰+2 · "+expiry);
    expect(logs[0].split(reason)).toHaveLength(2);
  }
});

it("隐藏来源的裁决标题、排序、日志和目标详情不泄露名称、特性或原文，含挂载后才隐藏",()=>{
  const owner=unit({...slow,event:"hit",duration:"turnEnd",effects:[condition,modifier]});
  owner.name="隐秘持有者";
  const [p]=owner.attacks;
  p.name="秘密咒语";
  p.effectText="当它命中时，独有原文。";
  owner.attacks.push({...p,key:"ask",turnResponse:undefined});
  const hidden={...owner,rosterHidden:true};
  const event={type:"hit",source:owner.cid,cid:enemy.cid,round:1} as const;
  const local=new Map([hidden,enemy].map(c=>[c.cid,c]));
  const notes=applyResponses(event,local);
  const forbidden=/隐秘持有者|秘密咒语|独有原文/;
  expect(notes).toHaveLength(2);
  expect(notes[1].review?.label).toContain("隐藏特性");
  expect(JSON.stringify(notes)).not.toMatch(forbidden);
  expect(detail(local.get(enemy.cid)!,[...local.values()])).not.toMatch(forbidden);
  const [,target]=dispatch([owner,enemy],[event]).combatants;
  expect(detail(target,[owner,target])).toContain("秘密咒语");
  expect(detail(target,[hidden,target])).not.toMatch(forbidden);
  const view=playerData([hidden,target],[],0,1,initialSelection([hidden,target]));
  expect(view.rows[0].values.effects).toBe("迟缓、攻击骰+2");
  expect(JSON.stringify(view)).not.toMatch(forbidden);
  const active={...hidden,attacks:[{...p,turnResponse:undefined,effectText:"当它回合结束时，独有原文。"}]};
  const input=scene(active,target,active);
  const prompt=planBoundary(input,"end");
  if(prompt?.kind!=="prompt")throw Error("到期和裁决应同时出现");
  const {items}=prompt;
  const html=renderToStaticMarkup(createElement(TurnStartOrderDialog,{
    prompt:{key:"1",at:"end",name:responseName(prompt.actor),items},onChoose:noop,
  }));
  expect(html).toContain("隐藏单位 · 回合结束");
  expect(html).toContain("到期移除");
  expect(html).not.toMatch(forbidden);
  const plan=planBoundary(input,"end",{order:items.map(i=>i.id),declined:[]});
  if(plan?.kind!=="ready")throw Error("确认失败");
  const result=applyBoundary(plan,1,()=>{throw Error()});
  const logs=result.events.filter(e=>e.kind==="log");
  expect(logs).toHaveLength(2);
  expect(JSON.stringify([items,logs,result.trace])).not.toMatch(forbidden);
  expect(result.combatants[1].effects).toHaveLength(0);
});

it("命中后加值、状态、治疗都落到同一目标，重放一致，隐藏来源不输出详情",()=>{
  const holder=unit({...self,event:"hit",target:"enemy",effects:[modifier,condition,heal]});
  const event={type:"hit",source:holder.cid,cid:enemy.cid,round:1} as const;
  const result=dispatch([holder,enemy],[event,event]);
  expect(result.logs).toHaveLength(1);
  expect(result.logs[0]).toMatch(/攻击骰\+2.*→.*迟缓.*→.*治疗 HP 20 → 25/);
  expect(result.combatants[1].hp).toBe(25);
  expect(effectiveStatsOf(result.combatants[1]).attack.delta).toBe(2);
  expect(result.combatants[1].conditions).toEqual(["slowed"]);
  expect(dispatch([{...holder,rosterHidden:true},enemy],[event]).logs[0]).not.toMatch(/测试|迟缓|攻击骰|治疗/);
  const undo:UndoUnit={id:2,round:1,label:"命中",before:{}};
  for(const c of result.combatants) snapshotBefore(undo,[holder,enemy],c.cid);
  const restored=restoreCombatants(result.combatants,new Map(Object.entries(undo.before)),new Map());
  expect(restored).toEqual([holder,enemy]);
  expect(dispatch(restored,[event])).toEqual(result);
});

it("实际扣血、首次重伤和归零按前后生命判断，临时生命全吸收无效",()=>{
  const harm=(c:Combatant,amount:number,round=1)=>{
    const after={...c};
    dealDamage(after,amount,{noMod:true});
    return dispatch([after],damageResponseEvents(c,after,round,amount));
  };
  const c=unit({...self,event:"takeDamage"});
  expect(harm({...c,tempHp:10},10).logs).toEqual([]);
  expect(harm({...c,tempHp:5},10).combatants[0].hp).toBe(25);
  const first=unit({...self,event:"takeDamage",when:{bloodied:true}});
  // 即使临时上调了杂兵的生命上限，跨线也不触发首次重伤或未绑定条目的 DM 提示。
  const minion={...first,tier:"杂兵"};
  expect(harm(minion,5).logs).toEqual([]);
  const unbound={...first,attacks:[{...first.attacks[0],turnResponse:undefined,effectText:"首次重伤时，恢复5点生命值。"}]};
  const review=(c:Combatant)=>applyResponses(
    {type:"takeDamage",cid:c.cid,round:1,amount:5,hpLoss:5,beforeHp:c.hp},
    new Map([[c.cid,{...c,hp:c.hp-5}]])
  );
  expect(review(unbound)[0].review?.label).toContain("首次重伤");
  expect(review({...unbound,tier:"杂兵"})).toEqual([]);
  expect(harm(first,4).logs).toEqual([]);
  expect(harm({...first,hp:20},2).logs).toEqual([]);
  const result=harm(first,5);
  expect(result.logs).toHaveLength(1);
  expect(result.logs[0]).toContain("首次重伤第 1 次触发");
  expect(harm(result.combatants[0],5,2).logs).toEqual([]);
  const zero=unit({...self,event:"hpZero"});
  expect(harm(zero,24).logs).toEqual([]);
  expect(harm({...zero,hp:0},1).logs).toEqual([]);
  expect(harm(zero,30).combatants[0].hp).toBe(5);
});

it("持续伤害直接接同一正式回合写集，手动模式不代触发",()=>{
  const c=unit({...self,event:"takeDamage",effects:[condition,heal]});
  c.ongoingDamage=[{value:8,saveOn:"end"}];
  const input=field(c);
  const [after]=settle(input,"start").combatants;
  expect(after.hp).toBe(22);
  expect(after.conditions).toContain("slowed");
  input.settings.manualMode=true;
  expect(settle(input,"start").combatants[0].turnResponseHistory).toBeUndefined();
});

it("同边界的自动效果和两次裁决保留原序，取消不留日志、状态或计次",()=>{
  const c=unit({...self,effects:[heal,condition],duration:"turnEnd"});
  const [auto]=c.attacks;
  const ask={...auto,key:"target",name:"选目标",turnResponse:undefined,effectText:"当它回合开始时，选择一个目标。"};
  const attack={...ask,key:"attack",name:"选招式",effectText:"当它回合开始时，选择一个招式并发动攻击。"};
  const last={...auto,key:"last",name:"保护",turnResponse:{...self,effects:[modifier],duration:"encounter" as const}};
  c.attacks=[ask,auto,attack,last];
  const input=field(c);
  const prompt=planBoundary(input,"start");
  if(prompt?.kind!=="prompt")throw Error("需要裁决");
  expect(prompt.items.map(i=>i.response)).toEqual(["review","auto","review","auto"]);
  const order=prompt.items.map(i=>i.id);
  expect(arrange(prompt.items,{order:[...order].reverse(),declined:[]})).toBeNull();
  const plan=planBoundary(input,"start",{order,declined:[order[0]]});
  if(plan?.kind!=="ready")throw Error("确认应该通过");
  const settle=()=>applyBoundary(plan,1,()=>{throw Error()});
  const result=settle();
  const logs=result.events.filter(e=>e.kind==="log");
  expect(logs.map(e=>e.note?.power)).toEqual([auto.name,attack.name,last.name]);
  expect(logs[0].note).toMatchObject({actorId:c.cid,targetIds:[c.cid]});
  expect(logs[0].text).toMatch(/回合开始.*治疗 HP 25 → 30（即时） → 迟缓 · 直到持有者下回合结束/);
  expect(logs[1].text).toContain("待 DM 裁决");
  expect(logs[2].text).toContain("攻击骰+2 · 直到遭遇结束");
  expect(JSON.stringify(logs)).not.toMatch(/选目标|已触发/);
  const [after]=result.combatants;
  expect(Object.keys(after.turnResponseHistory!)).toEqual([auto.key,last.key]);
  expect(after.effects?.[0]).toMatchObject({source:c.name+"【"+auto.name+"】",manualTimer:{owner:c.cid,at:"end"}});
  const undo:UndoUnit={id:1,round:1,label:"回合开始",before:{}};
  for(const e of result.events)if(e.kind==="write")snapshotBefore(undo,[c],e.next.cid);
  expect(restoreCombatants([after],new Map(Object.entries(undo.before)),new Map())).toEqual([c]);
  expect(settle()).toEqual(result);
});

it("受伤候选不接管命中反应，未破临时生命不提示，隐藏单位不输出名称和原文",()=>{
  const c=unit({...self,event:"takeDamage"});
  c.attacks=[{...c.attacks[0],turnResponse:undefined,name:"反击",effectText:"当它受到伤害时，选择一个目标。"}];
  const event={type:"takeDamage",cid:c.cid,round:1,amount:3,beforeHp:28,hpLoss:3} as const;
  const local=fieldUnit(c);
  expect(applyResponses({...event,hpLoss:0},local)).toEqual([]);
  expect(applyResponses({type:"hit",cid:c.cid,source:c.cid,round:1},local)).toEqual([]);
  const [note]=applyResponses(event,local);
  expect(note.review).toMatchObject({manual:true,optional:true,response:"review"});
  expect(note.review?.label).toContain("反击");
  expect(local.get(c.cid)).toBe(c);
  const hidden=applyResponses(event,fieldUnit({...c,rosterHidden:true}));
  expect(hidden[0].text).toContain("隐藏特性");
  expect(JSON.stringify(hidden)).not.toMatch(/幼年白龙|反击|选择一个目标/);
  const nested=settle(field({...c,ongoingDamage:[{value:3,saveOn:"end"}]}),"start");
  expect(nested.events.filter(e=>e.kind==="log" && e.note?.review)).toHaveLength(1);
  expect(nested.combatants[0].turnResponseHistory).toBeUndefined();
  function fieldUnit(unit:Combatant){return new Map([[unit.cid,unit]]);}
});
