import {expect,it} from "vitest";
import {parseCreature} from "./monsterParse";
import type {AttackOption,Combatant,RemovalRule,TargetResolution,UndoUnit} from "./types";
import {applySegmentEffects} from "./battle/segmentEffects";
import {checkRemoval,endRemoval,returnSquares,returnToPlay} from "./battle/removal";
import {applyBoundary,planBoundary} from "./app/turnBoundary";
import {saveRoll} from "./battle/saveRoll";
import {defaultAuto} from "./uiPrefs";
import {affectedIn} from "./engine";
import {resolveCombatantHitDamagesWithFlow} from "./battle/resolve";
import {invalidTarget} from "./battle/recheckAttack";
import {restoreCombatants,snapshotBefore} from "./battle/combatantUndo";
import {createWorld} from "./core/world";
import {makeMap} from "./core/map";
import {positionsFromWorld,replaceCharacterPositions,syncRemovals} from "./app/characterWorld";

// 2026-12-28 预导出的六段原文。仅补足解析器所需的卡面外框。
const samples=[
  ["MM1","成年紫虫","生吞（强酸）","攻击：近战 3（一个生物）+17 vs. 强韧 命中：3d10 + 7伤害，且目标被生吞（挣脱 DC21）。在被吞期间，目标不占据方格，且不对除了该紫虫和其他被该紫虫生吞的生物以外的生物拥有视线或效果线；此外，除了其他被该紫虫生吞的生物以外没人对目标拥有视线或效果线。如果该目标使用近程或区域攻击攻击该紫虫，则其他被该紫虫生吞的生物也成为该攻击的目标。在被吞期间，目标在其回合结束时受到 30 点强酸伤害。当该效果终止或该紫虫生命值降到 0时，目标出现在一个由它选择的邻接该紫虫的不被占据的格子。"],
  ["MM1","紫虫掘穴者","生吞（强酸）","攻击：近战 3（一个生物）+22 vs. 强韧 命中：3d10 + 8伤害，且目标被生吞（挣脱 DC24）。在被吞期间，目标不占据方格，且不对除了该紫虫和其他被该紫虫生吞的生物以外的生物拥有视线或效果线；此外，除了其他被该紫虫生吞的生物以外没人对目标拥有视线或效果线。如果该目标使用近程或区域攻击攻击该紫虫，则其他被该紫虫生吞的生物也成为该攻击的目标。在被吞期间，目标在其回合结束时受到 30 点强酸伤害。当该效果终止或该紫虫生命值降到 0时，目标出现在一个由它选择的邻接该紫虫的不被占据的格子。"],
  ["MM3","邦德怪劫持者","吞咽","攻击：近战 1（一个被该邦德怪劫持者擒抱的重伤生物）+21 vs. 强韧 命中：目标被除出游戏。直到该效果终止，目标受到 10 点持续伤害。目标可以如常进行动作且可以对该邦德怪劫持者进行近战和近程攻击。当该邦德怪劫持者的生命值降到 0 或当该邦德怪劫持者以一个自由动作终止该效果时该效果终止。当该效果终止时，目标出现在由其选择的一个邻接该邦德怪劫持者的不被占据的空间。"],
  ["MM3","邦德怪守卫","吞咽","触发：一个被该邦德怪守卫标记的大型或更小的敌人发动一次目标不包括该邦德怪守卫的攻击。 效果（直觉反应）：该邦德怪守卫快步三格到一个邻接触发的敌人的空间并进行下述攻击。攻击：近战 1（触发的敌人）+19 vs. 强韧 命中：目标被除出游戏。直到该效果终止，目标受到 10 点持续伤害。目标可以如常进行动作且可以对该邦德怪守卫进行近战和近程攻击。当该邦德怪守卫的生命值降到 0 或当该邦德怪守卫以一个自由动作终止该效果时该效果终止。当该效果终止时，目标出现在由其选择的一个邻接该邦德怪守卫的不被占据的空间。"],
  ["MM3","魔晶人行刑者","心灵渗透（心灵，武器）","攻击：近战 1（一个看不见该魔晶人行刑者的生物）+13 vs. 意志 命中：目标受到 20 点持续心灵伤害并晕眩（豁免终止两者）。直到目标豁免该效果或是生命值降到 0或更低，该魔晶人行刑者除出游戏。当该效果终止时，该魔晶人行刑者出现在由其选择的一个邻接目标的不被占据的格子。"],
  ["MM3","木仙女","受困于木（瞬移）","攻击：近战 1（一个生物）+13 vs. 反射 命中：该木仙女瞬移目标 6 格到包含有该木仙女的树的格子，且目标除出游戏（豁免终止）。当该效果终止时，目标出现在由其选择的一个邻接该树的不被占据的格子。 效果：该木仙女瞬移 8 格到一个邻接其树的格子。"],
];
function parse(i:number,replace?:(raw:string)=>string) {
  const [source,name,title,raw]=samples[i];
  return parseCreature({id:name,source,name,category:"",tags:[],
    sourceText:'<div>生命值 100</div><div class="bg-category">标准动作</div>'+
      '<div class="bold bg-power">'+title+' ✦ 随意</div><div class="description">'+(replace?replace(raw):raw)+'</div>'})!.attacks[0];
}
function unit(cid:string,x:number):Combatant {
  return {cid,name:cid,kind:"monster",size:1,hp:100,maxHp:100,bloodied:50,tempHp:0,conditions:[],
    initResult:10,init:0,surgeValue:25,speed:6,pos:{x,y:2},ac:20,fort:17,ref:16,will:19,attacks:[]};
}
const field=(combatants:Combatant[])=>({combatants,cols:8,rows:8,obstacles:new Set<string>()});
function attack(p:AttackOption,confirm=true,hit=true,victim=unit("b",3)) {
  const source=unit("a",2);
  const units=[source,victim];
  const strikes=[{cid:victim.cid,hit,crit:false,damageTotal:p.damageExpr && hit?11:0} as TargetResolution];
  const {outcomes}=resolveCombatantHitDamagesWithFlow(strikes,()=>victim,()=>null,source,{type:p.damageType});
  const changed=new Map(outcomes.map(h=>[h.c.cid,h.c]));
  applySegmentEffects(strikes,changed,units,source,source.cid,p,()=>confirm);
  return units.map(c=>changed.get(c.cid)??c);
}
function boundary(combatants:Combatant[],at:"start"|"end",roll=10,index=1) {
  const input={combatants,turnOrder:["a","b"],turnIndex:index,round:2,mapCols:8,mapRows:8,
    obstacles:new Set<string>(),zones:[],settings:{auto:defaultAuto(),manualMode:false}};
  const plan=planBoundary(input,at);
  if (plan?.kind!=="ready") throw Error(JSON.stringify(plan?.items));
  return applyBoundary(plan,1,(key,mod=0)=>({...saveRoll(key,mod),value:roll,total:roll+mod})).combatants;
}
function world(units:Combatant[]) {
  const w=replaceCharacterPositions(createWorld(makeMap(8,8)),units.map(c=>[c.cid,c.pos,c.size] as const));
  return {...w,combatants:units.map(c=>({...c,pos:null as Combatant["pos"]}))};
}

