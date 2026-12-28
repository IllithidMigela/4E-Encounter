import {expect,it} from "vitest";
import {parseCreature} from "./monsterParse";
import {readCombinedDamage,readDamageChoice} from "./monsterChoice";
import {readCritical} from "./monsterDamage";
import {ongoingSave} from "./battle/ongoingSave";
import {settleTurnEndWithFlow} from "./battle/turnFlow";
import {applySegmentEffects} from "./battle/segmentEffects";
import {planBoundary,applyBoundary} from "./app/turnBoundary";
import {defaultAuto} from "./uiPrefs";
import {checkRequirements} from "./battle/monsterAttack";
import {escapeGrab,releaseGrab,toggleCondition} from "./engine";
import {tasks} from "./battle/ManualTurn";
import {riderRoll,withSegmentDamage} from "./attackDamagePreview";
import {hitExpression} from "./battle/hitState";
import {resolveCombatantHitDamagesWithFlow,packetDetailText} from "./battle/resolve";
import {applyOaDamage,settleOABatch} from "./battle/triggers";
import {snapshotBefore,restoreCombatants} from "./battle/combatantUndo";
import type {AttackOption,AttackSegment,Combatant,TargetResolution,UndoUnit} from "./types";

// 主管预导出 samples-dmgtypes-20261228，按原文补上最小 HTML 外壳。
const samples=[
  ["MM2","冬狼","啮咬（寒冷）","攻击：近战 1（一个生物）+19 vs. AC 命中：1d10 + 6 伤害以及 1d6寒冷伤害，对倒地目标则为 2d10 + 6 伤害以及 1d6寒冷伤害。"],
  ["MM2","霜猎者","啮咬（寒冷）","攻击：近战 2（一个生物）+22 vs. AC 命中：1d12 + 6 伤害以及 1d6寒冷伤害，对倒地目标则为 2d12 + 6 伤害以及 1d6 寒冷伤害。"],
  ["MM1","巨汉丧尸","击打","攻击：近战 2（一个生物）+9 vs. AC 命中：2d12 + 2伤害，对倒地目标或被另一个生物擒抱的目标则为 2d12 + 7伤害。"],
  ["MM1","老年红龙","啮咬（火焰）","攻击：近战 3（一个生物）+27 vs. AC 命中：2d10 + 6伤害。目标被擒抱且受到 15 点持续火焰伤害（若该龙处于重伤则为 25 点持续火焰伤害）直到该擒抱结束（挣脱 DC30）。"],
  ["MM1","网灭蜘蛛","啮咬（毒素）","攻击：近战 1（一个生物）+12 vs. AC 命中：1d8 + 6伤害，以及 5 点持续毒素伤害，若目标定身、受缚、震慑或昏迷则为 10 点持续毒素伤害（豁免终止）。"],
  ["MM1","幼年红龙","啮咬（火焰）","攻击：近战 2（一个生物）+12 vs. AC 命中：2d10 + 6伤害。目标被擒抱且受到 5 点持续火焰伤害（若该龙处于重伤则为 10 点持续火焰伤害）直到该擒抱终止（挣脱 DC19）。"],
  ["MM3","迪洛矮人钢铁护卫","钩刺（武器）","前提：该迪洛矮人钢铁护卫没有擒抱生物。攻击：近战 1（一个生物）+20 vs. AC 命中：2d8 + 5 伤害（对倒地的目标则为 2d8 + 10 伤害），且目标被擒抱。"],
];
function parse(i:number) {
  const [source,name,title,raw]=samples[i];
  return parseCreature({source,name,id:name,category:"",tags:[],
    sourceText:'<div>生命值 100</div><div class="bg-category">标准动作</div>'+
      '<div class="bold bg-power">'+title+' ✦ 随意</div><div class="description">'+raw+'</div>'})!.attacks[0];
}
function unit(cid:string) {
  return {cid,name:cid,size:1,kind:"monster",hp:100,maxHp:100,bloodied:50,tempHp:0,ac:10,
    conditions:[],attacks:[],pos:{x:0,y:0}} as unknown as Combatant;
}
const actor=unit("a"),target=unit("b");
const walls=new Set<string>();
const resolve=(c:Combatant,t:Partial<TargetResolution>,type?:string)=>
  resolveCombatantHitDamagesWithFlow([{cid:c.cid,hit:true,...t} as TargetResolution],()=>c,()=>null,actor,{type}).outcomes[0];
