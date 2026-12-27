import { isDead, losBlocked, sameTeam, syncBloodied, syncDying, tokenDistance } from "../engine"
import { applyHealing, grantTempHp } from "../core/rules/hp"
import { DAMAGE_TYPE_LABEL, type Combatant, type DamageType } from "../types"
import { readResource } from "./customResource"
import { damagePackets, type ConfirmedDamage } from "./events"
import { state as damageState, type DamageReceipt } from "./quickDamage"

type Packet = Omit<ConfirmedDamage,"undoId">
type Role = "holder" | "source" | "recipient"
type Relation = "ally" | "enemy"
type Target = Role | {around:Role; relation:Relation; radius:number}
type Value = number | {event:"raw"|"amount"|"absorbed"|"hpLoss"} |
  {step:string; field:"before"|"after"|"delta"|"full"} | {modifier:string}
type Test = {value:Value; atLeast:number}
type Step = {id:string; target:Target; when?:Test} & (
  | {op:"setTempHp"|"heal"; amount:Value}
  | {op:"gainResource"; resourceId:string; amount:Value}
  | {op:"resetResource"; resourceId:string}
)
export type DamageResponse = {
  id:string
  event:"takeDamage"
  when:{recipient:"holder"|Relation; types?:(DamageType|"untyped")[]; test?:Test}
  steps:Step[]
}
export type Binding = {rule:DamageResponse; evidence?:string; modifiers?:Record<string,number>}
export type Bindings = ReadonlyMap<string,readonly Binding[]>
type Applied = {
  step:string; target:string; name:string; op:Step["op"]; resourceId?:string
  before:number; after:number; delta:number; full?:number
}
export type ResponseResult = {
  key:string; holder:string; name:string; packetId:string; ruleId:string; evidence?:string
  status:"applied"|"skipped"|"unknown"|"unmet"; reason?:string; results:Applied[]
}
const labels = {heal:"生命",setTempHp:"临时生命",gainResource:"增加资源",resetResource:"清零"}
export function describeResponse(row:ResponseResult){
  const changes=row.results.map(r=>r.name+" · "+labels[r.op]+(r.resourceId?" "+r.resourceId:"")+" "+r.before+" → "+r.after)
  return [row.name+" · "+row.ruleId,row.evidence,...changes,row.reason].filter(Boolean).join(" / ")
}

export function distanceInArea(origin:Combatant,c:Combatant,radius:number,walls:ReadonlySet<string>){
  if(!origin.pos || !c.pos)return Infinity
  // 同一占地格必须同时在范围内并具有效果线。
  let distance=Infinity
  for(let y=0;y<c.size;y++)for(let x=0;x<c.size;x++){
    const square={x:c.pos.x+x,y:c.pos.y+y}
    const d=tokenDistance(origin.pos,origin.size,square,1)
    if(d<=radius && d<distance && !losBlocked(origin.pos,square,walls,origin.size,1))distance=d
  }
  return distance
}

const validId=(s:unknown):s is string=>typeof s==="string" && !!s.trim()
const integer=(n:number)=>Number.isSafeInteger(n) && n>=0 && n<=999999
const only=(value:object,keys:string[])=>value && typeof value==="object" && !Array.isArray(value)
  && Object.keys(value).every(k=>keys.includes(k))
