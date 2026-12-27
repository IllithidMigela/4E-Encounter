import {readFileSync} from "node:fs";
import {expect,it} from "vitest";
import {parseMonsterLibrary, type Entry} from "../src/monsterParse";
import type {Combatant,UndoUnit} from "../src/types";
import {applyRegenAtTurnStart,freshActionBudget} from "../src/battle/resolve";
import {snapshotBefore,restoreCombatants} from "../src/battle/combatantUndo";
import {paidUses,PowerDeclarations} from "../src/battle/declaration";
import {beginPowerUse,powerEntry} from "../src/battle/powerEntry";
import {planSelfMove} from "../src/battle/selfMove";
import {readAura} from "../src/battle/auraSpec";
import {statsFromCombatant} from "../src/battle/monsterTeams";
import {editMonsterEffect} from "../src/monsterEffectEdit";

const library:Entry[] = JSON.parse(readFileSync("public/data/creature.json","utf8"));
const classes = JSON.parse(readFileSync("public/data/creature-class.json","utf8"));
function card(book:"MM"|"MM2"|"MM3",name:string,edit?:(raw:string)=>string):Combatant {
  const entries = library.filter(c=>c.source===book && c.name===name);
  expect(entries).toHaveLength(1);
  const [entry] = entries;
  const sourceText = edit ? edit(entry.sourceText) : entry.sourceText;
  if (edit) expect(sourceText).not.toBe(entry.sourceText);
  const [stats] = parseMonsterLibrary([{...entry,sourceText}],classes);
  return {...stats,pos:{x:1,y:2},cid:name,initResult:null,conditions:[],actionBudget:freshActionBudget()};
}
function field(...combatants:Combatant[]) {
  return {cols:30,rows:10,combatants,fog:{},water:new Set<string>(),difficult:new Set<string>(),
    traps:new Set<string>(),chasm:new Set<string>(),obstacles:new Set<string>()};
}

it.each([["大烈焰颅骨",10],["戴盔恐怪",5],["神佣兵剑术大师",20],["神佣兵协和者",20]] as const)(
  "%s 卡片初值进入回合开始，受上限和零生命限制",(name,n)=>{
    const c = card("MM",name);
    expect(c.regeneration).toBe(n);
    expect(statsFromCombatant({...c,regeneration:1}).regeneration).toBe(n);
    expect(applyRegenAtTurnStart({...c,hp:1}).next.hp).toBe(1+n);
    expect(applyRegenAtTurnStart({...c,hp:c.maxHp-1}).next.hp).toBe(c.maxHp);
    expect(applyRegenAtTurnStart({...c,hp:0}).next.hp).toBe(0);
  });

it("条件再生保留给 DM，原卡的数字改为条件后不再自动恢复",()=>{
  for (const name of ["巨魔","腐朽丧尸","战斗巨魔"]) expect(card("MM",name).regeneration).toBeUndefined();
  const c = card("MM","大烈焰颅骨");
  const raw = c.rawText!, n = raw.indexOf("10",c.attacks[0].monsterSource!.start);
  const patch = editMonsterEffect(c,n,"10","10（仅在灵气内）");
  expect(patch).not.toBeNull();
  expect({...c,...patch}.regeneration).toBeUndefined();
});

it.each([
  ["灰泥怪","泥型","minor","shift",2],["石拳防御者","翻滚","move","shift",3],
  ["妖精骑士亡灵","绝望猛冲","move","shift",6],["风巨灵雷鸣者","风遁（瞬移）","minor","teleport",20],
  ["雅灵奥术弓手","妖精步舞（瞬移）","move","teleport",5],
] as const)("%s %s 按原威能支付一次，恢复原位置、次数和预算",(name,title,slot,kind,n)=>{
  const c = card("MM2",name);
  const a = c.attacks.find(a=>a.name===title)!;
  expect(powerEntry(a,c.attacks)).toEqual({kind:"selfMove",move:{kind,distance:n}});
  const pos = {x:1+n,y:2};
  const plan = planSelfMove(c,a,pos,field(c));
  if (typeof plan==="string") throw Error(plan);
  expect(plan.budget).toEqual({...c.actionBudget,[slot]:false});
  if (plan.kind==="shift") expect(plan.path).toHaveLength(n);
  const unit:UndoUnit = {round:1,id:1,label:title,before:{}};
  const ledger = new PowerDeclarations(), intent = {};
  const pay = ()=>beginPowerUse(ledger,intent,c,a,1,true,()=>snapshotBefore(unit,[c],c.cid));
  const payment = pay();
  if (payment.status!=="accepted") throw Error(payment.status);
  expect(pay().status).toBe("duplicate");
  const moved = {...c,pos,actionBudget:plan.budget,powerUses:paidUses(c.powerUses,payment)};
  expect(moved.powerUses).toEqual(a.freq==="随意"?{}:{[a.key]:1});
  expect(restoreCombatants([moved],new Map(Object.entries(unit.before)),new Map())).toEqual([c]);
});

