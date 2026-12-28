import {expect,it} from "vitest";
import {parseCreature} from "./monsterParse";

import {chargeAttackOf,clearExpiredAuraConditions,zoneExpired} from "./engine";
import {areaDamageBonus,damageRoll,initialAttackBonus,withSegmentDamage} from "./attackDamagePreview";
import {planAttack} from "./attackPlan";
import {chooseHitDamage} from "./battle/hitState";
import {checkRequirements,legalPush,replacementCharge} from "./battle/monsterAttack";
import {aimTargetSpec} from "./battle/segmentTargets";
import {applySegmentEffects} from "./battle/segmentEffects";
import {grantedOptions,recipients,shiftOrder} from "./battle/grantedAction";
import {resolveCombatantHitDamagesWithFlow} from "./battle/resolve";
import {applyOaDamage,detectMoveOA,settleOABatch} from "./battle/triggers";
import {restoreCombatants,snapshotBefore} from "./battle/combatantUndo";
import {visionBetween,zoneAroundTarget,zoneFog} from "./battle/vision";
import {attackAfterShift,planSelfMove} from "./battle/selfMove";
import {powerAction} from "./battle/powerEntry";
import {RollHistory} from "./rollHistory";
import type {AttackOption,AttackSegment,Combatant,TargetResolution,UndoUnit} from "./types";

