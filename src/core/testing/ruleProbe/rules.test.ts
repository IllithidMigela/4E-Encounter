import { expect, it, vi } from "vitest"
import { battleBus } from "../../../battle/events"
import { RollHistory } from "../../../rollHistory"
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

const blood:Rule={
  id:"b",revision:1,text:"鲜血魔像每次实际受伤充能 1，到 5 层清零并对相邻敌人造成 2d6 伤害。",
  at:"hurt",guards:[],oncePerTurn:false,steps:[
    {op:"charge",key:"blood",cap:5,as:"level"},
    {op:"reset",key:"blood",when:{from:"level",field:"value",equals:5}},
    {op:"damage",to:"enemies",radius:1,dice:"2d6",type:"physical",when:{from:"level",field:"value",equals:5}}
  ]
}
const hit={kind:"damage",actor:"a",target:"g",type:"fire",amount:1} as const
const golems=()=>board(unit("a",1,"A"),unit("g",2,"B"),unit("c",2,"A",3),
  unit("friend",3,"B"),unit("far",4,"A"))
const stacks=(s:Scene,owner="g",key="blood")=>s.resources.get(JSON.stringify([owner,key]))

it("鲜血充能来自实际扣血。触发跨实例，回到第四次受伤后重演不重复清零或扣血",()=>{
  const initial=golems()
  initial.units[1].tempHp=1
  const rules=[bind("g",blood),bind("a",blood)]
  let w=run(initial,rules,hit).scene
  expect(w.history).toEqual([])
  expect(w.resources.size).toBe(0)
  for(let n=1;n<5;n++){
    w=run(w,rules,hit).scene
    expect(stacks(w)).toBe(n)
  }
  const before=structuredClone(w)
  const fire=()=>run(w,rules,hit,{faces:[2,4,5,3]})
  const p=fire()
  expect(p.scene.units.map(c=>c.hp)).toEqual([34,35,32,40,40])
  expect(stacks(p.scene)).toBe(0)
  expect(stacks(p.scene,"a")).toBe(1)
  expect(p.trace.filter(t=>t.op==="reset")).toHaveLength(1)
  expect(p.consumed).toBe(4)
  expect(fire()).toEqual(p)
  expect(w).toEqual(before)
  expect(simulate(w,rules,hit,{faces:[2,4]}).status).toBe("dm")
  expect(stacks(w)).toBe(4)
})

// 仅换规则数据：阈值、资源名、距离、骰式、伤害类型全部改变。
const sparks:Rule={
  id:"c",revision:1,text:"每次实际受伤获得一颗火星。两颗时清空，对 2 格内敌人各造成 1d4 火焰伤害。",
  at:"hurt",guards:[],oncePerTurn:false,steps:[
    {op:"charge",key:"spark",cap:2,as:"stack"},
    {op:"reset",key:"spark",when:{from:"stack",field:"value",equals:2}},
    {op:"damage",to:"enemies",radius:2,dice:"1d4",type:"fire",when:{from:"stack",field:"value",equals:2}}
  ]
}
it("新变体同一入口触发，远敌受火抗，盟友不受伤",()=>{
  const w=golems(), rules=[bind("g",sparks)]
  w.units[4].resistances={fire:2}
  const first=run(w,rules,hit).scene
  expect(stacks(first,"g","spark")).toBe(1)
  const second=run(first,rules,hit,{faces:[1,2,4]})
  expect(second.scene.units.map(c=>c.hp)).toEqual([39,38,38,40,38])
  expect(stacks(second.scene,"g","spark")).toBe(0)
  expect(second.consumed).toBe(3)
})

it("两名相邻单位互相引爆，触发重入中止整次模拟",()=>{
  const loop:Rule={...blood,text:"每次扣血，反击所有邻敌 1d6。",
    steps:[{op:"damage",to:"enemies",radius:1,dice:"1d6",type:"physical"}]}
  const w=board(unit("a",1,"A"),unit("g",2,"B"))
  expect(simulate(w,[bind("g",loop),bind("a",loop)],hit,{faces:Array(100).fill(1)}))
    .toEqual({status:"dm",reason:"触发链重入，需裁决"})
  expect(w.history).toEqual([])
  expect(w.units.map(c=>c.hp)).toEqual([40,40])
})