function undo(before:Combatant,after:Combatant) {
  const entry={before:{}} as UndoUnit;
  snapshotBefore(entry,[before],before.cid);
  expect(restoreCombatants([after],new Map(Object.entries(entry.before)),new Map())).toEqual([before]);
}
it.each([10,12])("MM2 倒地替换主骰 d%i，附伤仅一次，按段修正并撤回",sides=>{
  const p=parse(sides===10?0:1);
  expect(p.coverage).toBe("fully");
  expect(p.effectSpecs).toBeUndefined();
  expect(p.damageType).toBeUndefined();
  expect(hitExpression(p,actor,target)).toBe("1d"+sides+"+6");
  expect(hitExpression(p,actor,{...target,conditions:["prone"]})).toBe("2d"+sides+"+6");
  expect(p.additionalDamage).toEqual({expr:"1d6",type:"cold"});
  const extra=riderRoll(p,false,false,()=>4)!;
  const victim={...target,tempHp:3,resistances:{cold:2},vulnerabilities:{cold:1}};
  const hit=resolve(victim,{damageTotal:16,additionalDamage:extra as TargetResolution["additionalDamage"]});
  expect(hit.c).toMatchObject({hp:88,tempHp:0,conditions:[]});
  expect(hit.packets?.map(d=>d.damage.actual)).toEqual([12,3]);
  expect(packetDetailText(hit.packets!)).toBe("12 无类型 → 实扣 12；4 寒冰 → 抗力 -2 → 易伤 +1 → 实扣 3");
  undo(victim,hit.c);
  const {results}=settleOABatch([{enemyCid:"a",power:p,fromCell:actor.pos!,atIndex:0}],victim,
    {combatants:[actor,victim],cols:5,rows:5,obstacles:walls},{d20:()=>20,damage:()=>{throw Error("重击取最大值")}});
  expect(results[0].damage).toBe(sides+6+5);
  expect(applyOaDamage(victim,results,"oa").next.hp).toBe(100-(sides+6+5-3));
});
it("纯数据组合验证：同骰双类型只扣一次，两份不同类型独立抵抗、易伤",()=>{
  const p={attack:1,hit:"2d6 + 5 寒冷和暗蚀伤害"} as AttackOption;
  readCombinedDamage(p);
  expect(p.damageType).toBe("cold+necrotic");
  const c={...target,resistances:{cold:5},vulnerabilities:{necrotic:2}};
  expect(resolve(c,{damageTotal:12},p.damageType).c.hp).toBe(86);
  expect(resolve({...c,resistances:{cold:5,necrotic:3}},{damageTotal:12},p.damageType).c.hp).toBe(89);
  const segment=withSegmentDamage({hit:true,crit:false,damageType:"cold"} as AttackSegment,
    {attackBonus:1,defense:"ac",damageExpr:"2d6"},false,true,0,
    {total:8,parts:[],additionalDamage:{value:4,type:"necrotic"}});
  const hit=resolve(c,{damageTotal:12,segments:[segment]});
  expect(hit.packets?.map(d=>[d.damageType,d.damage.actual])).toEqual([["cold",3],["necrotic",6]]);
  expect(hit.c.hp).toBe(91);
  undo(c,hit.c);
});

