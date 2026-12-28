import {readFileSync} from "node:fs";
import {expect,it} from "vitest";
import {parseCreature,type Entry} from "../monsterParse";
import type {Combatant,UndoUnit} from "../types";
import {defaultAuto} from "../uiPrefs";
import {snapshotBefore,restoreCombatants} from "./combatantUndo";
import {paidUses,powerPayment,type PowerRecord} from "./declaration";
import {answerExtra,extraPrompt,startExtra} from "./extraAttack";
import {countAttempts,leavingOA,left,moveLimit,nextEntry,type Journey,type MoveStop} from "./movingAttack";
import {powerAction,powerEntry} from "./powerEntry";
import {readPowerPause,type PowerPause} from "./powerPause";
import {freshActionBudget} from "./resolve";
import {planSegment} from "./selfMove";
import {settleOABatch} from "./triggers";

const books:Record<string,string>={"位移兽":"MM","位移兽首领":"MM","费尔伯格猎人":"MM2","老年赤铜龙":"MM2","半魔兽人掠夺者":"MM3",
  "人类守卫":"MM","牛头人战士":"MM","幼年白龙":"MM","树人森林守护者":"MM"};
const entries:Entry[]=JSON.parse(readFileSync("public/data/creature.json","utf8")).filter((e:Entry)=>
  Object.hasOwn(books,e.name) && e.source===books[e.name] && (!e.ddiId || Array.isArray(e.books) && e.books.includes(e.source)));
function card(name:string,cid="a",x=1,y=3):Combatant {
  const entry=entries.find(e=>e.name===name)!;
  expect(entry.source).toBe(books[name]);
  return {...parseCreature(entry)!,cid,team:cid==="a"?"A":"B",pos:{x,y},initResult:1,conditions:[],actionBudget:freshActionBudget()};
}
function field(...combatants:Combatant[]) {
  return {cols:18,rows:10,combatants,obstacles:new Set<string>(),traps:new Set<string>(),chasm:new Set<string>(),
    water:new Set<string>(),difficult:new Set<string>(),fog:{}};
}
function route(name="半魔兽人掠夺者") {
  const actor=card(name),power=actor.attacks.find(p=>p.movingAttack)!;
  expect(powerEntry(power,actor.attacks).kind).toBe("movingAttack");
  return {actor,power,move:power.movingAttack!};
}

