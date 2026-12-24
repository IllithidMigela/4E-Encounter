import { isDead, syncBloodied, syncDying } from "../engine"
import type { Combatant, DamageTrigger, DamageType, UndoUnit } from "../types"
import { DAMAGE_TYPE_LABEL } from "../types"
import { previewLife, type LifeOperation, type LifePreview } from "../core/preview/life"
import type { Moment, Receipt } from "../core/preview/commit"
import { damageEvents, damagePackets } from "./events"
import { checkDamageCondition, type DamageCheck } from "./damageCondition"
import { resolveDamageAmount, type AmountResult } from "./damageAmount"
import { grantTempHp } from "../core/rules/hp"

export type Entry = {kind:"finalDamage"|"hpLoss"|"raw"; amount:number; type:DamageType|"untyped"|null; skippedIds?:string[]}
type TriggerStep = {
  rule:DamageTrigger; packetId:string; before:number; after:number; skipped:boolean
  check?:DamageCheck; amount?:AmountResult // 旧回执只有固定值
}
type Ready = Extract<LifePreview,{status:"ready"}>
const state = (c:Combatant)=>({hp:c.hp,tempHp:c.tempHp,bloodied:c.conditions.includes("bloodied"),dead:isDead(c)})
export type DamageReceipt = Receipt<LifeOperation,Ready["result"]> & {
  triggers?:TriggerStep[]
  trigger?:Omit<TriggerStep,"after"> // 旧热恢复记录，只读
  type:Entry["type"]
  declaration?:{key:string; before:number; after:number; limit:number; verdict:string; total:string|null; versus:string|null}
  before:ReturnType<typeof state>
  after:ReturnType<typeof state>
}

// 当前两条入口只提交一包。只匹配本次受伤的持有者，不能从历史补发。
function projectTriggers(next:Combatant, receipt:DamageReceipt, skippedIds:string[]=[]){
  const rules=next.damageTriggers ?? (next.damageTrigger ? [next.damageTrigger] : [])
  if(!Array.isArray(rules) || !rules.length)return
  const event=damagePackets(receipt).next().value
  if(!event || event.cid!==next.cid)return
  const selected=new Map<string,{rule:DamageTrigger;amount:AmountResult}>()
  const skip=new Set(skippedIds)
  for(const rule of rules){
    if(!rule || typeof rule.id!=="string" || !rule.id.trim() ||
      rule.event!==event.type || rule.when?.recipient!=="holder" ||
      rule.effect?.op!=="setTempHp")continue
    // 旧配置同 ID 只认首条有效数值。没有有效项时保留首个错误供 DM 核对。
    const prior=selected.get(rule.id)
    if(prior && prior.amount.kind!=="unknown" && prior.rule.effect.amount!==0)continue
    const amount=resolveDamageAmount(rule.effect.amount,event)
    if(prior){
      if(amount.kind==="unknown" || rule.effect.amount===0)continue
      selected.delete(rule.id) // 以有效项在数组中的位置结算
    }
    selected.set(rule.id,{rule,amount})
  }
  for(const {rule,amount} of selected.values()){
    const check=checkDamageCondition(rule.when,event)
    const eligible=(!check || check.status==="met") && amount.kind!=="unknown" && amount.value>0
    const before=next.tempHp, skipped=eligible && skip.has(rule.id)
    if(eligible && !skipped)next.tempHp=grantTempHp(before,amount.value)
    const steps=receipt.triggers??=[]
    steps.push({rule:structuredClone(rule),packetId:event.packetId,before,after:next.tempHp,skipped,check,amount})
  }
  receipt.after=state(next)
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
  projectTriggers(next,receipt,input.skippedIds)
  return {receipt,next}
}

// Only active undo units count. Legacy writes and truncated history prevent negative conclusions.
export function damageSince(history:readonly UndoUnit[], target:string, end:{cid:string;round:number},
  type?:DamageType, matches:(fact:DamageReceipt)=>boolean=()=>true){
  let index=history.length-1
  while(index>=0 && (history[index].turnEnd!==end.cid || history[index].round!==end.round))index--
  if(index<0)return "unknown"
  const events=damageEvents(history.slice(index+1),f=>
    f.operation.target===target && (!type || f.type===type) && matches(f))
  if(!events.next().done)return "yes"
  return "unknown"
}
