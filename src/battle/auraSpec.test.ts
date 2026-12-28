import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseCreature, type Entry } from "../monsterParse";
import type { AttackOption, Combatant, UndoUnit } from "../types";
import { initialSelection, playerData } from "./playerRoster";
import { syncBloodied, dealDamage, heal, defModOf, effectModifier, effectiveMoveLimit } from "../engine";
import { attackAdjustmentsOf, attackModOf } from "./conditionRules";
import { applyEffectToCombatant, resolveCombatantHitDamagesWithFlow } from "./resolve";
import { readAura } from "./auraSpec";
import { auraCheckView, auraEnterDetect, auraTurnStartTick, phaseTriggerCheck, withoutExpiredAuras } from "./auraRunner";
import { snapshotBefore, restoreCombatants } from "./combatantUndo";
import { tickNotes } from "./ManualAttack";

// 分册 MM/042、115、195，MM2/571，MM3/670、674、778、785、934。只解析来源、完整标题与正文均匹配的卡。
const entries: Entry[] = JSON.parse(readFileSync("public/data/creature.json","utf8"));
function card(source: "MM"|"MM2"|"MM3", id: string, raw: string) {
  // 分册有跨 div 断行的句子，仍须完整匹配拼回的原文。
  const entry = entries.find(e=>e.source===source && e.id===id &&
    e.sourceText.replace(/<\/div>\s*<div class="description">/g,"").includes(raw));
  if (!entry) throw Error("分册原文不匹配 "+id);
  const parsed = parseCreature(entry)!;
  const power = parsed.attacks.find(p=>p.kind==="aura" && p.effectText===raw);
  if (!power) throw Error("没有保留灵气原文 "+id);
  return {name:entry.name,power,entry};
}
const pit = card("MM","深狱炼魔 Pit Fiend","任何进入或在该灵气内开始回合的敌人将受到 15 点火焰伤害。");
const ghoul = card("MM","深渊食尸鬼 Abyssal Ghoul","敌人在该灵气内时所有防御受到-2减值。");
const sky = card("MM","蝎尾狮天空猎手 Manticore Sky Hunter","该灵气内的盟友 AC 和反射获得+2加值。");
const ooze = card("MM2","灰泥怪 Gray Ooze","所有在该灵气内的生物的攻击骰受到-2减值。");
const cloaker = card("MM3","蛰伏伪怪伏击者 Cloaker Ambusher","该灵气内没有耳聋的敌人的攻击骰受到-2减值。");
const gnoll = card("MM3","豺狼人战牙 Gnoll War Fang","在该灵气内的盟友的 AC 获得+2加值。");
const guard = card("MM3","蛇人毒咒守卫 Yuan-ti Malison Guard","在该灵气内的盟友的 AC 获得+2威能加值。");
const king = card("MM3","镰虾王 Craud King","该灵气内的盟友的攻击骰对重伤的生物获得+2加值。");
const hag = card("MM3","契约鬼婆 Pact Hag","任何在该灵气内近战攻击失手的盟友可以受到 5 点伤害来让该攻击骰获得+2威能加值。");

function token(cid:string,x:number,team:string,attacks:AttackOption[]=[]): Combatant {
  return {kind:"monster",cid,name:cid,team,attacks,conditions:[],size:1,pos:{x,y:2},
    hp:40,maxHp:40,bloodied:20,tempHp:0,surgeValue:10,ac:16,fort:15,ref:14,will:13,init:2,initResult:2,speed:6};
}
const enemy = token("甲",3,"blue");
const ally = token("乙",1,"red");
const owner = (...powers: AttackOption[])=>token("来源",2,"red",powers);
const start = (h:Combatant)=>auraTurnStartTick(h,[h,enemy,ally],12,12);
function enter(h:Combatant,t=enemy,from=10,to=3) {
  return auraEnterDetect(t,{x:from,y:2},{x:to,y:2},[h,t],12,12);
}

