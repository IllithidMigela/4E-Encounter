import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { planPhaseTriggers } from "../app/phaseTriggers";
import { applyBoundary, planBoundary } from "../app/turnBoundary";
import { RollHistory } from "../rollHistory";
import { saveRoll } from "./saveRoll";
import { defaultAuto } from "../uiPrefs";
import { parseMonsterLibrary, type CreatureClassMap, type Entry } from "../monsterParse";
import type { Combatant, UndoUnit } from "../types";
import { restoreCombatants, snapshotBefore } from "./combatantUndo";
import { effectiveStatsOf, effectText } from "./effectiveStats";
import { tickNotes } from "./ManualAttack";
import { arrange, needsChoice } from "./phaseOrder";
import { applyEffectToCombatant, effectApplyParts } from "./resolve";
import RosterPanel from "./RosterPanel";
import { advanceActor } from "./turn";
import { applyPhaseCondition, applyAuraHit, planAuraEntry, auraCheckView, auraEnterDetect, auraTurnStartTick, phaseTriggerCheck, withoutExpiredAuras } from "./auraRunner";

// MM/227、MM3/764、MM/248。先核对分册、完整标题与原文，再按正式怪物库总表覆盖分类。
const entries: Entry[] = JSON.parse(readFileSync("public/data/creature.json","utf8"));
const classes: CreatureClassMap = JSON.parse(readFileSync("public/data/creature-class.json","utf8"));
function place(book:"MM"|"MM3", id:string, raw:string): Combatant {
  const card = entries.find(e=>e.source===book && e.id===id && e.sourceText.includes(raw));
  if (!card) throw Error("分册原文不匹配 "+id);
  const [stats] = parseMonsterLibrary([card],classes);
  return {...stats,cid:id,team:"red",pos:{x:2,y:2},initResult:10,conditions:[]};
}
const otyugh = place("MM","食腐怪 Otyugh","活体敌人在该灵气内时攻击骰受到-2减值。");
const ghast = place("MM3","妖鬼 Ghast","任何在该灵气内开始回合的活体生物迟缓直到该妖鬼下回合结束。");
const wyrmling = place("MM3","火山崽龙 Volcanic Dragon Wyrmling","任何在该灵气内结束回合的敌人受到 3 点毒素伤害。");
const fist = place("MM3","石暴君之拳 Fist of the Stone Tyrant","任何在该灵气内开始回合的敌人迟缓直到其下回合开始。");
const skeleton = {...place("MM","朽坏骷髅 Decrepit Skeleton","活化生物（不死生物）"),team:"blue",pos:{x:1,y:2}};
const dummy:Combatant = {kind:"pc",cid:"t",name:"木靶",team:"blue",species:"类人生物",level:5,
  size:1,pos:{x:1,y:2},conditions:[],attacks:[],hp:40,maxHp:40,bloodied:20,tempHp:0,surgeValue:10,
  ac:16,fort:15,ref:14,will:13,init:2,initResult:8,speed:6};
const outside = {x:9,y:2};
const stats = (h:Combatant,t:Combatant)=>effectiveStatsOf(auraCheckView([h,t],12,12,new Set())[1],7);
function before(h:Combatant,t:Combatant) {
  const unit:UndoUnit = {id:1,round:1,label:"灵气",before:{}};
  snapshotBefore(unit,[h,t],t.cid);
  return (after:Combatant)=>restoreCombatants([h,after],new Map(Object.entries(unit.before)),new Map())[1];
}