// samples-stillopen-20261228 中的 MM1–3 原文，仅补解析所需的动作栏外壳。
const rows=[
  ["MM1","矮人战士","基本远程：弩（武器）","攻击：射程 30（一个生物）+8 vs. AC 命中：4点伤害，对没有掩蔽的目标则为 6点伤害。"],
  ["MM1","半身人骗子","短剑（武器）","攻击：近战 1（一个生物）+8 vs. AC 命中：1d6 + 4伤害，若该半身人攻击时对目标躲藏则为 4d6 + 8伤害。"],
  ["MM1","侏儒刺客","拳匕（武器）","攻击：近战 1（一个生物）+12 vs. AC 命中：2d6 + 8伤害，若该攻击终止了该侏儒的阴影形态，则为 4d6 + 8伤害。"],
  ["MM3","暗影傀儡师","暗影之触（黯蚀，结界）","攻击：近战 1（一个生物）+17 vs. 反射 命中：3d6 + 12黯蚀伤害，对看不见该暗影傀儡师的目标则为 3d6 + 17黯蚀伤害。 效果：该暗影傀儡师在目标的空间和每个邻接它的格子生成一个结界。该结界是轻度模糊的，且它持续直到该暗影傀儡师下回合结束。"],
  ["MM3","暗影傀儡师","暗影傀儡（魅惑，黯蚀）","攻击：近战 1（一个生物）+17 vs. 意志 命中：2d6 + 5黯蚀伤害，对看不见该暗影傀儡师的目标则为 2d6 + 10黯蚀伤害。目标被支配直到它在不邻接该暗影傀儡师的情况下开始回合。"],
  ["MM1","豺狼人唤血者","爪击","攻击：近战 1（一个生物）+11 vs. AC 命中：2d6 + 7伤害，在该豺狼人重伤期间则为 2d6 + 9伤害。效果：该豺狼人标记目标直到该豺狼人下回合结束。"],
  ["MM1","灰狼","啮咬","攻击：近战 1（一个生物）+7 vs. AC 命中：1d6 + 5伤害，对倒地目标则为 2d6 + 5伤害。若该狼对目标有战斗优势，则目标倒地。效果：该狼快步最多四格。"],
  ["MM1","凶暴狼","啮咬","攻击：近战 1（一个生物）+10 vs. AC 命中：2d8 + 4伤害，对倒地目标则为 3d8 + 4伤害。若该狼对目标有战斗优势则目标倒地。"],
  ["MM1","耶诺古之牙","无情冲撞（武器）","该耶诺古之牙在该攻击前快步 2 格。 攻击：近战 1（一个生物）+12 vs. AC 命中：1d10 + 6 伤害（在重伤时则为 1d10 + 8 伤害），且该耶诺古之牙推动目标 1格。 效果：该耶诺古之牙 5 格内的一个盟友以一个自由动作快步 1格。"],
  ["MM3","暗王蛙","蛙跃","效果：该暗王蛙快步 3格，进行下述攻击，然后再快步 3格。攻击：近战 1（一个生物）+5 vs. 反射 命中：2d6 + 4伤害，在该暗王蛙重伤期间则为 2d12 + 4伤害。"],
  ["MM1","狂暴兽人","手斧（武器）","攻击：近战 1（一个生物）+9 vs. AC 命中：8伤害，冲锋攻击则为 12伤害。"],
  ["MM1","狂怒龙兽","耙抓冲锋","效果：该龙兽冲锋并对它的冲锋目标进行两次以下攻击代替近战基本攻击。攻击：近战 1（一个生物）+10 vs. AC（在该龙兽重伤期间则为+12 vs. AC） 命中：1d6 + 4伤害，在该龙兽重伤期间则为 1d6 + 6伤害。"],
  ["MM1","肉狂丧尸","木棒","攻击：近战 1（一个生物）+9 vs. AC 命中：1d8 + 6伤害，若该丧尸冲锋目标则为 2d8 + 6伤害。"],
  ["MM1","探战兽人","战斧（武器）","攻击：近战 1（一个生物）+8 vs. AC 命中：1d10 + 5伤害，冲锋攻击则为 1d10 + 10伤害。"],
  ["MM1","蝎尾狮先锋","爪击","攻击：近战 1（一个生物）+15 vs. AC 命中：2d10 + 7伤害，冲锋攻击则为 2d10 + 10伤害。效果：在该攻击之后，该蝎尾狮快步最多两格。"],
  ["MM1","狂怒龙兽","啮咬","攻击：近战 1（一个生物）+10 vs. AC（在该龙兽重伤期间则为+12 vs. AC） 命中：2d10 + 5伤害，在该龙兽重伤期间则为 2d10 + 7伤害。"],
  ["MM1","狂野狼人","爪击","前提：该狼人必须处于狼或狼人形态。攻击：近战 1（一个生物）+11 vs. AC 命中：2d8 + 3伤害，对重伤目标则为 2d8 + 8伤害，且目标倒地。"],
  ["MM1","狂野狼人","木棒（武器）","前提：该狼人必须处于人类或狼人形态。攻击：近战 1（一个生物）+11 vs. AC 命中：2d8 + 4伤害，对重伤目标则为 2d8 + 9伤害。"],
  ["MM1","石像鬼投石者","投石风暴","攻击：区域 10 爆发 1（范围内所有生物）+18 vs. AC 命中：2d6 + 7伤害，对处于爆发起始格的目标则为 2d6 + 12伤害。失手：一半伤害。"],
  ["MM1","幼年红龙","龙息（火焰）","攻击：近程冲击 5（范围内所有生物）+10 vs. 反射 命中：2d12 + 7火焰伤害，若该龙处于重伤则为 2d12 + 17火焰伤害。失手：一半伤害。"],
  ["MM2","机关人野蛮人","野蛮扫荡（武器）","攻击：近程爆发 1（爆发内所有生物）+10 vs. AC 命中：1d8 + 6 伤害（重伤则为 1d8 + 14）。 失手：4点伤害。"],
];
function parse(i:number,raw=rows[i][3]) {
  const [source,name,title]=rows[i];
  return parseCreature({source,name,id:name,category:"",tags:[],
    sourceText:'<div>生命值 100</div><div class="bg-category">标准动作</div>'+
      '<div class="bold bg-power">'+title+' ✦ 随意</div><div class="description">'+raw+'</div>'})!.attacks[0];
}
const choices=["6","4d6+8","4d6+8","3d6+17","2d6+10","2d6+9","2d6+5","3d8+4","1d10+8","2d12+4",
  "12","1d6+6","2d8+6","1d10+10","2d10+10","2d10+7","2d8+8","2d8+9","2d6+12","2d12+17","1d8+14"];