describe("分册原文 → 触发与检定",()=>{
  it("MM2 无重伤行的 1 HP 杂兵保留数值，清除旧状态，玩家花名册从健康直接到死亡",()=>{
    const entry = entries.find(e=>e.source==="MM2" && e.id==="晶片风暴旋涡龙卷风 Shardstorm Vortex Whirlwind")!;
    expect(entry.sourceText).toContain("生命值'' 1；失手攻击不对杂兵造成伤害");
    const c:Combatant = {...enemy,...parseCreature(entry)!,conditions:["bloodied"]};
    expect(c).toMatchObject({tier:"杂兵",hp:1,maxHp:1,bloodied:1});
    const row = ()=>playerData([c],[],0,1,initialSelection([c])).rows[0];
    syncBloodied(c);
    expect(c.conditions).not.toContain("bloodied");
    expect(row()).toMatchObject({hurt:false,dead:false,values:{health:"—"}});
    dealDamage(c,1,{noMod:true});
    expect(row()).toMatchObject({dead:true,values:{health:"死亡 -1"}});
  });
  it("杂兵不触发重伤限定灵气，持有者只造成基础伤害，目标不接受重伤治疗",()=>{
    const p:AttackOption = {...ghoul.power,effectText:"旧档阶段效果",effectSpecs:[
      {kind:"auraDamage",trigger:"start",value:2,bloodiedValue:5,raw:"重伤时伤害提高"},
      {kind:"auraOngoing",trigger:"start",value:3,bloodiedOnly:true,raw:"重伤时持续伤害"},
      {kind:"auraHeal",trigger:"start",value:4,targetBloodied:true,raw:"恢复重伤目标生命"},
    ]};
    const one = {hp:1,maxHp:1,bloodied:1};
    const h = {...owner(p),...one};
    const t = {...enemy,...one};
    const hits = (a:Combatant,b:Combatant)=>phaseTriggerCheck("turnStart",b,[a,b],12,12);
    expect(hits({...h,tier:"杂兵"},{...t,tier:"杂兵"})).toMatchObject([
      {kind:"auraDamage",dmg:2,bloodied:false},
    ]);
    expect(hits(h,t)).toMatchObject([
      {kind:"auraDamage",dmg:5,bloodied:true},{kind:"auraOngoing",value:3},{kind:"auraHeal",heal:4},
    ]);
  });
  it("进入伤害只给敌人，保留既有目标开始时点，持有者开始不重复扣血",()=>{
    const h = owner(pit.power);
    expect(start(h)).toEqual([]);
    expect(enter(h,ally)).toEqual([]);
    const t = {...enemy,tempHp:4,resistances:{fire:3}};
    const hits = enter(h,t);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({raw:pit.power.effectText,eff:{cid:t.cid,damage:15,damageType:"fire"}});
    expect(applyEffectToCombatant(t,hits[0].eff!)).toMatchObject({hp:32,tempHp:0});
    expect(t).toMatchObject({hp:40,tempHp:4});
    expect(phaseTriggerCheck("turnStart",t,[h,t],12,12)).toMatchObject([{kind:"auraDamage",dmg:15}]);
  });
  it.each([
    [ghoul,"甲",{defMods:{ac:-2,fort:-2,ref:-2,will:-2}}],
    [sky,"乙",{defMods:{ac:2,ref:2}}],
    [gnoll,"乙",{defMods:{ac:2}}],
    [guard,"乙",{defMods:{ac:2},bonusType:"power"}],
    [cloaker,"甲",{atkMods:-2}],
  ] as const)("%s 阵营与检定种类",({power},id,effect)=>{
    expect(start(owner(power))).toMatchObject([{target:{cid:id},passive:true,eff:{effects:[effect]}}]);
  });
  it("任意生物和排除耳聋分别求值，离开、墙后、来源倒地死亡不残留",()=>{
    const h = owner(ooze.power);
    expect(start(h).map(x=>x.target.cid)).toEqual(["甲","乙"]);
    const c = owner(cloaker.power);
    expect(enter(c,{...enemy,conditions:["deafened"]})).toEqual([]);
    const view = (holder:Combatant,target:Combatant,walls=new Set<string>())=>
      attackModOf(auraCheckView([holder,target],12,12,walls)[1]);
    expect(view(c,enemy)).toBe(-2);
    expect(view({...c,hp:0},enemy)).toBe(0);
    expect(view(c,{...enemy,pos:{x:5,y:2}})).toBe(0);
    expect(view(c,{...enemy,pos:{x:4,y:2}},new Set(["3,1","3,2","3,3"]))).toBe(0);
    expect(enemy.effects).toBeUndefined();
  });
  it("对手重伤只修正对该目标的攻击，未选对手时不预加",()=>{
    expect(king.power.coverage).toBe("fully");
    expect(readAura(king.power,king.name)).toMatchObject({mode:"auto",effect:{opponentBloodied:true,value:2}});
    expect(start(owner(king.power))).toMatchObject([{target:{cid:"乙"},eff:{effects:[{statCheck:{value:2}}]}}]);
    expect(attackModOf(auraCheckView([owner(king.power),ally],12,12,new Set())[1])).toBe(0);
  });
  it.each([hag])("$name 可选支付整句交给 DM",({name,power})=>{
    expect(power.coverage).toBe("manual");
    expect(readAura(power,name).mode).toBe("manual");
    expect(power).not.toHaveProperty("effectSpecs");
    expect(start(owner(power)).map(x=>x.eff)).toEqual([null,null]);
  });
  it.each([ghoul,sky,ooze])("$name 去除效果、目标和覆盖标注，重载仍按原文得到相同修正",({power})=>{
    function checks(p:AttackOption) {
      const h = owner(p);
      return auraCheckView([h,enemy,ally],12,12,new Set()).slice(1).map(c=>[
        attackModOf(c),defModOf(c,"ac"),defModOf(c,"ref"),defModOf(c,"fort"),defModOf(c,"will")]);
    }
    const marked = {...power,effectSpecs:[{kind:"buff" as const,raw:power.effectText,label:"手工标注",atkMods:99}]};
    const stripped = {...marked,target:"",effectSpecs:undefined,coverage:undefined,unparsed:undefined};
    expect(checks(JSON.parse(JSON.stringify(stripped)))).toEqual(checks(marked));
    expect(checks(stripped).flat().some(n=>Math.abs(n)===2)).toBe(true);
  });
});