describe("App 回合边界分派",()=>{
  const trigger = defaultAuto().trigger;
  const walls = new Set<string>();
  const holder = {...ghast,pos:{x:2,y:3}};
  const wood = {...dummy,pos:{x:3,y:3}};
  const far = {...wood,cid:"far",name:"木桩",pos:outside};
  const group = [wood,skeleton,far,holder];
  const order = [holder.cid,wood.cid,skeleton.cid,far.cid];
  const noop = ()=>{};
  function roster(all:Combatant[],index:number,ids=order) {
    return renderToStaticMarkup(createElement(RosterPanel,{
      combatants:auraCheckView(all,12,10,walls),turnOrder:ids,turnIndex:index,expanded:false,
      onSelect:noop,onApplyDamageTo:noop,onApplyHealTo:noop,onToggleCondition:noop,
      onPatchCid:noop,onSetInitiative:noop,onToggleExpanded:noop,onRemove:noop,
    }));
  }
  it("四张原卡按正式导入和开关分派，区分目标时点、期限与常驻投影",()=>{
    const at = (h:Combatant,at:"start"|"end") =>
      planPhaseTriggers(at,dummy.cid,[h,dummy],12,10,walls,trigger)!.enabled.map(row=>row.hit);
    for (const [h,owner,when] of [[ghast,ghast.cid,"end"],[fist,dummy.cid,"start"]] as const) {
      expect(at(h,"start")).toMatchObject([{kind:"auraCondition",condition:"slowed",
        auraEffect:{effects:[{manualTimer:{owner,at:when}}]}}]);
      expect(at(h,"end")).toEqual([]);
    }
    expect(at(wyrmling,"start")).toEqual([]);
    expect(at(wyrmling,"end")).toMatchObject([{kind:"auraDamage",dmg:3,type:"poison"}]);
    expect(at(otyugh,"start")).toEqual([]);
    expect(stats(otyugh,dummy).attack.delta).toBe(-2);
    expect(dummy.effects).toBeUndefined();
  });

  it("从妖鬼切到木靶，命中一次，写回后数据表两列可见，一步撤回",()=>{
    const next = advanceActor(group,order,0,1);
    const plan = planPhaseTriggers("start",order[next.nextIndex],group,12,10,walls,trigger)!;
    expect(plan.actor).toBe(wood);
    expect(plan.boundary).toBe("turnStart");
    expect(plan.unknown).toEqual([]);
    expect(plan.ownerAuras).toEqual([]);
    expect(plan.enabled).toMatchObject([{manual:false,optional:false,hit:{kind:"auraCondition",auraEffect:{cid:wood.cid}}}]);
    const items = plan.enabled.map((item,i)=>({...item,id:String(i)}));
    expect(needsChoice(items,defaultAuto().turn.manualOrder)).toBe(false);
    expect(arrange(items,{order:["0"],declined:["0"]})).toBeNull();
    const [{hit}] = arrange(items)!;
    expect(hit.owner).toBe(holder);
    expect(hit.target).toBe(wood);
    const unit:UndoUnit = {id:1,round:1,label:"回合开始",before:{}};
    snapshotBefore(unit,group,hit.target.cid);
    const after = withoutExpiredAuras(group.map(c=>c.cid===hit.target.cid
      ? applyPhaseCondition(c,hit,plan.boundary,order,next.nextIndex) : c));
    expect(after[0].conditions).toEqual(["slowed"]);
    expect(after[0].effects).toMatchObject([{manualTimer:{owner:holder.cid,at:"end"}}]);
    const html = roster(after,next.nextIndex);
    expect(html).toContain('has-conds">迟缓</td>');
    expect(html).toContain("妖鬼【死亡恶臭】迟缓（直到持有者下回合结束）");
    expect(restoreCombatants(after,new Map(Object.entries(unit.before)),new Map())).toEqual(group);
    expect(wood.conditions).toEqual([]);
  });

  it("确认顺序时从最新战场重取持有者，保留迟缓载荷及先结算的其他状态",()=>{
    const latest = {...holder,hp:holder.hp-1};
    const plan = planPhaseTriggers("start",wood.cid,[wood,latest],12,10,walls,trigger)!;
    const rows = [{...plan.enabled[0],id:"a"},{id:"b",label:"其他裁决",source:"DM",manual:true}];
    expect(needsChoice(rows,false)).toBe(true);
    const confirmed = arrange(rows,{order:["b","a"],declined:[]})![1];
    if (!("hit" in confirmed)) throw Error("缺少已确认的灵气命中");
    expect(confirmed.hit.owner).toBe(latest);
    const after = applyPhaseCondition({...wood,conditions:["prone"]},confirmed.hit,plan.boundary,order,1);
    expect(after.conditions).toEqual(["prone","slowed"]);
    expect(after.effects).toHaveLength(1);
  });

  it("按当前阶段、范围、种群和开关规划，资料不足单独交 DM",()=>{
    for (const id of [skeleton.cid,far.cid]) {
      const plan = planPhaseTriggers("start",id,group,12,10,walls,trigger)!;
      expect(plan.enabled).toEqual([]);
      expect(plan.unknown).toEqual([]);
    }
    expect(planPhaseTriggers("end",wood.cid,group,12,10,walls,trigger)?.enabled).toEqual([]);
    const unknown = {...wood,species:undefined,category:"类人生物"};
    const plan = planPhaseTriggers("start",wood.cid,[unknown,holder],12,10,walls,trigger)!;
    expect(plan.enabled).toEqual([]);
    expect(plan.unknown).toMatchObject([{holder:{cid:holder.cid},power:{name:"死亡恶臭"}}]);
    const off = {...trigger,aura:false};
    expect(planPhaseTriggers("start",wood.cid,group,12,10,walls,off)?.enabled).toEqual([]);
    expect(planPhaseTriggers("start",wood.cid,[unknown,holder],12,10,walls,off)?.unknown).toEqual([]);
  });

  it("大型食腐怪开始时仅活体敌人获得攻击骰 -2 投影，未写入目标",()=>{
    const large = {...otyugh,pos:{x:1,y:3}};
    const all = [wood,skeleton,far,large];
    const plan = planPhaseTriggers("start",large.cid,all,12,10,walls,trigger)!;
    expect(plan.ownerAuras).toMatchObject([{target:{cid:wood.cid},passive:true,eff:{effects:[{atkMods:-2}]}}]);
    expect(plan.unknown).toEqual([]);
    expect(plan.enabled).toEqual([]);
    expect(roster(all,0,[large.cid,...order.slice(1)])).toContain("攻击骰-2");
    expect(wood.effects).toBeUndefined();
  });
});

