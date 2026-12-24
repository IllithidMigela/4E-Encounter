import {expect,it} from "vitest"
import type {Combatant,DamageAmount,DamageTrigger} from "../types"
import {prepareDamage} from "./quickDamage"
import {initialSelection,playerData} from "./playerRoster"
import {claim} from "../core/preview/commit"

const moment={encounter:"e",branch:"b",version:1,round:1,phase:"action"}
const unit={cid:"a",name:"卫士",kind:"monster",hp:40,maxHp:40,tempHp:3,bloodied:20,conditions:[],
  pos:{x:1,y:1},customResources:{怒气:{current:1,max:5},专注:{current:0,max:8}}} as unknown as Combatant
const gain=(id:string,resourceId:string,amount:DamageAmount):DamageTrigger=>({
  id,event:"takeDamage",when:{recipient:"holder"},effect:{op:"gainResource",resourceId,amount}
})
const project=(actor:Combatant,damageTriggers:DamageTrigger[],skippedIds:string[]=[],amount=10,skippedResets:string[]=[])=>
  prepareDamage([{...actor,damageTriggers},{...unit,cid:"b"}],"a",moment,"hit",{kind:"finalDamage",type:null,amount,skippedIds,skippedResets})!

it("充满事实独立于清零，只有有效增量跨到上限才响应",()=>{
  const actor:Combatant={...unit,customResources:{怒气:{current:4,max:5,onFull:"reset"}}}
  const rule=gain("充能","怒气",2)
  rule.when.hpLossAtLeast=4
  const fact={cid:"a",packetId:"hit",ruleId:"充能",resourceId:"怒气",before:4,delta:1,max:5}
  const plan=project(actor,[rule],[],7)
  expect(plan.receipt.triggers?.[0]).toMatchObject({full:fact,reset:{before:5,after:0,skipped:false}})
  expect(plan.next.customResources?.怒气.current).toBe(0)
  const skip=project(actor,[rule],[],7,["怒气"])
  expect(skip.receipt.triggers?.[0]).toMatchObject({full:fact,reset:{before:5,after:5,skipped:true}})
  expect(claim({current:moment},plan.receipt,skip.receipt,()=>false)).toBe(false)
  for(const p of [project(actor,[rule],[],6),project(actor,[rule],["充能"]),project(skip.next,[rule]),
    project(actor,[gain("充能","怒气",{source:"hpLoss",numerator:1,denominator:9,cap:5})])]){
    expect(p.receipt.triggers?.[0].full).toBeUndefined()
    expect(p.receipt.triggers?.[0].reset).toBeUndefined()
  }
  const old=project({...unit,customResources:{怒气:{current:4,max:5}}},[rule])
  expect(old.receipt.triggers?.[0].full).toEqual(fact)
  expect(old.receipt.triggers?.[0].reset).toBeUndefined()
  expect(old.next.customResources?.怒气.current).toBe(5)
})

it("同包同资源只响应一次，其他资源独立，后续包可再次响应",()=>{
  const actor:Combatant={...unit,customResources:{怒气:{current:4,max:5,onFull:"reset"},专注:{current:0,max:2,onFull:"reset"}}}
  const rules=[gain("甲","怒气",2),gain("乙","怒气",5),gain("丙","专注",2)]
  const {receipt,next}=project(actor,rules)
  expect(receipt.triggers?.map(s=>s.reset?.after)).toEqual([0,undefined,0])
  expect(next.customResources).toMatchObject({怒气:{current:5},专注:{current:0}})
  expect(project(next,rules).receipt.triggers?.[2].reset?.after).toBe(0)
  expect(project(actor,rules,["甲"]).receipt.triggers?.[1].reset?.after).toBe(0)
})

it("同一伤害包叠加、分资源封顶，条件和动态数值不受前一护盾干扰",()=>{
  const shield:DamageTrigger={...gain("盾","怒气",1),effect:{op:"setTempHp",amount:8}}
  const dynamic=gain("蓄力","怒气",{source:"hpLoss",numerator:1,denominator:2,cap:6})
  dynamic.when.hpLossAtLeast=7
  const rules=[shield,dynamic,gain("激怒","怒气",2),gain("凝神","专注",3)]
  const {next,receipt}=project(unit,rules)
  expect(next).toMatchObject({hp:33,tempHp:8,customResources:{怒气:{current:5},专注:{current:3}}})
  expect(receipt.triggers?.slice(1)).toMatchObject([
    {before:1,after:4,resource:{delta:3,capped:false}},
    {before:4,after:5,resource:{delta:1,capped:true}},
    {before:0,after:3,resource:{delta:3,capped:false}}
  ])
  expect(project(unit,rules,["蓄力"]).next.customResources?.怒气.current).toBe(3)
  expect(project(unit,rules,[],9).receipt.triggers?.[1]).toMatchObject({check:{status:"unmet"},after:1})
  expect(unit.customResources).toEqual({怒气:{current:1,max:5},专注:{current:0,max:8}})
  expect(JSON.stringify(playerData([next],["a"],0,1,initialSelection([next])))).not.toMatch(/怒气|专注|蓄力|customResources/)
})

it("资源缺失、非法或只在原型上存在时保留原伤害且不写入",()=>{
  for(const pool of [undefined,{},[],{怒气:null},{怒气:{current:6,max:5}},{怒气:{current:-1,max:5}},
    {怒气:{current:1.5,max:2}},{怒气:{current:0,max:0}},{怒气:{current:0,max:"5"}}]){
    const {next,receipt}=project({...unit,customResources:pool} as Combatant,
      ["怒气","constructor","__proto__",""].map((key,i)=>gain(String(i),key,2)))
    expect(next.hp).toBe(33)
    expect(next.customResources).toBe(pool)
    expect(receipt.triggers).toHaveLength(4)
    for(const step of receipt.triggers!)expect(step).toMatchObject({resource:{error:expect.any(String)},before:null,after:null})
  }
})

it("上限变化时即使实际增量相同也必须重新确认",()=>{
  const rules=[gain("蓄力","怒气",1)]
  const changed={...unit,customResources:{怒气:{current:1,max:9}}}
  expect(claim({current:moment},project(unit,rules).receipt,project(changed,rules).receipt,()=>false)).toBe(false)
})