// 新增卡已由 aura-coverage.mjs 与分册对齐。按整卡哈希预留，冻结句式后再核对原文。
const howler = card("MM3","嚎兽恐怖化身 Howler Terror Incarnate","任何在该灵气内开始和结束回合的敌人受到 10 点心灵伤害。");
// 固定旧档载荷，不能借新解析器生成兼容性样本。
const oldHowlerSpecs: NonNullable<AttackOption["effectSpecs"]> = (["start","end"] as const).map(trigger=>({
  kind:"auraDamage",trigger,faction:"enemy",value:10,type:"psychic",raw:howler.power.effectText!,
}));
const phase = (h:Combatant,t:Combatant,at:"turnStart"|"turnEnd")=>phaseTriggerCheck(at,t,[h,t],12,12);
function step(before:Combatant[], cid:string) {
  const unit:UndoUnit = {id:1, round:1, label:"灵气", before:{}};
  snapshotBefore(unit,before,cid);
  return (after:Combatant[])=>restoreCombatants(after,new Map(Object.entries(unit.before)),new Map());
}

describe("预留原文：进出、开始与结束、重载及一步撤回",()=>{
  it("嚎兽双时点各一次，旧档标注缺失或重复不影响实际伤害，离开或来源死亡即停",()=>{
    const h = owner(howler.power);
    const t = {...enemy,tempHp:3,resistances:{psychic:2}};
    expect(enter(h,t)).toEqual([]);
    expect(start(h)).toEqual([]);
    expect(howler.power).not.toHaveProperty("effectSpecs");
    const undo = step([h,t],t.cid);
    const hit = phase(h,t,"turnStart");
    expect(hit).toMatchObject([{dmg:10,type:"psychic"}]);
    const damaged = {...t};
    dealDamage(damaged,hit[0].dmg!,{type:hit[0].type});
    expect(damaged).toMatchObject({hp:35,tempHp:0});
    expect(undo([h,damaged])).toEqual([h,t]);
    const specs = oldHowlerSpecs;
    for (const effectSpecs of [undefined, [...specs,...specs]]) {
      const loaded = owner(JSON.parse(JSON.stringify({...howler.power,effectSpecs})));
      for (const at of ["turnStart","turnEnd"] as const) {
        expect(phase(loaded,damaged,at)).toMatchObject([{dmg:10,type:"psychic"}]);
        expect(phase(loaded,ally,at)).toEqual([]);
        expect(phase({...loaded,hp:0},damaged,at)).toEqual([]);
        const away = {...damaged,pos:{x:10,y:2}};
        expect(phase(loaded,away,at)).toEqual([]);
        const back = step([loaded,damaged],damaged.cid)([loaded,away]);
        expect(phase(back[0],back[1],at)).toHaveLength(1);
      }
    }
  });
  it("深狱炼魔进入扣血与落点同一步撤回，灰泥怪常驻修正出圈消失",()=>{
    const h = owner(pit.power,ooze.power);
    const outside = {...enemy,pos:{x:10,y:2}};
    const undo = step([h,outside],enemy.cid);
    const hits = enter(h);
    expect(hits).toMatchObject([{eff:{damage:15}},{passive:true}]);
    const inside = applyEffectToCombatant(enemy,hits[0].eff!);
    expect(inside.hp).toBe(25);
    expect(start(h).filter(x=>x.target.cid===enemy.cid)).toMatchObject([{passive:true,eff:{effects:[{atkMods:-2}]}}]);
    const atk = (cs:Combatant[])=>attackModOf(auraCheckView(cs,12,12,new Set())[1]);
    expect(atk([h,inside])).toBe(-2);
    const restored = undo([h,inside]);
    expect(restored).toEqual([h,outside]);
    expect(atk(restored)).toBe(0);
    expect(phase(h,restored[1],"turnStart")).toEqual([]);
  });
  it.each([
    card("MM","疯狂缚灵 Mad Wraith","任何在该灵气内结束回合的敌人受到 5 点心灵伤害，且该缚灵滑移它最多两格。"),
    card("MM2","火焰魔晶 Flame Shard","所有在该灵气内结束回合的敌人受到 5 点火焰伤害且在其当前回合中对持续火焰伤害的豁免受到-2 减值。"),
  ])("$name 未支持分句整项交 DM，旧档局部标注不扣血",({power})=>{
    expect(power.coverage).toBe("manual");
    const h = owner({...power,effectSpecs:[{kind:"auraDamage",value:5,raw:power.effectText!,trigger:"end"}]});
    expect(start(h).map(hit=>hit.eff)).toEqual([null,null]);
    expect(phase(h,enemy,"turnEnd")).toEqual([]);
    expect(phase(h,enemy,"turnStart")).toEqual([]);
  });
});