describe("正式相位规划、重排、应用与撤回",()=>{
  function field(holder:Combatant,target=dummy,index=1) {
    return {turnOrder:[holder.cid,target.cid],turnIndex:index,round:2,combatants:[holder,target],
      mapCols:12,mapRows:12,obstacles:new Set<string>(),zones:[],settings:{auto:defaultAuto()}};
  }
  const noDice = ()=>{ throw Error("意外掷骰"); };
  function settle(input:ReturnType<typeof field>,at:"start"|"end",draw:typeof saveRoll=noDice) {
    const plan = planBoundary(input,at);
    if (plan?.kind!=="ready") throw Error("应直接结算");
    return applyBoundary(plan,1,draw);
  }
  it("四卡按实际队列结算，回写、日志与撤回相符，投影不改原棋子",()=>{
    for (const h of [ghast,fist,wyrmling,otyugh]) {
      const input = field(h,dummy,h===otyugh ? 0 : 1);
      const undo = before(h,dummy);
      const result = settle(input,h===wyrmling ? "end" : "start");
      const after = result.combatants[1];
      expect(result.trace).toHaveLength(1);
      expect(result.trace[0].detail).toContain("原文");
      expect(result.events.filter(e=>e.kind==="write")).toHaveLength(h===otyugh ? 0 : 1);
      if (h===otyugh) {
        expect(after).toBe(dummy);
        expect(stats(h,after).attack.delta).toBe(-2);
      } else if (h===wyrmling) {
        expect(after.hp).toBe(37);
        expect(result.trace[0].changes).toMatchObject([{kind:"hp",before:40,after:37}]);
      } else {
        expect(after.conditions).toEqual(["slowed"]);
        expect(after.effects).toMatchObject([{manualTimer:h===ghast ? {owner:h.cid,at:"end"} : {owner:dummy.cid,at:"start"}}]);
      }
      expect(undo(after)).toEqual(dummy);
    }
    expect(dummy.hp).toBe(40);
    expect(dummy.conditions).toEqual([]);
  });

  it("石暴君之拳先刷新再到期，确认时已离场须重排，同一计划可重复计算",()=>{
    const first = settle(field(fist),"start").combatants[1];
    const input = field(fist,first);
    const prompt = planBoundary(input,"start");
    if (prompt?.kind!=="prompt") throw Error("应请求重排");
    const order = prompt.items.map(x=>x.id).reverse();
    expect(order).toHaveLength(2);
    const choice = {order,declined:[]};
    expect(planBoundary(field({...fist,pos:outside},first),"start",choice)?.kind).toBe("prompt");
    const plan = planBoundary(input,"start",choice);
    if (plan?.kind!=="ready") throw Error("未能确认");
    const result = applyBoundary(plan,1,noDice);
    expect(result.combatants[1].conditions).toContain("slowed");
    expect(result.combatants[1].effects).toHaveLength(1);
    expect(applyBoundary(plan,1,noDice)).toEqual(result);
  });

  it("移动会话按来源和威能去重，常驻只展示原文，资料不足提示裁决",()=>{
    const map = {combatants:[otyugh,dummy],cols:12,rows:12};
    const [entry] = planAuraEntry(dummy,outside,dummy.pos!,map,dummy.cid);
    expect(entry.text).toContain("攻击骰-2");
    expect(entry.text).toContain("原文");
    expect(entry.notice).toBeUndefined();
    expect(applyAuraHit(dummy,entry.hit)).toBe(dummy);
    expect(planAuraEntry(dummy,outside,dummy.pos!,map,dummy.cid,new Set([entry.key]))).toEqual([]);
    const [unknown] = planAuraEntry({...dummy,species:undefined},outside,dummy.pos!,map,dummy.cid);
    expect(unknown.notice?.lines.join("")).toContain("请 DM 手动裁决");
  });

  it("旧档仅有阶段标注时沿用治疗、持续伤害、持有者标记，不能重复触发",()=>{
    const raw = "旧档阶段记录";
    const base = ghast.attacks.find(p=>p.kind==="aura")!;
    const saved:Combatant = {...ghast,attacks:[{...base,effectText:raw,effectSpecs:[
      {kind:"auraHeal",raw,value:4,trigger:"start",targetBloodied:true},
      {kind:"auraOngoing",raw,value:3,trigger:"end",type:"cold"},
      {kind:"auraCondition",raw,condition:"marked",ownerTrigger:true,expiryOwner:true,expires:"end"},
    ]}]};
    const h:Combatant = JSON.parse(JSON.stringify(saved));
    const hurt = {...dummy,hp:18};
    expect(settle(field(h,hurt),"start").combatants[1].hp).toBe(22);
    expect(settle(field(h),"start").trace).toHaveLength(0);
    expect(settle(field(h),"end").combatants[1].ongoingDamage).toMatchObject([{value:3,type:"cold"}]);
    const marked = settle(field(h,dummy,0),"start");
    expect(marked.trace).toHaveLength(1);
    expect(marked.combatants[1].condUntil?.marked).toMatchObject({source:h.cid,at:"end",phase:2});
  });

  it("回合末伤害先抵临时生命，再判新濒死并只掷一次死亡豁免",()=>{
    const keys:string[] = [];
    const input = field(wyrmling,{...dummy,hp:2,tempHp:1,deathSaveFails:2});
    const result = settle(input,"end",(key,mod)=>{
      keys.push(key);
      return saveRoll(key,mod,new RollHistory(()=>0));
    });
    expect(keys).toEqual([dummy.cid+":死亡豁免"]);
    expect(result.trace.map(n=>n.label)).toEqual([expect.stringContaining("伤害 3"),"新进入濒死 · 死亡豁免"]);
    expect(result.combatants[1]).toMatchObject({tempHp:0,hp:-21,deathSaveFails:0});
    expect(result.events.at(-1)).toEqual({kind:"hpZero",cid:dummy.cid,hp:-21});
  });
});

