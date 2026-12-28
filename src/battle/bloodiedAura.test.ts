import {describe,expect,it} from "vitest";
import {parseCreature} from "../monsterParse";
import type {Combatant,UndoUnit} from "../types";
import {planPhaseTriggers,resolvePhaseHit} from "../app/phaseTriggers";
import {applyBoundary,planBoundary} from "../app/turnBoundary";
import {defaultAuto} from "../uiPrefs";
import {auraAttackReasons,auraCheckView,applyAuraHit,auraTurnStartTick,planAuraEntry,resolveAuraEvent} from "./auraRunner";
import {applyResponses,damageResponseEvents} from "./turnResponse";
import {effectiveStatsOf} from "./effectiveStats";
import {snapshotBefore,restoreCombatants} from "./combatantUndo";

// 主管预导出 samples-bloodied-aura-20261228，逐字保留白名单正文。未导出半径的标题统一补测试半径 2。
const samples=[
  [1,"MM1","巴洛炎魔","火焰身躯（火焰）","任何在该灵气内开始回合的敌人受到 10火焰伤害，在该巴洛炎魔重伤时则为 20火焰伤害。"],
  [2,"MM1","豺狼人恶魔之眼","深渊意志（魅惑，心灵）","在该豺狼人重伤期间，任何在该灵气内结束回合且可以看见该豺狼人的敌人受到 5点心灵伤害。如果该敌人处于晕眩，则它必须以一个自由动作对它最近的盟友进行一次基本攻击。"],
  [3,"MM1","狂战魔","剧毒恶臭（毒素）","任何在该灵气内进行攻击的敌人受到 10 点毒素伤害，在该狂战魔重伤期间则为 20点毒素伤害。"],
  [4,"MM1","老年蓝龙","暴走雷电（闪电）","在该龙重伤期间，任何在该灵气内结束回合的敌人受到 10 点闪电伤害。"],
  [5,"MM1","老年绿龙","毒性伤口（毒素）","在该龙重伤期间，任何在该灵气内结束回合的敌人受到 10 点持续毒素伤害（豁免终止）。 若该敌人处于重伤则该伤害为 20点。"],
  [6,"MM1","守护天使","天使之盾","在该天使非重伤且在其守护对象 5 格内的情况下，灵气内的格子对敌人来说是困难地形。"],
  [7,"MM1","铁魔像","毒烟（毒素）","在该魔像重伤期间，任何进入或该灵气内开始回合的敌人受到 5 点毒素伤害。"],
  [8,"MM1","幼年蓝龙","暴走雷电（闪电）","在该龙重伤期间，任何在该灵气内结束回合的敌人受到 5 点闪电伤害。"],
  [9,"MM1","幼年绿龙","毒性伤口（毒素）","在该龙重伤期间，任何在该灵气内结束回合的敌人受到 5 点持续毒素伤害（豁免终止），若该敌人处于重伤则为 10 点持续毒素伤害（豁免终止）。"],
  [10,"MM2","寒炎破坏者","泄露火核（火焰）灵气 2","在该寒炎破坏者重伤的时候，所有在该灵气内开始回合的生物受到 10 点火焰伤害。"],
  [11,"MM2","狼人领主","血月","该狼人领主和该灵气内的所有盟友对重伤目标的攻击骰获得+2 加值和伤害骰获得+5 加值。"],
  [12,"MM2","铁魔像巨无霸","毒烟（毒素）灵气 3","在该铁魔像巨无霸重伤期间，所有进入或在该灵气内开始回合的生物受到 10点毒素伤害。"],
  [13,"MM2","血渗魔","悲惨剧毒（医疗，毒素）灵气 2","在该灵气内开始回合的敌人受到 5 点毒素伤害。在该血渗魔重伤期间，任何在该灵气内开始回合的恶魔恢复 5 点生命值。"],
  [14,"MM3","火巨人熔岩之主","炉火（火焰，医疗）","任何进入该灵气或在其内结束回合的敌人受到 10 点火焰伤害。任何在该灵气内开始回合的该火巨人熔岩之主的重伤的盟友恢复 10点生命值。"],
  [15,"MM3","卡托布莱帕斯悲剧兽","鸦后气场","任何在该灵气内死亡豁免失败的生物受到等值于其重伤值一半的伤害。"],
  [16,"MM3","卡托布莱帕斯先知","鸦后气场","任何在该灵气内死亡豁免失败的生物受到等值于其重伤值一半的伤害。"],
  [17,"MM3","镰虾王","水中血","该灵气内的盟友的攻击骰对重伤的生物获得+2加值。"],
  [18,"MM3","炼狱四臂金刚","燃烧之魂（火焰）","任何在该灵气内开始回合的敌人受到 10 点火焰伤害，若该炼狱四臂金刚处于重伤则为 20 点火焰伤害。"],
  [19,"MM3","魔裔愤怒之子","燃烧怒火（火焰）","在该魔裔愤怒之子重伤期间，任何在该灵气内结束回合的敌人受到 5 点火焰伤害。"],
  [20,"MM3","卓尔狂信徒","蜘蛛宿主（毒素）","在该卓尔狂信徒重伤期间，任何该卓尔狂信徒的灵气内的进入重伤的敌人受到 20点持续毒素伤害（豁免终止）。"],
  [21,"MM3","卓尔蜘蛛女士","罗丝的祝福（医疗）","任何在该灵气内开始回合的重伤的恶魔、卓尔或蜘蛛盟友恢复 10点生命值。"],
] as const;

