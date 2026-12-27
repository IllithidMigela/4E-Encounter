import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { applyBoundary, planBoundary } from "../app/turnBoundary";
import { parseCreature, type Entry } from "../monsterParse";
import type { Combatant, UndoUnit } from "../types";
import { defaultAuto } from "../uiPrefs";
import { restoreCombatants, snapshotBefore } from "./combatantUndo";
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