describe("限定灵气的目标阶段回归",()=>{
  it("导入不固化限定载荷，重载同一妖鬼后按当前目标判定，撤回一次还原",()=>{
    const aura = ghast.attacks.find(p=>p.kind==="aura")!;
    expect(aura.coverage).toBe("fully");
    expect(aura.effectSpecs).toBeUndefined();
    const holder:Combatant = JSON.parse(JSON.stringify(ghast));
    const unknown = {...dummy,cid:"unknown",pos:{x:3,y:2},species:undefined,category:"类人生物"};
    const undead = {...skeleton,pos:{x:2,y:1}};
    const group = [holder,dummy,undead,unknown];
    const manual:string[][] = [];
    const start = (target:Combatant)=>phaseTriggerCheck("turnStart",target,group,12,12,undefined,
      (owner,power)=>manual.push([owner.cid,power.name]));

    expect(start(undead)).toEqual([]);
    expect(manual).toEqual([]);
    expect(start(unknown)).toEqual([]);
    expect(manual).toEqual([[holder.cid,aura.name]]);
    const hits = start(dummy);
    expect(hits).toMatchObject([{kind:"auraCondition",target:{cid:dummy.cid},condition:"slowed"}]);
    expect(manual).toHaveLength(1);
    const undo = before(holder,dummy);
    const applied = applyEffectToCombatant(dummy,hits[0].auraEffect!);
    expect(applied.conditions).toEqual(["slowed"]);
    expect(applied.effects).toHaveLength(1);
    expect(undo(applied)).toEqual(dummy);
  });

  it("仅改正文为回合结束伤害，等级不明只在对应阶段、阵营和范围内提示一次",()=>{
    const holder = {...ghast,attacks:ghast.attacks.map(p=>p.kind==="aura"
      ? {...p,effectText:"任何在该灵气内结束回合的等级5或更低的活体敌人受到3点寒冷伤害。"} : p)};
    const manual:string[] = [];
    const check = (target:Combatant,phase:"turnStart"|"turnEnd"="turnEnd")=>
      phaseTriggerCheck(phase,target,[holder,target],12,12,undefined,(_,p)=>manual.push(p.name));
    expect(check(dummy)).toMatchObject([{kind:"auraDamage",dmg:3,type:"cold"}]);
    expect(check({...dummy,level:6})).toEqual([]);
    const unknown = {...dummy,level:undefined};
    expect(check(unknown,"turnStart")).toEqual([]);
    expect(check({...unknown,team:holder.team})).toEqual([]);
    expect(check({...unknown,pos:outside})).toEqual([]);
    expect(manual).toEqual([]);
    expect(check(unknown)).toEqual([]);
    expect(manual).toEqual(["死亡恶臭"]);
  });
});