const rage:Rule={
  id:"d",revision:1,text:"狂怒再生。重伤者回合开始时恢复 10，若自上次回合结束后受过火焰伤害则跳过。",
  at:"start",oncePerTurn:false,guards:[{test:"bloodied"},{test:"noLossSinceEnd",type:"fire"}],
  steps:[{op:"heal",amount:10}]
}
const begin={kind:"start",actor:"g"} as const
const end={kind:"end",actor:"g"} as const
it("重伤与同实例历史：旧火伤、他人火伤、临时生命、撤回火击改冷击",()=>{
  const rules=[bind("g",rage)]
  const w=board(unit("g",2,"B"),unit("a",1,"A"))
  w.units[0].hp=21
  const old=run(w,rules,hit).scene
  const boundary=run(old,rules,end).scene
  const fire=run(boundary,rules,hit).scene
  expect(run(fire,rules,begin).scene.units[0].hp).toBe(19)
  const cold=run(boundary,rules,{...hit,type:"cold"}).scene
  expect(run(cold,rules,begin).scene.units[0].hp).toBe(29)
  const other=run(boundary,rules,{...hit,target:"a",actor:"g"}).scene
  expect(run(other,rules,begin).scene.units[0].hp).toBe(30)
  const shield=structuredClone(boundary)
  shield.units[0].tempHp=1
  expect(run(run(shield,rules,hit).scene,rules,begin).scene.units[0].hp).toBe(30)
  const high=run(board(unit("g",2,"B")),rules,end).scene
  high.units[0].hp=21
  expect(run(high,rules,begin).scene.units[0].hp).toBe(21)
})

it("语法合法不等于翻译完整。漏译若被错误核准，反例会真实多治 10",()=>{
  const w=board(unit("g",2,"B"),unit("a",1,"A"))
  w.active=""
  w.units[0].hp=20
  expect(simulate(w,[bind("g",rage)],begin)).toEqual({status:"dm",reason:"缺少上次回合结束边界"})
  const omitted:Rule={...rage,guards:[{test:"bloodied"}]}
  expect(validRule(omitted)).toBe(true)
  const wrong=bind("g",rage,omitted)
  expect(simulate(w,[wrong],begin).status).toBe("dm")
  w.active="g"
  const damaged=run(run(w,[],end).scene,[],hit).scene
  expect(run(damaged,[bind("g",rage)],begin).scene.units[0].hp).toBe(19)
  expect(run(damaged,[bind("g",omitted)],begin).scene.units[0].hp).toBe(29)
})

const hunter:Rule={
  id:"e",revision:1,text:"每回合第一次攻击自己标记的目标时，攻击检定 +2，若该次命中则额外造成 1d6。",
  at:"attack",oncePerTurn:true,guards:[{test:"myMark"}],
  steps:[{op:"bonus",amount:2},{op:"onHit",dice:"1d6",type:"physical"}]
}
const shot={kind:"attack",actor:"u",target:"v",bonus:3} as const
it("猎手印记在检定前生效，第一次失手也用掉资格，恢复快照后仍可纠正",()=>{
  const w=start(), rules=[bind("u",hunter)]
  const v=w.units[1]
  v.conditions=["marked"]
  v.condUntil={marked:{at:"end",markerId:"someone"}}
  const other=run(w,rules,shot,{faces:[10]})
  expect(other.scene.used.size).toBe(0)
  expect(other.scene.units[1].hp).toBe(40)
  v.condUntil.marked!.markerId="u"
  const first=run(w,rules,shot,{faces:[10,4]})
  expect(first.trace.map(t=>t.op)).toEqual(["bonus","attack","damage"])
  expect(first.trace[1].value).toEqual({d20:10,attackBonus:5,outcome:"hit"})
  expect(first.scene.units[1].hp).toBe(36)
  const miss=run(w,rules,shot,{faces:[9]})
  expect(miss.scene.used.size).toBe(1)
  const next=run(miss.scene,rules,shot,{faces:[14]})
  expect(next.trace.map(t=>t.op)).toEqual(["attack"])
  expect(next.scene.units[1].hp).toBe(40)
  const boundary=run(next.scene,rules,{kind:"end",actor:"u"}).scene
  const refreshed=run(boundary,rules,{kind:"start",actor:"v"}).scene
  expect(run(refreshed,rules,shot,{faces:[10,4]}).scene.units[1].hp).toBe(36)
  expect(w.used.size).toBe(0)
  expect(run(w,rules,shot,{faces:[10,4]})).toEqual(first)
  expect(simulate(w,rules,shot,{faces:[20]}).status).toBe("dm")
})

