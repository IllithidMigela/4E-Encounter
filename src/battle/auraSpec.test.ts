import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseCreature, type Entry } from "../monsterParse";
import type { AttackOption, Combatant, UndoUnit } from "../types";
import { dealDamage, defModOf } from "../engine";
import { attackModOf } from "./conditionRules";
import { applyEffectToCombatant } from "./resolve";
import { readAura } from "./auraSpec";
import { auraCheckView, auraEnterDetect, auraTurnStartTick, phaseTriggerCheck, withoutExpiredAuras } from "./triggers";
import { snapshotBefore, restoreCombatants } from "./combatantUndo";
import { tickNotes } from "./ManualAttack";

// 分册 MM/042、115、195，MM2/571，MM3/670、674、778、785、934。只解析来源、完整标题与正文均匹配的卡。
const entries: Entry[] = JSON.parse(readFileSync("public/data/creature.json","utf8"));
function card(source: "MM"|"MM2"|"MM3", id: string, raw: string) {
  const entry = entries.find(e=>e.source===source && e.id===id && e.sourceText.includes(raw));
  if (!entry) throw Error("分册原文不匹配 "+id);
  const parsed = parseCreature(entry)!;
  const power = parsed.attacks.find(p=>p.kind==="aura" && p.effectText===raw);
  if (!power) throw Error("没有保留灵气原文 "+id);
  return {name:entry.name,power};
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
  it.each([king,hag])("$name 限定对象或可选支付整句交给 DM",({name,power})=>{
    expect(power.coverage).toBe("manual");
    expect(readAura(power,name).mode).toBe("manual");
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
    expect(howler.power.effectSpecs?.map(s=>s.trigger)).toEqual(["start","end"]);
    const undo = step([h,t],t.cid);
    const hit = phase(h,t,"turnStart");
    expect(hit).toMatchObject([{dmg:10,type:"psychic"}]);
    const damaged = {...t};
    dealDamage(damaged,hit[0].dmg!,{type:hit[0].type});
    expect(damaged).toMatchObject({hp:35,tempHp:0});
    expect(undo([h,damaged])).toEqual([h,t]);
    const specs = howler.power.effectSpecs!;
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
    card("MM3","蝇群魔 Swarm Devil","任何在该灵气内开始回合的敌人受到 10 点强酸伤害并迟缓直到其下回合结束。"),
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
    [card("MM3","凯斯之先驱 Herald of Kyuss","任何在该灵气内开始回合的敌人受到 10 点黯蚀伤害。"),"turnStart",10,"necrotic",false],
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

describe("改写正文验证组合，不计入真实卡抽取账",()=>{
  const rewrite = (effectText:string,key="a"):AttackOption=>({...ooze.power,key,effectText});
  it("进入或目标结束、目标开始分别结算，不能猜测不明确的每回合或截取半句",()=>{
    const h = owner(rewrite("任何进入该灵气或在其内结束回合的敌人受到6点伤害。盟友在该灵气内开始其回合时，受到2点闪电伤害。"));
    expect(enter(h)).toMatchObject([{eff:{damage:6}}]);
    expect(phase(h,enemy,"turnEnd")).toMatchObject([{dmg:6}]);
    expect(phase(h,enemy,"turnStart")).toEqual([]);
    expect(phase(h,ally,"turnStart")).toMatchObject([{dmg:2,type:"lightning"}]);
    expect(start(h)).toEqual([]);
    for (const text of ["灵气内的敌人每回合受到5点伤害。","任何在该灵气内开始回合的敌人受到5点伤害。敌人不能快步。"]) {
      const p = {...rewrite(text),effectSpecs:howler.power.effectSpecs};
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
    "在持有者重伤期间，任何进入或在该灵气内开始回合的敌人受到5点毒素伤害。"])("%s 旧档局部标注不能绕过裁决",raw=>{
    const h = owner({...rewrite(raw),effectSpecs:[{kind:"auraDamage",value:5,raw,trigger:"start"}]});
    expect(enter(h)).toMatchObject([{eff:null,raw}]);
    expect(phaseTriggerCheck("turnStart",enemy,[h,enemy],12,12)).toEqual([]);
  });
});
