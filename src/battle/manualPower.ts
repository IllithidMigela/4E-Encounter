import type {AttackOption,Combatant} from "../types"
import type {Moment} from "../core/preview/commit"
import type {Entry} from "./ManualAttack"
import {isDead} from "../engine"
import {powerPayment} from "./declaration"
import {prepareDamage} from "./quickDamage"

// One confirmed manual verdict. Do not infer the type of a DM-adjusted total from keywords.
export function previewPower(units:Combatant[],actor:Combatant,attack:AttackOption,row:Entry,moment:Moment,id:string){
  if(actor.kind!=="monster" || actor.cid===row.cid || isDead(actor) || actor.rosterHidden ||
    attack.kind!=="standard" || attack.attack===null || attack.chargeRush || attack.multiHits ||
    attack.effectText || attack.hit || attack.effect || attack.miss || attack.second || attack.trigger ||
    attack.sustain || attack.multiRefs?.length || row.segment!==undefined || row.followup ||
    row.condition || row.extra?.length || row.healing || row.parts?.length || row.mods ||
    row.note || row.bonus || !["命中","未命中","重击"].includes(row.result))return
  const target=units.find(c=>c.cid===row.cid)
  if(!target || target.rosterHidden)return
  const payment=powerPayment(attack,actor.powerUses,moment.round)
  if(payment.status!=="accepted" || payment.count===undefined)return
  const binding=actor.attacks.filter(a=>a.key===attack.key)
  if(binding.length!==1 || JSON.stringify(binding[0])!==JSON.stringify(attack))return
  const rule={id:attack.key,binding:actor.cid,revision:JSON.stringify(attack)}
  const plan=prepareDamage(units,row.cid,moment,id,{kind:"finalDamage",amount:Number(row.damage),type:null,
    skippedIds:row.skippedIds,skippedResets:row.skippedResets},
    {actor:actor.cid,rule})
  if(!plan)return
  const {count,limit}=payment
  plan.receipt.declaration={key:attack.key,before:count-1,after:count,limit,verdict:row.result,
    total:row.total||null,versus:row.versus||null}
  plan.receipt.paid=[JSON.stringify([id,actor.cid,attack.key])]
  return plan
}
