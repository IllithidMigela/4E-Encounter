import type {AttackResolution} from "../AttackDialog"
import type {CoverLevel} from "../engine"
import type {Combatant,UndoUnit} from "../types"
import type {AutoSettings} from "../uiPrefs"
import type {OAProvoker,OAResult} from "./triggers"
import {paymentIntact} from "./declaration"
import {recoverAttack} from "../rollBranches"
import {matchesSavedReaction,planReactions} from "./reactionOrder"

export type PowerJob={id:string; attack:AttackResolution; actor:string; basis:Map<string,string>}
export type HitReactionJob={
  id:string; attack:AttackResolution; actor:string
  applied:{target:string; hp:number; tempHp:number; hpLoss:number; absorbed:number}
}
export type OADraft={
  order:number[]
  declined:number[]
  manualD20:Record<number,string>
  manualDmg:Record<number,string>
  autoResults:OAResult[]|null
}

// IndexedDB preserves Map and shared references, including result.provoker. Never store a callback.
// V1 resumes the original attack. V2 must never run its damage a second time.
export type PowerPause=({version:1;job:PowerJob}|{version:2;job:HitReactionJob}) & {
  unit:UndoUnit
  draft:OADraft
  auto:AutoSettings
  provokers:OAProvoker[]
  protectedOnce?:boolean
  frame:{
    rangeText:string
    forced:boolean
    coverByTarget?:Record<string,CoverLevel>
    flankByTarget?:Record<string,boolean>
    concealByTarget?:Record<string,"partial"|"total">
  }
}

export function checkPause(p:PowerPause,snapshot:unknown,history:UndoUnit[],auto:AutoSettings){
  try{
    const scene=snapshot as {version:number;combatants:Combatant[];round:number;turnIndex:number;turnOrder:string[];phase:string}
    const {unit,job,draft,provokers}=p
    const record=unit.powerRecord
    if((p.version!==1 && p.version!==2) || scene.version!==1 || !record || !job.id || job.id!==record.id ||
      !Number.isSafeInteger(unit.id) || history.some(u=>u.id>=unit.id) ||
      scene.round!==record.moment.round || scene.phase!==record.moment.phase ||
      scene.turnOrder[scene.turnIndex]!==record.moment.active)return false
    const units=new Map(scene.combatants.map(c=>[c.cid,c]))
    const actor=units.get(job.actor)
    const r=job.attack
    if(!actor?.pos || units.size!==scene.combatants.length || !p.frame ||
      r.targets.length!==1 || record.targets.length!==1 || !units.has(record.targets[0]) ||
      r.targets[0].cid!==record.targets[0] ||
      !Number.isInteger(r.targets[0].roll) || !Number.isFinite(r.targets[0].damageTotal) ||
      !r.dice?.length || r.dice[0].actor!==job.actor || r.dice[0].power!==record.key ||
      recoverAttack(r.dice).current(JSON.stringify(["攻击",record.targets[0],1]))?.total!==r.targets[0].roll ||
      JSON.stringify(auto)!==JSON.stringify(p.auto))return false
    if(p.version===1){
      const basis=p.job.basis
      if(!paymentIntact(record,actor,r.attack.key) || !(basis instanceof Map) ||
        !basis.has(actor.cid) || !basis.has(record.targets[0]))return false
    }else{
      const hit=p.job.applied
      const target=units.get(hit.target)
      const before=unit.before[hit.target]
      if(record.outcome!=="resolved" || record.actor!==actor.cid || record.key!==r.attack.key ||
        !r.targets[0].hit || hit.target!==record.targets[0] || hit.target===actor.cid ||
        !before || !target || target.hp<=0 || target.hp!==hit.hp || target.tempHp!==hit.tempHp ||
        before.hp-target.hp!==hit.hpLoss || before.tempHp-target.tempHp!==hit.absorbed ||
        record.charges.some(c=>c.role==="reaction") || provokers.some(p=>p.enemyCid!==hit.target))return false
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
          !matchesSavedReaction(result.provoker,job.actor,result.rolls,result.d20,p.version===2?"reaction":"power") ||
          !Number.isInteger(result.d20) || result.d20<1 || result.d20>20 || !Number.isFinite(result.damage)))return false
    }
    return true
  }catch{return false}
}
