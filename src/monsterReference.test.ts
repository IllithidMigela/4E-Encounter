import {expect,it} from "vitest";
import {parseCreature} from "./monsterParse";
import {planAttack} from "./attackPlan";
import {powerEntry} from "./battle/powerEntry";
import {segmentRange,targetRange} from "./battle/segmentTargets";
import {detectPowerOA} from "./battle/triggers";
import type {AttackOption,Combatant} from "./types";

// samples-multiref-20261229 的五条原文。动作栏、频率及未提供的子攻击数值仅作测试夹具。
const samples=[
  ["MM2","英雄杀手多头蛇蜥","多头蛇蜥狂怒","该英雄杀手多头蛇蜥进行五次啮咬攻击，它每多生出一个头再多加一次攻击（参照多头再生）。在一轮中被超过一次的啮咬攻击命中的目标受到 10 点额外伤害。"],
  ["MM1","矮人氏族守卫","近战/远程：二重锤击（武器）","效果：该矮人使用战锤然后使用飞锤。该矮人不会因使用这次飞锤而引发借机攻击。"],
  ["MM2","灰袋兽","双重攻击","该灰袋兽进行两次爪击攻击。如果这两次攻击都命中同一个目标，则目标受到 10点持续伤害（豁免终止）。"],
  ["MM1","穴居树绳妖","双重攻击","效果：该树绳妖使用两次触手攻击。"],
  ["MM2","恐怖守卫死亡使者","恐怖力场","该恐怖守卫死亡使者进行三次力场冲击攻击，每次攻击对不同的目标进行。"],
] as const;

function parse(i:number,children:string[],text:string=samples[i][3],firstRange="近战1") {
  const [source,name,title]=samples[i];
  const block=(label:string,body:string)=>`<div class="bold bg-power">${label}✦随意</div>
<div class="description">${body}</div>`;
  const sourceText=`<div class=creature>
<div class="bold font-size-h4 bg-title"><span>${name}</span><span>12级 蛮战</span></div>
<div><span>''生命值'' 140；''重伤'' 70</span><span>''先攻'' +11</span></div>
<div class="bold font-size-h4 bg-category">标准动作</div>
${block(title,text)}
${children.map((label,n)=>block(label,`攻击：${n?"射程 10":firstRange}（一个生物）+${12-n} vs. AC 命中：1d${n?6:8} + 3点伤害。`)).join("\n")}</div>`;
  return parseCreature({id:name,name,tags:[],source,category:"creature",sourceText})!.attacks;
}

function enter(attacks:AttackOption[]) {
  const entry=powerEntry(attacks[0],attacks);
  if (entry.kind!=="reference") throw Error(entry.kind);
  const plan=planAttack(entry.attack,attacks,1);
  if (typeof plan==="string") throw Error(plan);
  return {power:entry.attack,plan};
}

it.each([[0,"啮咬",5],[2,"爪击",2],[3,"触手",2],[4,"力场冲击",3]] as const)(
  "固定引用逐段展开，保留人工后果和分目标限制 #%i",(i,name,count)=>{
    const attacks=parse(i,[name]);
    const {power,plan}=enter(attacks);
    expect(attacks[0].coverage).toBe("partial");
    // 纯伤害夹具能让简单重复攻击在结算时升档，带人工后果的父项仍必须留在 partial。
    if (i===0 || i===2) expect(power.coverage).toBe("partial");
    expect(power.multiRefs).toEqual([{name,count}]);
    expect(plan.segRefs).toHaveLength(count);
    expect(plan.segRefs?.every(s=>s.label===name && s.damageExpr==="1d8+3" && !s.effectSpecs?.length)).toBe(true);
    expect(power.effectSpecs).toBeUndefined();
    expect(power.damageExpr).toBe("");
    if (i===0) expect(power.unparsed).toEqual([
      "它每多生出一个头再多加一次攻击（参照多头再生）。","在一轮中被超过一次的啮咬攻击命中的目标受到 10 点额外伤害。"]);
    else if (i===2) expect(power.unparsed).toEqual(["如果这两次攻击都命中同一个目标，则目标受到 10点持续伤害（豁免终止）。"]);
    else expect(power.unparsed).toBeUndefined();
    expect(!!power.multiSplit).toBe(i===4);
  });

function opportunities(power:AttackOption) {
  const actor={cid:"a",kind:"monster",size:1,pos:{x:1,y:1},conditions:[]} as unknown as Combatant;
  const enemy={...actor,cid:"b",kind:"pc",pos:{x:2,y:1},hp:20,
    attacks:[{name:"测试攻击",kind:"standard",attack:5,range:"近战1",defense:"ac",damageExpr:"1d6"}]} as Combatant;
  return detectPowerOA(actor,power,{combatants:[actor,enemy],cols:12,rows:12,obstacles:new Set()});
}

it("二重锤击按段瞄准，飞锤仅在本次连击中免借机",()=>{
  const attacks=parse(1,["战锤（武器）","飞锤（武器）"]);
  const {power,plan}=enter(attacks);
  expect(power.coverage).toBe("partial");
  expect(power.multiRefs).toEqual([{name:"战锤",count:1},{name:"飞锤",count:1,noOpportunity:true}]);
  expect(power.unparsed?.join("")).toContain("飞锤而引发借机攻击");
  expect(plan.segRefs).toMatchObject([
    {label:"战锤（武器）",attackBonus:12,damageExpr:"1d8+3"},
    {label:"飞锤（武器）",attackBonus:11,damageExpr:"1d6+3",noOpportunity:true}]);
  expect(plan.segRefs?.[0].noOpportunity).toBeUndefined();
  expect([0,1].map(i=>segmentRange(power,i))).toEqual(["近战1","射程 10"]);
  expect(targetRange(power,["a","b"],"b")).toBe("射程 10");
  expect(targetRange(power,["b","b"],"b")).toBe("近战1");
  expect(opportunities(power)).toHaveLength(0);
  expect(opportunities(plan)).toHaveLength(0);
  expect(opportunities(attacks[2])).toHaveLength(1);
});

it("更换武器和射程，另一段远程仍能引发借机，基本攻击前缀可绑定",()=>{
  const text=samples[1][3].replaceAll("战锤","短弓").replaceAll("飞锤","投矛");
  const {power,plan}=enter(parse(1,["基本远程：短弓（武器）","远程：投矛（武器）"],text,"远程 5"));
  expect(plan.segRefs?.map(s=>s.noOpportunity)).toEqual([undefined,true]);
  expect(opportunities(power)).toHaveLength(1);
  expect(opportunities(plan)).toHaveLength(1);
});

it("删去例外后，近战起手也不能抵消后续远程攻击的借机",()=>{
  const {power,plan}=enter(parse(1,["战锤","飞锤"],samples[1][3].split("。")[0]+"。"));
  expect(power.unparsed).toBeUndefined();
  expect(opportunities(power)).toHaveLength(1);
  expect(opportunities(plan)).toHaveLength(1);
});

it("缺段、歧义、错误例外或有条件的顺序句不能生成连击",()=>{
  const text=samples[1][3];
  for (const attacks of [parse(1,["战锤"]),parse(1,["战锤","飞锤","飞锤（武器）"]),
    parse(1,["战锤","飞锤"],text.replace("这次飞锤","这次短弓")),
    parse(1,["战锤","飞锤"],text.replace("效果：","效果：若目标重伤，则"))]) {
    expect(attacks[0].multiRefs).toBeUndefined();
    expect(powerEntry(attacks[0],attacks).kind).toBe("review");
  }
});