function mount(p:AttackOption,source=actor,victim=target,hit=true) {
  const changed=new Map<string,Combatant>();
  applySegmentEffects([{cid:victim.cid,hit} as TargetResolution],changed,[source,victim],source,source.cid,p);
  return changed.get(victim.cid)??victim;
}
function boundary(c:Combatant,at:"start"|"end",value:number,expected:number,active=c) {
  const plan=planBoundary({turnOrder:[active.cid],turnIndex:0,round:1,combatants:active.cid===c.cid?[c]:[c,active],
    mapCols:10,mapRows:5,obstacles:walls,zones:[],settings:{auto:defaultAuto(),manualMode:false}},at);
  if (plan?.kind!=="ready") throw Error("未进入回合边界");
  let count=0;
  const result=applyBoundary(plan,1,()=>{
    count++;
    return {expr:"1d20",value,manual:false,modifier:0,total:value} as ReturnType<typeof import("./battle/saveRoll").saveRoll>;
  });
  expect(count).toBe(expected);
  return result.combatants.find(x=>x.cid===c.cid)!;
}
it.each([[3,30,15,25],[5,19,5,10]])("MM1 红龙 #%i 仅随擒抱结束，按命中前重伤取值",(i,dc,normal,bloodied)=>{
  const p=parse(i);
  expect(p.coverage).toBe("fully");
  expect(p.damageType).toBeUndefined();
  expect(mount(p,actor,target,false)).toBe(target);
  for (const [hp,value] of [[51,normal],[50,bloodied]]) {
    const hit=mount(p,{...actor,hp});
    expect(hit.conditions).toEqual(["grabbed"]);
    expect(hit.condUntil?.grabbed).toMatchObject({appliedBy:"a",escapeDC:dc,manualRemoval:true});
    expect(hit.ongoingDamage).toMatchObject([{value,type:"fire",saveOn:"grabEnd",sourceId:"a"}]);
    expect(tasks(hit,1).map(t=>t.kind)).toEqual(["damage"]);
    const tick=boundary(hit,"start",20,0);
    expect(tick.hp).toBe(100-value);
    expect(boundary(tick,"end",20,0).conditions).toContain("grabbed");
    expect(escapeGrab(tick,dc-1)).toBe(tick);
    expect(ongoingSave(tick,0,true).next).toBe(tick);
    expect(releaseGrab(tick,"other")).toBe(tick);
    expect(releaseGrab(tick,actor.cid)).toMatchObject({conditions:[],ongoingDamage:[]});
    const flow=settleTurnEndWithFlow(tick,[tick],["b"],1,()=>{throw Error("无独立豁免")});
    expect(flow.next.condUntil?.grabbed?.escapeDC).toBe(dc);
    expect(flow.next.ongoingDamage).toEqual(tick.ongoingDamage);
    const freed=escapeGrab(tick,dc);
    expect(freed).toMatchObject({conditions:[],ongoingDamage:[]});
    undo(tick,freed);
    const manual={...tick};
    toggleCondition(manual,"grabbed");
    expect(manual.ongoingDamage).toEqual([]);
    expect(tick.ongoingDamage).toHaveLength(1);
  }
});
it("MM1 巨汉丧尸：倒地或被另一生物擒抱才替换，不附加倒地",()=>{
  const p=parse(2);
  expect(p.coverage).toBe("fully");
  expect(mount(p)).toBe(target);
  expect(hitExpression(p,actor,target)).toBe("2d12+2");
  expect(hitExpression(p,actor,{...target,conditions:["prone"]})).toBe("2d12+7");
  const held=mount(parse(3));
  expect(hitExpression(p,actor,held)).toBe("2d12+2");
  expect(hitExpression(p,unit("c"),held)).toBe("2d12+7");
});
it("MM1 网灭蜘蛛：任一已有状态替换毒伤，普通命中不施加状态",()=>{
  const p=parse(4);
  expect(p.coverage).toBe("fully");
  expect(p.damageType).toBeUndefined();
  for(const key of [undefined,"immobilized","restrained","stunned","unconscious"] as const) {
    const hit=mount(p,actor,{...target,conditions:key?[key]:[]});
    expect(hit.conditions).toEqual(key?[key]:[]);
    expect(hit.ongoingDamage).toMatchObject([{type:"poison",value:key?10:5}]);
    expect(boundary(hit,"end",10,1).ongoingDamage).toEqual([]);
  }
});
it("MM3 钩刺：前提按擒抱者实例核实，倒地替换先于擒抱",()=>{
  const p=parse(6);
  expect(p.coverage).toBe("fully");
  expect(checkRequirements(actor,p,[target])).toEqual({unmet:[],unknown:[]});
  expect(hitExpression(p,actor,{...target,conditions:["prone"]})).toBe("2d8+10");
  const hit=mount(p);
  expect(hit.conditions).toEqual(["grabbed"]);
  expect(hit.condUntil?.grabbed).toMatchObject({appliedBy:"a",manualRemoval:true});
  expect(checkRequirements(actor,p,[hit]).unmet).toEqual(["没有擒抱生物"]);
  expect(checkRequirements(unit("other"),p,[hit]).unmet).toEqual([]);
  expect(boundary(hit,"end",20,0).conditions).toEqual(["grabbed"]);
  undo(target,hit);
});
it("独立规则片段：共同豁免只掷一次，失败保留，成功同步解除；来源期限跳过当前结束",()=>{
  function fragment(tail:string) {
    const hit="1d6伤害，且目标被擒抱"+tail;
    const p={attack:1,damageExpr:"1d6",effectText:"命中："+hit,hit,coverage:"fully"} as AttackOption;
    expect(readDamageChoice(p,"施法者")).toBeTruthy();
    return mount(p);
  }
  const held=fragment("且受到5点持续毒素伤害（豁免终止两者）");
  const alternate=settleTurnEndWithFlow(held,[held],["b"],1,()=>10);
  expect(alternate.next.conditions).toEqual([]);
  expect(alternate.next.ongoingDamage??[]).toEqual([]);
  const failed=boundary(held,"end",9,1);
  expect(failed.conditions).toEqual(["grabbed"]);
  expect(failed.ongoingDamage).toHaveLength(1);
  const saved=boundary(failed,"end",10,1);
  expect(saved).toMatchObject({conditions:[],ongoingDamage:[]});
  undo(failed,saved);
  const timed=fragment("直到该施法者下回合结束");
  const first=boundary(timed,"end",20,0,actor);
  expect(first.conditions).toContain("grabbed");
  expect(boundary(first,"end",20,0,actor).conditions).toEqual([]);
  expect(boundary(fragment("（豁免终止）"),"end",10,1).conditions).toEqual([]);
});

it("独立规则片段：持续伤害在前的共同豁免复用同一通道",()=>{
  const hit="1d6伤害，以及目标受到5点持续火焰伤害和被擒抱（豁免终止两者）";
  const p={attack:1,damageExpr:"1d6",effectText:hit,hit,effectSpecs:[
    {kind:"ongoing",raw:hit,value:5,type:"fire",saveOn:"end",when:"hit"},
    {kind:"condition",raw:hit,condition:"restrained",when:"hit"}
  ]} as AttackOption;
  readCritical(p,{});
  expect(p.effectSpecs).toHaveLength(1);
  const victim=mount(p);
  expect(victim.conditions).toEqual(["grabbed"]);
  expect(boundary(victim,"end",10,1)).toMatchObject({conditions:[],ongoingDamage:[]});
});
