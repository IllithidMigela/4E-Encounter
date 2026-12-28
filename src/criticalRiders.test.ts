import {it,expect} from "vitest";
import {parseCreature} from "./monsterParse";
import {initialAttackBonus,riderRoll} from "./attackDamagePreview";
import {applySegmentEffects} from "./battle/segmentEffects";
import {resolveCombatantHitDamagesWithFlow} from "./battle/resolve";
import {chargeDefense,checkRequirements,otherDamageTargets,replacementCharge} from "./battle/monsterAttack";
import {planCharge,defModOf,basicAttackOf} from "./engine";
import {powerAction} from "./battle/powerEntry";
import {powerEntry} from "./battle/powerEntry";
import {settleOABatch} from "./battle/triggers";
import {applyBoundary,planBoundary} from "./app/turnBoundary";
import {defaultAuto} from "./uiPrefs";
import {ongoingSave} from "./battle/ongoingSave";
import {snapshotBefore,restoreCombatants} from "./battle/combatantUndo";
import type {AttackOption,Combatant,TargetResolution,UndoUnit} from "./types";

// 主管预导出的 MM1–3 正文。仅补上解析器要求的外层标题和生命值。
const rows=[
  ["MM1","霜泰坦","寒冰巨斧（寒冷，武器）","攻击：近战 3（一个生物）+25 vs. AC 命中：4d8 + 7寒冷伤害，以及 10 点持续寒冷伤害（豁免终止）。若该泰坦造成重击，则该伤害为 4d8 + 39寒冷伤害，以及 10 点持续寒冷伤害（豁免终止）。"],
  ["MM1","骨片骷髅","弯刀（暗蚀，武器）","攻击：+9 vs. AC 命中：1d8+3伤害（暴击1d8+11）加上5暗蚀伤害。"],
  ["MM1","火亚空火焰钢","弯刀（火焰，武器）","攻击：+25 vs. AC 命中：1d8+8伤害（暴击2d8+16）加上1d8火焰伤害，以及目标被标记，直到烈火钢的下一个回合结束。"],
  ["MM1","火亚空余烬卫士","巨斧（火焰，武器）","攻击：+13 vs. AC 命中：1d12+3伤害（暴击2d12+15）加上1d10火焰伤害。"],
  ["MM1","火亚空余烬卫士","焚烧打击（火焰，武器）","需求：巨斧 攻击：+13 vs. AC 命中：1d12+3伤害（暴击2d12+15）加上1d10火焰伤害，以及10点持续火焰伤害（豁免终止）。"],
  ["MM2","地亚空地震先锋","战镐（雷鸣，武器）","攻击：近战 1（一个生物）+23 vs. AC 命中：2d8 + 7 伤害以及 1d8 雷鸣伤害（若重击则为 4d8 + 23 伤害以及 8 点雷鸣伤害）。"],
  ["MM2","天族狂热者","弯刃大刀（光耀，武器）","攻击：近战 1（一个生物）+19 vs. AC 命中：4d4 + 5 伤害（重击则为 8d4 + 21 伤害），以及 1d6光耀伤害。"],
  ["MM1","冠翼","臂刃","攻击：近战2（一个生物）；+31 vs. AC 命中：3d6+23伤害；若冠翼造成重击，则为6d6+41伤害；若冠翼夹击目标，则额外造成3d6伤害。"],
  ["MM1","龙裔突袭者","拳刃（武器）","攻击：+19 vs. AC 命中：（+20重伤期间）1d6+4伤害（暴击2d6+10）。"],
  ["MM2","机关人野蛮人","狂野冲锋（武器）","该机关人野蛮人冲锋，且在该冲锋中 AC 获得+3加值，并进行以下攻击代替近战基本攻击。 攻击：近战 1（一个生物）+11 vs. AC 命中：2d8 + 9 伤害（重击则为 2d8 + 25 伤害）。"],
  ["MM3","胡狼人亡命徒","弯刃大刀（武器）","前提：该胡狼人亡命徒必须处于人类形态。攻击：近战 1（一个生物）+8 vs. AC 命中：4d4 + 4伤害。如果该胡狼人亡命徒造成了重击，则该攻击改为造成 2d4 + 20伤害。"],
  ["MM1","火巨灵卡拉金","弯刀（火焰，武器）","攻击：近战2（一个生物）；+33 vs. AC 命中：重击上的3d10+9伤害或6d10+39伤害，以及目标受到15点持续火焰伤害和被定身（豁免终止两者）。"],
  ["MM1","蛇舌主礼者","弯刀（毒素，武器）","攻击：+14 vs. AC 命中：1d8+3伤害（暴击2d8+11），以及蛇舌主礼者进行一次次要攻击。 攻击：次要攻击 +12 vs. 强韧 命中：5点持续毒素伤害（豁免终止）。"],
  ["MM2","机关人野蛮人","弯刀（武器）","攻击：近战 1（一个生物）+10 vs. AC 命中：1d8 + 6 伤害（重击则为 1d8 + 14），且对邻接该机关人野蛮人的另一个敌人造成 4 点伤害。"],
  ["MM1","剑翅螳","臂刃","攻击：近战2（一个生物）；+30 vs. AC 命中：3d6+21伤害，或6d6+39伤害，如果剑翼得分为重击。 效果：剑翼标记目标，直到剑翼的下一个回合结束。"],
  ["MM2","风巨灵风暴刀手","弯刀（武器）","攻击：近战 2（一个生物）+31 vs. AC 命中：3d10 + 3 伤害（重击则为 9d10 + 33 伤害），且目标被标记直到该风巨灵风暴刀手下回合结束。"],
  ["MM2","罗丝神缚地精","战镐（武器）","攻击：近战 1（一个生物）+10 vs. AC 命中：1d8 + 5 伤害（重击则为 1d8 + 13），且目标被标记直到该罗丝神缚地精下回合结束。"],
];
function parse(i:number){
  const [source,name,title,raw]=rows[i-1];
  return parseCreature({source,name,id:name,category:"",tags:[],
    sourceText:'<div>生命值 100</div><div class="bg-category">标准动作</div>'+
      '<div class="bold bg-power">'+title+' ✦ 随意</div><div class="description">'+raw+'</div>'})!.attacks[0];
}
function unit(cid:string) {
  return {cid,name:cid,size:1,hp:100,maxHp:100,bloodied:50,tempHp:0,conditions:[]} as unknown as Combatant;
}
const actor=unit("a"),target=unit("b");
const fighter={...actor,kind:"monster" as const,team:"a",speed:6,ac:20,pos:{x:0,y:0},attacks:[parse(10),parse(14)]};
const enemy={...target,kind:"monster" as const,team:"b",pos:{x:3,y:0},attacks:[]};
const walls=new Set<string>();
it("MM1 装备与 MM3 形态按实例核对，不从攻击名称推断",()=>{
  const axe=parse(5),blade=parse(11);
  expect(checkRequirements(actor,axe)).toEqual({unknown:["装备巨斧"],unmet:[]});
  expect(checkRequirements({equippedItems:["斧","巨斧头"]},axe).unmet).toHaveLength(1);
  expect(checkRequirements({equippedItems:["巨斧"]},axe)).toEqual({unknown:[],unmet:[]});
  const gear=parseCreature({source:"MM1",name:rows[4][1],id:"ember",category:"",tags:[],
    sourceText:'<div>生命值 100</div><div>装备：巨斧、护甲</div><div class="bg-category">标准动作</div>'+
      '<div class="bold bg-power">'+rows[4][2]+' ✦ 随意</div><div class="description">'+rows[4][3]+'</div>'})!;
  expect(checkRequirements(gear,gear.attacks[0])).toEqual({unknown:[],unmet:[]});
  expect(checkRequirements(actor,blade).unknown).toEqual(["处于人类形态"]);
  expect(checkRequirements({currentForm:"胡狼形态"},blade).unmet).toHaveLength(1);
  expect(checkRequirements({currentForm:"人类"},blade)).toEqual({unknown:[],unmet:[]});
  expect(blade.effectSpecs).toEqual([]);
  expect(blade.critExpr).toBe("2d4+20");
  const stats=parseCreature({source:"MM3",name:"胡狼人亡命徒",id:"bravo",category:"",tags:[],
    sourceText:'<div>生命值 100</div><div>当前形态：人类</div><div class="bg-category">标准动作</div>'+
      '<div class="bold bg-power">啮咬 ✦ 随意</div><div class="description">前提：该胡狼人亡命徒必须处于胡狼形态。攻击：近战 1（一个生物）+8 vs. AC 命中：2d6 + 2伤害，且目标倒地。</div>'})!;
  expect(checkRequirements(stats,stats.attacks[0]).unmet).toEqual(["处于胡狼形态"]);
  const repeated=powerEntry({...stats.attacks[0],key:"repeat",attack:null,requirements:undefined,
    multiRefs:[{name:"啮咬",count:2}]},stats.attacks);
  expect(repeated).toMatchObject({kind:"reference",attack:{requirements:[{kind:"form",name:"胡狼"}]}});
});
it("MM2 冲锋沿用路线及一次标准动作，借机检定期间 AC +3，替代攻击按原文 +11",()=>{
  const [p,weapon]=fighter.attacks;
  const attack=replacementCharge(p,fighter.attacks)!;
  expect(attack).toMatchObject({key:"es-act-charge",attack:11,defense:"ac",damageExpr:"2d8+9",critExpr:"2d8+25",rollCritical:true});
  expect(basicAttackOf(fighter).key).toBe(weapon.key);
  expect(replacementCharge(p,[p,{...p,key:"other"}])).toBeUndefined();
  expect(powerAction(fighter,attack,true)).toBeNull();
  expect(planCharge(fighter,enemy,[fighter,enemy],8,8,walls,walls,walls,walls,attack)?.path).toHaveLength(2);
  const guarded=chargeDefense(fighter,attack);
  const check=(c:Combatant)=>settleOABatch([{enemyCid:enemy.cid,power:weapon,fromCell:fighter.pos,atIndex:0}],c,
    {combatants:[enemy,c],cols:8,rows:8,obstacles:walls},{d20:()=>11,damage:()=>8}).results[0];
  expect(check(guarded)).toMatchObject({defense:23,hit:false});
  expect(defModOf(guarded,"ref")).toBe(0);
  expect(check(fighter)).toMatchObject({defense:20,hit:true});
});
it("MM2 弯刀只在命中后另选邻接敌人，独立扣临时生命，重击不翻倍",()=>{
  const p=fighter.attacks[1];
  const first={...enemy,pos:{x:1,y:0}},second={...enemy,cid:"c",tempHp:2,pos:{x:0,y:1}};
  const units=[fighter,first,second,{...second,cid:"d",pos:{x:1,y:1}},{...second,team:"a",cid:"ally"},
    {...second,cid:"far",pos:{x:2,y:0}},{...second,cid:"dead",hp:0}];
  const primary={cid:first.cid,hit:true,crit:true,damageTotal:18} as TargetResolution;
  const selected=otherDamageTargets(p,fighter,[primary],units,walls,(choices,n)=>{
    expect(n).toBe(4);
    expect(choices.map(c=>c.cid)).toEqual(["c","d"]);
    return "c";
  });
  const {outcomes}=resolveCombatantHitDamagesWithFlow([primary,...selected],id=>units.find(c=>c.cid===id),()=>null,fighter);
  expect(outcomes.map(o=>[o.c.cid,o.c.hp,o.c.tempHp])).toEqual([["b",82,0],["c",98,0]]);
  const undo={before:{}} as UndoUnit;
  for (const {c} of outcomes) snapshotBefore(undo,units,c.cid);
  const next=units.map(c=>outcomes.find(o=>o.c.cid===c.cid)?.c??c);
  expect(restoreCombatants(next,new Map(Object.entries(undo.before)),new Map())).toEqual(units);
  expect(second.tempHp).toBe(2);
  expect(otherDamageTargets(p,fighter,[{...primary,hit:false}],units,walls,()=>"c")).toEqual([]);
  expect(otherDamageTargets(p,fighter,[primary],units,walls,()=>"ally")).toEqual([]);
  expect(otherDamageTargets(p,fighter,[primary],[fighter,first],walls,()=>"b")).toEqual([]);
  // 仅替换数据，验证从目标处另选盟友，不再按攻击者周围的敌人选人。
  const alternate:AttackOption={...p,otherDamage:{origin:"target",relation:"ally",distance:1,value:6}};
  const ally={...second,cid:"friend",team:"a",pos:{x:2,y:0}};
  expect(otherDamageTargets(alternate,fighter,[primary],[fighter,first,second,ally],walls,()=>undefined))
    .toMatchObject([{cid:"friend",damageTotal:6}]);
});
it("MM1 重击上的 A 或 B 未说明哪一式替换，保留首式并交 DM；定身与持续火焰只掷一次",()=>{
  const p=parse(12);
  expect(p.damageExpr).toBe("3d10+9");
  expect(p.damageType).toBeUndefined();
  expect(p.critExpr).toBeUndefined();
  expect(p.criticalReview).toContain("6d10+39");
  expect(effects(p,false,false).next).toBeUndefined();
  for(const crit of [false,true]){
    const hit={...enemy,...effects(p,crit).next};
    expect(hit.conditions).toEqual(["immobilized"]);
    expect(hit.ongoingDamage).toMatchObject([{type:"fire",value:15,linkedCondition:"immobilized",sourceId:"a"}]);
    expect(hit.condUntil?.immobilized?.saveOn).toBeUndefined();
    const save=(c:Combatant,value:number)=>{
      const plan=planBoundary({turnOrder:["b"],turnIndex:0,round:1,combatants:[c],mapCols:10,mapRows:5,
        obstacles:walls,zones:[],settings:{auto:defaultAuto(),manualMode:false}},"end");
      if(plan?.kind!=="ready")throw Error("未进入回合结束豁免");
      let rolls=0;
      const result=applyBoundary(plan,1,()=>{
        rolls++;
        return {expr:"1d20",value,manual:false,modifier:0,total:value} as ReturnType<typeof import("./battle/saveRoll").saveRoll>;
      });
      expect(rolls).toBe(1);
      return result.combatants[0];
    };
    const failed=save(hit,9);
    expect(failed.conditions).toContain("immobilized");
    expect(failed.ongoingDamage).toHaveLength(1);
    expect(save(failed,10)).toMatchObject({conditions:[],ongoingDamage:[]});
    expect(hit.conditions).toContain("immobilized");
  }
  const changed=new Map<string,Combatant>();
  applySegmentEffects([{cid:"b",hit:true} as TargetResolution],changed,
    [{...enemy,conditions:["immobilized"],condUntil:{immobilized:{at:"end",source:"other"}}}],actor,"a",p);
  const saved=ongoingSave(changed.get("b")!,0,true).next;
  expect(saved.conditions).toContain("immobilized");
  expect(saved.condUntil?.immobilized).toEqual({at:"end",source:"other"});
  const prior:Combatant={...enemy,ongoingDamage:[{value:20,type:"fire",saveOn:"end",sourceId:"other"}]};
  const collision=new Map<string,Combatant>();
  const notes=applySegmentEffects([{cid:"b",hit:true} as TargetResolution],collision,[prior],actor,"a",p);
  expect(notes[0].parts.join("")).toContain("DM");
  expect(collision.get("b")).toEqual(prior);
});
function effects(p:AttackOption,crit:boolean,hit=true) {
  const changed=new Map<string,Combatant>();
  const notes=applySegmentEffects([{cid:"b",hit,crit} as TargetResolution],changed,[target],actor,"a",p);
  return {notes,next:changed.get("b")};
}
it.each(rows.map((_,i)=>i+1))("样本 %i 的原文覆盖边界",i=>{
  const p=parse(i);
  expect(p.coverage,JSON.stringify(p.unparsed)).toBe(i===12?"partial":"fully");
  if(i!==12)expect(p.rollCritical).toBe(true);
});
it("重击与普通命中各挂一次持续伤害，失手不挂",()=>{
  const p=parse(1);
  expect(p.effectSpecs?.map(s=>s.critical)).toEqual([false,true]);
  for(const crit of [true,false]){
    const {notes,next}=effects(p,crit);
    expect(notes).toHaveLength(1);
    expect(next?.ongoingDamage).toEqual([{value:10,type:"cold",saveOn:"end"}]);
  }
  expect(effects(p,false,false).next).toBeUndefined();
  // 原文两档数值相同。只改重击档数据，确认普通分支不会套用它。
  const alternate={...p,effectSpecs:p.effectSpecs!.map(s=>s.critical?{...s,value:15}:s)};
  expect(effects(alternate,false).next?.ongoingDamage?.[0].value).toBe(10);
  expect(effects(alternate,true).next?.ongoingDamage?.[0].value).toBe(15);
  expect(target.ongoingDamage).toBeUndefined();
});
it("重击取附伤指定值，普通命中读普通骰，主伤与雷鸣分别结算",()=>{
  const p=parse(6);
  const read=()=>3;
  expect(riderRoll(p,false,false,read)).toEqual({value:3,type:"thunder"});
  const extra=riderRoll(p,true,false,read);
  expect(extra).toEqual({value:8,type:"thunder"});
  const t={cid:"b",hit:true,crit:true,damageTotal:38,additionalDamage:extra} as TargetResolution;
  const {outcomes}=resolveCombatantHitDamagesWithFlow([t],()=>target,()=>null,actor);
  expect(outcomes[0].packets?.map(x=>x.raw)).toEqual([30,8]);
  expect(outcomes[0].c.hp).toBe(62);
  const resistant={...target,resistances:{thunder:5}};
  const reduced=resolveCombatantHitDamagesWithFlow([t],()=>resistant,()=>null,actor).outcomes[0];
  expect(reduced.c.hp).toBe(67);
  expect(reduced.packets?.[1].damageType).toBe("thunder");
  expect(target.hp).toBe(100);
});
it("括号外附伤、标记来源与期限依各自时机生效",()=>{
  expect([2,3,4,5,7].map(i=>riderRoll(parse(i),true,false,()=>0)?.value)).toEqual([5,8,10,10,6]);
  expect(effects(parse(5),true).next?.ongoingDamage?.[0]).toMatchObject({value:10,type:"fire"});
  for(const i of [3,15,16,17]){
    const p=parse(i);
    expect(effects(p,true).next?.condUntil?.marked).toMatchObject({markerId:"a",source:"a",phase:2,at:"end"});
    expect(!!effects(p,false,false).next).toBe(i===15);
  }
});
it("夹击附伤和重伤攻值按实际状态切换",()=>{
  expect(riderRoll(parse(8),true,false,()=>1)).toBeUndefined();
  expect(riderRoll(parse(8),true,true,()=>1)?.value).toBe(18);
  expect(initialAttackBonus(parse(9),actor)).toBe(19);
  expect(initialAttackBonus(parse(9),{...actor,hp:40})).toBe(20);
});
it("毒素只来自另行命中的次攻击",()=>{
  const p=parse(13);
  expect(p.target).toBe("一个生物");
  const follow=p.primary?.onHit;
  expect(follow).toMatchObject({sameTarget:true,attack:{attack:12,defense:"fort",kind:"none",damageExpr:""}});
  expect(effects(p,true).next).toBeUndefined();
  expect(effects(follow!.attack,false,false).next).toBeUndefined();
  expect(effects(follow!.attack,false).next?.ongoingDamage?.[0]).toMatchObject({type:"poison",value:5});
});
