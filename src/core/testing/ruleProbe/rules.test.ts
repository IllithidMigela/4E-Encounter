import { expect, it } from "vitest"
import { freshActionBudget } from "../../../battle/resolve"
import type { Combatant } from "../../../types"
import { makeMap } from "../../map"
import { validRule, type Rule } from "./schema"
import { simulate, type Scene } from "./simulate"

function unit(cid:string,x:number,team:string,y=2):Combatant {
  return {cid,name:cid,kind:"monster",pos:{x,y},size:1,team,conditions:[],attacks:[],
    hp:40,maxHp:40,bloodied:20,tempHp:0,surgeValue:10,speed:6,init:1,initResult:10,
    ac:15,fort:15,ref:15,will:15,actionBudget:freshActionBudget()}
}
function board(...units:Combatant[]):Scene {
  return {units,map:makeMap(12,10),walls:new Set(),active:units[0].cid,version:1,
    resources:new Map(),used:new Set(),history:[]}
}

// reviewed 在测试中代替 DM 审核；候选经独立 JSON 往返，不能自行授予权限。
function bind(owner:string, reviewed:Rule, candidate:unknown=reviewed) {
  return {owner,candidate:JSON.parse(JSON.stringify(candidate)),reviewed:JSON.stringify(reviewed)}
}
function run(...args:Parameters<typeof simulate>) {
  const p=simulate(...args)
  if(p.status!=="ready") throw Error(p.reason)
  return p
}

const chase:Rule = {
  id:"a",revision:1,text:"拉动 2 格，撞墙则额外 1d6 并倒地，否则可向目标快步 1 格。",
  at:"use",guards:[],oncePerTurn:false,steps:[
    {op:"pull",distance:2,as:"move"},
    {op:"damage",to:"target",dice:"1d6",type:"physical",when:{from:"move",field:"stop",equals:"wall"}},
    {op:"state",state:"prone",until:"manual",when:{from:"move",field:"stop",equals:"wall"}},
    {op:"shift",distance:1,optional:true,when:{from:"move",field:"stop",equals:"wall",not:true}}
  ]
}
const path=[{x:4,y:2},{x:3,y:2}]
const use={kind:"use",actor:"u",target:"v",rule:"a"} as const
const start=()=>board(unit("u",1,"A"),unit("v",5,"B"))
const skills=[bind("u",chase)]
it("碰墙：实际只拉一格，再传给伤害与状态。只更改地图就会改走其它分支",()=>{
  const w=start()
  w.map.obstacles.add("3,2")
  w.walls.add("3,2")
  const p=run(w,skills,use,{path,faces:[5]})
  expect(p.trace.map(t=>t.op)).toEqual(["pull","damage","state","skip"])
  expect(p.trace[0].value).toMatchObject({distance:1,blocker:"3,2",stop:"wall",position:{x:4,y:2}})
  expect(p.scene.units[1]).toMatchObject({hp:35,conditions:["prone"],condUntil:{prone:{manualRemoval:true,source:"u"}}})
  expect(p.scene.history).toEqual([{at:"hurt",owner:"v",source:"u",loss:5,type:"physical"}])
  expect(p.consumed).toBe(1)
  expect(w.units[1]).toMatchObject({pos:{x:5,y:2},hp:40,conditions:[]})
  w.walls.clear()
  const rock=run(w,skills,use,{path,shift:false})
  expect(rock.trace[0].value).toMatchObject({stop:"blocked",distance:1})
  expect(rock.scene.units[1].hp).toBe(40)
  w.map.obstacles.clear()
  w.units.push(unit("other",3,"B"))
  const block=run(w,skills,use,{path,shift:false})
  expect(block.trace[0].value).toMatchObject({stop:"occupied",distance:1,blocker:"other"})
  expect(block.consumed).toBe(0)
})

it("正常拉满后可拒绝、选择合法格或停在待选；错误路径与落点不能写回",()=>{
  const w=start()
  const declined=run(w,skills,use,{path,shift:false})
  expect(declined.trace.at(-1)?.value).toBe("declined")
  expect(declined.scene.units.map(c=>c.pos?.x)).toEqual([1,3])
  expect(declined.scene.units[1]).toMatchObject({hp:40,conditions:[]})
  expect(declined.consumed).toBe(0)
  expect(run(w,skills,use,{path,shift:{x:2,y:2}}).scene.units[0].pos?.x).toBe(2)
  for(const answer of [{path},{path,shift:{x:0,y:2}},{path:[{x:6,y:2},path[1]]}]) {
    expect(simulate(w,skills,use,answer).status).toBe("dm")
  }
  expect(w.units.map(c=>c.pos?.x)).toEqual([1,5])
})

it("未知条件、前向引用、错误字段和人工步骤均不得放行依赖项",()=>{
  for(const bad of [
    {...chase,guards:[{test:"always"}]},
    {...chase,steps:chase.steps.slice(1)},
    {...chase,steps:[chase.steps[0],{...chase.steps[1],when:{from:"move",field:"value",equals:1}}]},
    {...chase,steps:[{...chase.steps[0],ignoreWalls:true}]}
  ]) expect(validRule(bad)).toBe(false)
  const manual:Rule={...chase,steps:[chase.steps[0],{op:"manual",reason:"谁能替代伤害？"},...chase.steps.slice(1)]}
  const w=start()
  w.walls.add("3,2")
  w.map.obstacles.add("3,2")
  expect(simulate(w,[bind("u",manual)],use,{path})).toEqual({status:"dm",reason:"谁能替代伤害？"})
  expect(w.units[1].pos?.x).toBe(5)
})
