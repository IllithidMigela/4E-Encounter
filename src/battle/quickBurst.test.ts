import {expect,it} from "vitest"
import data from "../../docs/examples/blood-burst.enc.json"
import {claim} from "../core/preview/commit"
import type {Combatant,UndoUnit} from "../types"
import {damageEvents} from "./events"
import {prepareQuick} from "./quickBurst"
import {previewPower} from "./manualPower"
import type {Entry} from "./ManualAttack"
import {initialSelection,playerData} from "./playerRoster"

const scene=()=>structuredClone(data.combatants) as unknown as Combatant[]
const moment={encounter:"e",branch:"b",version:1,round:1,phase:"action"}
const rolls={caster:6,second:8}
const preview=(units:Combatant[],dice:Record<string,number>=rolls,amount=7,skippedResets:string[]=[])=>
  prepareQuick(units,new Set(data.obstacles),"guard",moment,"root",
    {kind:"finalDamage",amount,type:null,rolls:dice,skippedResets})!

it("实际扣血才充能，独立伤害包共享撤回，玩家投影无绑定",()=>{
  const units=scene()
  expect(preview(units,{},3).next.customResources?.鲜血.current).toBe(4)
  const {receipt,next,others}=preview(units)
  expect(receipt.blocked).toBeUndefined()
  expect(next).toMatchObject({hp:36,tempHp:0,customResources:{鲜血:{current:0}}})
  expect(others).toMatchObject([{cid:"caster",hp:34},{cid:"second",hp:32,customResources:{鲜血:{current:1}}}])
  expect(units).toEqual(scene())
  const history=[{id:3,damage:receipt} as UndoUnit]
  const events=[...damageEvents(history)]
  expect(events).toMatchObject([{cid:"guard",hpLoss:4},{cid:"caster",source:"guard",amount:6},{cid:"second",source:"guard",amount:8}])
  expect(new Set(events.map(e=>e.packetId)).size).toBe(3)
  expect([...damageEvents(history,f=>f.operation.target==="second")]).toHaveLength(1)
  history.pop()
  expect([...damageEvents(history)]).toEqual([])
  expect(JSON.stringify(playerData([next,...others],["guard"],0,1,initialSelection(units)))).not.toMatch(/resetBurst|受伤充能|鲜血/)
})

it("隐藏棋子参与爆炸，展示窗数据中没有其名称、编号或触发记录",()=>{
  const units=scene()
  units[2].rosterHidden=true
  const {others,next}=preview(units)
  expect(others[1].hp).toBe(32)
  const shown=playerData([next,...others],data.turnOrder,0,1,initialSelection(units))
  expect(JSON.stringify(shown)).not.toMatch(/魔像乙|second|鲜血|resetBurst/)
})

it("改为两层、两格、1d4 火焰，火抗 2 减伤，免疫不充能",()=>{
  const units=scene()
  units[1].customResources={火星:{max:2,current:1,onFull:{op:"resetBurst",radius:2,sides:4,type:"fire"}}}
  units[1].damageTriggers![0].effect={op:"gainResource",resourceId:"火星",amount:1}
  units[4].resistances={fire:2}
  const plan=preview(units,{caster:1,second:3,far:4})
  expect(plan.receipt.blocked).toBeUndefined()
  expect(plan.next.customResources?.火星.current).toBe(0)
  expect(plan.others).toMatchObject([{hp:39},{hp:40,customResources:{鲜血:{current:0}}},{cid:"far",hp:38}])
})

it("缺骰、越界、无法计算的修正和连锁均阻止提交，跳过响应保留满层",()=>{
  const units=scene()
  for(const dice of [{caster:1},{...rolls,second:9},{...rolls,caster:1.5}]){
    const plan=preview(units,dice)
    expect([...damageEvents([{id:1,damage:plan.receipt} as UndoUnit])]).toEqual([])
    expect(plan).toMatchObject({others:[],receipt:{blocked:expect.stringContaining("骰值")}})
  }
  units[2].masterCid="caster"
  expect(preview(units).receipt.blocked).toContain("修正")
  delete units[2].masterCid
  units[2].customResources!.鲜血.current=4
  expect(preview(units)).toMatchObject({others:[],receipt:{blocked:expect.stringContaining("连锁")}})
  expect(preview(units,{},7,["鲜血"])).toMatchObject({others:[],next:{customResources:{鲜血:{current:5}}}})
  expect(units[0].hp).toBe(40)
})

it("名单或伤害改变时原回执不能确认",()=>{
  const units=scene(), prior=preview(units).receipt
  units[2].team="B"
  expect(claim({current:moment},prior,preview(units).receipt,()=>false)).toBe(false)
  units[2].team="A"
  units[2].tempHp=3
  expect(claim({current:moment},prior,preview(units).receipt,()=>false)).toBe(false)
})

it("单目标手动威能需改走快速记账或明确跳过",()=>{
  const units=scene(),caster=units[0]
  const run=(skippedResets:string[])=>previewPower(units,caster,caster.attacks[0],
    {cid:"guard",damage:"7",result:"命中",skippedResets} as Entry,moment,"manual")!
  expect(run([]).receipt.blocked).toContain("快速记账")
  expect(run(["鲜血"]).receipt.blocked).toBeUndefined()
  expect(run(["鲜血"]).next.customResources?.鲜血.current).toBe(5)
})