it.each(rows.map(([book,name,title],i)=>[i,book,name,title] as const))("#%i %s %s %s 读取替换式与裁决范围",i=>{
  const p=parse(i);
  expect(p.damageReplacement?.expr,JSON.stringify(p.unparsed)).toBe(choices[i]);
  expect(p.coverage).toBe(i===1 || i===2?"partial":"fully");
});
function unit(cid:string,x:number,team:string) {
  return {cid,name:cid,team,size:1,kind:"monster",hp:100,maxHp:100,bloodied:50,tempHp:0,ac:10,ref:10,
    speed:6,conditions:[],attacks:[],pos:{x,y:3}} as unknown as Combatant;
}
const actor=unit("a",3,"red"),target=unit("t",4,"blue"),wounded={...actor,hp:50};
const scene={cols:10,rows:10,combatants:[actor,target],fog:{},obstacles:new Set<string>()};
function undo(next:Combatant,original=target) {
  const entry={before:{}} as UndoUnit;
  snapshotBefore(entry,[original],original.cid);
  expect(restoreCombatants([next],new Map(Object.entries(entry.before)),new Map())).toEqual([original]);
}
function resolve(t:Partial<TargetResolution>,power:AttackOption,source=actor,unit=target) {
  const result={cid:unit.cid,hit:true,damageTotal:0,...t} as TargetResolution;
  const {outcomes}=resolveCombatantHitDamagesWithFlow([result],()=>unit,()=>null,source,{type:power.damageType});
  const changed=new Map(outcomes.map(h=>[h.c.cid,h.c]));
  applySegmentEffects([result],changed,[source,unit],source,source.cid,power);
  const next=changed.get(unit.cid)??unit;
  undo(next,unit);
  return next;
}
function opportunity(p:AttackOption,source=actor) {
  return settleOABatch([{enemyCid:actor.cid,power:p,fromCell:target.pos!,atIndex:0}],target,
    {...scene,combatants:[source,target]},{d20:()=>20,damage:()=>{throw Error("重击不掷骰")}}).results[0];
}
it.each([10,12,13,14])("冲锋采用替换式，普通攻击和借机仍用基础式 #%i",i=>{
  const p=parse(i);
  const charge=chargeAttackOf({...actor,attacks:[p]});
  expect(charge.attack).toBe(p.attack!+1);
  expect(chooseHitDamage(charge,actor,target,{...scene,mode:"charge"}).expr).toBe(choices[i]);
  expect(chooseHitDamage(p,actor,target,{...scene,mode:"normal"}).expr).toBe(p.damageExpr);
  expect(chooseHitDamage(p,actor,target,scene).coverage).toBe("partial");
  const r=opportunity(p);
  expect(r.damageExpr).toBe(p.damageExpr);
  const next=applyOaDamage(target,[r],"oa").next;
  expect(next.hp).toBe(100-r.rawDamage!);
  undo(next);
  expect(p.effectSpecs).toBeUndefined();
});
it("移动借机按近战射程选招，冲锋式不串入借机，借机专用式不串入反应",()=>{
  // 样本只给了威能正文，这里另补近战基本攻击元数据验证选招。
  const p={...parse(10),basicMode:"melee" as const};
  const ctx={...scene,combatants:[{...actor,attacks:[parse(11),p]},target]};
  const provokers=detectMoveOA(target,[{x:5,y:3}],ctx);
  expect(provokers.map(r=>r.power)).toEqual([p]);
  const roll={d20:()=>20,damage:()=>0};
  expect(settleOABatch(provokers,target,ctx,roll).results[0].rawDamage).toBe(8);
  const only=parse(10,rows[10][3].replace("冲锋攻击","借机攻击").replace("12伤害","15伤害"));
  expect(only.damageReplacement).toMatchObject({expr:"15"});
  expect(only.coverage).toBe("fully");
  expect(only.unparsed).toBeUndefined();
  expect(opportunity(only).rawDamage).toBe(15);
  expect(chooseHitDamage(only,actor,target,{...scene,mode:"normal"}).expr).toBe("8");
});
it("同一冲锋目标两次检定，重伤攻值、替换伤害和重击随段结算",()=>{
  const p=parse(11),charge=replacementCharge(p,[p])!;
  expect(charge.multiHits).toBe(2);
  expect(aimTargetSpec(charge).perSegment).toBeUndefined();
  expect(powerAction(actor,charge,true)).toBeNull();
  expect(initialAttackBonus(charge,wounded)).toBe(12);
  const plan=planAttack(charge,[p],1);
  if (typeof plan==="string") throw Error(plan);
  const expr=chooseHitDamage(plan,wounded,target).expr!;
  const stats={...plan,attackBonus:12,damageExpr:expr};
  const segments=Array.from({length:plan.multiHits!},(_,i)=>{
    const roll=damageRoll(stats,!!i,()=>({total:9,parts:[3]}));
    return withSegmentDamage({n:i+1,hit:true,crit:!!i} as AttackSegment,stats,false,true,0,roll);
  });
  expect(segments.map(s=>s.damage)).toEqual([9,12]);
  expect(resolve({segments,damageTotal:21},charge,wounded).hp).toBe(79);
  expect(opportunity(parse(15))).toMatchObject({attackBonus:10,rawDamage:25});
  expect(opportunity(parse(15),wounded)).toMatchObject({attackBonus:12,rawDamage:27});
});
it.each([16,17])("形态任选其一，未知时交 DM，重伤以目标为准 #%i",i=>{
  const p=parse(i);
  for (const currentForm of ["狼","人类形态","狼人形态"]) {
    const check=checkRequirements({currentForm},p);
    expect(check.unmet.length).toBe(currentForm===(i===16?"人类形态":"狼")?1:0);
  }
  expect(checkRequirements({},p).unknown).toHaveLength(1);
  expect(chooseHitDamage(p,wounded,target).expr).toBe(p.damageExpr);
  expect(chooseHitDamage(p,actor,{...target,hp:50}).expr).toBe(choices[i]);
  expect(resolve({damageTotal:6},p).conditions.includes("prone")).toBe(i===16);
});
it("重伤火焰替换与失手半伤按抗性后折半，固定失手不折半，杂兵免疫失手伤害",()=>{
  const breath=parse(19),sweep=parse(20);
  expect(breath.halfDamageOnMiss).toBe(true);
  expect(chooseHitDamage(breath,wounded,target).expr).toBe("2d12+17");
  expect(resolve({hit:false,half:true,halfAfterMods:true,damageTotal:26},breath,wounded,
    {...target,resistances:{fire:3}}).hp).toBe(89);
  expect(chooseHitDamage(sweep,wounded,target).expr).toBe("1d8+14");
  const miss={hit:false,fixedMiss:true,damageTotal:sweep.fixedMissDamage};
  expect(resolve(miss,sweep,wounded).hp).toBe(96);
  expect(resolve(miss,sweep,wounded,{...target,tier:"杂兵"}).hp).toBe(100);
});
it("爆发按足迹判起始格，共用一组骰，命中和失手分别修正",()=>{
  const p=parse(18),ctx={...scene,anchor:{x:5,y:4}};
  const book=new RollHistory(()=>0);
  const total=book.read("共享",p.damageExpr)!.total;
  const big={...target,size:2};
  const expr=chooseHitDamage(p,actor,big,ctx).expr!;
  expect(expr).toBe("2d6+12");
  expect(chooseHitDamage(p,actor,target,scene).coverage).toBe("partial");
  expect(areaDamageBonus(p,chooseHitDamage(p,actor,target,ctx).expr!)).toBe(0);
  expect(resolve({hit:false,half:true,halfAfterMods:true,damageTotal:total+areaDamageBonus(p,expr)},p,actor,big).hp).toBe(93);
  expect(resolve({damageTotal:total},p).hp).toBe(91);
  expect(book.history()).toHaveLength(1);
});
it("独立标记失手也生效，在来源下回合结束清除",()=>{
  const p=parse(5);
  expect(chooseHitDamage(p,wounded,target).expr).toBe("2d6+9");
  const c=resolve({hit:false},p);
  expect(c.condUntil?.marked?.markerId).toBe(actor.cid);
  const turn=clearExpiredAuraConditions([c],actor.cid,"end");
  expect(turn[0].conditions).toContain("marked");
  expect(clearExpiredAuraConditions(turn,actor.cid,"end")[0].conditions).not.toContain("marked");
});
it.each([6,7])("攻击前倒地决定骰式，战优和命中共同决定击倒 #%i",i=>{
  const p=parse(i);
  expect(chooseHitDamage(p,actor,target).expr).toBe(p.damageExpr);
  expect(chooseHitDamage(p,actor,{...target,conditions:["prone"]}).expr).toBe(choices[i]);
  expect(resolve({combatAdvantage:true},p).conditions).toEqual(["prone"]);
  expect(resolve({combatAdvantage:false},p).conditions).toEqual([]);
  expect(resolve({hit:false,combatAdvantage:true},p).conditions).toEqual([]);
});
it("前置快步沿用路径与动作，后续快步各自限距，推移与盟友快步分开",()=>{
  const field={...scene,chasm:new Set<string>(),water:new Set<string>(),traps:new Set<string>(),difficult:new Set<string>()};
  for (const [i,distance] of [[8,2],[9,3]]) {
    const p=parse(i);
    expect(p.shiftBefore).toBe(distance);
    const move=p;
    expect(powerAction(actor,attackAfterShift(p),true)).toBeNull();
    expect(attackAfterShift({...p,freq:"遭遇",roundLimit:1})).toMatchObject({freq:undefined,roundLimit:undefined});
    expect(planSelfMove(actor,move,{x:3-distance,y:3},field)).toMatchObject({kind:"shift",budget:{standard:false}});
    expect(typeof planSelfMove(actor,move,{x:3,y:4+distance},field)).toBe("string");
  }
  for (const [i,distance] of [[6,4],[9,3],[14,2]]) {
    const order=shiftOrder(parse(i),actor.cid)!;
    expect(grantedOptions(order,scene.combatants,scene.obstacles,true)).toMatchObject({shift:distance,attacks:[]});
  }
  const p=parse(8),ally=unit("c",8,"red"),order=shiftOrder(p,actor.cid)!;
  expect(p.effectSpecs).toMatchObject([{kind:"push",when:"hit",value:1}]);
  expect(legalPush(actor,target,{x:5,y:4},1)).toBe(true);
  expect(legalPush(actor,target,{x:4,y:4},1)).toBe(false);
  expect(legalPush(actor,target,{x:6,y:3},1)).toBe(false);
  expect(order).toMatchObject({allyWithin:5,rule:{shift:1,cost:"free"}});
  expect(recipients(actor,{distance:order.allyWithin!,max:1,alliesOnly:true},[actor,ally,target],scene.obstacles)).toEqual([ally]);
});
it("结界按目标空间外扩，保留重雾，至施放者下回合结束",()=>{
  const p=parse(3);
  const z=zoneAroundTarget(p,actor.cid,{...target,size:2},10,10,1,0,"z")!;
  expect(z.cells).toHaveLength(16);
  expect(zoneExpired(z,{round:1,turnIndex:0})).toBe(false);
  expect(zoneExpired(z,{round:2,turnIndex:0})).toBe(true);
  const fog=zoneFog({"3,2":"heavy"},[z]);
  expect(fog["3,2"]).toBe("heavy");
  expect(visionBetween({pos:actor.pos!,size:1},{pos:target.pos!,size:1},scene.obstacles,fog).conceal).toBe("partial");
  expect(zoneFog({},[])).toEqual({});
});
it("支配仅在目标回合开始且不邻接时解除，缺失坐标不猜测",()=>{
  const p=parse(4);
  for (const i of [3,4]) {
    expect(chooseHitDamage(parse(i),actor,target,scene).expr).toBe(parse(i).damageExpr);
    expect(chooseHitDamage(parse(i),actor,{...target,conditions:["blinded"]},scene).expr).toBe(choices[i]);
  }
  const c=resolve({damageTotal:8},p);
  const far={...actor,pos:{x:1,y:3}};
  expect(c.conditions).toContain("dominated");
  expect(clearExpiredAuraConditions([c,actor],c.cid,"start")[0]).toBe(c);
  expect(clearExpiredAuraConditions([c,{...actor,pos:null}],c.cid,"start")[0]).toBe(c);
  expect(clearExpiredAuraConditions([c,far],c.cid,"end")[0]).toBe(c);
  expect(clearExpiredAuraConditions([c,far],c.cid,"start")[0].conditions).toEqual([]);
});
it("未读完的前提、附效、环境与共享骰变更留给 DM，不提交一半的规则",()=>{
  for (const [i,word,other] of [
    [15,"在该龙兽重伤期间则为+12","在目标重伤期间则为+12"],
    [17,"人类或狼人","人类且狼人"],
    [14,"最多两格","最多两格并发动攻击"],
    [18,"2d6 + 12","3d6 + 12"],
    [19,"一半伤害","一半伤害，且目标倒地"],
    [10,"冲锋攻击","水下攻击"],
  ] as const) {
    const p=parse(i,rows[i][3].replace(word,other));
    expect(p.damageReplacement).toBeUndefined();
    expect(p.bloodiedAttack).toBeUndefined();
    expect(p.shiftAfter).toBeUndefined();
    expect(p.coverage).not.toBe("fully");
  }
});
it("数据改变条件主体和附效，仍用同一结算与撤回路径",()=>{
  const p=parse(7,rows[7][3].replace("对倒地目标","在该狼重伤期间"));
  const q=parse(7,rows[7][3].replace("若该狼对目标有战斗优势则目标倒地。","目标被支配直到它在不邻接该狼的情况下开始回合。"));
  for (const [power,source,unit,cond] of [
    [p,wounded,target,"prone"],
    [q,actor,{...target,conditions:["prone"]} as Combatant,"dominated"],
  ] as const) {
    const expr=chooseHitDamage(power,source,unit).expr!;
    expect(expr).toBe("3d8+4");
    const roll=damageRoll({...power,damageExpr:expr},true,()=>null);
    const next=resolve({crit:true,combatAdvantage:true,damageTotal:roll.total},power,source,unit);
    expect(next.hp).toBe(72);
    expect(next.conditions).toContain(cond);
  }
});
it("掩蔽按目标掩护判定，隐形不能证明躲藏或本次攻击终止形态",()=>{
  const p=parse(0);
  expect(chooseHitDamage(p,actor,target,{...scene,cover:{t:"none"}}).expr).toBe("6");
  expect(chooseHitDamage(p,actor,target,{...scene,cover:{t:"partial"}}).expr).toBe("4");
  expect(chooseHitDamage(p,actor,target,scene).coverage).toBe("partial");
  for (const i of [1,2]) {
    const source={...actor,currentForm:"阴影形态",effects:[{kind:"buff",label:"隐形"}]} as Combatant;
    expect(chooseHitDamage(parse(i),source,target,scene).coverage).toBe("partial");
    expect(chooseHitDamage(parse(i),source,target,scene,true).expr).toBe(choices[i]);
    expect(chooseHitDamage(parse(i),source,target,scene,false).expr).toBe(parse(i).damageExpr);
  }
});
