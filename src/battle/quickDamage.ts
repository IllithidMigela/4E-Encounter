import { isDead, syncBloodied, syncDying } from "../engine"
import type { Combatant, DamageType, UndoUnit } from "../types"
import { DAMAGE_TYPE_LABEL } from "../types"
import { previewLife, type LifeOperation, type LifePreview } from "../core/preview/life"
import type { Moment, Receipt } from "../core/preview/commit"

export type Entry = {kind:"finalDamage"|"hpLoss"|"raw"; amount:number; type:DamageType|"untyped"|null}
type Ready = Extract<LifePreview,{status:"ready"}>
const state = (c:Combatant)=>({hp:c.hp,tempHp:c.tempHp,bloodied:c.conditions.includes("bloodied"),dead:isDead(c)})
export type DamageReceipt = Receipt<LifeOperation,Ready["result"]> & {
  type:Entry["type"]
  declaration?:{key:string; before:number; after:number; limit:number; verdict:string; total:string|null; versus:string|null}
  before:ReturnType<typeof state>
  after:ReturnType<typeof state>
}

// DM supplies the amount after attacker-side adjustments. Never borrow the victim's weakened condition.
export function prepareDamage(units:readonly Combatant[],target:string,moment:Moment,id:string,input:Entry,power?:{actor:string;rule:LifeOperation["rule"]}){
  const c=units.find(x=>x.cid===target)
  const {kind,amount,type}=input
  if(!c || isDead(c) || !Number.isSafeInteger(amount)||amount<(power?0:1)||amount>999999 ||
    !["raw","finalDamage","hpLoss"].includes(kind) || (kind==="raw" && type===null) ||
    (type!==null && type!=="untyped" && !Object.hasOwn(DAMAGE_TYPE_LABEL,type)))return
  const actor=power?.actor??"dm:quick"
  const rule=power?.rule??{id:"quick-damage",revision:"1",binding:target}
  const base={actor,target,id,rule}
  const op:LifeOperation=kind==="raw" ? {...base,kind:"attack",independentEffects:[],
    packets:[{id,amount,types:type && type!=="untyped"?[type]:[],outcome:"hit",evidence:{kind:"manual"}}]}
    : {...base,kind,amount,origin:"dm"}
  const p=previewLife({...moment,rule,units:power?units:[...units,{...c,cid:actor,conditions:[]}],unresolved:[]},op)
  if(p.status!=="ready")return
  const next={...c,conditions:[...c.conditions]}
  for(const change of p.result.changes)next[change.field]=change.after
  if(next.hp!==c.hp || next.tempHp!==c.tempHp){
    syncBloodied(next)
    syncDying(next)
  }
  const receipt:DamageReceipt={operation:p.operation,moment,result:p.result,source:power?.actor??null,paid:[],
    type:kind==="hpLoss"?null:type,before:state(c),after:state(next)}
  return {receipt,next}
}

// Only active undo units count. Legacy writes and truncated history prevent negative conclusions.
export function damageSince(history:readonly UndoUnit[], target:string, end:{cid:string;round:number},
  type?:DamageType, matches:(fact:DamageReceipt)=>boolean=()=>true){
  let index=history.length-1
  while(index>=0 && (history[index].turnEnd!==end.cid || history[index].round!==end.round))index--
  if(index<0)return "unknown"
  for(const u of history.slice(index+1)){
    const f=u.damage
    if(f?.operation?.target!==target || f.operation.kind==="hpLoss" || (type && f.type!==type))continue
    if(f.result?.parts?.some(p=>p.afterMods>0) && matches(f))return "yes"
  }
  return "unknown"
}
