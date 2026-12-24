import {it,expect} from "vitest"
import type {Combatant,UndoUnit} from "../types"
import {claim} from "../core/preview/commit"
import {prepareDamage,damageSince} from "./quickDamage"
import {damageEvents} from "./events"
import {checkDamageCondition} from "./damageCondition"

const moment={encounter:"e",branch:"b",version:1,round:2,phase:"action"}
const target={cid:"t",kind:"monster",hp:11,maxHp:20,tempHp:0,bloodied:10,conditions:["weakened"],
  resistances:{fire:8},vulnerabilities:{fire:6}} as unknown as Combatant
const input={amount:3,kind:"raw",type:"fire"} as const
const plan=()=>prepareDamage([target],"t",moment,"a",input)!

const guarded:Combatant={...target,tempHp:3,damageTrigger:{
  id:"自定义规则",event:"takeDamage",when:{recipient:"holder"},effect:{op:"setTempHp",amount:2}
}}
const finalHit={kind:"finalDamage",amount:7,type:null} as const
it("各条只读原包实际扣血，阈值改变即使终值相同也要重新确认",()=>{
  const project=(threshold:number,amount=7)=>{
    const damageTriggers=[4,threshold,12].map((hpLossAtLeast,i)=>({
      ...guarded.damageTrigger!,id:String(i),when:{recipient:"holder" as const,hpLossAtLeast},
      effect:{op:"setTempHp" as const,amount:5+i}
    }))
    return prepareDamage([{...guarded,damageTriggers}],"t",moment,"a",{...finalHit,amount})!.receipt
  }
  const receipt=project(5)
  expect(receipt.triggers).toMatchObject([
    {check:{status:"met",actual:4,minimum:4},before:0,after:5},
    {check:{status:"unmet",actual:4,minimum:5},before:5,after:5},
    {check:{status:"unmet",actual:4,minimum:12},before:5,after:5}
  ])
  expect(claim({current:moment},receipt,project(6),()=>false)).toBe(false)
  expect(project(11,30).triggers?.[2].check).toEqual({status:"unmet",actual:11,minimum:12})
})

it("未知条件和损坏阈值不退化为无条件，未满足不标成主动跳过",()=>{
  const binding=guarded.damageTrigger!
  for(const condition of [{other:true,hpLossAtLeast:1},...[null,"1",-1,1.2,NaN,Infinity].map(hpLossAtLeast=>({hpLossAtLeast}))]){
    const bad={...binding,when:{...binding.when,...condition}} as typeof binding
    const damageTriggers=[bad,{...binding,id:"B",when:{...binding.when,hpLossAtLeast:5}},{...binding,id:"C"}]
    const {receipt}=prepareDamage([{...guarded,damageTriggers}],"t",moment,"a",
      {...finalHit,skippedIds:[binding.id,"B"]})!
    expect(receipt.triggers).toMatchObject([
      {check:{status:"unknown"},skipped:false,after:0},
      {check:{status:"unmet"},skipped:false,after:0},
      {skipped:false,after:2}
    ])
  }
  expect(checkDamageCondition({recipient:"holder",hpLossAtLeast:1},{hpLoss:NaN})?.status).toBe("unknown")
})

it("先消耗临时生命再触发，预览无写入，二次受伤使用上次结算后的临时生命",()=>{
  const first=prepareDamage([guarded],"t",moment,"a",finalHit)!
  expect(guarded).toMatchObject({hp:11,tempHp:3})
  expect(first.receipt).toMatchObject({result:{absorbed:3,hpLoss:4},triggers:[{before:0,packetId:"a",skipped:false}]})
  expect(first.next).toMatchObject({hp:7,tempHp:2})
  const second=prepareDamage([first.next],"t",moment,"b",{...finalHit,amount:2})!
  expect(second.receipt.result.hpLoss).toBe(0)
  expect(second.receipt.triggers?.[0].before).toBe(0)
  expect(second.next).toMatchObject({hp:7,tempHp:2})
  const higher=prepareDamage([{...guarded,tempHp:11}],"t",moment,"c",finalHit)!
  expect(higher.next.tempHp).toBe(4)
  expect(higher.receipt.triggers?.[0].before).toBe(4)
})

