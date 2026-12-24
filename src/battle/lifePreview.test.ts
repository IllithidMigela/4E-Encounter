// 仅用于差异对照。正式入口不依赖 preview，不把预览结果传回 App。
import { expect, it } from "vitest"
import { createWorld } from "../core/world"
import { makeMap } from "../core/map"
import { positionsFromWorld, setCharacterPosition } from "../app/characterWorld"
import { setEconomy } from "../app/battleWorld"
import { computeDamage } from "../engine"
import { manualResult } from "./ManualAttack"
import { damagePackets } from "./damagePackets"
import { resolveCombatantHitDamagesWithFlow, splitAttackSpecs } from "./resolve"
import { previewLife, stillCurrent, type LifeOperation, type View } from "../core/preview/life"
import type { Combatant, DamageType, TargetResolution } from "../types"

const op = {id:"action1", actor:"a", target:"b", rule:{id:"ice",revision:"1",binding:"a/ice"}}
function setup(extra: Partial<Combatant> = {}) {
  const w = createWorld(makeMap(10,10))
  w.combatants = ["a","b"].map(cid=>({
    kind:"monster", cid, name:cid, size:1, hp:40, maxHp:40, tempHp:0, surgeValue:10,
    bloodied:20, ac:10, ref:10, will:10, fort:10, init:0, speed:6, attacks:[], conditions:[],
    initResult:10, pos:null, powerUses:{ice:1}, ...(cid==="b" ? extra : {})
  }))
  const placed = setCharacterPosition(setCharacterPosition(w,"a",{x:0,y:1}),"b",{x:3,y:1})
  const world = setEconomy(placed,"a",{actionPoints:1,actionBudget:{standard:true,minor:true,move:true}})
  const positions = positionsFromWorld(world)
  const units = world.combatants.map(c=>({...c,...world.economy.get(c.cid),pos:positions.get(c.cid) ?? null}))
  const view: View = {encounter:"demo",branch:"main",version:world.version,units,rule:op.rule,unresolved:[]}
  return {view,world,actor:units[0],target:units[1]}
}

function row(amount: number, hit=true): TargetResolution {
  return {cid:"b",name:"b",hit,crit:false,fumble:false,roll:hit?12:4,attackBonus:0,
    modTotal:0,total:hit?12:4,damageTotal:amount,half:!hit,halfAfterMods:!hit,defense:10,defenseLabel:"AC"}
}

// 数据来自已知完整伤害的虚构威能，不把旧档中已减半的数值当成原伤。
function compare(extra: Partial<Combatant>, r: TargetResolution, type: DamageType) {
  const {actor,target,view} = setup(extra)
  const effects = splitAttackSpecs([{kind:"condition",raw:"减速",when:"miss",condition:"slowed"}])
  const input: LifeOperation = {...op,kind:"attack",
    independentEffects:r.hit ? [] : effects.missSpecs.map(s=>s.raw),
    packets:damagePackets(r,{}).map((p,i)=>({
      id:"part"+i,amount:p.damageTotal,types:[type],evidence:{kind:"fixed"},
      outcome:p.hit?"hit":"miss-half"
    }))}
  const preview = previewLife(view,input)
  if(preview.status!=="ready") throw Error(preview.reason)
  const result = preview.result
  const old = resolveCombatantHitDamagesWithFlow([r],()=>target,()=>null,actor,{type}).outcomes[0]
  const actual = old?.c ?? target
  // AttackDialog 的计算入口。只比较减免后、临时生命吸收之前的量。
  const windowAmount = damagePackets(r,target).reduce((sum,p)=>sum+computeDamage(target,p.damageTotal,
    {type,halfAfterMods:p.halfAfterMods}).actual,0)
  return {result,windowAmount,actualLoss:target.hp-actual.hp,absorbed:target.tempHp-actual.tempHp}
}

it("正式结算前还有主人灵气修正时，不能把未经复核的原伤当最终结果",()=>{
  const {view} = setup({masterCid:"guard"})
  const preview = previewLife(view,{...op,kind:"attack",independentEffects:[],
    packets:[{id:"1",amount:12,types:["cold"],outcome:"hit",evidence:{kind:"fixed"}}]})
  expect(preview.status).toBe("dm")
  expect(preview).not.toHaveProperty("result")
})

const cold = {tempHp:3,resistances:{cold:5}}
it("A–C 与自动、手动和直接改值对照",()=>{
  const a = compare(cold,row(12),"cold")
  expect(a.windowAmount).toBe(7)
  expect(a.actualLoss).toBe(a.result.hpLoss)
  expect(a.absorbed).toBe(a.result.absorbed)
  const {view,target} = setup(cold)
  const manual = manualResult(target,{cid:"b",damage:"7",result:"命中",condition:"",duration:"keep"},"a","a")
  expect([manual.hp,manual.tempHp]).toEqual([36,0])
  const b = previewLife(view,{...op,kind:"finalDamage",origin:"dm",amount:7})
  expect(b).toMatchObject({status:"ready",result:{changes:a.result.changes}})
  const c = previewLife(view,{...op,kind:"hpLoss",origin:"dm",amount:4})
  expect(c).toMatchObject({status:"ready",result:{changes:[{field:"hp",after:36}],absorbed:0}})
})

// 独立预览自行判断杂兵例外，正式窗口与执行结果应一致。
it("D/E 核对规则目标并报告当前差异",()=>{
  const fire = compare({resistances:{fire:8},vulnerabilities:{fire:6}},row(3),"fire")
  const miss = compare({maxHp:1,hp:1,bloodied:0,tier:"杂兵"},row(12,false),"cold")
  expect(fire.result.hpLoss).toBe(1)
  expect(miss.result).toMatchObject({hpLoss:0,pendingEffects:["减速"]})
  expect(miss).toMatchObject({windowAmount:0,actualLoss:0})
  for(const [scenario,m] of Object.entries({fire,miss})) {
    console.info(scenario,{windowAmount:m.windowAmount,actualLoss:m.actualLoss,previewLoss:m.result.hpLoss})
  }
})

it("F 对照零、免疫、易伤、半伤和多段，临时生命只用一次",()=>{
  const multi = {...row(24),segments:[true,false].map((hit,i)=>({
    ...row(12,hit),n:i+1,fullDamage:12,damage:hit?12:6,damageParts:[]
  }))}
  for(const sample of [compare(cold,row(0),"cold"),compare({immunities:["cold"]},row(12),"cold"),
    compare({vulnerabilities:{cold:6}},row(12),"cold"),compare(cold,row(12,false),"cold"),
    compare(cold,multi,"cold")]) {
    expect(sample.windowAmount).toBe(sample.result.parts.reduce((sum,p)=>sum+p.afterMods,0))
    expect(sample.actualLoss).toBe(sample.result.hpLoss)
    expect(sample.absorbed).toBe(sample.result.absorbed)
  }
})

it("G/H 使用正式世界的数据投影，不写行动经济、次数、位置或棋子",()=>{
  const {view,world} = setup(cold)
  const before = structuredClone(world)
  const input = {...op,kind:"finalDamage",origin:"dm",amount:7} as const
  const prior = previewLife(view,input)
  expect(prior).toMatchObject({status:"ready",basis:{target:{pos:{x:3,y:1}}}})
  for(let i=0;i<20;i++) expect(previewLife(view,input)).toEqual(prior)
  expect(world).toEqual(before)
  const moved = setCharacterPosition(world,"b",{x:4,y:1})
  expect(stillCurrent({...view,version:moved.version},prior)).toBe(false)
})