describe("怪物库灵气与类人生物木靶",()=>{
  it("食腐怪进入与持有者开始均有自动载荷，圈内只投影一次，撤回出圈后恢复",()=>{
    expect(auraEnterDetect(dummy,outside,dummy.pos!,[otyugh,dummy],12,12))
      .toMatchObject([{passive:true,eff:{effects:[{atkMods:-2}]}}]);
    const hits = auraTurnStartTick(otyugh,[otyugh,dummy],12,12);
    expect(hits).toMatchObject([{passive:true,eff:{effects:[{atkMods:-2}]}}]);
    expect(effectApplyParts(hits[0].eff!).join("")).toContain("攻击骰-2");
    const undo = before(otyugh,dummy);
    const out = {...dummy,pos:outside};
    expect(stats(otyugh,out).attack.delta).toBe(0);
    expect(stats(otyugh,undo(out)).attack).toMatchObject({effective:5,delta:-2,
      parts:[{source:"食腐怪【食腐怪恶臭】",duration:"在灵气内"}]});
    expect(stats(JSON.parse(JSON.stringify(otyugh)),dummy).attack.delta).toBe(-2);
    expect(dummy.effects).toBeUndefined();
  });

  it("妖鬼仅在目标开始挂迟缓，保留来源和持有者期限，重载出圈仍有效，可一步撤回",()=>{
    expect(auraTurnStartTick(ghast,[ghast,dummy],12,12)).toEqual([]);
    expect(auraEnterDetect(dummy,outside,dummy.pos!,[ghast,dummy],12,12)).toEqual([]);
    const manual:string[] = [];
    const hits = phaseTriggerCheck("turnStart",dummy,[ghast,dummy],12,12,undefined,(_,p)=>manual.push(p.name));
    expect(manual).toEqual([]);
    expect(hits).toMatchObject([{kind:"auraCondition",condition:"slowed",expiryOwner:true,expires:"end"}]);
    const undo = before(ghast,dummy);
    const applied = applyEffectToCombatant(dummy,hits[0].auraEffect!);
    expect(applied.conditions).toEqual(["slowed"]);
    expect(effectText(applied.effects![0])).toBe("妖鬼【死亡恶臭】迟缓（直到持有者下回合结束）");
    const out:Combatant = JSON.parse(JSON.stringify({...applied,pos:outside}));
    expect(stats(ghast,out).speed.effective).toBe(2);
    expect(tickNotes(out,dummy.cid,"end").conditions).toEqual(["slowed"]);
    expect(tickNotes(out,ghast.cid,"end").conditions).toEqual([]);
    expect(undo(applied)).toEqual(dummy);
  });

  it("显式不死或构装优先，未填种群时不能仅凭类别判活体",()=>{
    expect(skeleton.category).toBe("不死生物");
    const manual:string[] = [];
    for (const t of [skeleton,{...dummy,category:"不死生物"},{...dummy,category:"构装体"}]) {
      expect(auraTurnStartTick(otyugh,[otyugh,t],12,12)).toEqual([]);
      expect(phaseTriggerCheck("turnStart",t,[ghast,t],12,12,undefined,(_,p)=>manual.push(p.name))).toEqual([]);
    }
    expect(manual).toEqual([]);
    const unknown = {...dummy,category:"类人生物",species:undefined};
    expect(auraTurnStartTick(otyugh,[otyugh,unknown],12,12)).toMatchObject([{eff:null}]);
  });

  it("只改正文组合等级、活体盟友与防御修正，边界命中，等级不明仍待裁决",()=>{
    const h = {...otyugh,attacks:otyugh.attacks.map(p=>p.kind==="aura"
      ? {...p,effectText:"等级5或更低的活体盟友在该灵气内时所有防御获得+2加值。"} : p)};
    const ally = {...dummy,team:h.team};
    const {ac,fort,ref,will} = stats(h,ally);
    expect([ac.delta,fort.delta,ref.delta,will.delta]).toEqual([2,2,2,2]);
    for (const t of [dummy,{...ally,level:6},{...ally,pos:outside}]) expect(stats(h,t).ac.delta).toBe(0);
    expect(auraTurnStartTick(h,[h,{...ally,level:undefined}],12,12)).toMatchObject([{eff:null}]);
  });
});
