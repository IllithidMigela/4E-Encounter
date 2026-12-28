import {expect,it} from "vitest";
import {parseCreature} from "./monsterParse";
import {readDamageChoice} from "./monsterChoice";
import {chooseHitDamage,checkBattlefield} from "./battle/hitState";
import {applyOaDamage,settleOABatch} from "./battle/triggers";
import {resolveCombatantHitDamagesWithFlow} from "./battle/resolve";
import {restoreCombatants,snapshotBefore} from "./battle/combatantUndo";
import {planAttack} from "./attackPlan";
import {damageRoll,withSegmentDamage} from "./attackDamagePreview";
import {maxDamage} from "./dice";
import type {Combatant,AttackOption,AttackSegment,TargetResolution,UndoUnit} from "./types";

// 仅使用主管预导出 samples-conditions-20261228 的原文，补最小 HTML 外壳。
const rows=[
  ["MM1","矮人战士","战锤（武器）","攻击：近战 1（一个生物）+6 vs. AC 命中：4点伤害，在该矮人邻接矮人盟友时则为 6点伤害。","4","6"],
  ["MM1","繁枝树精","爪击","攻击：近战 1（一个生物）+20 vs. AC 命中：11点伤害，若没有其他敌人邻接该树精则为 13点伤害。","11","13"],
  ["MM1","守卫龙兽","啮咬","攻击：近战 1（一个生物）+7 vs. AC 命中：1d10 + 3伤害，在该龙兽位于盟友两格内时则为 1d10 + 9伤害。","1d10+3","1d10+9"],
  ["MM1","侏儒刺客","拳匕（武器）","攻击：近战 1（一个生物）+12 vs. AC 命中：2d6 + 8伤害，若该攻击终止了该侏儒的阴影形态，则为 4d6 + 8伤害。","2d6+8","4d6+8"],
  ["MM1","侏儒间谍","短剑（武器）","攻击：近战 1（一个生物）+10 vs. AC 命中：2d6 + 4伤害，若该侏儒攻击时对目标隐形，则为 4d6 + 4伤害。","2d6+4","4d6+4"],
  ["MM1","豺狼人恶魔之眼","大砍刀（武器）","攻击：近战 2（一个生物）+12 vs. AC 命中：4d4 + 5伤害，若目标看不见该豺狼人则为 6d4 + 15伤害。","4d4+5","6d4+15"],
  ["MM1","缚灵","暗影之触（黯蚀）","攻击：近战 1（一个生物）+8 vs. 反射 命中：2d6 + 6黯蚀伤害，若该缚灵攻击时对目标隐形则为 4d6 + 14黯蚀伤害。","2d6+6","4d6+14"],
  ["MM3","火焰之主的邪教徒","木棒","攻击：近战 1（一个生物）+10 vs. AC 命中：6点伤害，在该火焰之主的邪教徒邻接有任何盟友的情况下则为 10点。","6","10"],
];
function parse(i:number) {
  const [source,name,title,raw]=rows[i];
  return parseCreature({source,name,id:name,category:"",tags:[],
    sourceText:'<div>生命值 100</div><div class="bg-category">标准动作</div>'+
      '<div class="bold bg-power">'+title+' ✦ 随意</div><div class="description">'+raw+'</div>'})!.attacks[0];
}
function unit(cid:string,x:number,y:number,team:string) {
  return {cid,name:cid,team,size:1,kind:"monster",hp:100,maxHp:100,bloodied:50,tempHp:0,ac:10,ref:10,
    conditions:[],attacks:[],pos:{x,y}} as unknown as Combatant;
}
const actor=unit("a",2,2,"red"),target=unit("b",3,2,"blue");
const ally={...unit("c",1,1,"red"),species:"矮人"};
const enemy=unit("d",2,3,"blue");
const invisible={...actor,effects:[{kind:"buff",label:"隐形"}]} as Combatant;
const scene=(...others:Combatant[])=>({combatants:[actor,target,...others],obstacles:new Set<string>(),fog:{},cols:8,rows:8});
function undo(after:Combatant) {
  const entry={before:{}} as UndoUnit;
  snapshotBefore(entry,[target],target.cid);
  expect(restoreCombatants([after],new Map(Object.entries(entry.before)),new Map())).toEqual([target]);
}
function attack(power:AttackOption,source:Combatant,others:Combatant[],ruling?:boolean) {
  return settleOABatch([{enemyCid:source.cid,power,fromCell:target.pos!,atIndex:0}],target,
    {...scene(),combatants:[source,target,...others]},{d20:()=>20,damage:()=>{throw Error("重击不另掷")},ruling}).results[0];
}
it.each(rows.map((row,i)=>[i,row[0],row[1]] as const))("原文 #%i %s %s 两个分支、回执、正式扣血与撤回",(i)=>{
  const p=parse(i);
  expect(p.coverage).toBe(i===3?"partial":"fully");
  expect(p.damageReplacement?.expr).toBe(rows[i][5]);
  expect(p.effectSpecs??[]).toEqual([]);
  if (i===6) expect(p.damageType).toBe("necrotic");
  for (const yes of [true,false]) {
    const a=yes && [4,5,6].includes(i)?invisible:actor;
    const others=i===1?(yes?[]:[enemy]):yes?[i===2?{...ally,pos:{x:0,y:2}}:ally]:[];
    const expr=rows[i][yes?5:4];
    const result=attack(p,a,others,i===3?yes:undefined);
    expect(result.damageReason).toContain(yes?"成立，改用 "+expr:"不成立，使用 "+expr);
    expect(result.rawDamage).toBe(maxDamage(expr));
    const applied=applyOaDamage(target,[result],"oa");
    expect(applied.hits[0].rollText).toContain(result.damageReason);
    expect(applied.next.hp).toBe(100-maxDamage(expr));
    undo(applied.next);
  }
});
it("缺少种族、观察者位置或结束形态的事实时，保留裁决，不取基础式",()=>{
  const unknown={...ally,species:undefined,name:"矮人"};
  expect(attack(parse(0),actor,[unknown])).toMatchObject({coverage:"partial",applied:false,damage:0});
  expect(attack(parse(0),actor,[unknown,{...ally,cid:"known"}]).damage).toBe(6);
  expect(chooseHitDamage(parse(6),actor,{...target,pos:null},scene()).expr).toBeUndefined();
  expect(attack(parse(3),{...actor,currentForm:"阴影形态"},[])).toMatchObject({coverage:"partial",applied:false,damage:0});
  expect(chooseHitDamage(parse(5),actor,{...target,vision:"震动感知 5"},scene()).coverage).toBe("partial");
});
it("普通命中只掷当前式，未命中不掷伤害或要求裁决",()=>{
  const expressions:string[]=[];
  function roll(power:AttackOption,d20:number,...others:Combatant[]) {
    return settleOABatch([{enemyCid:actor.cid,power,fromCell:target.pos!,atIndex:0}],target,scene(...others),
      {d20:()=>d20,damage:expr=>{expressions.push(expr);return 11}}).results[0];
  }
  expect(roll(parse(2),13,ally).damage).toBe(11);
  expect(roll(parse(2),13,{...ally,pos:{x:5,y:2}}).damage).toBe(11);
  expect(roll(parse(3),1)).toMatchObject({hit:false,damage:0,applied:false});
  expect(roll(parse(3),13)).toMatchObject({coverage:"partial",applied:false});
  expect(expressions).toEqual(["1d10+9","1d10+3"]);
});
it("规则片段按敌人数、指定目标和观察者的隐蔽程度切换，不把其他状态当成种族",()=>{
  function fragment(condition:string) {
    const hit="3点伤害，若"+condition+"则为7点伤害。";
    const p={attack:1,range:"近战1",damageExpr:"3",effectText:"命中："+hit,hit,coverage:"fully"} as AttackOption;
    readDamageChoice(p,"攻击者");
    return p;
  }
  const two=fragment("至少两个敌人邻接该攻击者");
  expect(chooseHitDamage(two,actor,target,scene(enemy)).expr).toBe("7");
  expect(chooseHitDamage(two,actor,target,scene(ally)).expr).toBe("3");
  expect(chooseHitDamage(fragment("目标邻接该攻击者"),actor,target,scene()).expr).toBe("7");
  const light={...scene(),fog:{"2,2":"light" as const}};
  expect(chooseHitDamage(fragment("该攻击者攻击时对目标具有隐蔽"),actor,target,light).expr).toBe("7");
  expect(chooseHitDamage(fragment("该攻击者攻击时对目标具有全隐蔽"),actor,target,light).expr).toBe("3");
  expect(fragment("该攻击者邻接重伤盟友时").damageReplacement).toBeUndefined();
});
it("目标作为观察者，隐形、目盲、黑暗、部分隐蔽与盲视分别判定",()=>{
  const dark={...scene(),fog:{"2,2":"dark" as const}};
  const blind={...target,vision:"盲视 2"};
  expect(chooseHitDamage(parse(4),invisible,blind,scene()).expr).toBe("2d6+4");
  expect(chooseHitDamage(parse(4),actor,target,dark).expr).toBe("2d6+4");
  expect(chooseHitDamage(parse(5),actor,target,dark).expr).toBe("6d4+15");
  expect(chooseHitDamage(parse(5),actor,{...target,vision:"黑暗视觉"},dark).expr).toBe("4d4+5");
  expect(chooseHitDamage(parse(5),actor,{...target,conditions:["blinded"]},scene()).expr).toBe("6d4+15");
  expect(chooseHitDamage(parse(5),actor,target,{...scene(),fog:{"2,2":"light"}}).expr).toBe("4d4+5");
  expect(chooseHitDamage(parse(5),actor,{...target,effects:invisible.effects},scene()).expr).toBe("4d4+5");
});
it("按足迹、阵营与有效棋子计数，排除自身、死亡和隔墙盟友",()=>{
  const p=parse(0);
  expect(attack(p,actor,[{...ally,species:"人类"}]).damage).toBe(4);
  expect(attack(p,actor,[{...ally,hp:0}]).damage).toBe(4);
  expect(attack(p,actor,[{...ally,size:2,pos:{x:0,y:0}}]).damage).toBe(6);
  expect(chooseHitDamage(p,actor,target,{...scene({...ally,pos:{x:1,y:2}}),obstacles:new Set(["V2,2"])}).expr).toBe("4");
  expect(checkBattlefield({kind:"nearby",center:"source",relation:"enemy",distance:2,min:2},actor,target,scene(enemy))).toBe(true);
  expect(checkBattlefield({kind:"nearby",center:"source",relation:"target",adjacent:true,distance:1,min:1},actor,target,scene())).toBe(true);
});
it("引用多段按原段选择伤害式，重击取替换式上限，分列减免后撤回",()=>{
  const refs=[parse(0),parse(6)];
  const plan=planAttack({...refs[0],multiHits:2,multiRefs:refs.map(p=>({name:p.name.split("（")[0],count:1}))},refs,1);
  if (typeof plan==="string") throw Error(plan);
  const segments=plan.segRefs!.map((s,i)=>{
    const choice=chooseHitDamage(s,invisible,target,scene(ally));
    const selected={...s,damageExpr:choice.expr!};
    const roll=damageRoll(selected,true,()=>null);
    return withSegmentDamage({n:i+1,hit:true,crit:true,damageReason:choice.reason,damageType:s.damageType} as AttackSegment,
      selected,false,true,0,roll);
  });
  expect(segments.map(s=>s.damage)).toEqual([6,38]);
  const t={cid:target.cid,segments,hit:true,damageTotal:44} as TargetResolution;
  const result=resolveCombatantHitDamagesWithFlow([t],()=>({...target,resistances:{necrotic:3}}),()=>null,invisible,{}).outcomes[0];
  expect(result.c.hp).toBe(59);
  undo(result.c);
});
