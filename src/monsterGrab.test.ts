import {expect,it} from "vitest";
import {parseCreature} from "./monsterParse";
import {checkRequirements} from "./battle/monsterAttack";
import {applySegmentEffects} from "./battle/segmentEffects";
import {resolveCombatantHitDamagesWithFlow,splitAttackSpecs} from "./battle/resolve";
import {settleTurnEndWithFlow} from "./battle/turnFlow";
import {snapshotBefore,restoreCombatants} from "./battle/combatantUndo";
import {escapeGrab,releaseGrab} from "./engine";
import type {AttackOption,Combatant,TargetResolution,UndoUnit} from "./types";

// samples-grapple-20261229 的六段原文。只补解析所需的 HTML 外壳。
const cards=[
  ["MM1","夺心魔奴隶主","触手","前提：该夺心魔必须没有擒抱生物。 攻击：近战 1（一个生物）+17 vs. 反射（该攻击必然命中晕眩或震慑的目标）命中：3d6 + 5伤害，且若该夺心魔没有擒抱生物则它擒抱目标（挣脱 DC21）。"],
  ["MM3","镰虾粉碎者","爪击","攻击：近战 1（一个生物）+9 vs. AC 命中：1d12 + 2伤害，且该镰虾粉碎者擒抱目标。该镰虾粉碎者同一时间内只能擒抱一个生物。 次要维持：该镰虾粉碎者维持擒抱，且被擒抱的生物受到 1d6 + 3伤害。"],
  ["MM3","史拉金蟾","腐蚀伪足（强酸，医疗）","前提：该史拉金蟾必须受羊膜转化的影响。 触发：一个邻接该史拉金蟾的敌人移动或进行攻击。攻击（借机动作）：近战 1（触发的敌人）+25 vs. AC 命中：1d6 + 8强酸伤害，且该史拉金蟾擒抱目标。 次要维持：该史拉金蟾维持其所有的擒抱，且每个被该史拉金蟾擒抱的生物受到 2d6 + 8强酸伤害。每有一个该史拉金蟾擒抱的生物该史拉金蟾便恢复 5点生命值。"],
  ["MM3","泽希尔的盘绕者","击打","攻击：近战 3（一个生物）+31 vs. AC 命中：3d10 + 10伤害，且该泽希尔的盘绕者拉动目标 2 格并擒抱它。该泽希尔的盘绕者在同一时间内只能擒抱一个生物。"],
  ["MM3","泽希尔的盘绕者","碾碎盘绕","攻击：近战 3（一个被该泽希尔的盘绕者擒抱的生物）+31 vs. 强韧 命中：40点伤害，且目标晕眩直到该泽希尔的盘绕者下回合结束。"],
  ["MM1","夺心魔奴隶主","大脑控制","攻击：近战 1（一个被该夺心魔擒抱的生物）+17 vs. 强韧 命中：4d6 + 10伤害，且目标震慑直到它不再被该夺心魔擒抱。若该攻击使目标的生命值降到 0或更低，则该夺心魔选择下列的一个。 食脑（医疗）：目标死亡，且该夺心魔恢复 20点生命值。 奴隶改造（魅惑）：代替生命值降到 0或更低，目标的生命值残存 1点。它被支配直到该夺心魔死亡。"],
] as const;

function parse(i:number) {
  const [source,name,title,raw]=cards[i];
  const section=raw.includes("触发：")?"触发动作":"标准动作";
  return parseCreature({source,name,id:name,category:"",tags:[],
    sourceText:'<div>生命值 100</div><div class="bg-category">'+section+'</div>'+
      '<div class="bold bg-power">'+title+' ✦ 随意</div><div class="description">'+raw+'</div>'})!.attacks[0];
}
function unit(cid:string) {
  return {cid,name:cid,size:1,kind:"monster",hp:100,maxHp:100,bloodied:50,tempHp:0,
    conditions:[],attacks:[],pos:{x:0,y:0}} as unknown as Combatant;
}
const actor=unit("source"),first=unit("first"),second=unit("second");
function resolve(p:AttackOption,targets=[first],others:Combatant[]=[],hit=true) {
  const rows=targets.map(c=>({cid:c.cid,hit,crit:false,damageTotal:hit?12:0} as TargetResolution));
  const {outcomes}=resolveCombatantHitDamagesWithFlow(rows,cid=>targets.find(c=>c.cid===cid),()=>null,actor,{type:p.damageType});
  const changed=new Map(outcomes.map(o=>[o.c.cid,o.c]));
  const notes=applySegmentEffects(rows,changed,[actor,...targets,...others],actor,actor.cid,p);
  return {get:(c:Combatant)=>changed.get(c.cid)??c,notes};
}

