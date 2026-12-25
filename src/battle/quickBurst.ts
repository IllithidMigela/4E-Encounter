import {isDead,sameTeam} from "../engine"
import {distanceInArea,respondToDamage,type Bindings} from "./damageResponse"
import {DAMAGE_TYPE_LABEL,type Combatant} from "../types"
import type {Moment} from "../core/preview/commit"
import {prepareDamage,type DamageReceipt,type Entry} from "./quickDamage"

type Plan={receipt:DamageReceipt;next:Combatant;others:Combatant[]}
type Preview=NonNullable<DamageReceipt["burst"]>

// 纠正只复用同一持有者、规则和目标集合的骰面。新尝试由 DM 另掷。
export function rollKey(cid:string,b:Preview){
  return JSON.stringify([cid,b.resource,b.spec,b.targets.map(t=>t.cid)])
}

export function prepareQuick(units:Combatant[],walls:ReadonlySet<string>,cid:string,moment:Moment,id:string,input:Entry,bindings?:Bindings):Plan|undefined{
  const plan=prepareBatch(units,walls,cid,moment,id,input)
  if(!plan || plan.receipt.blocked)return plan
  const receipts=[plan.receipt,...(plan.receipt.burst?.targets.flatMap(t=>t.hit?[t.hit]:[])??[])]
  const changes=respondToDamage(units,walls,receipts,[plan.next,...plan.others],input.skippedResponses,bindings)
  return {receipt:plan.receipt,next:changes.find(c=>c.cid===cid)!,others:changes.filter(c=>c.cid!==cid)}
}

function prepareBatch(units:Combatant[],walls:ReadonlySet<string>,cid:string,moment:Moment,id:string,input:Entry):Plan|undefined{
  const root=prepareDamage(units,cid,moment,id,input)
  if(!root)return
  const {receipt,next}=root
  const others:Combatant[]=[]
  const plan={receipt,next,others}
  const stop=(reason:string)=>{
    others.length=0
    receipt.blocked=reason+"，整笔未提交，请 DM 核对"
    return plan
  }
  const pending=receipt.triggers?.filter(s=>s.burst && !s.reset?.skipped)
  if(!pending?.length)return plan
  if(pending.length!==1 || receipt.blocked)
    return stop("存在多项或未知满层响应")
  const spec=pending[0].burst!, resource=pending[0].full!.resourceId
  const {radius,sides,type}=spec
  if(!Number.isSafeInteger(radius)||radius<1||!Number.isSafeInteger(sides)||sides<2||sides>999999||
    typeof type!=="string" || (type!=="untyped" && !Object.hasOwn(DAMAGE_TYPE_LABEL,type)) ||
    Object.keys(spec).some(k=>!["op","radius","sides","type"].includes(k)))return stop("不支持的爆炸配置")
  if(!next.pos)return stop("爆炸中心未上图")
  const index=new Map(units.map(c=>[c.cid,c]))
  if(index.size!==units.length)return stop("棋子标识重复")
  const targets:Preview["targets"]=[]
  receipt.burst={resource,spec,targets}
  for(const c of units){
    if(!c.pos || c.cid===cid || isDead(c) || sameTeam(next,c,index))continue
    const distance=distanceInArea(next,c,radius,walls)
    if(distance>radius)continue
    const name=c.name+" ("+c.pos.x+","+c.pos.y+")"
    targets.push({cid:c.cid,name,distance})
  }
  const rule={id:resource,binding:cid,revision:JSON.stringify(spec)}
  let missing=false
  for(const target of targets){
    const roll=input.rolls?.[target.cid]
    if(roll===undefined || !Number.isSafeInteger(roll) || roll<1 || roll>sides){
      missing=true
      continue
    }
    target.roll=roll
    const child=prepareDamage(units,target.cid,moment,JSON.stringify([id,resource,target.cid]),
      {kind:"raw",amount:roll,type},{actor:cid,rule})
    if(!child)return stop(target.name+" 的伤害修正无法自动计算")
    if(child.receipt.blocked)return stop(target.name+" 触发了不支持的连锁响应")
    if(child.receipt.triggers?.some(s=>s.check?.status==="unknown" || s.amount?.kind==="unknown" ||
      (s.resource && "error" in s.resource)))return stop(target.name+" 的受伤规则无法判定")
    child.receipt.origin="response"
    child.receipt.actionId=id
    child.receipt.parentPacketId=receipt.result.parts[0].packetId
    target.hit=child.receipt
    others.push(child.next)
  }
  if(missing)return stop("请为每个目标填写 1 至 "+sides+" 的骰值")
  return plan
}
