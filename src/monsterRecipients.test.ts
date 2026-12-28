import {expect,it} from "vitest";
import {parseCreature} from "./monsterParse";
import {recipients,grantedOptions} from "./battle/grantedAction";
import {checkRequirements,monsterHitPush} from "./battle/monsterAttack";
import {powerEntry} from "./battle/powerEntry";
import {applySegmentEffects} from "./battle/segmentEffects";
import {snapshotBefore,restoreCombatants} from "./battle/combatantUndo";
import {planBoundary,applyBoundary} from "./app/turnBoundary";
import {defaultAuto} from "./uiPrefs";
import type {AttackOption,Combatant,UndoUnit} from "./types";

// samples-whotarget-20261229 白名单原文。补全 HTML 和未提供的动作栏、频率。
const samples=[
  ["MM3","堕落魔","审判堕落（心灵）","效果：该堕落魔 10 格内的一个盟友或一个被支配的生物对一个由该堕落魔选择的生物进行一次近战基本攻击。若该攻击命中，则该攻击的目标定身（豁免终止）。"],
  ["MM2","灰袋兽","躯体横甩（武器）","触发：在该灰袋兽有擒抱生物的时候该灰袋兽被一个敌人的近战攻击命中时。 攻击（直觉反应）：近战 1（以触发的敌人为目标）+22 vs. 反射 命中：2d12 + 8伤害，且该灰袋兽推动目标 4格。那个被擒抱的生物受到该攻击所造成伤害的一半伤害。"],
  ["MM3","堕落魔","支配堕落（魅惑）","效果：该堕落魔 10 格内的一个承受着持续心灵伤害的敌人被支配直到其下回合结束。"],
  ["MM2","灰袋兽","双重攻击","该灰袋兽进行两次爪击攻击。如果这两次攻击都命中同一个目标，则目标受到 10点持续伤害（豁免终止）。"],
];
function parse(index:number) {
  const [source,name,title,raw]=samples[index];
  const section=index===1?"触发动作":"标准动作";
  const freq=index===1?"随意（要求有一个被擒抱的生物）":"随意";
  // 同卡子攻击须有唯一引用才能绑定。样本未提供爪击数值，仅补执行层占位。
  const child=index===3?'<div class="bold bg-power">爪击 ✦ 随意</div><div class="description">攻击：近战 1（一个生物）+5 vs. AC 命中：1d6伤害。</div>':"";
  return parseCreature({source,name,id:name,category:"creature",tags:[],
    sourceText:'<div>生命值 100</div><div class="bg-category">'+section+'</div>'+
      '<div class="bold bg-power">'+title+' ✦ '+freq+'</div><div class="description">'+raw+'</div>'+child})!.attacks[0];
}

// 执行层桩，受令者自带两种基本攻击。
function unit(cid:string,x:number,team="blue"):Combatant {
  return {cid,name:cid,pos:{x,y:1},size:1,kind:"monster",team,hp:100,maxHp:100,bloodied:50,tempHp:0,
    conditions:[],attacks:["近战1","远程10"].map((range,i)=>({key:i?"basic-ranged":"basic-melee",name:range,
      range,kind:"standard",attack:5,defense:"ac",target:"一个生物",damageExpr:"1d6",effectText:""}))} as unknown as Combatant;
}
const source=unit("s",0,"red"),ally=unit("a",1,"red"),actor=unit("b",2),target=unit("t",3);
const walls=new Set<string>();
function resolve(p:AttackOption,user:Combatant,victim:Combatant,hit=true) {
  const before={before:{}} as UndoUnit;
  const changed=new Map<string,Combatant>();
  snapshotBefore(before,[user,victim],victim.cid);
  applySegmentEffects([{cid:victim.cid,hit,crit:false}],changed,[user,victim],user,user.cid,p);
  const after=changed.get(victim.cid)??victim;
  expect(restoreCombatants([after],new Map(Object.entries(before.before)),new Map())).toEqual([victim]);
  return after;
}