it("原卡整句：两种武器、离开目标豁免与远程豁免分别绑定，飞行只引用近战基本攻击",()=>{
  const hunt=route("费尔伯格猎人"),fly=route("老年赤铜龙");
  expect(hunt.move).toMatchObject({distance:8,mode:"walk",avoidOA:"target",safeRanged:true});
  expect(hunt.move.attacks.map(a=>hunt.actor.attacks.find(p=>p.key===a.key)?.attack)).toEqual([17,17]);
  expect(fly.move).toMatchObject({distance:14,mode:"fly",avoidOA:"target"});
  expect(fly.move.attacks.map(a=>fly.actor.attacks.find(p=>p.key===a.key)?.name)).toEqual(["啮咬（强酸）","爪击"]);
  expect(fly.actor.attacks.find(p=>p.name==="啮咬（强酸）")?.effectSpecs).toContainEqual(expect.objectContaining({kind:"move",value:2}));
});
it("MM1 完整进入句才绑定：特性的自由动作与标准动作都不能主动停下攻击",()=>{
  const {actor,power,move}=route("幼年白龙");
  expect(power).toMatchObject({kind:"free",coverage:"partial",name:"本能狂暴"});
  expect(move).toMatchObject({mode:"walk",timing:"firstEntry",throughEnemies:true,distance:"speed"});
  expect(move.review).toContain("全伤害抗力 5");
  expect(actor.attacks.some(p=>p.movingAttack?.timing==="during")).toBe(false);
  const ref=actor.attacks.find(a=>a.key===move.attacks[0].key)!;
  expect(ref.name).toBe("爪击");
  expect(ref.effectSpecs).toBeUndefined();
  expect(move.attacks[0].effectSpecs).toMatchObject([{condition:"prone",when:"hit"}]);
  const tree=route("树人森林守护者");
  expect(tree.power.kind).toBe("standard");
  expect(tree.move.timing).toBe("firstEntry");
  expect(tree.move.attacks[0].effectSpecs).toBeUndefined();
  const entry=entries.find(c=>c.name==="幼年白龙")!;
  const read=(a:string,b:string)=>parseCreature({...entry,sourceText:entry.sourceText.replace(a,b)})!
    .attacks.find(p=>p.name===power.name)?.movingAttack;
  expect(read("首次进入","每次进入")?.timing).toBe("eachEntry");
  expect(read("那效果终止。","那效果终止。另有条件。")).toBeUndefined();
  expect(read("目标倒地","目标倒地或迟缓")).toBeUndefined();
  expect(read("使用爪击。如果","使用未知攻击。如果")).toBeUndefined();
  expect(read("首次进入","第二次进入")).toBeUndefined();
  move.throughEnemies=false;
  expect(powerEntry(power,actor.attacks).kind).toBe("review");
});
it("大型棋子同时进入两个敌人空间，按目标去重；保持重叠不触发，每次模式离开后可再进入",()=>{
  const {actor,move}=route("幼年白龙");
  const mover={...actor,pos:{x:2,y:3}};
  const b=card("人类守卫","b",3),c=card("人类守卫","c",3,4);
  const units=[mover,{...b,cid:"ally",team:actor.team},{...b,cid:"dead",hp:0},b,c];
  const start:Journey={limit:6,spent:3,attempts:[],attacked:false};
  const first=nextEntry(move,start,mover,actor.pos!,1,units)!;
  const second=nextEntry(move,first,mover,actor.pos!,1,units)!;
  expect(second.entries).toEqual([{step:1,cid:"b"},{step:1,cid:"c"}]);
  expect(nextEntry(move,second,mover,actor.pos!,5,units)).toBeUndefined();
  move.timing="eachEntry";
  expect(nextEntry(move,second,mover,actor.pos!,1,units)).toBeUndefined();
  expect(nextEntry(move,second,{...actor,pos:{x:3,y:3}},mover.pos,2,units)).toBeUndefined();
  expect(nextEntry(move,second,mover,actor.pos!,5,units)?.entries.at(-1)).toEqual({step:5,cid:"b"});
});
it("进入途中只可攻击该敌人，放弃或未命中不倒地；版本 5 恢复剩余路段、扣次与同骰结果",()=>{
  const {actor,power,move}=route("幼年白龙");
  const b=card("人类守卫","b",3),c=card("人类守卫","c",4,4);
  const start=actor.pos!,pos={x:2,y:3};
  const mover={...actor,pos,actionBudget:powerAction(actor,power,true)!.budget!};
  const units=[mover,b,c];
  const remaining=[3,4,5].map(x=>({x,y:3}));
  const journey=nextEntry(move,{limit:6,spent:4,attempts:[],attacked:false},mover,start,1,units)!;
  const stop:MoveStop={journey,start,path:[pos],remaining,key:move.attacks[0].key,zones:[],auras:[]};
  const record:PowerRecord={id:"run",key:power.key,actor:"a",outcome:"declared",targets:[],charges:[],
    moment:{encounter:"e",branch:"b",version:1,round:1,phase:"action",active:"a"}};
  const unit:UndoUnit={id:1,round:1,label:"移动",before:{a:actor,b},powerRecord:record};
  const scene={units,cols:18,rows:10,walls:new Set<string>(),enforce:true,noMod:false,manual:false,inputDice:true};
  const {action}=startExtra({record,events:[],stop},scene);
  expect(action.steps.at(-1)?.kind).toBe("moveAttack");
  expect(extraPrompt(action)?.targets.map(t=>t.id)).toEqual(["b"]);
  expect(answerExtra(action,scene,"decline").changes).toEqual([]);
  expect(answerExtra(action,scene,{target:"b",input:{d20:1}}).changes.find(x=>x.cid==="b")?.conditions??[]).toEqual([]);
  const auto=defaultAuto();
  auto.trigger.oppResolve=false;
  const saved:PowerPause={version:5,unit,action,auto,draft:{target:"b",d20:"15",damage:"10"},frame:{rangeText:"",forced:false}};
  const snapshot={version:1,round:1,turnIndex:0,turnOrder:["a"],phase:"action",combatants:units,map:{cols:18,rows:10},obstacles:[] as string[]};
  const read=()=>readPowerPause(JSON.parse(JSON.stringify(saved)),snapshot,[],auto);
  const loaded=read();
  if(loaded?.kind!=="moveStop") throw Error("进入攻击未恢复");
  expect(loaded.stop.remaining).toEqual(remaining);
  expect(left(move,loaded.stop.journey)).toBe(2);
  const play=(a:typeof action)=>answerExtra(a,scene,{target:"b",input:{d20:15,damage:10}}).changes;
  expect(play(loaded.action)).toEqual(play(action));
  const hit=play(action).find(x=>x.cid==="b")!;
  expect(hit).toMatchObject({hp:b.hp-10,conditions:["prone"]});
  expect(restoreCombatants([{...mover,pos:remaining.at(-1)!},hit],new Map(Object.entries(unit.before)),new Map())).toEqual([actor,b]);
  snapshot.obstacles.push("4,3");
  expect(read()).toBeNull();
  snapshot.obstacles.pop();
  action.input.stop!.remaining!.pop();
  expect(read()).toBeNull();
});
it("只绑定完整句，改为移动结束后触发时不得续走，含未知条件或坏引用交 DM",()=>{
  const entry=entries.find(c=>c.name==="费尔伯格猎人")!;
  const read=(tail:string)=>parseCreature({...entry,sourceText:entry.sourceText.replace("在该移动中的任一时点","在该移动结束后")
    .replace("远程攻击时不会引发借机攻击。","远程攻击时不会引发借机攻击。"+tail)})!;
  const card=read("");
  const power=card.attacks.find(p=>p.movingAttack)!;
  expect(power.movingAttack?.timing).toBe("after");
  expect(read("另有条件。").attacks.some(p=>p.movingAttack)).toBe(false);
  power.movingAttack!.attacks[0].key="不存在";
  expect(powerEntry(power,card.attacks).kind).toBe("review");
});
it("只排除目标；全程豁免、快步、瞬移在读取威胁前返回",()=>{
  const {actor,move}=route("费尔伯格猎人");
  const ctx=field(actor,card("人类守卫","b",1,2),card("牛头人战士","c",2,2));
  const to={x:2,y:3};
  expect(leavingOA(actor,to,ctx,move,"b").map(p=>p.enemyCid)).toEqual(["c"]);
  const blind={...ctx,get combatants():Combatant[]{throw Error("不应检测借机")}};
  expect(leavingOA(actor,to,blind,{...move,avoidOA:"all"})).toEqual([]);
  for (const mode of ["shift","teleport"] as const) expect(leavingOA(actor,to,blind,{...move,mode})).toEqual([]);
});
it("移动穿过敌格但不能停在敌格；飞越、瞬移与普通移动各自计费",()=>{
  const {actor,move}=route();
  const f=field(actor,card("人类守卫","b",2,3));
  f.rows=4;for(let x=0;x<6;x++) f.obstacles.add(x+",2");
  const end={x:4,y:3};
  expect(planSegment(actor,"walk",6,end,f,move.throughEnemies)).toMatchObject({cost:3});
  expect(typeof planSegment(actor,"walk",6,end,f)).toBe("string");
  expect(typeof planSegment(actor,"walk",6,{x:2,y:3},f,true)).toBe("string");
  f.difficult.add("3,3");
  expect(planSegment(actor,"walk",6,end,f,true)).toMatchObject({cost:4});
  expect(planSegment(actor,"fly",6,end,f,true)).toMatchObject({cost:3});
  expect(planSegment(actor,"teleport",6,end,f)).toMatchObject({cost:3,path:[end]});
});

