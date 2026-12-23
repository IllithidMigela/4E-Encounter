import { afterEach, expect, it, vi } from "vitest"
import type { Combatant } from "../../types"
import { RollHistory } from "../../rollHistory"
import { battleBus } from "../../battle/events"
import { previewLife, stillCurrent, type View, type Packet, type LifeOperation } from "./life"

afterEach(()=>vi.restoreAllMocks())

function unit(cid: string, extra: Partial<Combatant> = {}): Combatant {
  return { cid, name:"同名木靶", kind:"monster", hp:40, tempHp:3, maxHp:40, bloodied:20,surgeValue:10,
    ac:10, fort:10, ref:10, will:10, speed:6, init:2, initResult:10, size:1, pos:{x:2,y:3},
    conditions:[], attacks:[], resistances:{cold:5}, powerUses:{ice:1}, ...extra }
}

const source = {id:"turn-1/action-2",actor:"a",target:"b",
  rule:{id:"ice",revision:"r2",binding:"a/ice"}}
function scene(extra: Partial<Combatant> = {}) {
  const actor = unit("a",{pos:{x:0,y:0}})
  const target = unit("b",extra)
  const view: View = {encounter:"demo",branch:"main",version:8,units:[actor,target],
    rule:{...source.rule},unresolved:[]}
  return {actor,target,view}
}
function packet(extra: Partial<Packet> = {}): Packet {
  return {id:"p1",amount:12,types:["cold"],outcome:"hit",evidence:{kind:"fixed"},...extra}
}
function attack(...packets: Packet[]): Extract<LifeOperation,{kind:"attack"}> {
  return {...source,kind:"attack",packets:packets.length ? packets : [packet()],independentEffects:[]}
}
function ready(view: View, op: LifeOperation = attack()) {
  const p = previewLife(view,op)
  if (p.status !== "ready") throw Error(p.reason)
  return p
}

it("A/B/C 原伤、已减免和生命净改保留不同依据",()=>{
  const {view} = scene()
  const a = ready(view)
  const b = ready(view,{...source,kind:"finalDamage",origin:"dm",amount:7})
  const c = ready(view,{...source,kind:"hpLoss",origin:"dm",amount:4})
  expect(a.result.parts[0]).toMatchObject({raw:12,modifiers:{resisted:5},afterMods:7,absorbed:3,hpLoss:4})
  expect(b.result.parts[0]).toMatchObject({raw:null,modifiers:null,afterMods:7,absorbed:3,hpLoss:4})
  expect(a.result.changes).toEqual(b.result.changes)
  expect(c.result).toEqual({parts:[],pendingEffects:[],hpLoss:4,absorbed:0,
    changes:[{field:"hp",entity:"b",before:40,after:36}]})
})

it("D 同类抗力和易伤先抵消，减免不提前截断",()=>{
  const {view} = scene({tempHp:0,resistances:{fire:8},vulnerabilities:{fire:6}})
  const p = ready(view,attack(packet({amount:3,types:["fire"]})))
  expect(p.result.parts[0]).toMatchObject({raw:3,modifiers:{resisted:8,vulnBonus:6},afterMods:1,hpLoss:1})
})

it("E 爆发失手不伤杂兵，独立效果保留给下一步",()=>{
  const {view} = scene({tier:"杂兵",hp:1,maxHp:1,tempHp:0})
  const op = attack(packet({outcome:"miss-half"}))
  op.independentEffects.push("slow-until-source-end")
  expect(ready(view,op).result).toMatchObject({changes:[],parts:[{exception:"minion-miss",hpLoss:0}],
    pendingEffects:["slow-until-source-end"]})
  expect(previewLife(scene({hp:1,maxHp:1}).view,op).status).toBe("dm")
})

it("F 免疫、零值、多段减半及过量扣血",()=>{
  const immune = ready(scene({immunities:["cold"]}).view)
  expect(immune.result.parts[0].modifiers?.immune).toBe(true)
  expect(immune.result.changes).toEqual([])
  expect(ready(scene({vulnerabilities:{cold:8}}).view,attack(packet({amount:0}))).result.changes).toEqual([])
  const p = ready(scene().view,attack(packet(),packet({id:"p2",outcome:"miss-half"})))
  expect(p.result.parts.map(s=>[s.afterMods,s.absorbed,s.hpLoss])).toEqual([[7,3,4],[3,0,3]])
  expect(p.result.hpLoss).toBe(7)
  expect(ready(scene({hp:2}).view).result.hpLoss).toBe(2)
  expect(ready(scene({hp:2,kind:"pc"}).view).result.hpLoss).toBe(4)
})

it("G 反复预览并丢弃结果，不推进骰史、不触发战斗总线、不改输入或共享副本",()=>{
  const rng = vi.fn(()=>0.9)
  const book = new RollHistory(rng)
  const event = book.read("damage","2d6")!
  const op = attack(packet({evidence:{kind:"rolled",rollId:event.id,faces:[6,6]}}))
  const {view} = scene()
  const before = structuredClone({view,op,history:book.history()})
  const emit = vi.spyOn(battleBus,"emit")
  const random = vi.spyOn(Math,"random")
  rng.mockClear()
  const first = ready(view,op)
  for(let i=0;i<20;i++) expect(ready(view,op)).toEqual(first)
  first.basis.target.conditions.push("prone")
  first.result.changes.length = 0
  expect({view,op,history:book.history()}).toEqual(before)
  expect(rng).not.toHaveBeenCalled()
  expect(random).not.toHaveBeenCalled()
  expect(emit).not.toHaveBeenCalled()
})

it("H 即使外部版本忘记更新，目标状态、位置、防御和规则修订变化也使预览过期",()=>{
  const {view,target} = scene()
  const prior = ready(view)
  expect(stillCurrent(view,prior)).toBe(true)
  for(const patch of [{branch:"fork"},{version:9},{encounter:"other"},{unresolved:["转移"]},
      {rule:{...source.rule,revision:"r3"}}]) expect(stillCurrent({...view,...patch},prior)).toBe(false)
  for(const mutate of [()=>target.pos!.x++,()=>target.ac++,()=>target.conditions.push("prone"),
    ()=>target.resistances!.cold++,()=>target.effects=[{kind:"buff",label:"盾",defMods:{ac:2}}],()=>target.tempHp--]) {
    const p = ready(view)
    mutate()
    expect(stillCurrent(view,p)).toBe(false)
  }
})

it("拒绝无效包、错误身份和未裁决的前提，不给出部分可执行结果",()=>{
  const {view} = scene()
  expect(previewLife(view,attack(packet(),packet())).status).toBe("invalid")
  expect(previewLife(view,attack(packet({amount:NaN}))).status).toBe("invalid")
  expect(previewLife(view,{...attack(),target:"不存在"}).status).toBe("missing")
  expect(previewLife(view,{...attack(),rule:{...source.rule,binding:"other"}}).status).toBe("ineligible")
  expect(previewLife({...view,unresolved:["仅第一次命中"]},attack())).toEqual({status:"dm",reason:"仅第一次命中"})
})
