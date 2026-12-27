import {expect,it} from "vitest"
import {MAX_STEP_DEPTH,assertJson,cancelStep,completeStep,currentStep,pushStep,resultOf,snapshotData,startAction} from "./actionStack"

function roundTrip<T>(value:T):T {
  assertJson(value)
  const restored=JSON.parse(JSON.stringify(value))
  expect(restored).toStrictEqual(value)
  return restored
}
function begin(rootKind="test"){
  return roundTrip(startAction({
    id:"root",rootKind,actor:"a",targets:["b"],rule:{id:"sample",revision:"1"},inputVersion:4,
    input:{distance:3},paid:[],reserved:[{amount:1}],eligible:[],diceRefs:[],
  }))
}

it("入栈记录直接父步且不修改原行动",()=>{
  const a=begin()
  const b=roundTrip(pushStep(a,"one","choose",{options:["x"]}))
  expect(currentStep(b)).toEqual({id:"one",kind:"choose",parent:"root",pending:{options:["x"]}})
  expect(a.steps).toHaveLength(1)
  expect(()=>completeStep(b,"root",{status:"noOptions"})).toThrow()
})

it("根步骤完成后结果仍可读，不能重复完成或插入",()=>{
  const a=roundTrip(completeStep(begin(),"root",{status:"success",value:0}))
  expect(resultOf(a,"root")).toEqual({status:"success",value:0})
  expect(()=>cancelStep(a,"root")).toThrow()
  expect(()=>pushStep(a,"extra","test")).toThrow()
})

it("取消只放弃当前步，与无选项、执行失败分开",()=>{
  const a=roundTrip(cancelStep(roundTrip(pushStep(begin(),"a","test")),"a"))
  const b=roundTrip(completeStep(roundTrip(pushStep(a,"b","test")),"b",{status:"noOptions"}))
  const c=roundTrip(completeStep(b,"root",{status:"failed",reason:"不可用"}))
  expect(c.results.map(s=>s.result.status)).toEqual(["declined","noOptions","failed"])
  expect(()=>pushStep(b,"a","again")).toThrow()
})

it("嵌套完成逐层返回父步，保留待选项",()=>{
  const a=roundTrip(pushStep(begin(),"one","choose",{options:[1,2]}))
  const b=roundTrip(pushStep(a,"two","choose"))
  const c=roundTrip(completeStep(b,"two",{status:"success",value:2}))
  expect(currentStep(c)).toEqual(currentStep(a))
  expect(currentStep(roundTrip(cancelStep(c,"one"))).id).toBe("root")
  b.steps[2].parent="root"
  expect(()=>cancelStep(b,"two")).toThrow(/父步骤/)
})

it("深度包含根步骤，越界不改变栈",()=>{
  let a=begin()
  for(let i=1;i<MAX_STEP_DEPTH;i++)a=roundTrip(pushStep(a,String(i),"test"))
  expect(()=>pushStep(a,"overflow","test")).toThrow(/深度/)
  expect(a.steps).toHaveLength(MAX_STEP_DEPTH)
})

it("任一步缺结果显式失败，不能补零",()=>{
  const a=pushStep(begin(),"x","test")
  expect(()=>resultOf(a,"missing")).toThrow(/缺少/)
  expect(()=>resultOf(a,"root")).toThrow(/缺少/)
  expect(()=>completeStep(a,"x",undefined as never)).toThrow(/缺少/)
  expect(()=>completeStep(a,"x",{status:"success",value:undefined})).toThrow(/缺少/)
})

it.each(["walk","useItem"])("纯数据假子步骤插入 %s 后不改变父结果",kind=>{
  const a=begin(kind)
  const result={status:"success",value:{distance:3}} as const
  const expected=roundTrip(completeStep(a,"root",result))
  const child=roundTrip(pushStep(a,"extra","fixture",{target:"other"}))
  const parent=roundTrip(completeStep(child,"extra",{status:"success",value:{distance:9}}))
  expect(parent.steps).toStrictEqual(a.steps)
  const done=roundTrip(completeStep(parent,"root",result))
  expect(resultOf(done,"root")).toStrictEqual(resultOf(expected,"root"))
})

it("守卫拒绝不可无损 JSON 往返的数据",()=>{
  const cycle:unknown[]=[]
  cycle.push(cycle)
  for(const bad of [undefined,()=>1,Symbol(),1n,NaN,Infinity,-0,new Map(),new Set(),new Date(),
    new Array(1),[undefined],cycle,{current:null},{current:()=>0},{get node(){return 1}},Object.create({nodeType:1})]){
    expect(()=>pushStep(begin(),"x","test",{bad})).toThrow()
    expect(()=>snapshotData([bad])).toThrow()
  }
  expect(snapshotData({optional:undefined})).toStrictEqual({})
})