const role=(x:string)=>["holder","source","recipient"].includes(x)
const relation=(x:string)=>x==="ally" || x==="enemy"
function validValue(v:Value,ids:Set<string>){
  if(typeof v==="number")return integer(v)
  if(!v || typeof v!=="object")return false
  if("event" in v)return only(v,["event"]) && ["raw","amount","absorbed","hpLoss"].includes(v.event)
  if("modifier" in v)return only(v,["modifier"]) && validId(v.modifier)
  return only(v,["step","field"]) && ids.has(v.step) && ["before","after","delta","full"].includes(v.field)
}
function validRule(rule:DamageResponse){
  const ids=new Set<string>()
  const test=(t?:Test)=>t===undefined || (only(t,["value","atLeast"]) && integer(t.atLeast) && validValue(t.value,ids))
  if(!only(rule,["id","event","when","steps"]) || !validId(rule.id) || rule.event!=="takeDamage" ||
    !only(rule.when,["recipient","types","test"]) || !(rule.when.recipient==="holder" || relation(rule.when.recipient)) ||
    !test(rule.when.test) || !Array.isArray(rule.steps) || !rule.steps.length || rule.steps.length>16)return false
  const types=rule.when.types
  if(types!==undefined && (!Array.isArray(types) || !types.length ||
    !types.every(t=>typeof t==="string" && (t==="untyped" || Object.hasOwn(DAMAGE_TYPE_LABEL,t)))))return false
  for(const s of rule.steps){
    if(!s || !validId(s.id) || ids.has(s.id) || !test(s.when) || typeof s.op!=="string" || !Object.hasOwn(labels,s.op))return false
    const t=s.target
    if(typeof t==="string" ? !role(t) : !only(t,["around","relation","radius"]) ||
      !role(t.around) || !relation(t.relation) || !integer(t.radius) || t.radius<1)return false
    const keys=["id","when","target","op"]
    if(s.op==="gainResource" || s.op==="resetResource"){
      keys.push("resourceId")
      if(!validId(s.resourceId))return false
    }
    if(s.op!=="resetResource"){
      keys.push("amount")
      if(!validValue(s.amount,ids))return false
    }
    if(!only(s,keys))return false
    ids.add(s.id)
  }
  return true
}

function applyStep(c:Combatant,s:Step,n:number){
  const next={...c}
  let before:number,after:number,full:number|undefined
  if(s.op==="setTempHp"){
    before=c.tempHp
    after=next.tempHp=grantTempHp(before,n)
  }else if(s.op==="heal"){
    before=c.hp
    after=next.hp=n ? applyHealing(before,c.maxHp,n) : before
    if(after!==before){
      next.conditions=[...c.conditions]
      syncBloodied(next)
      if(before<=0)syncDying(next)
    }
  }else if(s.op==="gainResource" || s.op==="resetResource"){
    const resource=readResource(c.customResources,s.resourceId)
    if("error" in resource)return resource.error
    const {value,id}=resource
    before=value.current
    after=s.op==="resetResource"?0:before+Math.min(n,value.max-before)
    full=after===value.max && before<after ? 1 : 0
    if(full && value.onFull!==undefined)return "资源已有旧版满层响应，请 DM 核对以免重复"
    next.customResources={...c.customResources,[id]:{...value,current:after}}
  }else return "不支持的操作"
  if(!Number.isSafeInteger(before) || !Number.isSafeInteger(after))return "数值未知"
  const result:Applied={step:s.id,target:c.cid,name:c.name,op:s.op,before,after,delta:after-before,full,
    resourceId:"resourceId" in s?s.resourceId:undefined}
  return {next,result}
}