describe("新增的单时点原文",()=>{
  it.each([
    [card("MM","炽焰骷髅 Blazing Skeleton","任何在该灵气内结束回合的生物受到 5 点火焰伤害。"),"turnEnd",5,"fire",true],
    [card("MM3","凯沃斯之先驱 Herald of Kyuss","任何在该灵气内开始回合的敌人受到 10 点黯蚀伤害。"),"turnStart",10,"necrotic",false],
    [card("MM3","蛇人毒咒祝福者 Yuan-ti Malison Blessed","任何在该灵气内开始回合的敌人受到 15 点毒素伤害。"),"turnStart",15,"poison",false],
    [card("MM3","火山崽龙 Volcanic Dragon Wyrmling","任何在该灵气内结束回合的敌人受到 3 点毒素伤害。"),"turnEnd",3,"poison",false],
    [card("MM3","幼年火山龙 Young Volcanic Dragon","任何在该灵气内结束回合的敌人受到 5 点毒素伤害。"),"turnEnd",5,"poison",false],
    [card("MM3","成年火山龙 Adult Volcanic Dragon","任何在该灵气内结束回合的敌人受到 5 点毒素伤害。"),"turnEnd",5,"poison",false],
    [card("MM3","老年火山龙 Elder Volcanic Dragon","任何在该灵气内结束回合的敌人受到 10 点毒素伤害。"),"turnEnd",10,"poison",false],
    [card("MM3","远古火山龙 Ancient Volcanic Dragon","任何在该灵气内结束回合的敌人受到 15 点毒素伤害。"),"turnEnd",15,"poison",false],
  ] as const)("%s 只在目标指定时点触发",({power},at,dmg,type,any)=>{
    const h = owner(power);
    expect(power.coverage).toBe("fully");
    expect(start(h)).toEqual([]);
    expect(enter(h)).toEqual([]);
    expect(phase(h,enemy,at)).toMatchObject([{kind:"auraDamage",dmg,type}]);
    expect(phase(h,enemy,at==="turnEnd"?"turnStart":"turnEnd")).toEqual([]);
    expect(phase(h,ally,at)).toHaveLength(any?1:0);
  });
});

// 按分册哈希留出的状态原文，保持真实持有者名，cid 与名称分开。
function holderOf({name,power}:ReturnType<typeof card>) {
  expect(power.coverage).toBe("fully");
  return {...owner(power),name};
}
const view = (h:Combatant,t:Combatant)=>auraCheckView([h,t],12,12,new Set())[1];

describe("重伤半径 · 白名单原文的改写测试，不作为原卡回流证据",()=>{
  const far = token("外圈",7,"blue");
  const edge = token("边界",4,"blue");
  function edited(range:string,body:string) {
    const stats=parseCreature({...ghoul.entry,sourceText:
      '<div>生命值 40；重伤 13</div><div class="bold bg-power">测试 ✦ '+range+
      '</div><div class="description">'+body+'</div>'})!;
    return {...owner(...stats.attacks),name:stats.name,bloodied:stats.bloodied};
  }
  it("按卡面阈值缩放，撤回、治疗、杂兵和重载均不沿用旧投影",()=>{
    const h=edited("灵气 5（重伤时为灵气 2）",ghoul.power.effectText);
    expect(h.attacks[0]).toMatchObject({range:"灵气 5",bloodiedAuraRadius:2,coverage:"fully"});
    const ac=(source:Combatant,t=far)=>defModOf(view(source,t),"ac");
    expect(ac(h)).toBe(-2);
    dealDamage(h,26);
    expect(ac(h)).toBe(-2);
    const undo=step([h,far],h.cid);
    const previous=view(h,far);
    dealDamage(h,1);
    expect(ac(h,previous)).toBe(0);
    expect(ac(h,edge)).toBe(-2);
    expect(ac(undo([h,far])[0])).toBe(-2);
    expect(ac({...h,tier:"杂兵"})).toBe(-2);
    expect(ac(JSON.parse(JSON.stringify(h)))).toBe(0);
    heal(h,1);
    expect(ac(h)).toBe(-2);
  });
  it("正文独立句控制进入与回合开始，已施加的限时状态继续计时",()=>{
    const body="当该"+ghoul.name+"重伤时，该灵气缩小至 2 格。"+
      "任何进入或在该灵气内开始回合的敌人迟缓直到其下回合结束。";
    const h=edited("灵气 6",body);
    expect(h.attacks[0]).toMatchObject({bloodiedAuraRadius:2,effectText:body,coverage:"fully"});
    const [hit]=phase(h,far,"turnStart");
    const slowed=applyEffectToCombatant(far,hit.auraEffect!);
    expect(enter(h,far,10,7)).toHaveLength(1);
    h.hp=13; // 回合开始读当前生命，即使旧档缺少重伤标签。
    expect(phase(h,far,"turnStart")).toEqual([]);
    expect(phase(h,edge,"turnStart")).toHaveLength(1);
    expect(enter(h,far,10,7)).toEqual([]);
    expect(enter(h,edge,5,4)).toHaveLength(1);
    const stillSlowed=tickNotes(view(h,slowed),far.cid,"end");
    expect(stillSlowed.conditions).toContain("slowed");
    expect(tickNotes(stillSlowed,far.cid,"end").conditions).not.toContain("slowed");
    heal(h,1);
    expect(phase(h,far,"turnStart")).toHaveLength(1);
  });
  it("换为盟友伤害骰修正，独立距离筛选也使用当前半径",()=>{
    const h=edited("灵气 4","该灵气内的所有盟友的伤害骰获得+2加值。重伤时灵气范围减为1格。");
    const t=token("盟友",6,"red");
    expect(h.attacks[0]).toMatchObject({coverage:"fully",statRule:{aura:true},bloodiedAuraRadius:1});
    const undo=step([h,t],h.cid);
    const damage=(source:Combatant)=>effectModifier(view(source,t),"damage");
    expect(damage(h)).toBe(2);
    dealDamage(h,27);
    expect(damage(h)).toBe(0);
    expect(damage(undo([h,t])[0])).toBe(2);
  });
  it.each(["在其再下一个回合开始时，该成年地震龙进行下述攻击。震地灵气恢复为原来的状态和大小（灵气 1）",
    "目标重伤时灵气缩小至2格","重伤时灵气缩小至6格","重伤时灵气减为2格。重伤时灵气减为3格"])("不推断半径：%s",raw=>{
    const p=edited("灵气 5",ghoul.power.effectText+raw+"。").attacks[0];
    expect(p.bloodiedAuraRadius).toBeUndefined();
    expect(p.coverage).not.toBe("fully");
  });
});