it("只有自身匹配才取高，裁决或绑定改变须重新确认",()=>{
  const preview=prepareDamage([guarded],"t",moment,"a",finalHit)!
  const live={current:moment}
  const manual=prepareDamage([guarded],"t",moment,"a",{...finalHit,skippedIds:["自定义规则"]})!
  expect(manual.next).toMatchObject({hp:7,tempHp:0})
  expect(claim(live,preview.receipt,manual.receipt,()=>false)).toBe(false)
  const changed=structuredClone(guarded)
  changed.damageTrigger!.effect.amount=5
  const updated=prepareDamage([changed],"t",moment,"a",finalHit)!
  expect(updated.next.tempHp).toBe(5)
  expect(claim(live,preview.receipt,updated.receipt,()=>false)).toBe(false)
  expect(claim(live,updated.receipt,updated.receipt,()=>false)).toBe(true)
  expect(claim(live,updated.receipt,updated.receipt,()=>false)).toBe(false)
  const other={...target,cid:"u"}
  expect(prepareDamage([guarded,other],"u",moment,"b",finalHit)!.receipt.triggers).toBeUndefined()
  for(const patch of [{event:"move"},{when:{recipient:"other"}},{effect:{op:"setTempHp",amount:-1}},{effect:{op:"heal",amount:5}}]){
    const bad={...guarded,damageTrigger:{...guarded.damageTrigger,...patch}} as Combatant
    expect(prepareDamage([bad],"t",moment,"a",finalHit)!.receipt.triggers).toBeUndefined()
  }
})

it("按绑定顺序记录每条取高，包括未增加、跳过和重复 ID；新列表优先于旧绑定",()=>{
  const low={...guarded.damageTrigger!,id:"low"}
  const high={...low,id:"high",effect:{...low.effect,amount:5}}
  const project=(rules:typeof low[],skippedIds:string[]=[])=>prepareDamage(
    [{...guarded,damageTriggers:rules}],"t",moment,"a",{...finalHit,skippedIds})!.receipt
  const proof=project([high,low,high])
  expect(proof.triggers).toMatchObject([
    {rule:{id:"high"},before:0,after:5,skipped:false,packetId:"a"},
    {rule:{id:"low"},before:5,after:5,skipped:false,packetId:"a"}
  ])
  expect(project([low,high,low],["low"]).triggers).toMatchObject([
    {rule:{id:"low"},before:0,after:0,skipped:true},
    {rule:{id:"high"},before:0,after:5,skipped:false}
  ])
  expect(project([]).triggers).toBeUndefined()
  // 终值同为 5，顺序或裁决变化也须重新确认。
  const live={current:moment}
  expect(claim(live,proof,project([low,high]),()=>false)).toBe(false)
  expect(claim(live,proof,project([high,low],["low"]),()=>false)).toBe(false)
})

it("临时生命全吸收仍算受伤，过量伤害只读实际扣血，分支不继承撤回包",()=>{
  const end={cid:"t",round:1}
  const entry={kind:"finalDamage",type:"fire",amount:3} as const
  const first=prepareDamage([{...target,tempHp:3}],"t",moment,"a",entry)!
  const second=prepareDamage([first.next],"t",moment,"b",{...entry,amount:20})!
  const history=[{id:1,turnEnd:"t",round:1},{id:2,damage:first.receipt},{id:3,damage:second.receipt}] as UndoUnit[]
  const events=[...damageEvents(history)]
  expect(events).toMatchObject([
    {type:"takeDamage",cid:"t",undoId:2,operationId:"a",packetId:"a",amount:3,absorbed:3,hpLoss:0},
    {undoId:3,operationId:"b",packetId:"b",amount:20,absorbed:0,hpLoss:11}
  ])
  expect([...damageEvents(JSON.parse(JSON.stringify(history)))]).toEqual(events)
  history.pop()
  expect(damageSince(history,"t",end,"fire")).toBe("yes")
  expect([...damageEvents(history)].filter(e=>e.hpLoss>0)).toEqual([])
  const redo=prepareDamage([first.next],"t",{...moment,branch:"new"},"c",entry)!
  history.push({id:4,damage:redo.receipt} as UndoUnit)
  expect([...damageEvents(history)].map(e=>e.operationId)).toEqual(["a","c"])
})

it("缺少包结果的历史不能补猜受伤者或扣血量",()=>{
  const {receipt}=plan()
  const history=[{turnEnd:"t",round:1},{damage:{...receipt,result:{parts:[{afterMods:1}]}}}] as unknown as UndoUnit[]
  expect([...damageEvents(history)]).toEqual([])
  expect(damageSince(history,"t",{cid:"t",round:1})).toBe("unknown")
})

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