it("审判堕落只授权范围内的盟友或被支配者，受令攻击命中才定身",()=>{
  const p=parse(0);
  expect(p.coverage).toBe("partial");
  expect(powerEntry(p,[p]).kind).toBe("recipients");
  expect(p.unparsed?.join("")).toContain("若该攻击命中，则该攻击的目标定身（豁免终止）");
  expect(p.effectSpecs).toEqual([]);
  expect(p.multiRefs).toBeUndefined();
  const controlled:Combatant={...actor,conditions:["dominated"]};
  const units=[source,ally,controlled,target,unit("far",11,"red")];
  expect(recipients(source,p.recipients!,units,walls)).toEqual([ally,controlled]);
  const order={source:source.cid,actor:actor.cid,rule:p.grant!};
  expect(grantedOptions({...order,actor:ally.cid},units,walls,true)?.attacks.some(a=>a.target===controlled)).toBe(true);
  const attacks=grantedOptions(order,units,walls,true)!.attacks;
  expect(attacks.map(a=>a.attack.key)).toEqual(["basic-melee","basic-melee"]);
  const attack=attacks.find(a=>a.target===target)!.attack;
  expect(resolve(attack,controlled,target,false)).toEqual(target);
  const after=resolve(attack,controlled,target);
  expect(after.conditions).toEqual(["immobilized"]);
  expect(after.condUntil?.immobilized?.saveOn).toBe("end");
  expect(controlled.conditions).toEqual(["dominated"]);
  expect(controlled.attacks[0].effectSpecs).toBeUndefined();
  expect(grantedOptions(order,[source,actor,target],walls,true)).toBeUndefined();
  expect(grantedOptions(order,[source,{...controlled,conditions:["dominated","stunned"]},target],walls,true)).toBeUndefined();
});

it("躯体横甩保留攻击和推动，旁人的半伤单独裁决，按擒抱来源检查前提",()=>{
  const p=parse(1);
  expect(p).toMatchObject({attack:22,damageExpr:"2d12+8",coverage:"partial",triggerAction:"直觉反应"});
  expect(p.usageReview).toBeUndefined();
  expect(monsterHitPush(p)?.value).toBe(4);
  expect(p.effectSpecs).toMatchObject([{kind:"push",value:4,when:"hit"},{kind:"manual",when:"hit"}]);
  expect(p.unparsed?.join("")).toContain("那个被擒抱的生物受到该攻击所造成伤害的一半伤害");
  const held:Combatant={...actor,conditions:["grabbed"],condUntil:{grabbed:{at:"end",appliedBy:source.cid}}};
  expect(checkRequirements(source,p,[held]).unmet).toEqual([]);
  expect(checkRequirements(ally,p,[held]).unmet).toHaveLength(1);
  expect(checkRequirements(source,p,[{...held,condUntil:undefined}]).unknown).toHaveLength(1);
  expect(resolve(p,source,target).conditions).toEqual([]);
});

it("支配堕落只选持续心灵伤害的敌人，保留原伤害，到目标下回合结束解除",()=>{
  const p=parse(2);
  expect(powerEntry(p,[p]).kind).toBe("recipients");
  expect(p.effectSpecs).toMatchObject([{kind:"condition",condition:"dominated",untilTargetEnd:true,duration:"直到其下回合结束"}]);
  expect(p.coverage).toBe("fully");
  expect(p.damageExpr).toBe("");
  expect(p.damageType).toBeUndefined();
  const hurt=(c:Combatant,type="心灵"):Combatant=>({...c,ongoingDamage:[{type,value:5,saveOn:"end"}]});
  const eligible=hurt(target,"psychic");
  expect(recipients(source,p.recipients!,[source,hurt(ally),actor,hurt(unit("f",4),"fire"),eligible,
    hurt(unit("in",10)),hurt(unit("out",11))],walls).map(c=>c.cid)).toEqual(["t","in"]);
  const after=resolve(p,source,eligible);
  expect(after.conditions).toEqual(["dominated"]);
  expect(after.ongoingDamage).toEqual(eligible.ongoingDamage);
  expect(after.condUntil?.dominated).toMatchObject({source:target.cid,at:"end",phase:1,appliedBy:source.cid});
  function end(unit:Combatant,active:string) {
    const input={turnOrder:[active],turnIndex:0,round:1,combatants:[source,unit],
      mapCols:12,mapRows:5,obstacles:walls,zones:[],settings:{auto:defaultAuto(),manualMode:false}};
    const initial=planBoundary(input,"end");
    const plan=initial?.kind==="prompt"?planBoundary(input,"end",{order:initial.items.map(i=>i.id),declined:[]}):initial;
    if (plan?.kind!=="ready") throw Error("未进入回合结束结算");
    return applyBoundary(plan,1,()=>({expr:"1d20",value:2,manual:false,modifier:0,total:2} as
      ReturnType<typeof import("./battle/saveRoll").saveRoll>)).combatants.find(c=>c.cid===unit.cid)!;
  }
  const still=end(after,source.cid);
  expect(still.conditions).toContain("dominated");
  expect(end(still,target.cid).conditions).not.toContain("dominated");
});

it("双重攻击保留两次爪击和同目标命中条件",()=>{
  expect(parse(3)).toMatchObject({coverage:"partial",multiRefs:[{name:"爪击",count:2}]});
});