const away = (t:Combatant)=>({...t,pos:{x:10,y:2}});
const adjust = (attacker:Combatant,target:Combatant)=>
  attackAdjustmentsOf({attacker,targets:[target],rangeType:"melee"}).total;

describe("预留状态灵气 · 按原文进入正式结算函数",()=>{
  it("苔藓人守卫：目标开始挂迟缓，出圈仍持续，跳过本次结束，撤回及死亡清理独立",()=>{
    const h = holderOf(card("MM3","苔藓人守卫 Mossling Guardian","任何在该灵气内开始回合的敌人迟缓直到其下回合结束。"));
    expect(start(h)).toEqual([]);
    expect(enter(h)).toEqual([]);
    expect(phase(h,ally,"turnStart")).toEqual([]);
    const [hit] = phase(h,enemy,"turnStart");
    const undo = step([h,enemy],enemy.cid);
    const t = applyEffectToCombatant(enemy,hit.auraEffect!);
    expect(t.conditions).toEqual(["slowed"]);
    expect(t.effects).toMatchObject([{aura:{ownerCid:h.cid,powerKey:h.attacks[0].key},manualTimer:{owner:t.cid,at:"end",skip:true}}]);
    expect(undo([h,t])).toEqual([h,enemy]);
    const out = view(h,away(t));
    expect(effectiveMoveLimit(out)).toBe(2);
    const first = tickNotes(JSON.parse(JSON.stringify(out)),t.cid,"end");
    expect(effectiveMoveLimit(first)).toBe(2);
    expect(tickNotes(first,h.cid,"end")).toEqual(first);
    expect(tickNotes(first,t.cid,"end")).toMatchObject({conditions:[],effects:[]});
    const undoDeath = step([h,t],h.cid);
    const dead = withoutExpiredAuras([{...h,hp:0},t]);
    expect(dead[1]).toMatchObject({conditions:[],effects:[]});
    expect(undoDeath(dead)).toEqual([h,t]);
    expect(withoutExpiredAuras([t])[0].conditions).toEqual([]);
  });
  it("深狱炼魔：持有者开始才标记，攻击标记者不减，过下一次持有者结束才解除",()=>{
    const h = holderOf(card("MM","深狱炼魔 Pit Fiend","任何在该深狱炼魔回合开始时位于该灵气内的敌人被该深狱炼魔标记直到该深狱炼魔下回合结束。"));
    expect(phase(h,enemy,"turnStart")).toEqual([]);
    expect(start(h)).toHaveLength(1);
    const t = applyEffectToCombatant(enemy,start(h)[0].eff!);
    expect(t.condUntil?.marked?.markerId).toBe(h.cid);
    expect(adjust(t,h)).toBe(0);
    expect(adjust(t,ally)).toBe(-2);
    const first = tickNotes(t,h.cid,"end");
    expect(first.conditions).toContain("marked");
    const last = tickNotes(first,h.cid,"end");
    expect(last.conditions).toEqual([]);
    expect(last.condUntil?.marked).toBeUndefined();
  });
  it("凋零魔：圈内虚弱参与伤害，来源移动、死亡、目标离开及撤回都重算",()=>{
    const h = holderOf(card("MM2","凋零魔 Withering Devil","在该灵气内的敌人虚弱。"));
    const t = view(h,enemy);
    expect(t.conditions).toEqual(["weakened"]);
    expect(view(h,ally).conditions).toEqual([]);
    const attack = {cid:h.cid,name:h.name,hit:true,crit:false,fumble:false,roll:15,attackBonus:4,
      modTotal:0,total:19,damageTotal:10,defense:16,defenseLabel:"AC"};
    const damage = (c:Combatant)=>resolveCombatantHitDamagesWithFlow([attack],()=>h,()=>null,enemy,
      {weakened:c.conditions.includes("weakened")}).outcomes[0].c.hp;
    expect(damage(t)).toBe(35);
    expect(damage(view(away(h),t))).toBe(30);
    expect(view({...h,hp:0},t).conditions).toEqual([]);
    const undo = step([h,enemy],enemy.cid);
    expect(view(h,away(t)).conditions).toEqual([]);
    expect(view(h,undo([h,away(enemy)])[1])).toEqual(t);
    expect(enemy.conditions).toEqual([]);
  });
  it("四臂金刚掠夺者：范围战斗优势复用 +2，不创造状态键",()=>{
    const h = holderOf(card("MM3","四臂金刚掠夺者 Girallon Marauder","在该灵气内的敌人提供战斗优势。"));
    const t = view(h,enemy);
    expect(t.conditions).toEqual([]);
    expect(adjust(h,t)).toBe(2);
    expect(adjust(h,view(h,away(t)))).toBe(0);
  });
  it("蝇群魔：同一时点伤害和状态各一次，一步撤回两项",()=>{
    const h = holderOf(card("MM3","蝇群魔 Swarm Devil","任何在该灵气内开始回合的敌人受到 10 点强酸伤害并迟缓直到其下回合结束。"));
    const hits = phase(h,enemy,"turnStart");
    expect(hits).toMatchObject([{kind:"auraDamage",type:"acid",dmg:10},{kind:"auraCondition",condition:"slowed"}]);
    const undo = step([h,enemy],enemy.cid);
    const t = applyEffectToCombatant(enemy,hits[1].auraEffect!);
    dealDamage(t,hits[0].dmg!,{type:hits[0].type});
    expect(t).toMatchObject({hp:30,conditions:["slowed"]});
    expect(undo([h,t])).toEqual([h,enemy]);
  });
});