function stopScene() {
  const {actor,power,move}=route();
  power.freq="遭遇";
  const guard=card("牛头人战士","b",1,2),other=card("人类守卫","c",1,4),victim=card("人类守卫","d",5);
  const f=field(actor,guard,other,victim);
  const plan=planSegment(actor,move.mode,moveLimit(actor,move),{x:4,y:3},f,move.throughEnemies);
  if(typeof plan==="string")throw Error(plan);
  const candidates=leavingOA(actor,plan.path[0],f,move);
  const dice=[19,1];
  const {results}=settleOABatch(candidates,actor,f,{d20:()=>dice.shift()!,damage:()=>7});
  expect(results.map(r=>r.hit)).toEqual([true,false]);
  const journey=countAttempts({limit:6,spent:plan.cost,attacked:false,attempts:[]},results);
  expect(countAttempts(journey,null).attempts).toHaveLength(2);
  const stop:MoveStop={start:actor.pos!,path:plan.path,journey,key:move.attacks[0].key,zones:["z"],auras:["r"]};
  const payment=powerPayment(power,{},1);
  if (payment.status!=="accepted")throw Error();
  const record:PowerRecord={id:"action",key:power.key,actor:"a",outcome:"declared",targets:[],
    moment:{encounter:"e",branch:"b",version:1,round:1,phase:"action",active:"a"},
    charges:[{role:"original",actor:"a",key:power.key,before:0,after:1,limit:1}]};
  const unit:UndoUnit={id:1,round:1,label:"移动",before:{},powerRecord:record};
  snapshotBefore(unit,f.combatants,"a");snapshotBefore(unit,f.combatants,"d");
  const mover={...actor,pos:plan.path.at(-1)!,powerUses:paidUses({},payment),
    actionBudget:powerAction(actor,power,true)!.budget!,hp:actor.hp-7};
  const scene={units:[mover,guard,other,victim],cols:18,rows:10,walls:f.obstacles,enforce:true,noMod:false,manual:false,inputDice:true};
  const {action}=startExtra({record,events:[],stop},scene);
  return {scene,action,stop,unit,move,victim,actor,mover};
}
it.each([["位移兽","2d6+7"],["位移兽首领","3d8+7"]])("%s 半速快步停点可选一段或两段，恢复时沿用第一段骰面",(name,expr)=>{
  const {actor,power,move}=route(name);
  expect(power.coverage).toBe("fully");
  expect(move.segmentCounts).toEqual([1,2]);
  expect(moveLimit({...actor,speed:7},move)).toBe(3);
  const key=move.attacks[0].key;
  expect(actor.attacks.find(p=>p.key===key)?.damageExpr).toBe(expr);
  const units=[actor,card("人类守卫","b",3),card("人类守卫","c",3,4)];
  const scene={units,cols:18,rows:10,walls:new Set<string>(),enforce:true,noMod:false,manual:false,inputDice:true};
  const record:PowerRecord={id:"action",key:power.key,actor:"a",outcome:"declared",targets:[],charges:[],
    moment:{encounter:"e",branch:"b",version:1,round:1,phase:"action",active:"a"}};
  const run=(segments:number)=>startExtra({record,events:[],stop:{key,start:actor.pos!,path:[],zones:[],auras:[],
    journey:{limit:moveLimit(actor,move),spent:0,attacked:false,attempts:[],segments}}},scene).action;
  expect(()=>run(3)).toThrow();
  const first={target:"b",input:{d20:18}};
  expect(extraPrompt(answerExtra(run(1),scene,first).action)).toBeNull();
  const pending=answerExtra(run(2),scene,first);
  expect(extraPrompt(pending.action)?.targets.map(t=>t.id)).toEqual(["c"]);
  expect(()=>answerExtra(pending.action,scene,first)).toThrow();
  const done=answerExtra(structuredClone(pending.action),scene,{target:"c",input:{d20:18,damage:13}});
  expect(done.logs[0].dice).toEqual(pending.logs[0].dice);
  expect(done.changes.find(t=>t.cid==="c")?.hp).toBe(units[2].hp-13);
  expect(extraPrompt(done.action)).toBeNull();
});

