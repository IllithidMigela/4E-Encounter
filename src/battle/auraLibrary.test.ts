import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseMonsterLibrary, type CreatureClassMap, type Entry } from "../monsterParse";
import type { Combatant, UndoUnit } from "../types";
import { restoreCombatants, snapshotBefore } from "./combatantUndo";
import { effectiveStatsOf, effectText } from "./effectiveStats";
import { tickNotes } from "./ManualAttack";
import { applyEffectToCombatant, effectApplyParts } from "./resolve";
import { auraCheckView, auraEnterDetect, auraTurnStartTick, phaseTriggerCheck } from "./triggers";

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