describe("限定目标 · 冻结实现后按分册核源的灵气与目标卡",()=>{
  // MM2/365、457、500、556，使用真实分类和等级，位置与阵营由场景指定。
  function target(id:string, type:string, team=enemy.team):Combatant {
    const entry = entries.find(e=>e.source==="MM2" && e.id===id && e.sourceText.includes(type+"</span>"));
    if (!entry) throw Error("分册分类不匹配 "+id);
    return {...enemy,...parseCreature(entry)!,team,cid:id};
  }
  const living = target("深渊掠夺者 Abyssal Marauder","类人生物，人类");
  const undead = target("弥留者骑士 Lingerer Knight","类人生物（不死生物）");
  const construct = target("黏土魔像 Clay Golem","活化生物（构装体）");
  const plant = target("霉菌人腐败牧师 Myconid Rotpriest","类人生物（植物）",ally.team);
  it.each([
    card("MM","新生食腐怪 Neo-Otyugh","活体敌人在该灵气内时攻击骰受到-2减值。"),
    card("MM","战蜥人穿刺者 Troglodyte Impaler","活体敌人在该灵气内攻击骰受到-2减值。"),
    card("MM","战蜥人叫嚣者 Troglodyte Grunt","活体敌人在该灵气内攻击骰受到-2减值。"),
  ])("$name 只影响活体敌人，出圈撤销，撤回落点后恢复一次",source=>{
    const h = holderOf(source);
    expect(enter(h,living)).toMatchObject([{passive:true,eff:{effects:[{atkMods:-2}]}}]);
    for (const t of [undead,construct,plant]) {
      expect(enter(h,t)).toEqual([]);
      expect(attackModOf(view(h,t))).toBe(0);
    }
    const undo = step([h,living],living.cid);
    const out = away(living);
    expect(attackModOf(view(h,out))).toBe(0);
    const restored = undo([h,out]);
    expect(restored).toEqual([h,living]);
    expect(attackModOf(view(restored[0],restored[1]))).toBe(-2);
    for (const t of [enemy,{...enemy,category:"类人生物",origin:"自然界"},
      {...enemy,category:"活化生物",species:"火系"},{...enemy,species:"未识别种群"}]) {
      expect(enter(h,t)).toMatchObject([{eff:null}]);
      expect(attackModOf(view(h,t))).toBe(0);
    }
  });
  it("植物盟友获得四防加值，改变阵营或移出范围即失效",()=>{
    const h = holderOf(card("MM3","苔藓人蔓生者 Mossling Grower","在该灵气内的植物盟友的所有防御获得+2加值。"));
    const defs = (t:Combatant)=>(["ac","fort","ref","will"] as const).map(k=>defModOf(view(h,t),k));
    expect(defs(plant)).toEqual([2,2,2,2]);
    for (const t of [away(plant),{...plant,team:enemy.team},{...living,team:ally.team}])
      expect(defs(t)).toEqual([0,0,0,0]);
  });
  it("妖鬼只在活体目标回合开始挂迟缓，出圈后按持有者期限解除，撤回还原",()=>{
    const h = holderOf(card("MM3","妖鬼 Ghast","任何在该灵气内开始回合的活体生物迟缓直到该妖鬼下回合结束。"));
    const loaded = {...h,attacks:[{...h.attacks[0],effectSpecs:oldHowlerSpecs}]};
    for (const t of [undead,construct,away(living)]) expect(phase(loaded,t,"turnStart")).toEqual([]);
    expect(enter(h,living)).toEqual([]);
    expect(phase(h,living,"turnEnd")).toEqual([]);
    expect(phase(h,plant,"turnStart")).toHaveLength(1);
    const hits = phase(loaded,living,"turnStart");
    expect(hits).toMatchObject([{kind:"auraCondition",condition:"slowed",expiryOwner:true,expires:"end"}]);
    const undo = step([loaded,living],living.cid);
    const applied = applyEffectToCombatant(living,hits[0].auraEffect!);
    expect(view(loaded,away(applied)).conditions).toEqual(["slowed"]);
    expect(tickNotes(applied,loaded.cid,"end").conditions).toEqual([]);
    expect(undo([loaded,applied])).toEqual([loaded,living]);
    const manual:string[] = [];
    for (const t of [enemy,away(enemy)]) {
      expect(phaseTriggerCheck("turnStart",t,[h,t],12,12,undefined,(_,p)=>manual.push(p.name))).toEqual([]);
    }
    expect(manual).toEqual([h.attacks[0].name]);
  });
  it("只改正文验证等级上下限、类型和阵营组合，攻击骰威能加值仍交 DM",()=>{
    const knight = card("MM","死亡骑士 Death Knight","等级 17 或更低的不死生物盟友在该灵气内时攻击骰获得+2威能加值。");
    expect(readAura(knight.power,knight.name).mode).toBe("manual");
    const h = owner({...ooze.power,effectText:"等级 16 或更低的不死生物盟友在该灵气内时攻击骰获得+2加值。"});
    const friend = {...undead,team:ally.team};
    expect(friend.level).toBe(16);
    expect(attackModOf(view(h,friend))).toBe(2);
    expect(enter(h,{...friend,level:15})).toHaveLength(1);
    for (const t of [undead,{...friend,level:17},plant]) expect(enter(h,t)).toEqual([]);
    expect(enter(h,{...friend,level:undefined})).toMatchObject([{eff:null}]);
    const high = owner({...h.attacks[0],effectText:"任何进入或在该灵气内开始回合的等级15或更高的构造生物敌人受到4点伤害。"});
    expect(enter(high,construct)).toMatchObject([{eff:{damage:4}}]);
    expect(phase(high,{...construct,level:16},"turnStart")).toMatchObject([{dmg:4}]);
    for (const t of [{...construct,level:14},undead,{...construct,team:ally.team}]) {
      expect(enter(high,t)).toEqual([]);
      expect(phase(high,t,"turnStart")).toEqual([]);
    }
  });
  it.each([
    card("MM3","凯沃斯之子 Son of Kyuss","在该灵气内的活体生物对该凯斯之子的攻击骰受到-2减值。"),
    card("MM3","遗忘者恐惧骸 Forsaken Fearwrack","在该灵气内的敌人对抗恐惧攻击的所有防御受到-2减值。"),
  ])("$name 特定攻击限制不能简化为目标筛选",({power,name})=>{
    expect(readAura(power,name).mode).toBe("manual");
    expect(view(owner(power),living)).toEqual(living);
  });
});

