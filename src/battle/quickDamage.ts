import { isDead, syncBloodied, syncDying } from "../engine"
import type { Burst, Combatant, DamageTrigger, DamageType, UndoUnit } from "../types"
import { DAMAGE_TYPE_LABEL } from "../types"
import { previewLife, type LifeOperation, type LifePreview } from "../core/preview/life"
import type { Moment, Receipt } from "../core/preview/commit"
import { damageEvents, damagePackets } from "./events"
import { checkDamageCondition, type DamageCheck } from "./damageCondition"
import { resolveDamageAmount, type AmountResult } from "./damageAmount"
import { readResource, reachedFull, type ResourceFull } from "./customResource"
import { grantTempHp, isMinion } from "../core/rules/hp"

export type Entry = {kind:"finalDamage"|"hpLoss"|"raw"; amount:number; type:DamageType|"untyped"|null; skippedIds?:string[]; skippedResets?:string[]; skippedResponses?:string[]; rolls?:Record<string,number>}
type TriggerStep = {
  rule:DamageTrigger; packetId:string; before:number|null; after:number|null; skipped:boolean
  resource?:{id:string; error:string}|{id:string; max:number; delta:number; capped:boolean}
  full?:ResourceFull
  reset?:{before:number; after:number; skipped:boolean}
  burst?:Burst
  fullNote?:string
  unsupportedFull?:boolean
  check?:DamageCheck; amount?:AmountResult // 旧回执只有固定值
}
type Ready = Extract<LifePreview,{status:"ready"}>
export const state = (c:Combatant)=>({hp:c.hp,tempHp:c.tempHp,bloodied:!isMinion(c) && c.conditions.includes("bloodied"),dead:isDead(c)})
type WorkflowDamage = import("../core/preview/operation").Operation & {
  kind:"workflow"; packets:NonNullable<import("./resolve").HitDamageOutcome["packets"]>
}
export type DamageReceipt = Receipt<LifeOperation|WorkflowDamage,Ready["result"]> & {
  actionId?:string
  parentPacketId?:string
  origin?:import("./events").ConfirmedDamage["origin"]
  damageTypes?:string[]
  responses?:import("./damageResponse").ResponseResult[]
  blocked?:string
  burst?:{resource:string; spec:Burst; targets:{cid:string; name:string; distance:number; roll?:number; hit?:DamageReceipt}[]}
  triggers?:TriggerStep[]
  trigger?:Omit<TriggerStep,"after"> // 旧热恢复记录，只读
  type:Entry["type"]
  declaration?:{key:string; before:number; after:number; limit:number; verdict:string; total:string|null; versus:string|null}
  before:ReturnType<typeof state>
  after:ReturnType<typeof state>
}

// 旧存档绑定的兼容层。只读本次包，不能从历史补发。
export function projectTriggers(next:Combatant, receipt:DamageReceipt, {skippedIds,skippedResets}:Pick<Entry,"skippedIds"|"skippedResets">,
  event=damagePackets(receipt).next().value){
  const rules=next.damageTriggers ?? (next.damageTrigger ? [next.damageTrigger] : [])
  if(!Array.isArray(rules) || !rules.length)return
  if(!event || event.cid!==next.cid)return
  const selected=new Map<string,{rule:DamageTrigger;amount:AmountResult}>()
  const skip=new Set(skippedIds)
  const responded=new Set<string>()
  for(const rule of rules){
    if(!rule || typeof rule.id!=="string" || !rule.id.trim() ||
      rule.event!==event.type || rule.when?.recipient!=="holder" ||
      (rule.effect?.op!=="setTempHp" && rule.effect?.op!=="gainResource"))continue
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
    const steps=receipt.triggers??=[]
    const skipped=eligible && skip.has(rule.id)
    const step={rule:structuredClone(rule),packetId:event.packetId,skipped,check,amount}
    const gain=eligible && !skipped?amount.value:0
    if(rule.effect.op==="gainResource"){
      const resource=readResource(next.customResources,rule.effect.resourceId)
      if("error" in resource){
        steps.push({...step,resource,before:null,after:null,skipped:false})
        continue
      }
      const {id,value}=resource
      const {current:before,max}=value
      const delta=Math.min(gain,max-before)
      const after=before+delta
      const full=reachedFull({cid:next.cid,resourceId:id,packetId:event.packetId,ruleId:rule.id,before,delta,max})
      const record:TriggerStep={...step,before,after,resource:{id,max,delta,capped:delta<gain},full}
      // 按绑定顺序立即响应。同一资源在此包内再次充满，或 DM 跳过，都不能补发。
      if(full && value.onFull!==undefined){
        const burst=value.onFull!=="reset" ? value.onFull : undefined
        if(value.onFull!=="reset" && burst?.op!=="resetBurst"){
          record.fullNote="不支持此满层响应，未执行"
          record.unsupportedFull=true
          if(receipt.operation.kind!=="workflow")receipt.blocked="满层响应未知，请 DM 裁决"
        }
        else if(responded.has(id))record.fullNote="本包已处理，不重复清零"
        else{
          responded.add(id)
          const skipReset=skippedResets?.includes(id)??false
          if(burst)record.burst=structuredClone(burst)
          record.reset={before:after,after:skipReset?after:0,skipped:skipReset}
        }
      }
      // 撤回快照和同模板实例可能仍引用原对象，不能就地改层数。
      if(delta)next.customResources={...next.customResources,[id]:{...value,current:record.reset?.after??after}}
      steps.push(record)
    }else{
      const before=next.tempHp
      if(gain)next.tempHp=grantTempHp(before,gain)
      steps.push({...step,before,after:next.tempHp})
    }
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
  projectTriggers(next,receipt,input)
  if(power && receipt.triggers?.some(s=>s.burst && !s.reset?.skipped))
    receipt.blocked="满层爆炸请改用快速记账，或跳过响应后人工处理"
  return {receipt,next}
}

// Only active undo units count. Legacy writes and truncated history prevent negative conclusions.
export function damageSince(history:readonly UndoUnit[], target:string, end:{cid:string;round:number},
  type?:DamageType, matches:(fact:DamageReceipt)=>boolean=()=>true){
  let index=history.length-1
  while(index>=0 && (history[index].turnEnd!==end.cid || history[index].round!==end.round))index--
  if(index<0)return "unknown"
  const events=damageEvents(history.slice(index+1),f=>
    f.operation.target===target && (!type || f.type===type || !!f.damageTypes?.includes(type)) && matches(f))
  if(!events.next().done)return "yes"
  return "unknown"
}