it("停点计入命中与未命中；余量续走，整笔撤回及同骰重放",()=>{
  const {scene,action,stop,unit,move,victim,actor,mover}=stopScene();
  expect(extraPrompt(action)?.basis).toContain("+5×2 = 10");
  const play=()=>answerExtra(action,scene,{target:"d",input:{d20:15,damage:18}});
  const first=play();
  expect(first.logs[0].text).toContain("伤害 28");
  expect(first.changes.find(c=>c.cid==="d")?.hp).toBe(victim.hp-28);
  const remaining=left(move,{...stop.journey,attacked:true});
  expect(remaining).toBe(3);
  const end={x:4,y:6};
  expect(planSegment(mover,"walk",remaining,end,field(...scene.units),true)).toMatchObject({cost:3});
  expect(mover.actionBudget).toMatchObject({move:true,standard:false});
  const reverted=restoreCombatants([{...mover,pos:end},first.changes.find(c=>c.cid==="d")!],new Map(Object.entries(unit.before)),new Map());
  expect(reverted).toEqual([actor,victim]);
  expect(play().changes).toEqual(first.changes);
});
it("放弃攻击仍留 3 格，移动结束后攻击无续走，单次瞬移不可分拆",()=>{
  const {scene,action,stop,move}=stopScene();
  const skipped=answerExtra(action,scene,"decline");
  expect(skipped.changes).toEqual([]);
  expect(extraPrompt(skipped.action)).toBeNull();
  const done={...stop.journey,attacked:true};
  expect(left(move,done)).toBe(3);
  expect(left({...move,timing:"after"},done)).toBe(0);
  expect(left({...move,mode:"teleport"},done)).toBe(0);
});
it("同一停点替换为远程、盟友、按格加伤并倒地，未命中不加伤",()=>{
  const {scene,action,unit,move,mover,victim,stop}=stopScene();
  const ref=mover.attacks.find(a=>a.name.includes("手斧"))!;
  victim.team=mover.team;
  ref.effectSpecs=[{kind:"prone",raw:"倒地",when:"hit",condition:"prone"}];
  Object.assign(move,{mode:"walk",distance:5,throughEnemies:false,avoidOA:"all",safeRanged:true,
    attacks:[{op:"attack",key:ref.key,target:"ally"}],damage:{per:"square",value:2}});
  const input={...action.input,stop:{...stop,key:ref.key,journey:{...stop.journey,limit:5,attempts:[]}}};
  const start=startExtra(input,scene);
  expect(extraPrompt(start.action)?.targets.map(c=>c.id)).toEqual(["d"]);
  const play=(d20:number)=>answerExtra(start.action,scene,{target:"d",input:{d20,damage:10}});
  expect(play(1).logs[0].text).toContain("未命中，伤害 0");
  const hit=play(15);
  expect(hit.changes.find(c=>c.cid==="d")).toMatchObject({hp:31,conditions:["prone"]});
  expect(hit.action.paid).toEqual(unit.powerRecord?.charges);
  expect(hit.logs[0].text).toContain("+2×3 = 6");
});
it("版本 5 保留停点、原扣费、去重集合和草稿，拒绝位置、计数、余量或费用变化",()=>{
  const {scene,action,unit,stop}=stopScene(),auto=defaultAuto();
  auto.trigger.oppResolve=false;
  const saved:PowerPause={version:5,unit,action,auto,draft:{target:"d",d20:"15",damage:"18"},frame:{rangeText:"",forced:false}};
  const snapshot={version:1,round:1,turnIndex:0,turnOrder:["a"],phase:"action",combatants:scene.units,map:{cols:18,rows:10},obstacles:[]};
  const read=()=>readPowerPause(structuredClone(saved),snapshot,[],auto);
  const loaded=read();
  if (loaded?.kind!=="moveStop") throw Error("未恢复停点");
  expect(loaded.stop).toEqual(stop);
  expect(loaded.draft).toEqual(saved.draft);
  expect(answerExtra(loaded.action,scene,{target:"d",input:{d20:15,damage:18}}).logs[0].text).toContain("伤害 28");
  const j=action.input.stop!.journey;
  j.spent++;expect(read()).toBeNull();j.spent--;
  j.attempts.push("b");expect(read()).toBeNull();j.attempts.pop();
  scene.units[0].pos!.x++;expect(read()).toBeNull();scene.units[0].pos!.x--;
  scene.units[0].powerUses={};expect(read()).toBeNull();
});
