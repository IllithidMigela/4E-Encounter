import {expect,it} from "vitest"
import type {Combatant,DamageAmount,DamageTrigger} from "../types"
import {prepareDamage} from "./quickDamage"
import {resolveDamageAmount} from "./damageAmount"

const half={source:"hpLoss",numerator:1,denominator:2,cap:5} as const
const shield=(id:string,amount:DamageAmount):DamageTrigger=>({
  id,event:"takeDamage",when:{recipient:"holder"},effect:{op:"setTempHp",amount}
})
const project=(amount:number,damageTriggers:DamageTrigger[],skippedIds:string[]=[])=>{
  const guard={cid:"g",kind:"monster",hp:40,maxHp:40,bloodied:20,tempHp:3,conditions:[],damageTriggers} as unknown as Combatant
  return prepareDamage([guard],"g",{encounter:"e",branch:"b",version:1,round:1,phase:"action"},"hit",
    {kind:"finalDamage",amount,type:null,skippedIds})!
}

it("同包条件与数值独立读取实际扣血，固定与动态按顺序取高",()=>{
  const dynamic=shield("B",half)
  dynamic.when.hpLossAtLeast=7
  const rules=[shield("A",4),dynamic]
  expect(project(9,rules,["B"]).receipt.triggers?.[1]).toMatchObject({
    check:{status:"unmet"},skipped:false,before:4,after:4,amount:{value:3}})
  expect(project(10,rules).receipt.triggers?.[1]).toMatchObject({
    check:{status:"met"},before:4,after:4,amount:{actual:7,floor:"3",value:3}})
  expect(project(17,rules).next.tempHp).toBe(5)
  expect(project(17,rules,["B"]).next.tempHp).toBe(4)
  expect(project(17,rules,["A"]).next.tempHp).toBe(5)
})

it("全吸收或取整为零不消除剩余或刚授予的临时生命",()=>{
  const rule=shield("B",half)
  expect(project(1,[rule]).next.tempHp).toBe(2)
  expect(project(4,[shield("A",2),rule],["B"]).receipt.triggers?.[1]).toMatchObject({
    before:2,after:2,skipped:false,amount:{actual:1,value:0}})
})

it("过量伤害只读实际扣血，大数运算精确且回执可存档",()=>{
  const {receipt}=project(100,[shield("B",{...half,numerator:2,denominator:3,cap:50})])
  expect(JSON.parse(JSON.stringify(receipt)).triggers[0].amount).toMatchObject({actual:40,value:26})
  const max=Number.MAX_SAFE_INTEGER
  expect(resolveDamageAmount({...half,numerator:max-1,denominator:max},{hpLoss:5})).toMatchObject({value:4})
})

it("同 ID 旧坏值不占有效项顺位，合法动态零值仍只认一次",()=>{
  const rules=[shield("A",-1),shield("B",2),shield("A",half),shield("A",9)]
  expect(project(10,rules).receipt.triggers).toMatchObject([
    {rule:{id:"B"},after:2},{rule:{id:"A"},before:2,after:3}
  ])
  expect(project(3,rules).next.tempHp).toBe(2)
  expect(project(10,rules,["A"]).next.tempHp).toBe(2)
})

it("未知或非法数值不执行，给出原因且不阻止后续规则",()=>{
  for(const amount of [-1,1.5,1000000,null,"2",{},...[
    {numerator:-1},{numerator:1.5},{denominator:0},{denominator:"2"},{cap:NaN},
    {cap:1000000},{source:"damage"},{round:"up"}
  ].map(patch=>({...half,...patch}))]){
    const {receipt}=project(10,[shield("A",amount as DamageAmount),shield("B",2)])
    expect(receipt.triggers).toMatchObject([
      {amount:{kind:"unknown",reason:expect.any(String)},before:0,after:0,skipped:false},
      {before:0,after:2}
    ])
  }
  expect(resolveDamageAmount(half,{hpLoss:NaN}).kind).toBe("unknown")
})
