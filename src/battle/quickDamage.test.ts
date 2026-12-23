import {it,expect} from "vitest"
import type {Combatant,UndoUnit} from "../types"
import {claim} from "../core/preview/commit"
import {prepareDamage,damageSince} from "./quickDamage"

const moment={encounter:"e",branch:"b",version:1,round:2,phase:"action"}
const target={cid:"t",kind:"monster",hp:11,maxHp:20,tempHp:0,bloodied:10,conditions:["weakened"],
  resistances:{fire:8},vulnerabilities:{fire:6}} as unknown as Combatant
const input={amount:3,kind:"raw",type:"fire"} as const
const plan=()=>prepareDamage([target],"t",moment,"a",input)!

it("原伤只计算目标修正，撤回后不保留受伤依据",()=>{
  const {receipt,next}=plan()
  expect(next.hp).toBe(10)
  expect(receipt.after.bloodied).toBe(true)
  expect(target.hp).toBe(11)
  const end={cid:"t",round:1}
  const h=[{round:1,turnEnd:"t"},{damage:receipt}] as UndoUnit[]
  expect(damageSince(h,"t",end,"fire")).toBe("yes")
  expect(damageSince(h,"t",end,"fire",f=>!f.before.bloodied && f.after.bloodied)).toBe("yes")
  expect(damageSince(h,"t",end,"fire",f=>f.after.dead)).toBe("unknown")
  expect(damageSince(h,"t",end,"cold")).toBe("unknown")
  expect(damageSince(h.slice(1),"t",end)).toBe("unknown")
  expect(damageSince(h.slice(0,1),"t",end)).toBe("unknown")
})

it("旧窗口、变更输入、重复提交和非唯一目标不生效",()=>{
  const {receipt}=plan()
  const live={current:moment}
  expect(claim(live,structuredClone(receipt),receipt,()=>false)).toBe(false)
  expect(claim(live,receipt,{...receipt,type:"cold"},()=>false)).toBe(false)
  expect(claim(live,receipt,receipt,()=>true)).toBe(false)
  expect(claim(live,receipt,plan().receipt,()=>false)).toBe(true)
  expect(claim(live,receipt,receipt,()=>false)).toBe(false)
  expect(prepareDamage([target,target],"t",moment,"b",input)).toBeUndefined()
  expect(prepareDamage([target],"t",moment,"b",{...input,type:null})).toBeUndefined()
})

it("未知原伤与零伤害分开，死亡同步",()=>{
  const final=prepareDamage([target],"t",moment,"a",{kind:"finalDamage",amount:11,type:null})!
  expect(final.receipt.result.parts[0].raw).toBeNull()
  expect(final.receipt.after.dead).toBe(true)
  const immune=prepareDamage([{...target,immunities:["fire"]}],"t",moment,"b",input)!
  expect(immune.receipt.result.parts[0].afterMods).toBe(0)
  expect(immune.receipt.after).toEqual(immune.receipt.before)
})