function monster(i:number,hp=20,edited?:string) {
  const [,source,name,title,raw]=samples[i-1];
  const header=/灵气\s*\d+$/.test(title) ? title : title+" ✦ 灵气 2";
  const stats=parseCreature({id:name,source,name,category:"",tags:[],sourceText:
    '<div>生命值 40；重伤 20</div><div class="bold bg-power">'+header+
    '</div><div class="description">'+(edited??raw)+'</div>'})!;
  return {...stats,cid:"源",team:"红",pos:{x:2,y:2},conditions:[],initResult:0,hp} as Combatant;
}
const target:Combatant={kind:"monster",cid:"敌",name:"受试者",team:"蓝",attacks:[],conditions:[],size:1,
  pos:{x:3,y:2},hp:40,maxHp:40,bloodied:20,tempHp:0,surgeValue:10,ac:16,fort:15,ref:14,will:13,init:2,initResult:2,speed:6};
const ally={...target,team:"红",hp:20};
const board={cols:12,rows:12,blocked:new Set<string>()};
const field=(h:Combatant,t=target)=>({...board,combatants:[h,t]});
const phase=(h:Combatant,t=target,at:"start"|"end"="end")=>
  planPhaseTriggers(at,t.cid,[h,t],12,12,board.blocked,{aura:true,zone:false,provoke:false,oppDetect:false,oppResolve:false})!;
function rewind(before:Combatant,after:Combatant) {
  const unit:UndoUnit={id:1,round:1,label:"灵气",before:{}};
  snapshotBefore(unit,[before],before.cid);
  const restored=restoreCombatants([after],new Map(Object.entries(unit.before)),new Map())[0];
  expect(restored).toEqual(before);
  return restored;
}