it.each([["MM","惧栗缚灵","shift"],["MM","黄昏独角兽","teleport"],
  ["MM3","苍炎先行者","shift"],["MM3","凌弱怪追猎者","teleport"]] as const)(
  "%s %s 有效果栏的同类短句保留原附效并走同一入口",(book,name,kind)=>{
    const c=card(book,name);
    const a=c.attacks.find(p=>p.selfMove)!;
    expect(a.effectSpecs?.length).toBeTruthy();
    expect(powerEntry(a,c.attacks)).toMatchObject({kind:"selfMove",move:{kind}});
  });

it("瞬移只检查落点和视线，按完整足迹检查占位、墙、地图边缘与距离",()=>{
  const c = card("MM2","风巨灵雷鸣者");
  const a = c.attacks.find(a=>a.selfMove)!;
  const other = {...card("MM2","灰泥怪"),pos:{x:3,y:2}};
  const board = field(c,other);
  const dest = {x:7,y:2};
  board.difficult.add("7,2");
  board.obstacles.add("4,2");
  board.obstacles.add("T4,2");
  expect(planSelfMove({...c,conditions:["immobilized"]},a,dest,board)).toMatchObject({kind:"teleport"});
  for (const pos of [c.pos!,{x:2,y:2},{x:4,y:2},{x:22,y:2},{x:5,y:9}])
    expect(typeof planSelfMove(c,a,pos,board)).toBe("string");
  other.pos = {x:8,y:3};
  expect(planSelfMove(c,a,dest,board)).toMatch(/占据/);
  other.pos = {x:3,y:2};
  for (let i=0;i<10;i++) board.obstacles.add("5,"+i);
  expect(planSelfMove(c,a,dest,board)).toMatch(/看见/);
});

it("快步按地形计费，不能越过敌人或从定身状态起步",()=>{
  const c = card("MM2","灰泥怪"), a = c.attacks.find(a=>a.selfMove)!;
  const board = field(c);
  const dest = {x:3,y:2};
  board.difficult.add("3,2");
  expect(planSelfMove(c,a,dest,board)).toMatch(/距离/);
  board.difficult.clear();
  expect(planSelfMove({...c,conditions:["immobilized"]},a,dest,board)).toMatch(/不能/);
  for (let y=1;y<=3;y++) board.combatants.push({...c,cid:String(y),team:"enemy",pos:{x:2,y}});
  expect(planSelfMove(c,a,dest,board)).toMatch(/受阻/);
});

it.each([["枯皮怪","血之舞"],["雅灵剑咏士","妖精步舞（瞬移）"],["啃咬魔","饥饿瞬移（瞬移）"],
  ["相位蜘蛛","空灵啮咬（瞬移）"],["人类匕首战士","卓越杂技者"]])("%s 的限制、错主语或附带效果不拆开",(name,title)=>{
  const c = card("MM2",name);
  const a = c.attacks.find(p=>p.name===title)!;
  expect(a.selfMove).toBeUndefined();
  expect(powerEntry(a,c.attacks).kind).toBe("review");
});

it.each(["该灰泥怪快步等于其速度的格数。","该灰泥怪传送盟友 2格。","敌人瞬移 2格。","该灰泥怪快步 2格并攻击。"])(
  "改写正文仍须整句符合：%s",text=>{
    const c = card("MM2","灰泥怪",raw=>raw.replace(/该灰泥怪快步\s*2格。/,text));
    expect(c.attacks.find(a=>a.name==="泥型")!.selfMove).toBeUndefined();
  });

it("只去掉一个行首栏目名，保留来源、限制和原有无前缀规则",()=>{
  const c = card("MM","疯言憎恶者"), a = c.attacks.find(a=>a.kind==="aura")!;
  expect(readAura(a,c.name)).toMatchObject({mode:"auto",raw:a.effectText,target:"enemy",effect:{kind:"modifier",value:-2}});
  const control = card("MM2","灰泥怪"), b = control.attacks.find(p=>p.kind==="aura")!;
  expect(readAura(b,control.name)).toMatchObject({mode:"auto",target:"any",effect:{value:-2}});
  for (const effectText of ["效果："+a.effectText,"重伤时"+a.effectText,a.effectText+"同时倒地。"])
    expect(readAura({...a,effectText},c.name).mode).toBe("manual");
  expect(readAura({...a,range:""},c.name).mode).toBe("manual");
});
