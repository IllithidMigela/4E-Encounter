import {expect,it,vi} from "vitest"
import {readFileSync} from "node:fs"
import type {Combatant,TargetResolution,UndoUnit} from "../types"
import {resolveCombatantHitDamagesWithFlow} from "./resolve"
import {prepareAttackDamage,reviewAttackDamage} from "./attackDamage"
import {attackLoss} from "./powerPause"
import {prepareQuick} from "./quickBurst"
import {damageEvents} from "./events"
import {featResponses,parseDamageResponse} from "../compile/damageResponse"
import {claim} from "../core/preview/commit"
import type {DamageResponse} from "./damageResponse"
import {playerData,initialSelection} from "./playerRoster"
import type {Entry} from "../4ebuild/data/types"

const moment={encounter:"e",version:1,branch:"b",phase:"action",round:1}
const record={moment,id:"act",actor:"a",key:"power",charges:[],targets:["b"],outcome:"declared" as const}
const walls=new Set<string>()
const unit=(cid:string,x:number,team:string,patch:Partial<Combatant>={}):Combatant=>({
  cid,name:cid,kind:"pc",pos:{x,y:0},size:1,hp:10,maxHp:20,bloodied:10,conditions:[],tempHp:0,
  team,attacks:[],...patch
} as Combatant)
const actor=unit("a",0,"A")
const victim=unit("b",1,"B",{tempHp:3,resistances:{fire:2}})
function attack(units:Combatant[],amount=5,patch:Partial<TargetResolution>={}){
  const target={cid:"b",damageTotal:amount,hit:true,...patch} as TargetResolution
  const {outcomes}=resolveCombatantHitDamagesWithFlow([target],cid=>units.find(c=>c.cid===cid),()=>null,actor,{type:"fire"})
  return {units,record,walls,damageType:"fire",hurt:outcomes}
}
const history=(damages:UndoUnit["damages"])=>[{id:7,damages} as UndoUnit]
const raw={kind:"raw",type:"fire",amount:5} as const
const shield:DamageResponse={id:"盾",event:"takeDamage",when:{recipient:"holder",types:["fire"]},
  steps:[{id:"s",target:"holder",op:"setTempHp",amount:{event:"absorbed"}}]}

it("普通攻击与快速原伤共用响应和有效历史；全吸收仍响应，DM 可跳过",()=>{
  const units=[actor,{...victim,damageResponses:[shield,shield]}]
  const scene=attack(units)
  const copy=structuredClone(scene)
  const confirm=vi.fn(()=>true)
  const auto=reviewAttackDamage(scene,confirm,vi.fn())
  const quick=prepareQuick(units,walls,"b",moment,"q",raw)!
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(scene).toEqual(copy)
  expect(auto.changes).toEqual([quick.next])
  expect(quick.next.tempHp).toBe(3)
  expect(attackLoss(auto.receipts,"b")).toEqual({hpLoss:0,absorbed:3})
  expect(quick.receipt.responses).toHaveLength(1)
  const stack=[...history(auto.receipts),{id:8,damage:quick.receipt} as UndoUnit]
  const events=[...damageEvents(stack)]
  expect(events).toMatchObject([{actionId:"act",source:"a",origin:"attack"},{origin:"raw",actionId:"q"}])
  expect(events[1].source).toBeUndefined()
  for(const e of events)expect(e).toMatchObject({cid:"b",raw:5,amount:3,absorbed:3,hpLoss:0,damageType:"fire"})
  expect([...damageEvents(JSON.parse(JSON.stringify(stack)))]).toEqual(events)
  stack.length=0
  expect([...damageEvents(stack)]).toEqual([])
  const skipped=reviewAttackDamage(scene,()=>false,vi.fn())
  expect(skipped.changes[0].tempHp).toBe(0)
  expect(skipped.receipts[0].responses?.[0].status).toBe("skipped")
})

it("旧盾和新绑定同包按顺序取高，跳过旧盾后重新报价，不把授予当成负吸收",()=>{
  const scene=attack([actor,{...victim,damageResponses:[shield],damageTrigger:{
    id:"旧盾",event:"takeDamage",when:{recipient:"holder"},effect:{op:"setTempHp",amount:5}
  }}])
  const all=prepareAttackDamage(scene)
  expect(all.changes[0].tempHp).toBe(5)
  expect(all.receipts[0].responses?.[0].results[0].delta).toBe(0)
  const checked=reviewAttackDamage(scene,t=>!t.includes("旧盾"),vi.fn())
  expect(checked.receipts[0].responses?.[0].results[0].delta).toBe(3)
  expect(attackLoss(all.receipts,"b")).toEqual({hpLoss:0,absorbed:3})
})

it("多段逐包记账，末段怪物实际扣血截断，免疫与杂兵失手无事件",()=>{
  const monster={...victim,kind:"monster" as const,hp:4}
  const scene=attack([actor,monster],18,{segments:[{fullDamage:5,hit:true},{fullDamage:13,hit:true}] as TargetResolution["segments"]})
  const facts=[...damageEvents(history(prepareAttackDamage(scene).receipts))]
  expect(facts).toMatchObject([{raw:5,amount:3,absorbed:3,hpLoss:0},{raw:13,amount:11,absorbed:0,hpLoss:4}])
  expect(new Set(facts.map(f=>f.packetId)).size).toBe(2)
  const immune=attack([actor,{...victim,immunities:["fire"]}])
  expect([...damageEvents(history(prepareAttackDamage(immune).receipts))]).toEqual([])
  expect(attack([actor,{...monster,tier:"杂兵"}],10,{hit:false,half:true}).hurt).toHaveLength(0)
})

