import type {AttackResolution} from "../AttackDialog"
import {parseRange,type CoverLevel,type Point} from "../engine"
import type {Combatant,UndoUnit} from "../types"
import type {AutoSettings} from "../uiPrefs"
import type {OAProvoker,OAResult} from "./triggers"
import {paymentIntact} from "./declaration"
import {recoverAttack} from "../rollBranches"
import {matchesSavedReaction,planReactions} from "./reactionOrder"
import {assertJson} from "./actionStack"
import {appliedLife,reactionView,startHitReaction,type HitAction} from "./hitReaction"

export type PowerJob={id:string; attack:AttackResolution; actor:string; basis:Map<string,string>}
export type AppliedLife={target:string; hp:number; tempHp:number; hpLoss:number; absorbed:number}
// 伤害量与响应后的净变化分别核对。旧暂停没有回执，仍使用原有的前后值校验。
export function attackLoss(receipts:UndoUnit["damages"],cid:string){
  let hpLoss=0,absorbed=0
  for(const receipt of receipts??[]){
    if(receipt.operation.target!==cid)continue
    hpLoss+=receipt.result.hpLoss
    absorbed+=receipt.result.absorbed
  }
  return {hpLoss,absorbed}
}
function matchesLife(unit:UndoUnit,hit:AppliedLife,before:Pick<Combatant,"hp"|"tempHp">){
  let hp=before.hp-hit.hpLoss,temp=before.tempHp-hit.absorbed
  if(unit.damages){
    const loss=attackLoss(unit.damages,hit.target)
    if(loss.hpLoss!==hit.hpLoss || loss.absorbed!==hit.absorbed)return false
    for(const receipt of unit.damages){
      if(receipt.operation.target===hit.target)for(const s of receipt.triggers??[]){
        if(!s.resource && s.before!==null && s.after!==null)temp+=s.after-s.before
      }
      for(const row of receipt.responses??[])for(const result of row.results){
        if(result.target!==hit.target)continue
        if(result.op==="setTempHp")temp+=result.delta
        if(result.op==="heal")hp+=result.delta
      }
    }
  }
  return hp===hit.hp && temp===hit.tempHp
}
export type HitReactionJob={
  id:string; attack:AttackResolution; actor:string
  applied:AppliedLife|AppliedLife[]
}
export type OADraft={
  order:number[]
  declined:number[]
  manualD20:Record<number,string>
  manualDmg:Record<number,string>
  autoResults:OAResult[]|null
}

// IndexedDB preserves Map and shared references, including result.provoker. Never store a callback.
// V1 and V2 are single-target saves. V3 preserves the original declaration order,
// including targets invalidated during a pre-damage interruption.
type PauseContext={
  unit:UndoUnit
  auto:AutoSettings
  protectedOnce?:boolean
  frame:{
    anchor?:Point
    rangeText:string
    forced:boolean
    coverByTarget?:Record<string,CoverLevel>
    flankByTarget?:Record<string,boolean>
    concealByTarget?:Record<string,"partial"|"total">
  }
}

type LegacyPause=({version:1;job:PowerJob}|{version:2;job:HitReactionJob}|{version:3;job:PowerJob|HitReactionJob})
  & PauseContext & {draft:OADraft;provokers:OAProvoker[]}
export type PowerPause=LegacyPause | (PauseContext & {version:4;action:HitAction})

// Validate the same scene, dice, payments and damage receipts for both formats.
// V4 keeps only the stack. Never take a second copy of the job from storage.
export function readPowerPause(saved:PowerPause,snapshot:unknown,history:UndoUnit[],auto:AutoSettings){
  try{
    if(saved.version!==4){
      if(!checkLegacy(saved,snapshot,history,auto))return null
      const {job,unit,draft,provokers}=saved
      return "applied" in job
        ? reactionView(startHitReaction(unit.powerRecord!,job,provokers,draft))
        : {kind:"power" as const,job,provokers,restored:draft}
    }
    const {action,unit}=saved
    assertJson(action)
    const view=reactionView(action)
    const record=unit.powerRecord!
    const job={id:action.id,actor:action.actor,attack:action.input,applied:appliedLife(action)}
    const legacy:LegacyPause={...saved,version:record.targets.length>1?3:2,job,
      draft:view.restored,provokers:view.provokers}
    if(!checkLegacy(legacy,snapshot,history,auto))return null
    const expected=startHitReaction(record,job,view.provokers,view.restored)
    return JSON.stringify(expected)===JSON.stringify(action)?view:null
  }catch{return null}
}

export function checkPause(p:PowerPause,snapshot:unknown,history:UndoUnit[],auto:AutoSettings){
  return !!readPowerPause(p,snapshot,history,auto)
}