describe("改写正文验证组合，不计入真实卡抽取账",()=>{
  const rewrite = (effectText:string,key="a"):AttackOption=>({...ooze.power,key,effectText});
  it("同名状态不同到期锚点，刷新先于旧到期也不误删，保留手动状态",()=>{
    const h = holderOf(card("MM","冰魔（奇鲁魔）[Ice Devil（Gelugon）]","任何在该灵气内开始回合的敌人迟缓直到该冰魔下回合开始。"));
    const other = {...holderOf(card("MM","蜘蛛集群 Spider Swarm","任何在该灵气内开始回合的敌人迟缓直到其下回合开始。")),cid:"另一来源"};
    const a = phase(h,enemy,"turnStart")[0].auraEffect!;
    const b = phase(other,enemy,"turnStart")[0].auraEffect!;
    const both = applyEffectToCombatant(applyEffectToCombatant(enemy,a),b);
    expect(both.effects).toHaveLength(2);
    const one = tickNotes(both,h.cid,"start");
    expect(one.conditions).toEqual(["slowed"]);
    expect(tickNotes(applyEffectToCombatant(one,b),one.cid,"start",[b])).toEqual(one);
    expect(tickNotes(one,one.cid,"start").conditions).toEqual([]);
    const manual = applyEffectToCombatant({...enemy,conditions:["slowed"]},a);
    expect(tickNotes(manual,h.cid,"start").conditions).toEqual(["slowed"]);
    const saved = withoutExpiredAuras([other,{...one,conditions:[]}])[1];
    expect(saved.conditions).toEqual(["slowed"]);
    expect(tickNotes(saved,saved.cid,"start").conditions).toEqual([]);
  });
  it("换阵营和效果：进入挂两种期限，持有者开始及目标开始分开解除",()=>{
    const h = owner(rewrite("进入该灵气的盟友陷入定身直到持有者下回合开始，并目盲直到其下回合开始。灵气内的敌人耳聋。"));
    const effects = enter(h,ally);
    expect(effects).toHaveLength(2);
    const undo = step([h,ally],ally.cid);
    const t = effects.reduce((c,hit)=>applyEffectToCombatant(c,hit.eff!),ally);
    expect(t.conditions).toEqual(["immobilized","blinded"]);
    expect(effectiveMoveLimit(t)).toBe(0);
    const last = tickNotes(t,h.cid,"start");
    expect(last.conditions).toEqual(["blinded"]);
    expect(tickNotes(last,t.cid,"start").conditions).toEqual([]);
    expect(view(h,enemy).conditions).toEqual(["deafened"]);
    expect(undo([h,t])).toEqual([h,ally]);
  });
  it.each(["在灵气内的敌人恐惧。","在灵气内的敌人被标记直到其下回合开始。",
    "在灵气内开始回合的敌人迟缓直到该盟友下回合结束。","灵气内的敌人提供战斗优势给寒系生物。",
    "灵气内的敌人目盲并耳聋。灵气内的敌人虚体。","在灵气内开始回合的敌人迟缓（豁免终止）。",
    "任何在该灵气内开始回合的敌人受到5点伤害且迟缓直到其下回合结束且不能瞬移。"])("%s 旧标注也不能只挂一半",raw=>{
    const p = {...rewrite(raw),effectSpecs:[{kind:"auraCondition" as const,condition:"slowed" as const,raw,trigger:"start" as const}]};
    expect(readAura(p,"来源").mode).toBe("manual");
    expect(phase(owner(p),enemy,"turnStart")).toEqual([]);
    expect(view(owner(p),enemy)).toEqual(enemy);
  });
  it("进入或目标结束、目标开始分别结算，不能猜测不明确的每回合或截取半句",()=>{
    const h = owner(rewrite("任何进入该灵气或在其内结束回合的敌人受到6点伤害。盟友在该灵气内开始其回合时，受到2点闪电伤害。"));
    expect(enter(h)).toMatchObject([{eff:{damage:6}}]);
    expect(phase(h,enemy,"turnEnd")).toMatchObject([{dmg:6}]);
    expect(phase(h,enemy,"turnStart")).toEqual([]);
    expect(phase(h,ally,"turnStart")).toMatchObject([{dmg:2,type:"lightning"}]);
    expect(start(h)).toEqual([]);
    for (const text of ["灵气内的敌人每回合受到5点伤害。","任何在该灵气内开始回合的敌人受到5点伤害。敌人不能快步。"]) {
      const p = {...rewrite(text),effectSpecs:oldHowlerSpecs};
      expect(readAura(p,h.name).mode).toBe("manual");
      expect(phase(owner(p),enemy,"turnStart")).toEqual([]);
    }
  });
  it("同一能力拆出不同阵营与时点，定时修正保留归属、到期、来源死亡与撤回",()=>{
    const h = owner(rewrite("灵气内的敌人在其每回合开始时受到4点寒冷伤害；进入灵气的盟友的攻击骰获得+3加值直到持有者回合结束。"));
    expect(phase(h,enemy,"turnStart")).toMatchObject([{dmg:4,type:"cold"}]);
    expect(phase(h,ally,"turnStart")).toEqual([]);
    expect(enter(h)).toEqual([]);
    const buffed = applyEffectToCombatant(ally,enter(h,ally)[0].eff!);
    expect(attackModOf(buffed)).toBe(3);
    expect(tickNotes(buffed,h.cid,"end").effects).toEqual([]);
    const undo = step([h,buffed],h.cid);
    const dead = withoutExpiredAuras([{...h,hp:0},buffed]);
    expect(attackModOf(dead[1])).toBe(0);
    expect(attackModOf(undo(dead)[1])).toBe(3);
  });
  it("同一持有者逐条判定，进入第二格不重触，大型足迹以首次相交为准",()=>{
    const h = owner(rewrite("敌人进入该灵气时，受到5点伤害。"),rewrite("进入灵气的生物受到3点寒冷伤害。","b"));
    const large = {...enemy,size:2};
    expect(enter(h,large,5,4).map(x=>x.eff?.damage)).toEqual([5,3]);
    expect(enter(h,large,4,3)).toEqual([]);
    expect(enter(h,ally,5,4).map(x=>x.eff?.damageType)).toEqual(["cold"]);
    expect(start(h)).toEqual([]);
  });
  it("持有者开始时按原文区分伤害与有期限修正，改写目标与数值，原快照不变",()=>{
    const h = owner(rewrite("持有者回合开始时，灵气内的敌人受到7点火焰伤害。"),
      rewrite("任何在该来源回合开始时位于该灵气内的盟友的攻击骰获得+3加值直到持有者回合结束。","b"));
    const hits = start(h);
    expect(enter(h)).toEqual([]);
    expect(hits).toHaveLength(2);
    const after = hits.map(x=>applyEffectToCombatant(x.target,x.eff!));
    expect(after[0]).toMatchObject({cid:"甲",hp:33});
    expect(after[1]).toMatchObject({cid:"乙",effects:[{atkMods:3,manualTimer:{owner:h.cid,at:"end"}}]});
    expect(attackModOf(JSON.parse(JSON.stringify(after[1])))).toBe(3);
    expect([enemy.hp,attackModOf(ally)]).toEqual([40,0]);
  });
  it.each(["每轮一次，进入灵气的敌人受到5点伤害。","进入灵气的敌人可以受到5点伤害。",
    "进入灵气的敌人受到5点火焰伤害且倒地。","进入灵气的敌人受到5点持续伤害。",
    "在持有者重伤期间且处于水中，任何进入或在该灵气内开始回合的敌人受到5点毒素伤害。"])("%s 旧档局部标注不能绕过裁决",raw=>{
    const h = owner({...rewrite(raw),effectSpecs:[{kind:"auraDamage",value:5,raw,trigger:"start"}]});
    expect(enter(h)).toMatchObject([{eff:null,raw}]);
    expect(phaseTriggerCheck("turnStart",enemy,[h,enemy],12,12)).toEqual([]);
  });
  it("旧档无条件标注不能越过持有者重伤开关",()=>{
    const raw="在持有者重伤期间，任何进入或在该灵气内开始回合的敌人受到5点毒素伤害。";
    const h=owner({...rewrite(raw),effectSpecs:[{kind:"auraDamage",value:5,raw,trigger:"start"}]});
    expect(enter(h)).toEqual([]);
    expect(phaseTriggerCheck("turnStart",enemy,[h,enemy],12,12)).toEqual([]);
    expect(enter({...h,hp:20})).toMatchObject([{eff:{damage:5,damageType:"poison"}}]);
  });
});
