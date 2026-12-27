import type {AttackResolution} from "../AttackDialog"
import type {PowerCharge,PowerRecord} from "./declaration"
import type {AppliedLife,HitReactionJob,OADraft} from "./powerPause"
import type {OAProvoker,OAResult} from "./triggers"
import {cancelStep,completeStep,currentStep,pushStep,resultOf,snapshotData,startAction,type Action} from "./actionStack"

// OABar associates a roll with an option by object identity. Only the index crosses JSON.
type SavedRoll = Omit<OAResult,"provoker"> & {option:number}
type Decision = Omit<OADraft,"autoResults"> & {options:OAProvoker[]; autoResults:SavedRoll[]|null}
type Value = {applied:AppliedLife|AppliedLife[]} | {responses:SavedRoll[]} | {finished:true}
export type HitAction = Action<AttackResolution,Decision,PowerCharge,Value>

function saveRolls(options:OAProvoker[],results:OAResult[]){
  return results.map(({provoker,...roll})=>{
    const option=options.indexOf(provoker)
    if(option<0)throw Error("响应不属于当前选项")
    return {...roll,option}
  })
}

export function startHitReaction(record:PowerRecord,job:HitReactionJob,options:OAProvoker[],draft?:OADraft):HitAction {
  if(record.id!==job.id || record.actor!==job.actor || record.key!==job.attack.attack.key)
    throw Error("原攻击与宣告不匹配")
  // 已结算的逐段命中在 targets 中。调整面板的稀疏勾选草稿仅在伤害前复核时使用。
  const {adjustments:_draft,...settled}=job.attack
  const input=snapshotData(settled)
  const action=startAction<AttackResolution,Decision,PowerCharge,Value>({
    id:record.id,rootKind:"attack",actor:record.actor,inputVersion:record.moment.version,
    rule:{id:record.key,revision:JSON.stringify(input.attack)},targets:[...record.targets],input,
    paid:snapshotData(record.charges),reserved:[],
    eligible:options.map(p=>({actor:p.enemyCid,key:p.power.key})),
    diceRefs:input.dice?.map(d=>d.id)??[],
  })
  const damage=completeStep(pushStep(action,"damage","damage"),"damage",
    {status:"success",value:snapshotData({applied:job.applied})})
  const waiting=pushStep(damage,"reaction","hitReaction",{
    options:snapshotData(options),order:options.map((_,i)=>i),declined:[],manualD20:{},manualDmg:{},autoResults:null,
  })
  return draft ? saveDecision(waiting,draft,options) : waiting
}

function decision(a:HitAction){
  const step=currentStep(a)
  if(step.kind!=="hitReaction" || step.parent!==a.id || !step.pending)throw Error("未在等待受击反应")
  return step.pending
}

export function saveDecision(a:HitAction,draft:OADraft,options=decision(a).options):HitAction {
  const autoResults=draft.autoResults && saveRolls(options,draft.autoResults)
  const {order,declined,manualD20,manualDmg}=draft
  const pending=snapshotData({options,order,declined,manualD20,manualDmg,autoResults})
  const rolls=autoResults?.flatMap(r=>r.rolls??[])??[]
  const diceRefs=[...(a.input.dice??[]),...rolls].map(d=>d.id)
  return {...a,diceRefs,steps:[...a.steps.slice(0,-1),{...currentStep(a),pending}]}
}

export function reactionView(action:HitAction){
  const {options,autoResults,...draft}=decision(action)
  const restored={...draft,autoResults:autoResults && autoResults.map(({option,...roll})=>{
    if(!Number.isSafeInteger(option) || !options[option])throw Error("响应序号无效")
    return {...roll,provoker:options[option]}
  })}
  return {kind:"reaction" as const,action,provokers:options,restored}
}

export function appliedLife(a:HitAction){
  const result=resultOf(a,"damage")
  if(result.status!=="success" || !("applied" in result.value))throw Error("缺少原伤害结果")
  return result.value.applied
}

export function finishHitReaction(a:HitAction,results:OAResult[]|null) {
  const {options}=decision(a)
  appliedLife(a)
  const parent=results===null ? cancelStep(a,"reaction")
    : completeStep(a,"reaction",results.length
      ? {status:"success",value:snapshotData({responses:saveRolls(options,results)})}
      : {status:"failed",reason:"响应资格已失效"})
  if(currentStep(parent).kind!=="attack")throw Error("无法返回原攻击")
  return completeStep(parent,parent.id,{status:"success",value:{finished:true}})
}