it.each([0,1,2,3,4])("原文 %i 有例外或前提，保留裁决且不能在未确认或未命中时离场",i=>{
  const p=parse(i);
  expect(p.coverage).toBe("partial");
  expect(p.effectSpecs?.find(s=>s.removal)?.removal?.review,p.unparsed?.join(" ")).toBeTruthy();
  for (const units of [attack(p,false),attack(p,true,false)]) {
    expect(units.every(c=>!c.removal && !c.ongoingDamage)).toBe(true);
  }
});
it.each([0,1])("MM1 原文 %i 仅回合末受强酸，按各自 DC 挣脱，返场保留旧状态",i=>{
  const victim=unit("b",3);
  victim.conditions=["marked"];
  victim.condUntil={marked:{at:"end",markerId:"x"}};
  victim.ongoingDamage=[{value:7,type:"cold",saveOn:"end"}];
  const units=attack(parse(i),true,true,victim);
  const [a,b]=units;
  expect(b.removal).toMatchObject({sourceId:"a",targetId:"b",origin:victim.pos});
  expect(b.pos).toBeNull();
  expect(b.hp).toBe(89);
  expect(affectedIn(units,new Set(["3,2"]))).toEqual([]);
  expect(invalidTarget("b",a,"近战 1",units,{},new Set())).toBeTruthy();
  expect(resolveCombatantHitDamagesWithFlow([{hit:true,cid:"b",damageTotal:50} as TargetResolution],()=>b,()=>null,a).outcomes).toEqual([]);
  const start=boundary(units,"start");
  expect(start[1].hp).toBe(89);
  const tick=boundary(start,"end")[1];
  expect(tick.hp).toBe(59);
  const dc=i?24:21;
  expect(endRemoval(tick,a,{escape:dc-1})).toBe(tick);
  const ended=endRemoval(tick,a,{escape:dc});
  const returned=returnToPlay(ended,field(units),{x:1,y:2});
  expect(returned).toEqual({...victim,hp:59,pos:{x:1,y:2}});
});
it.each([0,1])("MM1 原文 %i 强酸抗力仅减免离场期间的强酸伤害",i=>{
  const victim=unit("b",3);
  victim.resistances={acid:5};
  const units=attack(parse(i),true,true,victim);
  expect(units[1].hp).toBe(89);
  expect(boundary(units,"end")[1].hp).toBe(64);
});
it.each([2,3])("MM3 原文 %i 仅开始受伤，无额外豁免，自由动作或来源归零返场",i=>{
  const p=parse(i);
  const [a,b]=attack(p);
  expect(b.ongoingDamage).toBeUndefined();
  const tick=boundary([a,b],"start");
  expect(tick[1].hp).toBe(90);
  expect(boundary(tick,"end",20)[1]).toEqual(tick[1]);
  expect(endRemoval(b,a,"release").removal?.ended).toBeDefined();
  const w=world([{...a,pos:{x:5,y:5}},b]);
  const undo={before:{}} as UndoUnit;
  snapshotBefore(undo,[a,b],"a");
  expect(undo.before.b).toEqual(b);
  const dead=syncRemovals({...w,combatants:[{...a,hp:0},b]});
  const pending=dead.combatants[1];
  expect(pending.removal?.ended?.anchor).toMatchObject({x:5,y:5});
  expect(returnToPlay(pending,field([a,b]),{x:4,y:4}).pos).toEqual({x:4,y:4});
  expect(boundary(dead.combatants,"start")[1].hp).toBe(100);
  expect(restoreCombatants(dead.combatants,new Map(Object.entries(undo.before)),new Map())).toEqual([a,b]);
});
it("MM3 施术者离场，目标持续心灵与晕眩共用一次豁免，目标归零也可返场",()=>{
  const [a,b]=attack(parse(4));
  expect(a.removal?.rule.subject).toBe("source");
  expect(b.pos).toBeTruthy();
  expect(b.conditions).toContain("dazed");
  const tick=boundary([a,b],"start");
  expect(tick[1].hp).toBe(80);
  const failed=boundary(tick,"end",9);
  expect(failed[0].removal?.ended).toBeUndefined();
  const saved=boundary(failed,"end",10);
  expect(saved[1].conditions).not.toContain("dazed");
  expect(saved[1].ongoingDamage).toEqual([]);
  expect(saved[0].removal?.ended?.anchor).toMatchObject(b.pos!);
  expect(boundary([a,{...b,hp:10}],"start")[0].removal?.ended).toBeDefined();
});
it("MM3 指定树木的前置瞬移不可降为直接移除，主语或条件不符也不执行",()=>{
  for (const p of [parse(5),parse(2,s=>s.replace("目标被除","若目标重伤，目标被除")),
      parse(4,s=>s.replace("行刑者除出","其他生物除出")),parse(3,s=>s.replace("目标被除出游戏","目标被除出游戏且定身"))]) {
    expect(p.coverage).toBe("partial");
    expect(p.unparsed?.join("")).toContain("离场需 DM");
    expect(p.effectSpecs?.some(s=>s.removal)).toBeFalsy();
  }
});
it("同一执行路径仅换数据，回合、豁免、原格及指定格返场与整笔撤回",()=>{
  for (const rule of [
    {subject:"target",turns:2,returnTo:"original"},
    {subject:"source",saveOn:"end",returnTo:{x:6,y:5}},
  ] satisfies RemovalRule[]) {
    const p=parse(0);
    p.effectSpecs=[{kind:"removeFromPlay",when:"hit",onResolve:true,raw:"",removal:rule}];
    const before=[unit("a",2),unit("b",3)];
    const undo={before:{}} as UndoUnit;
    for (const c of before) snapshotBefore(undo,before,c.cid);
    const units=attack(p);
    const i=rule.subject==="target"?1:0;
    const w=syncRemovals({...world(before),combatants:units});
    expect(positionsFromWorld(w).has(before[i].cid)).toBe(false);
    const failed=boundary(units,"end",9,i);
    expect(failed[i].pos).toBeNull();
    const returned=boundary(failed,"end",10,i);
    expect(returned[i].pos).toEqual(i?before[i].pos:rule.returnTo);
    expect(returned[i].removal).toBeUndefined();
    expect(restoreCombatants(returned,new Map(Object.entries(undo.before)),new Map())).toEqual(before);
  }
});
it("大型生物返场重查整块占格、障碍和边界，无格可落则保留等待状态",()=>{
  const [a,b]=attack(parse(2));
  const ended=endRemoval({...b,size:2},a,"effect");
  const board=field([a,b,unit("c",4)]);
  board.obstacles.add("4,4");
  expect(returnSquares(ended,board)).not.toContainEqual({x:3,y:3});
  expect(returnToPlay(ended,board,{x:3,y:2})).toBe(ended);
  expect(returnToPlay(ended,board,{x:-1,y:2})).toBe(ended);
  expect(returnToPlay(ended,board,{x:0,y:2}).pos).toEqual({x:0,y:2});
});

