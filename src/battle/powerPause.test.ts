import "fake-indexeddb/auto"
import {expect,it} from "vitest"
import {RollHistory} from "../rollHistory"
import {clearHotSession,loadHotSession,saveHotSession} from "../storage/hotSession"
import type {AttackOption,Combatant,UndoUnit} from "../types"
import {defaultAuto} from "../uiPrefs"
import {checkPause,readPowerPause,type PowerPause} from "./powerPause"
import {assertJson,resultOf} from "./actionStack"
import {appliedLife,finishHitReaction,reactionView,saveDecision} from "./hitReaction"
import {planReactions,settleReactions} from "./reactionOrder"

// Execution fixtures only. V1/V3 before damage retain Map, V2/V3 after damage retain object identity.
function fixture(multi:boolean,reaction:boolean){
  const power:AttackOption={key:"p",name:"检定",kind:"standard",range:"近战 1",target:"目标",
    attack:5,defense:"ac",damageExpr:"4",effectText:"",freq:"遭遇"}
  const actor={cid:"a",name:"甲",pos:{x:1,y:1},hp:30,tempHp:0,ac:12,conditions:[],powerUses:{p:1},attacks:[power]} as unknown as Combatant
  const ids=multi?["b","c"]:["b"]
  const victims=ids.map(cid=>({...actor,cid,hp:reaction?26:30}))
  const combatants=[actor,...victims]
  const snapshot={version:1,round:1,turnIndex:0,turnOrder:["a"],phase:"action",combatants}
  const before=Object.fromEntries(combatants.map(c=>[c.cid,{...c,hp:30,powerUses:{}}]))
  const book=new RollHistory()
  const targets=ids.map(cid=>({cid,name:cid,hit:true,crit:false,fumble:false,attackBonus:5,modTotal:0,
    total:19,defense:12,defenseLabel:"AC",damageTotal:4,roll:book.input(JSON.stringify(["攻击",cid,1]),14).total}))
  const attack={targets,attack:power,d20:14,attackBonus:5,modTotal:0,total:19,damageTotal:4*ids.length,
    damageParts:[4],damageExpr:"4",rangeText:"",isEffect:false,dice:book.history().map(d=>({...d,actor:"a",power:"p"}))}
  const results=ids.map(target=>({target,hp:26,tempHp:0,hpLoss:4,absorbed:0,hit:true,roll:14,damageTotal:4}))
  const unit:UndoUnit={id:1,round:1,label:"测试",before,powerRecord:{
    id:"declared",key:"p",actor:"a",targets:ids,outcome:reaction?"resolved":"declared",
    moment:{encounter:"e",branch:"b",version:17,round:1,phase:"action",active:"a"},
    charges:[{role:"original",actor:"a",key:"p",before:0,after:1,limit:1}],results:multi&&reaction?results:undefined,
  }}
  const provokers=ids.map(enemyCid=>({enemyCid,power,atIndex:0,fromCell:{x:1,y:1}}))
  const order=multi?[1,0]:[0],declined=multi?[0]:[]
  const autoResults=settleReactions(planReactions(provokers,order,declined)!,actor,
    {combatants,cols:6,rows:6,obstacles:new Set()},{manualD20:{0:"13",1:"13"},manualDmg:{}},reaction?"reaction":"power")
  const context={unit,auto:defaultAuto(),frame:{forced:false,rangeText:""},provokers,
    draft:{order,declined,manualD20:{},manualDmg:{},autoResults}}
  const base={id:"declared",actor:"a",attack}
  const pause:PowerPause=reaction
    ? {...context,version:multi?3:2,job:{...base,applied:multi?results:results[0]}}
    : {...context,version:multi?3:1,job:{...base,basis:new Map(combatants.map(c=>[c.cid,"ok"]))}}
  return {pause,snapshot,context}
}

it.each([false,true])("借机旧档仍能取回原检定与复核依据，多目标 %s",multi=>{
  const {pause,snapshot}=fixture(multi,false)
  const view=readPowerPause(structuredClone(pause),snapshot,[],pause.auto)
  if(view?.kind!=="power")throw Error("未恢复借机")
  expect(view.job.basis.get("a")).toBe("ok")
  expect(view.job.attack.d20).toBe(14)
  expect(view.restored.autoResults![0].provoker).toBe(view.provokers[multi?1:0])
})

it.each([false,true])("旧受击反应转入同一栈，V4 JSON 与热恢复后继续或放弃，多目标 %s",async multi=>{
  const {pause,snapshot,context}=fixture(multi,true)
  const view=readPowerPause(structuredClone(pause),snapshot,[],pause.auto)
  if(view?.kind!=="reaction")throw Error("未恢复反应")
  const {action}=view
  expect(action.inputVersion).toBe(17)
  expect(action.paid).toEqual(pause.unit.powerRecord!.charges)
  expect(action.steps.map(s=>s.kind)).toEqual(["attack","hitReaction"])
  const manual=saveDecision(action,{...view.restored,autoResults:null,manualD20:{0:"12"},manualDmg:{0:"5"}})
  expect(reactionView(JSON.parse(JSON.stringify(manual))).restored.manualD20[0]).toBe("12")
  const saved=saveDecision(action,view.restored)
  const v4:PowerPause={version:4,action:saved,unit:pause.unit,auto:pause.auto,frame:pause.frame}
  expect(await saveHotSession({savedAt:1,snapshot,stage:"run",currentEnc:null,log:[],pause:JSON.parse(JSON.stringify(v4))})).toBe(true)
  const hot=(await loadHotSession())!
  const next=readPowerPause(hot.pause!,hot.snapshot,[],pause.auto)
  expect(await clearHotSession(hot)).toBe(true)
  if(next?.kind!=="reaction")throw Error("未恢复 V4")
  expect(next.action).toStrictEqual(action)
  expect(next.restored.order).toEqual(context.draft.order)
  expect(next.restored.declined).toEqual(context.draft.declined)
  expect(next.restored.autoResults![0].provoker).toBe(next.provokers[multi?1:0])
  expect(next.restored.autoResults![0].d20).toBe(13)
  const done=finishHitReaction(next.action,next.restored.autoResults)
  expect(done.steps).toEqual([])
  expect(appliedLife(done)).toEqual(appliedLife(action))
  const cancelled=finishHitReaction(next.action,null)
  expect(resultOf(cancelled,"reaction")).toEqual({status:"declined"})
  expect(appliedLife(cancelled)).toEqual(appliedLife(action))
  for(const state of [action,manual,saved,done,cancelled]){
    assertJson(state)
    expect(JSON.parse(JSON.stringify(state))).toStrictEqual(state)
  }
  for(const patch of [{steps:[]},{results:[]},{paid:[]},{targets:[]},{eligible:[]},{diceRefs:[]},{inputVersion:3}]){
    expect(checkPause({...v4,action:{...saved,...patch}},snapshot,[],pause.auto)).toBe(false)
  }
  expect(checkPause(v4,snapshot,[pause.unit],pause.auto)).toBe(false)
  snapshot.combatants[1].hp++
  expect(checkPause(v4,snapshot,[],pause.auto)).toBe(false)
})