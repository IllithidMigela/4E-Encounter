import { existsSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { AttackOption, Combatant, UndoUnit } from "../types";
import { parseMonsterLibrary, type Entry } from "../monsterParse";
import { auraCheckView, withoutExpiredAuras } from "./auraRunner";
import { snapshotBefore, restoreCombatants } from "./combatantUndo";
import CombatantDetail from "./CombatantDetail";
import { effectiveStatsOf } from "./effectiveStats";
import { judged } from "./ManualAttack";
import { applyEffectToCombatant, rollConditionSaves } from "./resolve";
import { readStatRule, type AuraReference, type StatRule } from "./statRules";
import type { FieldFacts } from "./statSelectors";
import { applyOaDamage, settleOABatch, specsToApplyTarget } from "./triggers";

// MM1 英文 Published in Monster Manual 第 64、167、172 页。MM2 分册 317、319，MM3 分册 843。
const library:Entry[]=JSON.parse(readFileSync("public/data/creature.json","utf8"));
const classes=JSON.parse(readFileSync("public/data/creature-class.json","utf8"));
const queenId="巢穴蚁后 Hive Queen";
const raw="该灵气内的所有巨蚁的攻击骰和伤害骰获得+2 加值。";
// 合订本未跟踪，缺文件的环境使用同一 MM2 条目逐字摘录。
const references:AuraReference[]=existsSync("public/data/monsters.json")
  ? JSON.parse(readFileSync("public/data/monsters.json","utf8")).filter((r:AuraReference)=>r.book==="MM2" && r.id===queenId)
  : [{book:"MM2",bookMatched:true,id:queenId,powers:[{name:"蚁后仪态",text:"蚁后仪态\n灵气 10；"+raw}]}];

function card(book:"MM"|"MM2"|"MM3", id:string, quote:string, x:number, ddiId?:string, refs=references):Combatant {
  const entry=library.find(e=>e.source===book && e.id===id && e.sourceText.includes(quote) &&
    (book!=="MM" || (e.ddiId===ddiId && Array.isArray(e.books) && e.books.includes("MM"))));
  if (!entry) throw Error("分册、编号或原文不符 "+id);
  const [stats]=parseMonsterLibrary([entry],classes,refs);
  return {...stats,cid:id,pos:{x,y:2},conditions:[],initResult:1};
}
const legion=card("MM","Legion Devil Legionnaire [MM]","军团士兵所有防御获+2加值，而相邻至少一个其他军团魔鬼。",1,"monster317");
const kobold=card("MM","Kobold Minion [MM]","狗头人所有防御获+2加值对抗陷阱。",2,"monster675");
const fish=card("MM","Kuo-toa Marauder [MM]","在水生战斗中，它攻击骰获+2加值对抗非水生生物生物。",3,"monster678");
const spring=card("MM3","春仙女 Spring Nymph","该春仙女在邻接一个被它支配的生物时所有防御获得+3加值。",1);
const queen=card("MM2",queenId,raw,0);
const ant=card("MM2","巢穴兵蚁 Hive Soldier","颚部钳咬",11);
const placed=(c:Combatant,x:number)=>({...c,pos:{x,y:2}});
const view=(all:Combatant[],facts?:FieldFacts,blocked=new Set<string>())=>auraCheckView(all,20,10,blocked,facts);
const defenses=(c:Combatant)=>{
  const stats=effectiveStatsOf(c);
  return [stats.ac.delta,stats.fort.delta,stats.ref.delta,stats.will.delta];
};
const noop=()=>{};
function detail(c:Combatant) {
  return renderToStaticMarkup(<CombatantDetail c={c} onClose={noop} onApplyDamageTo={noop}
    onApplyHealTo={noop} onPatchCid={noop} onToggleCondition={noop}/>);
}
function replay(before:Combatant[],index:number,after:Combatant,read:(all:Combatant[])=>unknown) {
  const unit={before:{}} as UndoUnit;
  snapshotBefore(unit,before,before[index].cid);
  const run=(all:Combatant[])=>all.map((c,i)=>i===index ? after : c);
  const initial=read(before);
  const changed=run(before);
  const result=read(changed);
  expect(result).not.toEqual(initial);
  const restored=restoreCombatants(changed,new Map(Object.entries(unit.before)),new Map());
  expect(read(restored)).toEqual(initial);
  expect(read(run(restored))).toEqual(result);
}
function settle(all:Combatant[],source:Combatant,target:Combatant,power:AttackOption) {
  return settleOABatch([{enemyCid:source.cid,power,atIndex:0,fromCell:target.pos!}],target,
    {combatants:all,cols:20,rows:10,obstacles:new Set()},{d20:()=>10,damage:()=>6}).results;
}

it("MM1 同族相邻至少一个，只加一次且排除自身、离场和其他种族",()=>{
  const second={...placed(legion,2),cid:"2"};
  const third={...placed(legion,0),cid:"3"};
  const read=(all:Combatant[])=>defenses(view(all)[0]);
  expect(read([legion,kobold])).toEqual([0,0,0,0]);
  expect(read([legion,{...second,hp:0}])).toEqual([0,0,0,0]);
  expect(read([legion,second,third])).toEqual([2,2,2,2]);
  const [c]=view([legion,second],{auras:false});
  expect(detail(c)).toContain("小队防守");
  expect(effectiveStatsOf(c).ac.parts[0].source).toContain("小队防守");
  expect(settle([c,fish],fish,c,fish.attacks.find(p=>p.attack!==null)!)[0].defense).toBe(39);
  replay([legion,second],1,placed(second,3),read);
});

it("MM3 支配按施加者实例判定，豁免、撤回、重放重建四防",()=>{
  const power=spring.attacks.find(p=>p.name.startsWith("花香"))!;
  const payload=specsToApplyTarget(kobold,power.effectSpecs!,spring.name,{sourceId:spring.cid,activeId:spring.cid})!;
  const victim=applyEffectToCombatant(kobold,payload);
  const read=(all:Combatant[])=>defenses(view(all)[0]);
  expect(read([spring,victim])).toEqual([3,3,3,3]);
  expect(read([{...spring,cid:"同名"},victim])).toEqual([0,0,0,0]);
  expect(read([spring,placed(victim,3)])).toEqual([0,0,0,0]);
  const [unknown]=view([spring,{...victim,condUntil:undefined}]);
  expect(effectiveStatsOf(unknown).will.pending?.[0]).toContain("支配来源");
  expect(detail(unknown)).toContain("待 DM 裁决");
  replay([spring,victim],1,rollConditionSaves(victim,()=>20,0,"end").next,read);
});

it("MM2 合订本同书同 ID 同原文补半径，按大型足迹和效果线投影，攻伤各一次",()=>{
  const attack=ant.attacks.find(p=>p.name.startsWith("颚部钳咬"))!;
  const read=(all:Combatant[])=>{
    const field=view(all);
    const results=settle(field,field[1],field[2],attack);
    return [results[0].attackBonus,results[0].rawDamage,applyOaDamage(field[2],results,"oa").next.hp];
  };
  const victim=placed(spring,12);
  const before=[queen,ant,victim];
  expect(read(before)).toEqual([12,8,victim.hp-8]);
  const field=view(before);
  expect(effectiveStatsOf(field[1]).damage.parts[0].source).toContain("蚁后仪态");
  expect(detail(field[1])).toContain("攻击骰+2、伤害骰+2");
  expect(view(field)).toEqual(field);
  expect(withoutExpiredAuras(field)[1].effects).toEqual([]);
  expect(effectiveStatsOf(view([queen,kobold])[1]).attack.delta).toBe(0);
  expect(effectiveStatsOf(view(before,{},new Set(["6,2","6,3"]))[1]).damage.delta).toBe(0);
  replay(before,1,placed(ant,12),read);
  for (const refs of [[],references.map(r=>({...r,book:"MM3"})),[...references,...references]]) {
    const base=card("MM2",queenId,raw,0,undefined,refs);
    const stats=effectiveStatsOf(view([base,ant])[1]);
    expect(stats.attack.delta).toBe(0);
    expect(stats.damage.pending?.[0]).toContain("灵气半径");
  }
});

it("MM1 水生战斗跟非水生目标分别核对，假压过未知，缺关键词交 DM",()=>{
  const attack=fish.attacks.find(p=>p.attack!==null)!;
  const read=(all:Combatant[])=>{
    const field=view(all,{environment:{水生战斗:true}});
    return settle(field,field[0],field[1],attack)[0].attackBonus;
  };
  const other={...placed(fish,2),cid:"other"};
  expect(read([fish,kobold])).toBe(19);
  expect(read([fish,other])).toBe(17);
  replay([fish,kobold],1,{...other,cid:kobold.cid},read);
  const [c]=view([fish,kobold],{terrain:{水域:new Set(["3,2"])}});
  expect(effectiveStatsOf(c,17,{opponent:kobold}).attack.pending?.[0]).toContain("水生战斗");
  expect(effectiveStatsOf(c,17,{opponent:other}).attack.pending).toBeUndefined();
  expect(effectiveStatsOf(view([fish],{environment:{水生战斗:false}})[0]).attack.pending).toBeUndefined();
  const [wet]=view([fish],{environment:{水生战斗:true}});
  const unknown=effectiveStatsOf(wet,17,{opponent:{...kobold,creatureKeywords:undefined}}).attack;
  expect(unknown.effective).toBe(17);
  expect(unknown.pending?.[0]).toContain("关键词");
});

it("MM1 陷阱防御逐次按来源判定，不污染普通攻击和详情基础值",()=>{
  const [target]=view([kobold]);
  const attack=ant.attacks.find(p=>p.name.startsWith("颚部钳咬"))!;
  const trap={...attack,sourceType:"陷阱"};
  expect(effectiveStatsOf(target).ac.pending?.[0]).toContain("攻击来源类型");
  expect(effectiveStatsOf(target,0,{sourceType:"生物"}).ac.pending).toBeUndefined();
  expect(settle([ant,target],ant,target,trap)[0].defense).toBe(17);
  expect(settle([ant,target],ant,target,attack)[0].defense).toBe(15);
  expect(judged({cid:kobold.cid,condition:"",duration:"keep",damage:"0",total:"16",result:""},target,"ac",trap,ant).result).toBe("未命中");
  replay([kobold],0,{...kobold,attacks:[]},all=>effectiveStatsOf(view(all)[0],0,trap).will.effective);
});

// 固定上述执行路径，以下只改选择器、条件与效果数据。
const rule:StatRule={target:{relation:"other"},stats:["speed"],value:1};
function withRule(statRule:StatRule):Combatant {
  return {...spring,attacks:[{...spring.attacks[0],statRule}]};
}
it("同族、同名、相邻、范围、状态各自独立，范围与状态可组合",()=>{
  const speed=(target:StatRule["target"],c:Combatant)=>effectiveStatsOf(view([withRule({...rule,target}),c])[1]).speed.delta;
  expect(speed({relation:"other",family:"巨蚁"},ant)).toBe(1);
  expect(speed({relation:"other",sameName:true},{...ant,name:spring.name})).toBe(1);
  expect(speed({relation:"other",distance:"adjacent"},kobold)).toBe(1);
  expect(speed({relation:"other",distance:"adjacent"},fish)).toBe(0);
  expect(speed({relation:"other",distance:2},fish)).toBe(1);
  const wounded={...fish,hp:fish.bloodied};
  const target={relation:"ally",status:{condition:"bloodied"}} as const;
  expect(speed(target,placed(wounded,10))).toBe(1);
  const one = {...fish,hp:1,maxHp:1,bloodied:1};
  expect(speed(target,{...one,tier:"杂兵"})).toBe(0);
  expect(speed(target,{...one,tier:undefined})).toBe(1);
  expect(speed({...target,distance:2},wounded)).toBe(1);
  expect(speed({...target,distance:2},fish)).toBe(0);
  expect(speed({...target,distance:2},placed(wounded,4))).toBe(0);
  const owner=withRule({...rule,target:{...target,distance:2,relation:"enemy"},stats:["ref","damage"]});
  replay([owner,{...wounded,team:"对手"}],1,wounded,all=>effectiveStatsOf(view(all)[1]).ref.effective);
});

it("计数上下界、每个累加与上限，未知数不改变已确定的结果",()=>{
  const select={relation:"other",distance:"adjacent",family:"巨蚁"} as const;
  const read=(count:StatRule["count"],...others:Combatant[])=>effectiveStatsOf(view([
    withRule({...rule,target:{relation:"self"},count}),...others])[0]).speed;
  const a=placed(ant,0),b={...placed(ant,2),cid:"b"},c={...ant,cid:"c",pos:{x:1,y:1}};
  const count={select,min:2,max:3,perMatch:true,cap:2};
  expect(read(count,a).delta).toBe(0);
  expect(read({select,max:0}).delta).toBe(1);
  expect(read({select,max:0},a).delta).toBe(0);
  const parsed=readStatRule("每有一个相邻的巨蚁，守卫速度获得+1加值，最多计算2个。","守卫","")!;
  expect(effectiveStatsOf(view([withRule(parsed),a,b,c])[0]).speed.delta).toBe(2);
  expect(read(count,a,b,c).delta).toBe(2);
  expect(read({...count,max:2},a,b,c).delta).toBe(0);
  expect(read({...count,perMatch:false},a,b).delta).toBe(1);
  const unknown={...c,name:"?",species:undefined,creatureKeywords:undefined};
  expect(read(count,a,unknown).pending?.[0]).toContain("种族");
  expect(read(count,a,b,unknown).delta).toBe(2);
});

it("地形、类型排除和伤害来源可组合，未读完的限制不执行",()=>{
  const owner=withRule({...rule,target:{relation:"other",terrain:"水域",exclude:"构装"},damageType:"fire",stats:["fort"]});
  const query=(c:Combatant)=>effectiveStatsOf(view([owner,c],{terrain:{水域:new Set(["2,2"])}})[1],0,{damageType:"fire"}).fort;
  expect(query(kobold).delta).toBe(1);
  expect(query({...kobold,species:"构装生物"}).delta).toBe(0);
  expect(query(fish).pending).toBeUndefined();
  expect(readStatRule("该守卫在邻接一个重伤的生物时速度获得+1加值。","守卫","")?.count?.select.status?.condition).toBe("bloodied");
  expect(readStatRule("守卫所有防御获+2加值对抗陷阱直到下回合结束。","守卫","")).toBeUndefined();
});