// 一条规则一次试算。结果缺失、多个目标的结果未指明如何汇总等情形，整条不写回。
function evaluate(index:Map<string,Combatant>,walls:ReadonlySet<string>,holder:Combatant,
  event:Packet,binding:Binding,key:string,skipped:boolean):ResponseResult|undefined{
  const {rule,modifiers,evidence}=binding
  const base={key,holder:holder.cid,name:holder.name,packetId:event.packetId,ruleId:rule.id,evidence}
  const stop=(reason:string,status:"unknown"|"unmet"="unknown"):ResponseResult=>({...base,status,reason,results:[]})
  if(!validRule(rule))return stop("规则字段、引用或步数无效")
  const victim=index.get(event.cid)
  if(!victim)return stop("受伤者未知")
  const w=rule.when
  if(w.recipient==="holder"?victim.cid!==holder.cid:
    victim.cid===holder.cid || sameTeam(holder,victim,index)!==(w.recipient==="ally"))return
  if(isDead(holder))return stop("持有者已死亡，需人工裁决")
  if(w.types){
    if(!event.damageTypes?.length)return stop("伤害类型未知")
    if(!w.types.some(t=>event.damageTypes!.includes(t)))return
  }
  const results:Applied[]=[]
  function read(value:Value){
    if(typeof value==="number")return value
    if("event" in value)return event[value.event]
    if("modifier" in value)return modifiers && Object.hasOwn(modifiers,value.modifier)?modifiers[value.modifier]:undefined
    const prior=results.filter(r=>r.step===value.step)
    return prior.length===1?prior[0][value.field]:undefined
  }
  const test=(t?:Test)=>{
    if(!t)return true
    const n=read(t.value)
    return n==null || !Number.isSafeInteger(n)?undefined:n>=t.atLeast
  }
  const eligible=test(w.test)
  if(eligible===undefined)return stop("缺少条件所需的数值")
  if(!eligible)return stop("条件未满足","unmet")
  const changed=new Map<string,Combatant>()
  const byRole=(r:Role)=>index.get(r==="holder"?holder.cid:r==="recipient"?event.cid:event.source??"")
  for(const s of rule.steps){
    const ok=test(s.when)
    if(ok===undefined)return stop(s.id+" 缺少条件所需的唯一结果")
    if(!ok)continue
    const n=s.op==="resetResource"?0:read(s.amount)
    if(n==null || !integer(n))return stop(s.id+" 数值未知、越界或结果不唯一")
    const t=s.target
    const origin=byRole(typeof t==="string"?t:t.around)
    if(!origin || isDead(origin))return stop(s.id+" 缺少有效来源或目标")
    if(typeof t!=="string" && !origin.pos)return stop(s.id+" 中心未上图")
    const targets=typeof t==="string"?[origin]:[...index.values()].filter(c=>
      c.cid!==origin.cid && !isDead(c) && sameTeam(origin,c,index)===(t.relation==="ally") &&
      distanceInArea(origin,c,t.radius,walls)<=t.radius)
    if(results.length+targets.length>128)return stop("响应超过 128 个结果")
    for(const target of targets){
      const applied=applyStep(changed.get(target.cid)??target,s,n)
      if(typeof applied==="string")return stop(applied)
      results.push(applied.result)
      changed.set(target.cid,applied.next)
    }
  }
  if(!results.length)return stop("没有满足条件的步骤或目标","unmet")
  if(skipped)return {...base,status:"skipped",results:[]}
  for(const [id,c] of changed)index.set(id,c)
  return {...base,status:"applied",results}
}

/** 伤害包与回合边界共用一次派发内的去重。不能跨试算或撤回保留 seen。 */
export function claimResponse(seen:Set<string>,eventId:string,holder:string,ruleId:string){
  if(!validId(ruleId))return
  const key=JSON.stringify([eventId,holder,ruleId])
  if(seen.has(key))return
  seen.add(key)
  return key
}

/** 已结算的伤害批次之后，按包、持有者和绑定顺序执行。没有历史扫描或递归派发。 */
export function respondToDamage(units:readonly Combatant[],walls:ReadonlySet<string>,receipts:DamageReceipt[],
  initial:Combatant[],skips:readonly string[]=[],bindings?:Bindings){
  const index=new Map(units.map(c=>[c.cid,c]))
  for(const c of initial)index.set(c.cid,c)
  const seen=new Set<string>(), skipped=new Set(skips)
  const holders=units.flatMap(c=>{
    const rules=Array.isArray(c.damageResponses)?c.damageResponses.map(rule=>({rule})):[]
    const all:Binding[]=[...(bindings?.get(c.cid)??[]),...rules]
    return all.length?[{c,all}]:[]
  })
  if(!holders.length)return initial
  for(const receipt of receipts){
    if(receipt.blocked)continue
    for(const event of damagePackets(receipt)){
      for(const {c,all} of holders)for(const binding of all){
        const key=claimResponse(seen,event.packetId,c.cid,binding.rule?.id)
        if(!key)continue
        const row=evaluate(index,walls,index.get(c.cid)!,event,binding,key,skipped.has(key))
        if(row)(receipt.responses??=[]).push(row)
      }
    }
  }
  for(const receipt of receipts){
    const next=index.get(receipt.operation.target)
    if(next)receipt.after=damageState(next)
  }
  return units.flatMap(c=>index.get(c.cid)!==c?[index.get(c.cid)!]:[])
}