it("只改变规则数据，死亡和降到零生命的判定相互独立",()=>{
  const [a,b]=attack(parse(2));
  const anchor={...a,kind:"pc" as const,hp:0};
  expect(checkRemoval(b,anchor).removal?.ended).toBeDefined();
  const rule:RemovalRule={subject:"target",death:true,returnTo:"original"};
  const away={...b,removal:{...b.removal!,rule}};
  expect(checkRemoval(away,anchor)).toBe(away);
  expect(checkRemoval(away,{...anchor,hp:-50}).removal?.ended).toBeDefined();
});

it("相同类型的独立持续伤害不能被共同豁免覆盖或误作离场的解除条件",()=>{
  const target=unit("b",3);
  target.ongoingDamage=[{type:"psychic",value:4,saveOn:"end",sourceId:"x"}];
  const [a,b]=attack(parse(4),true,true,target);
  expect(a.removal).toBeUndefined();
  expect(b).toEqual(target);
});

it("原格被占时等待返场，撤回到待返场快照时不能在恢复占位前自动落子",()=>{
  const [a,b]=attack(parse(2));
  const away={...b,removal:{...b.removal!,rule:{...b.removal!.rule,returnTo:"original" as const}}};
  const blocker=unit("c",3);
  const blocked=syncRemovals(world([{...a,hp:0},away,blocker]));
  const pending=blocked.combatants[1];
  expect(pending.removal?.ended).toBeDefined();
  const returned=returnToPlay(pending,field([a,pending]));
  expect(returned.pos).toEqual(away.removal.origin);
  const undo=world([a,returned]);
  const restored=syncRemovals({...undo,combatants:restoreCombatants(undo.combatants,new Map([["b",pending]]),new Map())});
  expect(restored.combatants[1]).toEqual(pending);
  expect(positionsFromWorld(restored).has("b")).toBe(false);
});
