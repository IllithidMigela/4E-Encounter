import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { applyBoundary, planBoundary } from "../app/turnBoundary";
import { parseCreature, type Entry } from "../monsterParse";
import type { Combatant, TurnResponse, UndoUnit } from "../types";
import { defaultAuto } from "../uiPrefs";
import { restoreCombatants, snapshotBefore } from "./combatantUndo";
import { effectiveStatsOf } from "./effectiveStats";
import { endEncounterEffects } from "./powerEffects";
import { turnResponses } from "./triggers";

// MM1 分册 050–061，已逐张对照原文。只将这些卡交给解析器。
const names = ["幼年","老年"].flatMap(age=>["白","黑","绿","蓝","红"].map(color=>age+color+"龙"))
  .concat("死亡使者龙巫妖","龙巫妖末日领主");
const entries:Entry[] = JSON.parse(readFileSync("public/data/creature.json","utf8"))
  .filter((c:Entry)=>c.source==="MM" && names.includes(c.name));
function place(entry:Entry):Combatant {
  return {...parseCreature(entry)!,cid:"holder",initResult:10,pos:{x:1,y:1},team:"red",
    conditions:["dazed","stunned","dominated","prone"]};
}
const original = entries.find(c=>c.name==="幼年白龙")!;
const actor = place(original);
const power = actor.attacks.find(p=>p.turnResponse)!;
const field = (c:Combatant,round=1)=>({turnOrder:[c.cid],turnIndex:0,round,combatants:[c],
  mapCols:12,mapRows:12,obstacles:new Set<string>(),zones:[],settings:{auto:defaultAuto(),manualMode:false}});
function settle(input:ReturnType<typeof field>,at:"start"|"end"="end") {
  const plan = planBoundary(input,at);
  if (plan?.kind!=="ready") throw Error("应直接结算");
  return applyBoundary(plan,1,()=>{throw Error("不应掷骰")});
}

it("十二张 MM1 原卡在正式边界只解除列明的自身状态，按来源记一次",()=>{
  expect(entries.map(e=>e.name).sort()).toEqual([...names].sort());
  for (const entry of entries) {
    const c = place(entry);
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

it("旧档、空状态、死亡、非本人、开局、手动模式和关闭自动清除不触发",()=>{
  const old = JSON.parse(JSON.stringify(actor)) as Combatant;
  for (const p of old.attacks) delete p.turnResponse;
  expect(turnResponses({type:"turnEnd",cid:"other",round:1},actor)).toEqual([]);
  expect(settle(field(actor),"start").events).toEqual([]);
  for (const c of [old,{...actor,hp:0},{...actor,conditions:[]}]) expect(settle(field(c)).events).toEqual([]);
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
  const run = (rule:unknown)=>settle(field({...actor,attacks:[{...power,turnResponse:JSON.parse(JSON.stringify(rule))}]}));
  expect(run(legacy).combatants[0].conditions).toEqual(["dazed","dominated","prone"]);
  const current = {...legacy,when:{},duration:"keep"};
  for (const rule of [
    {...legacy,when:{actor:"holder",inLight:true}}, {...legacy,when:{}}, {...legacy,target:"ally"},
    {...current,when:{bloodied:false,inLight:true}}, {...current,when:{creature:"兽人"}},
    {...current,when:null}, {...current,when:{range:-1}}, {...current,event:"enterAura"},
    {...current,event:"turnStart"}, {...current,duration:"turnEnd"}, {...current,limit:1},
    {...current,effect:{op:"removeCondition",conditions:["dazed","charm"]}},
    {...current,effect:{op:"heal",amount:"1d6"}}, {...current,effect:{op:"heal",amount:5,optional:true}},
  ]) expect(run(rule).events).toEqual([]);
});

it("矩阵外的真实 MM1 特性不截取可识别的分句",()=>{
  const other:Entry[] = JSON.parse(readFileSync("public/data/creature.json","utf8"))
    .filter((c:Entry)=>c.source==="MM" && ["双头巨人狂怒歌者","巨魔"].includes(c.name));
  expect(other).toHaveLength(2);
  for (const entry of other) {
    const c = place(entry);
    expect(c.attacks.some(p=>/魅惑效果自动终止|再生在其下回合无效/.test(p.effectText))).toBe(true);
    expect(c.attacks.some(p=>p.turnResponse)).toBe(false);
    expect(settle(field(c)).combatants[0]).toEqual(c);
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
const healing:TurnResponse = {event:"turnEnd",target:"ally",when:{bloodied:true,creature:"不死",range:2},
  effect:{op:"heal",amount:7},duration:"keep"};
const slow:TurnResponse = {event:"turnEnd",target:"enemy",when:{},effect:{op:"condition",condition:"slowed"},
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
    [{...slow,effect:{op:"modifier",stat:"ac",value:-3},duration:"targetTurnEnd"},enemy]];
  for (const [rule,other] of variants) {
    const input = scene(bind(rule),other);
    const result = settle(input);
    const undo:UndoUnit = {id:1,round:1,label:"回合结束",before:{}};
    for (const e of result.events) if (e.kind==="write") snapshotBefore(undo,input.combatants,e.next.cid);
    const [holder,recipient] = result.combatants;
    expect(holder.turnResponseHistory?.[power.key].count).toBe(1);
    expect(holder.hp).toBe(actor.hp);
    expect(recipient.turnResponseHistory).toBeUndefined();
    if (rule.effect.op==="heal") expect(recipient.hp).toBe(27);
    if (rule.effect.op==="condition") expect(recipient.conditions).toContain("slowed");
    if (rule.effect.op==="modifier") expect(effectiveStatsOf(recipient).ac.delta).toBe(-3);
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
    const rule:TurnResponse = {...slow,effect:{op:"modifier",stat,value},duration:"targetTurnEnd"};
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

it("同轮两次行动分别计次，排序后的重伤条件在写入前重新核对",()=>{
  const holder = bind({...healing,when:{}});
  const first = settle(scene(holder,ally)).combatants;
  const input = scene(first[0],first[1]);
  expect(settle(input).events).toEqual([]);
  const second = settle({...input,turnOrder:[holder.cid,ally.cid,ally.cid],turnIndex:2});
  expect(second.combatants[0].turnResponseHistory?.[power.key].count).toBe(2);
  expect(second.combatants[1].hp).toBe(34);
  const both = bind(healing);
  both.attacks.push({...both.attacks[0],key:"second"});
  const battle = scene(both,ally);
  const prompt = planBoundary(battle,"end");
  if (prompt?.kind!=="prompt") throw Error("应该选择顺序");
  const plan = planBoundary(battle,"end",{order:prompt.items.map(i=>i.id),declined:[]});
  if (plan?.kind!=="ready") throw Error("应能确认");
  const result = applyBoundary(plan,1,()=>{throw Error()});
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