function checkLegacy(p:LegacyPause,snapshot:unknown,history:UndoUnit[],auto:AutoSettings){
  try{
    const scene=snapshot as {version:number;map?:{cols:number;rows:number};combatants:Combatant[];round:number;turnIndex:number;turnOrder:string[];phase:string}
    const {unit,job,draft,provokers}=p
    const record=unit.powerRecord
    if(![1,2,3].includes(p.version) || scene.version!==1 || !record || !job.id || job.id!==record.id ||
      !Number.isSafeInteger(unit.id) || history.some(u=>u.id>=unit.id) ||
      scene.round!==record.moment.round || scene.phase!==record.moment.phase ||
      scene.turnOrder[scene.turnIndex]!==record.moment.active)return false
    const units=new Map(scene.combatants.map(c=>[c.cid,c]))
    const actor=units.get(job.actor)
    const r=job.attack
    const reaction="applied" in job
    const multi=record.targets.length>1
    if(!actor?.pos || units.size!==scene.combatants.length || !p.frame ||
      (p.version===3)!==multi || (p.version===1 && reaction) || (p.version===2 && !reaction) ||
      !r.targets.length || new Set(record.targets).size!==record.targets.length ||
      !r.dice?.length || r.dice[0].actor!==job.actor || r.dice[0].power!==record.key ||
      JSON.stringify(auto)!==JSON.stringify(p.auto))return false
    const center=p.frame.anchor
    if(parseRange(r.attack.range).type==="area"){
      if(!multi || !center || !scene.map || !Number.isSafeInteger(center.x) || !Number.isSafeInteger(center.y) ||
        center.x<0 || center.y<0 || center.x>=scene.map.cols || center.y>=scene.map.rows)return false
    }else if(center)return false
    const excluded=new Set(record.invalidTargets)
    if(excluded.size && (!reaction || [...excluded].some(cid=>!record.targets.includes(cid))))return false
    const expected=record.targets.filter(cid=>!excluded.has(cid))
    const dice=recoverAttack(r.dice)
    if(expected.length!==r.targets.length || r.targets.some((t,i)=>
      t.cid!==expected[i] || !units.has(t.cid) || !Number.isInteger(t.roll) ||
      !Number.isFinite(t.damageTotal) || t.damageTotal<0 ||
      dice.current(JSON.stringify(["攻击",t.cid,1]))?.total!==t.roll))return false
    if(!reaction){
      const basis=job.basis
      if(!paymentIntact(record,actor,r.attack.key) || !(basis instanceof Map) ||
        !basis.has(actor.cid) || expected.some(cid=>!basis.has(cid)))return false
    }else{
      const applied=Array.isArray(job.applied)?job.applied:[job.applied]
      if(record.outcome!=="resolved" || record.actor!==actor.cid || record.key!==r.attack.key ||
        applied.length!==expected.length || record.charges.some(c=>c.role==="reaction") ||
        (multi && record.results?.length!==expected.length))return false
      for(const [i,hit] of applied.entries()){
        const t=r.targets[i],target=units.get(t.cid),before=unit.before[t.cid]
        if(!target || hit.target!==t.cid || hit.target===actor.cid ||
          target.hp!==hit.hp || target.tempHp!==hit.tempHp)return false
        if(before ? !matchesLife(unit,hit,before) :
          ((t.hit || t.half) && t.damageTotal>0) || hit.hpLoss!==0 || hit.absorbed!==0)return false
        const result=record.results?.[i]
        if(multi && (!result || result.target!==t.cid || result.hit!==t.hit ||
          result.roll!==t.roll || result.damageTotal!==t.damageTotal))return false
      }
      if(provokers.some(p=>!r.targets.some(t=>t.cid===p.enemyCid && t.hit) ||
        (units.get(p.enemyCid)?.hp??0)<=0))return false
    }
    if(!record.charges.some(c=>c.role==="original" && c.actor===actor.cid && c.key===record.key) ||
      record.charges.some(c=>!unit.before[c.actor] || (unit.before[c.actor].powerUses?.[c.key]??0)!==c.before ||
        c.after!==c.before+1 || c.after>c.limit || units.get(c.actor)?.powerUses?.[c.key]!==c.after))return false
    if(!provokers.length || provokers.some(p=>!units.get(p.enemyCid)?.attacks.some(a=>a.key===p.power.key)))return false
    const plan=planReactions(provokers,draft.order,draft.declined)
    if(!plan || !draft.manualD20 || !draft.manualDmg)return false
    if(draft.autoResults!==null){
      const selected=plan.filter(row=>!row.skipped)
      if(!auto.trigger.oppResolve || !selected.length || draft.autoResults.length!==selected.length ||
        draft.autoResults.some((result,i)=>result.provoker!==selected[i].p ||
          !matchesSavedReaction(result.provoker,job.actor,result.rolls,result.d20,reaction?"reaction":"power") ||
          !Number.isInteger(result.d20) || result.d20<1 || result.d20>20 || !Number.isFinite(result.damage)))return false
    }
    return true
  }catch{return false}
}