const linked:DamageResponse={id:"转授",event:"takeDamage",when:{recipient:"holder"},steps:[
  {id:"charge",op:"gainResource",target:"recipient",resourceId:"pool",amount:{event:"amount"}},
  {id:"transfer",target:{around:"holder",relation:"ally",radius:2},op:"heal",amount:{step:"charge",field:"delta"},
    when:{value:{step:"charge",field:"full"},atLeast:1}},
  {id:"reset",target:"holder",op:"resetResource",resourceId:"pool",when:{value:{step:"transfer",field:"delta"},atLeast:1}},
]}
const bound={...victim,customResources:{pool:{current:3,max:5}},damageResponses:[linked]}
it("实际增量、满层条件、效果线与目标复核，跳过和未知结果不留下部分写入",()=>{
  const friend=unit("c",3,"B",{rosterHidden:true})
  const units=[actor,bound,friend]
  const plan=prepareQuick(units,walls,"b",moment,"q",raw)!
  expect(plan.next.customResources?.pool.current).toBe(0)
  expect(plan.others).toMatchObject([{cid:"c",hp:12}])
  expect(plan.receipt.responses?.[0].results.map(r=>r.delta)).toEqual([2,2,-5])
  expect(JSON.stringify(playerData(units,["b"],0,1,initialSelection(units)))).not.toMatch(/转授|pool/)
  const moved=prepareQuick(units,new Set(["2,0"]),"b",moment,"q",raw)!
  expect(moved.receipt.responses?.[0].status).toBe("unknown")
  expect(moved.next.customResources?.pool.current).toBe(3)
  expect(claim({current:moment},plan.receipt,moved.receipt,()=>false)).toBe(false)
  const many=prepareQuick([...units,unit("d",2,"B")],walls,"b",moment,"q",raw)!
  expect(many.others).toEqual([])
  expect(many.next.customResources?.pool.current).toBe(3)
  const skipped=prepareQuick(units,walls,"b",moment,"q",{...raw,skippedResponses:[plan.receipt.responses![0].key]})!
  expect(skipped.others).toEqual([])
  expect(skipped.next.customResources?.pool.current).toBe(3)
  const live={current:moment}
  expect(claim(live,plan.receipt,plan.receipt,()=>false)).toBe(true)
  expect(claim(live,plan.receipt,plan.receipt,()=>false)).toBe(false)
})

it("来源不明、终值缺原伤、类型不明、环引用均不执行；直减不派发",()=>{
  for(const step of [
    {...shield.steps[0],target:"source" as const},
    {id:"x",op:"heal" as const,target:"holder" as const,amount:{event:"raw" as const}},
    {id:"x",op:"heal" as const,target:"holder" as const,amount:{step:"x",field:"after" as const}}
  ]){
    const units=[actor,{...victim,damageResponses:[{...shield,steps:[step]}]}]
    const plan=prepareQuick(units,walls,"b",moment,"q",{...raw,kind:"finalDamage"})!
    expect(plan.receipt.responses?.[0].status).toBe("unknown")
    expect(plan.next.hp).toBe(8)
    expect(plan.others).toEqual([])
    expect(prepareQuick(units,walls,"b",moment,"q",{...raw,kind:"hpLoss"})!.receipt.responses).toBeUndefined()
  }
  const plan=prepareQuick([{...victim,damageResponses:[shield]}],walls,"b",moment,"q",
    {kind:"finalDamage",type:null,amount:3})!
  expect(plan.receipt.responses?.[0].reason).toContain("类型未知")
})

it("玩家专长整句编译，根据所选专长和属性绑定，否定、限次和半句均不截取",()=>{
  const feats:Entry[]=JSON.parse(readFileSync("public/data/categories/feat.json","utf8"))
  const feat=feats.find(f=>f.source==="Dragon" && f.nameEn?.startsWith("Heavenly Heritage"))!
  const c={...victim,rawChar:{featSlots:[feat.id],abilities:{wis:18}}}
  const bindings=featResponses([c],new Map([[feat.id,feat]]),new Map())
  expect(bindings.get(c.cid)?.[0].rule.when.types).toEqual(["cold","fire"])
  const plan=prepareQuick([c],walls,"b",moment,"q",raw,bindings)!
  expect(plan.next.tempHp).toBe(4)
  expect(plan.receipt.responses?.[0].evidence).toContain(feat.fields.benefit)
  expect(prepareQuick([c],walls,"b",moment,"q",{...raw,type:"acid"},bindings)!.receipt.responses).toBeUndefined()
  for(const t of ["每轮一次，","不","仅重伤时，"])expect(parseDamageResponse("x",t+feat.fields.benefit)).toBeUndefined()
  expect(parseDamageResponse("x",feat.fields.benefit+"，且推开敌人")).toBeUndefined()
  expect(parseDamageResponse("x","当一个盟友受到雷鸣伤害时，该盟友恢复5点生命值")?.steps[0])
    .toMatchObject({op:"heal",target:"recipient",amount:5})
})