describe("MM1～3 重伤灵气原文",()=>{
  it("正式回合开始：来源重伤提高伤害，目标跨线触发另一来源，关闭灵气或撤回不残留",()=>{
    const h=monster(1);
    const spider={...monster(20),cid:"另源",pos:{x:3,y:3}};
    const run=(aura:boolean)=>{
      const auto=defaultAuto();
      auto.trigger.aura=aura;
      auto.turn.manualOrder=false;
      const plan=planBoundary({turnOrder:[target.cid,h.cid,spider.cid],turnIndex:0,round:1,combatants:[target,h,spider],
        mapCols:12,mapRows:12,obstacles:board.blocked,zones:[],settings:{auto,manualMode:false}},"start");
      if (plan?.kind!=="ready") throw Error("未能创建回合队列");
      return applyBoundary(plan,1,()=>{throw Error("不应掷骰");});
    };
    const result=run(true);
    expect(result.combatants[0]).toMatchObject({hp:20,ongoingDamage:[{value:20,type:"poison",saveOn:"end"}]});
    expect(result.events.some(e=>e.kind==="log" && e.text.includes("因重伤改判为 20"))).toBe(true);
    const restored=rewind(target,result.combatants[0]);
    expect(restored.ongoingDamage).toBeUndefined();
    expect(run(false).combatants[0].hp).toBe(40);
  });
  it.each(samples)("%i %s %s 整句核验",(i,_book,_name,_title,raw)=>{
    const p=monster(i).attacks[0];
    expect(p).toMatchObject({kind:"aura",effectText:raw});
    const partial=[2,3,6,15,16].includes(i);
    expect(p.coverage,JSON.stringify(p.unparsed)).toBe(partial?"partial":"fully");
    if (partial) expect(p.unparsed?.join("")).toMatch(/需|缺/);
  });
  it.each([1,18])("%i 回合开始复核来源重伤，先改值再减免，撤回恢复临时生命",i=>{
    const h=monster(i,21),t={...target,tempHp:2,resistances:{fire:3}};
    const [hit]=phase(h,t,"start").hits;
    expect(hit.dmg).toBe(10);
    const result=resolvePhaseHit({...hit,owner:{...h,hp:20}},"turnStart",["敌"],0);
    expect(result.next).toMatchObject({hp:25,tempHp:0});
    expect(result.logs[0].text).toContain("持有者因重伤改判为 20");
    rewind(t,result.next);
    expect(phase({...h,hp:1,tier:"杂兵"},t,"start").hits[0].dmg).toBe(10);
  });
  it.each([[4,10,"lightning"],[8,5,"lightning"],[19,5,"fire"]] as const)("%i 只在来源重伤且敌人回合结束时结算",(i,n,type)=>{
    const h=monster(i);
    expect(phase({...h,hp:21}).hits).toEqual([]);
    expect(phase(h,ally).hits).toEqual([]);
    expect(phase(h,target,"start").hits).toEqual([]);
    const [hit]=phase(h).hits;
    expect(hit).toMatchObject({dmg:n,type});
    const result=resolvePhaseHit(hit,"turnEnd",["敌"],0);
    expect(result.next.hp).toBe(40-n);
    rewind(target,result.next);
    expect(resolvePhaseHit({...hit,owner:{...h,hp:21}},"turnEnd",["敌"],0).skipped).toBe(true);
  });
  it.each([[5,10],[9,5]])("%i 目标重伤时替换持续伤害，再次治疗还原",(i,n)=>{
    const h=monster(i);
    expect(phase({...h,hp:21}).hits).toEqual([]);
    const [hit]=phase(h).hits;
    expect(hit).toMatchObject({kind:"auraOngoing",value:n,saveOn:"end",type:"poison"});
    const t={...target,hp:20};
    const result=resolvePhaseHit({...hit,target:t},"turnEnd",["敌"],0);
    expect(result.next).toMatchObject({hp:20,ongoingDamage:[{value:n*2,type:"poison",saveOn:"end"}]});
    expect(result.logs[0].text).toContain("目标因重伤改判为 "+n*2);
    rewind(t,result.next);
    expect(resolvePhaseHit({...phase(h,t).hits[0],target},"turnEnd",["敌"],0).next.ongoingDamage?.[0].value).toBe(n);
  });
  it.each([[7,5],[12,10],[14,10]])("%i 入格与回合时点独立，阵营正确",(i,n)=>{
    const entry=(h:Combatant,t=target)=>planAuraEntry(t,{x:10,y:2},t.pos!,field(h,t),t.cid);
    const h=monster(i);
    expect(entry(h,ally)).toHaveLength(i===12?1:0);
    expect(entry({...h,hp:21})).toHaveLength(i===14?1:0);
    const [{hit,text}]=entry(h);
    if (i!==14) expect(text).toContain("因重伤改判为 "+n);
    const next=applyAuraHit(target,hit);
    expect(next.hp).toBe(40-n);
    rewind(target,next);
    expect(phase(h,target,i===14?"end":"start").hits).toMatchObject([{dmg:n}]);
  });
  it("任意生物、恶魔、重伤盟友和多个关键词分开筛选，复合句互不借用条件",()=>{
    const start=(i:number,t:Combatant,hp=20)=>phase(monster(i,hp),t,"start");
    expect(start(10,ally).hits).toMatchObject([{dmg:10}]);
    expect(start(10,ally,21).hits).toEqual([]);
    const demon={...target,creatureKeywords:["恶魔"]};
    expect(start(13,demon,21).hits).toMatchObject([{dmg:5}]);
    expect(start(13,demon).hits).toMatchObject([{dmg:5},{heal:5}]);
    expect(start(13,ally).unknown).toHaveLength(1);
    expect(start(14,ally,21).hits).toMatchObject([{heal:10}]);
    expect(start(14,{...ally,hp:21}).hits).toEqual([]);
    for (const species of ["恶魔","卓尔","蜘蛛"]) {
      const t={...ally,species};
      const [hit]=start(21,t).hits;
      const result=resolvePhaseHit(hit,"turnStart",["敌"],0);
      expect(result.next.hp).toBe(30);
      rewind(t,result.next);
      expect(start(21,{...t,hp:21}).hits).toEqual([]);
      expect(start(21,{...t,team:"蓝"}).hits).toEqual([]);
    }
    expect(start(21,{...ally,creatureKeywords:["人类"]}).hits).toEqual([]);
  });
  it.each([11,17])("%i 逐对手检定，持有者、盟友和敌人分别计算",i=>{
    const h=monster(i,40);
    const [self,friend]=auraCheckView([h,ally],12,12,board.blocked);
    const hurt={...target,hp:20};
    const bonus=(c:Combatant,opponent= hurt)=>{
      const stats=effectiveStatsOf(c,0,{opponent});
      return [stats.attack.delta,stats.damage.delta];
    };
    expect(bonus(friend)).toEqual([2,i===11?5:0]);
    expect(bonus(self)).toEqual(i===11?[2,5]:[0,0]);
    expect(bonus(friend,rewind(target,hurt))).toEqual([0,0]);
    expect(bonus(friend,{...hurt,tier:"杂兵"})).toEqual([0,0]);
    expect(auraAttackReasons(friend,hurt,[h,friend,hurt])[0]).toContain("重伤改判为攻击骰+2");
    expect(auraAttackReasons(friend,hurt,[{...h,rosterHidden:true},friend,hurt])).toEqual([]);
    expect(ally.effects).toBeUndefined();
  });
  it("攻击事件按来源生命替换，不能改在进入或回合时扣血",()=>{
    for (const hp of [20,21]) {
      const h=monster(3,hp);
      const {next}=resolveAuraEvent("attack",target,field(h));
      expect(next.hp).toBe(hp===20?20:30);
      rewind(target,next);
      expect(phase(h).hits).toEqual([]);
      expect(resolveAuraEvent("attack",target,field(h),target,undefined,true).next).toBe(target);
    }
  });
  it("跨线仅触发一次，首次重伤不重复，来源开关和墙体仍生效",()=>{
    const t={...target,hp:20};
    const cross=(h:Combatant,blocked=board.blocked)=>{
      const units=new Map([h,t].map(c=>[c.cid,c]));
      const notes=damageResponseEvents(target,t,1,20).flatMap(e=>applyResponses(e,units,undefined,false,{...board,blocked}));
      return {next:units.get(t.cid)!,notes};
    };
    const h=monster(20);
    const {next,notes}=cross(h);
    expect(notes).toHaveLength(1);
    expect(next.ongoingDamage).toEqual([{type:"poison",value:20,saveOn:"end"}]);
    rewind(target,next);
    expect(cross({...h,hp:21}).notes).toEqual([]);
    expect(cross({...h,pos:{x:1,y:2}},new Set(["2,2"])).notes).toEqual([]);
    expect(phase(h,t).hits).toEqual([]);
  });
  it("可见、守护关系和死亡豁免缺口不自动施加",()=>{
    expect(monster(2).attacks[0].multiRefs).toBeUndefined();
    expect(phase(monster(2)).unknown[0].reason).toContain("看见");
    expect(phase(monster(2,21)).unknown).toEqual([]);
    const review=(h:Combatant)=>auraTurnStartTick(h,[h,target],12,12);
    const h=monster(6,21);
    expect(review(h)).toMatchObject([{eff:null}]);
    expect(review({...h,hp:20})).toEqual([]);
    expect(review(rewind(h,{...h,hp:20}))).toHaveLength(1);
    for (const i of [15,16]) expect(review(monster(i))).toMatchObject([{eff:null}]);
  });
  it("纯数据改写为非重伤时治疗敌人，来源重伤关闭，未知来源与异型替代不放行",()=>{
    const raw="在该龙非重伤期间，任何在该灵气内结束回合的敌人恢复7点生命值。";
    const h=monster(4,21,raw),t={...target,hp:12};
    const result=resolvePhaseHit(phase(h,t).hits[0],"turnEnd",["敌"],0);
    expect(result.next.hp).toBe(19);
    rewind(t,result.next);
    expect(phase({...h,hp:20},t).hits).toEqual([]);
    expect(phase(monster(4,21,raw.replace("该龙","该敌人")),t).hits).toEqual([]);
    expect(phase(monster(1,20,samples[0][4].replace("20火焰","20毒素")),t,"start").hits).toEqual([]);
  });
});
