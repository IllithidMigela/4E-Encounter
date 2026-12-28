import {expect,it} from "vitest";
import {parseCreature} from "./monsterParse";
import {damageRoll,hitDamageTotal,riderRoll} from "./attackDamagePreview";
import {burstDamageBonus,damageOnlyTarget,otherDamageTargets,validDamageTarget} from "./battle/monsterAttack";
import {powerEntry} from "./battle/powerEntry";
import {resolveCombatantHitDamagesWithFlow} from "./battle/resolve";
import {snapshotBefore,restoreCombatants} from "./battle/combatantUndo";
import {maxDamage} from "./dice";
import {recoverAttack,riderKey} from "./rollBranches";
import {RollHistory} from "./rollHistory";
import type {AttackOption,Combatant,TargetResolution,UndoUnit} from "./types";

// samples-damage-20261229.md 的七条原文。只补最小卡面外壳。
const samples=[
  ["MM2","人类邪教徒","反曲刀（火焰，武器）","攻击：近战 1（一个生物）+25 vs. AC 命中：1d6 + 4 伤害以及 2d6火焰伤害。该人类邪教徒重投任何结果为 1 的伤害骰子直到结果大于 1。"],
  ["MM2","幼年赤铜龙","啮咬（强酸）","该幼年赤铜龙在该攻击前和攻击后可以快步两格。触及 2。 攻击：近战 2（一个生物）+11 vs. AC 命中：1d10 + 4 伤害以及 1d6 强酸伤害。"],
  ["MM2","电潮螺纹魔","猛电爆发（闪电）","攻击：区域 10 爆发 2（爆发内所有生物）+15 vs. 反射 命中：1d8 + 5闪电伤害，爆发内每有一个生物再造成 1 点额外闪电伤害。每个受到此攻击伤害的盟友在其下回合开始时的所有充能骰都获得+1加值。若该加值使充能骰结果大于 6，则视为 6。"],
  ["MM1","死皮蚊蝠","坏死瘴气（黯蚀）","触发：该蚊蝠生命值降到 0。 攻击（无动作）：近程爆发 2（范围内所有活体生物）+9 vs. 强韧 命中：5 点黯蚀伤害，且目标虚弱直到其下回合结束。"],
  ["MM1","黑布丁","消化（强酸）","效果：近战 1（一个被该黑布丁擒抱的生物）。目标受到 2d6 + 15 强酸伤害并失去一个复原力。如果它没有复原力则它受到 10 点额外强酸伤害。"],
  ["MM1","幼年黑龙","扫尾","触发：一个敌人的近战攻击对该龙失手。 攻击（借机动作）：近战 3（触发的敌人）+7 vs. 反射 命中：1d6 + 2伤害，且目标倒地。此外，邻接目标的每个目标的盟友都受到 5点伤害。"],
  ["MM1","幼年蓝龙","龙息（闪电）","攻击：近程冲击 10（范围内最多三个生物）+11 vs. 反射 命中：3d8 + 8闪电伤害。 失手：一半伤害。"],
];
function parse(index:number,override?:string) {
  const [source,name,title,raw]=samples[index];
  return parseCreature({source,name,id:name,category:"",tags:[],
    sourceText:'<div>生命值 100</div><div class="bg-category">标准动作</div>'+
      '<div class="bold bg-power">'+title+' ✦ 随意</div><div class="description">'+(override??raw)+'</div>'})!.attacks[0];
}
function unit(cid:string,x:number,team="b",y=0) {
  return {cid,name:cid,team,kind:"monster",size:1,pos:{x,y},hp:100,maxHp:100,bloodied:50,
    tempHp:0,conditions:[],attacks:[]} as unknown as Combatant;
}
const actor=unit("a",0,"a"),target=unit("b",1),walls=new Set<string>();
function settle(p:AttackOption,units:Combatant[],targets:TargetResolution[]) {
  const {outcomes}=resolveCombatantHitDamagesWithFlow(targets,id=>units.find(c=>c.cid===id),()=>null,actor,{type:p.damageType});
  const undo={before:{}} as UndoUnit;
  for (const {c} of outcomes) snapshotBefore(undo,units,c.cid);
  const next=units.map(c=>outcomes.find(o=>o.c.cid===c.cid)?.c??c);
  expect(restoreCombatants(next,new Map(Object.entries(undo.before)),new Map())).toEqual(units);
  return outcomes;
}
it.each([
  [0,"1d6+4","2d6","fire",10,12],
  [1,"1d10+4","1d6","acid",14,6],
] as const)("独立附伤 %i 只减免对应段，重击、普通命中与撤回",(i,expr,extra,type,base,add)=>{
  const p=parse(i);
  expect(p.damageExpr).toBe(expr);
  expect(p.damageType).toBeUndefined();
  expect(p.additionalDamage).toEqual({expr:extra,type});
  if (!i) expect(p.unparsed?.join()).toContain("重投");
  const victim={...target,resistances:{[type]:4},tempHp:2};
  for (const crit of [false,true]) {
    const roll=damageRoll(p,crit,e=>({total:maxDamage(e),parts:[]}));
    const rider=riderRoll(p,crit,false,maxDamage)!;
    const t=damageOnlyTarget(victim,hitDamageTotal(p,false,roll.total,rider.value));
    t.additionalDamage={type:rider.type!,value:rider.value};
    const [out]=settle(p,[victim],[{...t,crit}]);
    expect(out.packets?.map(d=>[d.damageType,d.damage.actual])).toEqual([["untyped",base],[type,add-4]]);
    expect(out.c.hp).toBe(100-base-add+6);
  }
});
it("同句第三段仍单独掷骰、分别减免",()=>{
  const p=parse(1,"攻击：近战 1（一个生物）+11 vs. AC 命中：1d10+4 伤害以及 1d6 强酸伤害以及 1d6 火焰伤害。");
  const values=[.75,.4];
  const book=new RollHistory(()=>values.shift()!);
  const read=(dice:RollHistory)=>riderRoll(p,false,false,(expr,i)=>dice.read(riderKey(target.cid,1,i),expr)?.total)!;
  const rider=read(book);
  expect(read(recoverAttack(book.history().map(e=>({...e,actor:actor.cid,power:p.key}))))).toEqual(rider);
  expect(rider.value).toBe(8);
  const t=damageOnlyTarget(target,hitDamageTotal(p,false,10,rider.value));
  t.additionalDamage={...rider,type:rider.type!};
  const [out]=settle(p,[{...target,resistances:{acid:2,fire:1}}],[t]);
  expect(out.packets?.map(d=>[d.damageType,d.damage.actual])).toEqual([["untyped",10],["acid",3],["fire",2]]);
});
it("坏死瘴气的定值黯蚀伤害和虚弱都保留",()=>{
  const p=parse(3);
  expect(p).toMatchObject({damageExpr:"5",damageType:"necrotic",coverage:"partial"});
  expect(p.effectSpecs).toContainEqual(expect.objectContaining({condition:"weakened"}));
  const [out]=settle(p,[{...target,resistances:{necrotic:2}}],[damageOnlyTarget(target,maxDamage(p.damageExpr))]);
  expect(out.c.hp).toBe(97);
});
it("消化只在有效擒抱下结算无检定强酸伤害，复原力及条件附伤需裁决",()=>{
  const p=parse(4);
  expect(p).toMatchObject({attack:null,effectDamage:"grabbedBySource",range:"近战1",damageExpr:"2d6+15",damageType:"acid",coverage:"partial"});
  expect(powerEntry(p,[p]).kind).toBe("targetEffect");
  expect(p.unparsed?.join()).toContain("失去一个复原力");
  expect(p.unparsed?.join()).toContain("10 点额外强酸伤害");
  const c:Combatant={...target,conditions:["grabbed"],condUntil:{grabbed:{at:"end",appliedBy:actor.cid}},resistances:{acid:5}};
  expect(validDamageTarget(p,actor,c,walls)).toBe(true);
  expect(validDamageTarget(p,{...actor,cid:"other"},c,walls)).toBe(false);
  expect(validDamageTarget(p,actor,{...c,pos:{x:3,y:0}},walls)).toBe(false);
  const t=damageOnlyTarget(c,damageRoll(p,false,e=>({total:maxDamage(e),parts:[]})).total);
  expect(t.roll).toBe(0);
  expect(settle(p,[c],[t])[0].c.hp).toBe(78);
});
it("猛电爆发按范围内全部生物计数，大体型只计一次，同类型只抵抗一次",()=>{
  const p=parse(2);
  expect(p).toMatchObject({damagePerCreature:1,damageType:"lightning",coverage:"partial"});
  expect(p.unparsed?.join()).toContain("充能骰");
  const c={...target,resistances:{lightning:4}};
  const units=[actor,c,{...unit("large",5),size:2},unit("ally",2,"a"),unit("far",6),{...unit("dead",4),hp:0}];
  const bonus=burstDamageBonus(p,{combatants:units,anchor:{x:3,y:0},obstacles:walls});
  expect(bonus).toBe(3);
  expect(burstDamageBonus(p)).toBeUndefined();
  const t=damageOnlyTarget(c,hitDamageTotal(p,false,maxDamage(p.damageExpr)+bonus!));
  const [out]=settle(p,units,[t,{...t,cid:"ally",hit:false}]);
  expect(out.packets).toHaveLength(1);
  expect(out.c.hp).toBe(88);
});
it("扫尾仅在命中后波及主目标全部邻接盟友，不复制倒地，整笔可撤回",()=>{
  const p=parse(5);
  expect(p.effectSpecs).toContainEqual(expect.objectContaining({condition:"prone"}));
  const primary=damageOnlyTarget(target,maxDamage(p.damageExpr));
  const units=[actor,target,unit("friend",2),unit("other",1,"b",1),unit("enemy",2,"a",1),unit("far",3)];
  const select=(power:AttackOption,hit:boolean)=>otherDamageTargets(power,actor,[{...primary,hit}],units,walls,()=>{throw Error("无需选择")});
  expect(select(p,false)).toEqual([]);
  const extra=select(p,true);
  expect(extra.map(c=>c.cid)).toEqual(["friend","other"]);
  expect(settle(p,units,[primary,...extra]).map(o=>[o.c.hp,o.c.conditions])).toEqual([[92,[]],[95,[]],[95,[]]]);
  const alt={...p,otherDamage:{...p.otherDamage!,relation:"enemy",type:"acid",value:7}} as AttackOption;
  expect(select(alt,true)).toMatchObject([{cid:"enemy",damageTotal:7,damageType:"acid"}]);
});
it("蓝龙龙息保持 fully，失手半伤",()=>{
  expect(parse(6)).toMatchObject({coverage:"fully",damageExpr:"3d8+8",damageType:"lightning",halfDamageOnMiss:true});
});
it("计数范围和伤害类型无法确定时保留附伤原文与裁决理由",()=>{
  const p=parse(2,"攻击：区域 10 爆发 2（爆发内所有生物）+15 vs. 反射 命中：1d8 + 5闪电伤害，爆发内每有一个生物再造成 1 点额外强酸伤害。");
  expect(p.damagePerCreature).toBeUndefined();
  expect(p.coverage).toBe("partial");
  expect(p.unparsed?.join()).toMatch(/计数及附伤类型.*1 点额外强酸伤害/);
});
it("命中的基础骰式不能掩盖效果栏中未读的伤害",()=>{
  const p=parse(1,"攻击：近战 1（一个生物）+11 vs. AC 命中：1d10 + 4 伤害。 效果：目标倒地并受到等同于其等级的伤害。");
  expect(p.damageExpr).toBe("1d10+4");
  expect(p.coverage).toBe("partial");
  expect(p.unparsed?.join()).toContain("等同于其等级的伤害");
});
it.each(["命中：目标倒地并受到等同于其等级的伤害。","效果：目标倒地并受到等同于其等级的伤害。"])("仅有状态不能掩盖漏读的伤害 · %s",text=>{
  const p=parse(6,"攻击：近战 1（一个生物）+11 vs. 反射 "+text);
  expect(p.damageExpr).toBe("");
  expect(p.coverage).not.toBe("fully");
  expect(p.unparsed?.join()).toContain("伤害");
});