const fate:Rule={
  id:"f",revision:1,text:"5 格内盟友将受伤时，可用即时中断，减免前将一半伤害转给自己，向下取整。转来的伤害不再转移。",
  at:"incoming",guards:[{test:"allyWithin",range:5}],oncePerTurn:false,
  steps:[{op:"redirect",cost:"immediate",divisor:2,round:"floor",optional:true}]
}
const incoming={...hit,amount:9}
it("命运转移分拆后双方各算抗力，彼此保护不递归，只支付一次",()=>{
  const w=board(unit("a",0,"A"),unit("g",1,"B"),unit("p",6,"B"))
  const rules=[bind("p",fate),bind("g",fate)]
  w.units[1].resistances={fire:2}
  w.units[2].resistances={fire:1}
  expect(simulate(w,rules,incoming)).toEqual({status:"dm",reason:"等待即时中断选择"})
  const decline=run(w,rules,incoming,{redirect:false})
  expect(decline.scene.units[1].hp).toBe(33)
  expect(decline.scene.units[2].actionBudget?.immediate).toBe(true)
  const accept=run(w,rules,incoming,{redirect:true})
  expect(accept.trace.map(t=>t.op)).toEqual(["redirect","damage","damage"])
  expect(accept.trace[0].value).toEqual({amount:4,remaining:5,from:"g",to:"p"})
  expect(accept.scene.units.map(t=>t.hp)).toEqual([40,37,37])
  expect(accept.scene.history).toEqual(["p","g"].map(owner=>({at:"hurt",owner,loss:3,type:"fire",source:"a"})))
  expect(accept.scene.units[2].actionBudget?.immediate).toBe(false)
  expect(accept.scene.units[1].actionBudget?.immediate).toBe(true)
  expect(run(accept.scene,rules,incoming).scene.units[1].hp).toBe(30)
  expect(w.units[2].actionBudget?.immediate).toBe(true)
  expect(run(w,rules,incoming,{redirect:true})).toEqual(accept)
  w.units[2].pos!.x=7
  expect(run(w,rules,incoming).scene.units[1].hp).toBe(33)
})

it("两名保护者同时合格，无权替 DM 选择先后，不落地任何扣费",()=>{
  const w=board(unit("a",0,"A"),unit("g",1,"B"),unit("p",2,"B"),unit("q",3,"B"))
  const result=simulate(w,[bind("p",fate),bind("q",fate)],incoming,{redirect:true})
  expect(result).toEqual({status:"dm",reason:"同一时机存在多个候选，需要裁决顺序"})
  expect(w.units.every(c=>c.hp===40 && c.actionBudget?.immediate)).toBe(true)
})

it("无递归也有总工作量限制，超限不保留前面已经算过的伤害",()=>{
  const many:Rule={...chase,text:"向一个目标连续发射十次 9d6。",
    steps:Array.from({length:10},()=>({op:"damage",to:"target",type:"fire",dice:"9d6"}))}
  const w=start()
  w.units[1].maxHp=w.units[1].hp=1000
  expect(simulate(w,[bind("u",many)],use,{faces:Array(90).fill(1)}))
    .toEqual({status:"dm",reason:"超出本次行动预算"})
  expect(w.units[1].hp).toBe(1000)
})

it("临场改变文字或规则就重新核准，未知限制即使带核准标志也不运行",()=>{
  const changed={...chase,text:"只有重伤时才能拉动。"+chase.text}
  expect(simulate(start(),[bind("u",chase,changed)],use,{path,shift:false}).status).toBe("dm")
  const raw={...chase,guards:[{test:"invented"}]}
  expect(simulate(start(),[{owner:"u",candidate:raw,reviewed:JSON.stringify(raw)}],use,{path}))
    .toMatchObject({status:"dm",reason:"规则格式、时机或结果引用无效"})
})

it("隔离重演不写战场、正式骰序、事件和选择输入；拒绝后不能复用该决定",()=>{
  const w=start()
  w.walls.add("3,2")
  w.map.obstacles.add("3,2")
  const answers={path,faces:[3]}
  const book=new RollHistory()
  book.read("attack","1d20")
  const prior=structuredClone({w,answers,history:book.history()})
  const emit=vi.spyOn(battleBus,"emit")
  const random=vi.spyOn(Math,"random")
  try {
    const p=run(w,skills,use,answers)
    for(let i=0;i<5;i++) expect(run(w,skills,use,answers)).toEqual(p)
    p.scene.units[1].pos!.x=10
    expect({w,answers,history:book.history()}).toEqual(prior)
    expect(emit).not.toHaveBeenCalled()
    expect(random).not.toHaveBeenCalled()
  } finally {
    emit.mockRestore()
    random.mockRestore()
  }
  const double:Rule={...chase,text:"拉动后可以快步两次，每次分别询问。",steps:[
    chase.steps[0],chase.steps[3],chase.steps[3]
  ]}
  const clear=start()
  clear.units[1].pos!.x=6
  expect(simulate(clear,[bind("u",double)],use,{path:[{x:5,y:2},{x:4,y:2}],shift:false}))
    .toEqual({status:"dm",reason:"需要新的独立选择"})
})