it.each([0,1,2,3])("原文 #%i 只在命中时写入擒抱来源，伤害和状态一起撤回",i=>{
  const p=parse(i);
  expect(p.damageExpr).toBe(["3d6+5","1d12+2","1d6+8","3d10+10"][i]);
  expect(p.effectSpecs?.filter(e=>e.onResolve)).toMatchObject([
    {kind:"condition",condition:"grabbed",when:"hit",grab:{}}
  ]);
  expect(resolve(p,[first],[],false).get(first).conditions).toEqual([]);
  const entry={before:{}} as UndoUnit;
  snapshotBefore(entry,[first],first.cid);
  const held=resolve(p).get(first);
  expect(held).toMatchObject({hp:88,conditions:["grabbed"],condUntil:{grabbed:{appliedBy:actor.cid,manualRemoval:true}}});
  expect(held.condUntil?.grabbed?.saveOn).toBeUndefined();
  const end=settleTurnEndWithFlow(held,[held],[first.cid],1,()=>{throw Error("没有自动挣脱")});
  expect(end.next.conditions).toContain("grabbed");
  expect(restoreCombatants([held],new Map(Object.entries(entry.before)),new Map())).toEqual([first]);
});
it("触手在宣告与命中分别检查擒抱，挣脱 DC21 释放名额",()=>{
  const p=parse(0);
  expect(p.coverage).toBe("partial");
  expect(p.unparsed?.join()).toContain("必然命中");
  expect(p.unparsed?.join()).not.toContain("若该夺心魔没有擒抱生物");
  const held=resolve(p).get(first);
  expect(checkRequirements(actor,p,[held]).unmet).toEqual(["没有擒抱生物"]);
  expect(checkRequirements(unit("other"),p,[held]).unmet).toEqual([]);
  expect(resolve(p,[second],[held]).get(second).conditions).toEqual([]);
  expect(escapeGrab(held,20)).toBe(held);
  const free=escapeGrab(held,21);
  expect(free.conditions).toEqual([]);
  expect(checkRequirements(actor,p,[free])).toEqual({unmet:[],unknown:[]});
  expect(resolve(p,[second],[free]).get(second).conditions).toEqual(["grabbed"]);
});
it.each([1,2])("次要维持 #%i 独立待裁决，不在首次命中时追加束缚、伤害或治疗",i=>{
  const p=parse(i);
  expect(p.coverage).toBe("partial");
  expect(p.hit).not.toContain("维持");
  expect(p.sustain).toContain(i===1?"1d6 + 3":"恢复 5点生命值");
  expect(p.unparsed?.join()).toContain("次要维持："+p.sustain);
  expect(p.effectSpecs?.map(e=>e.condition)).toEqual(["grabbed"]);
  if (i===2) {
    expect(p.damageType).toBe("acid");
    expect(p.unparsed?.join()).toContain("羊膜转化");
    expect(resolve(p,[first,second]).get(second).conditions).toEqual(["grabbed"]);
  }
});
it.each([1,3])("上限 #%i 同次结算不超额，保留其余伤害，解除后可再次擒抱",i=>{
  const p=parse(i);
  const result=resolve(p,[first,second]);
  const held=result.get(first);
  expect(result.get(second)).toMatchObject({hp:88,conditions:[]});
  expect(result.notes.at(-1)?.parts.join()).toContain("上限");
  expect(checkRequirements(actor,p,[held]).unmet).toEqual([]);
  expect(releaseGrab(held,"other")).toBe(held);
  expect(resolve(p,[second],[releaseGrab(held,actor.cid)]).get(second).conditions).toEqual(["grabbed"]);
  const other={...actor,cid:"other"};
  const taken={...held,condUntil:{grabbed:{at:"end" as const,appliedBy:other.cid}}};
  expect(resolve(p,[second],[taken]).get(second).conditions).toEqual(["grabbed"]);
  expect(resolve(p,[taken]).get(taken).condUntil).toEqual(taken.condUntil);
});
it("击打保留拉动两格，来源不明时只暂停擒抱，移动确认不再挂状态",()=>{
  const p=parse(3);
  expect(p.coverage).toBe("fully");
  expect(p.forcedDist).toBe(2);
  expect(splitAttackSpecs(p.effectSpecs!.filter(s=>!s.onResolve)).hitSpecs).toMatchObject([{kind:"pull",value:2}]);
  const unknown:Combatant={...first,conditions:["grabbed"]};
  expect(checkRequirements(actor,parse(0),[unknown]).unknown).toEqual(["没有擒抱生物"]);
  const result=resolve(p,[second],[unknown]);
  expect(result.get(second)).toMatchObject({hp:88,conditions:[]});
  expect(result.notes[0].parts.join()).toContain("缺少擒抱者");
});
it("既有并行擒抱按实例检查，不能用同名来源或主条目代替",()=>{
  const previous:Combatant={...first,conditions:["grabbed"],condUntil:{grabbed:{
    at:"end",appliedBy:"other",parallel:[{at:"end",appliedBy:actor.cid}]
  }}};
  expect(checkRequirements(actor,parse(0),[previous]).unmet).toEqual(["没有擒抱生物"]);
  expect(resolve(parse(1),[second],[previous]).get(second).conditions).toEqual([]);
  const released=releaseGrab(previous,actor.cid);
  expect(released.conditions).toEqual(["grabbed"]);
  expect(resolve(parse(1),[second],[released]).get(second).conditions).toEqual(["grabbed"]);
});
it.each([4,5])("对照 #%i 被擒抱的目标限定不产生新擒抱",i=>{
  const p=parse(i);
  expect(p.coverage).toBe(i===4?"fully":"partial");
  expect(p.effectSpecs?.some(e=>e.grab)).toBe(false);
  expect(p.effectSpecs?.[0].condition).toBe(i===4?"dazed":"stunned");
});
