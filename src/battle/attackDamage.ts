import { DAMAGE_TYPE_LABEL, type Combatant, type DamageType } from "../types"
import { damageTypesOf } from "../engine"
import type { HitDamageOutcome } from "./resolve"
import type { PowerRecord } from "./declaration"
import { damagePackets } from "./events"
import { projectTriggers, state, type DamageReceipt } from "./quickDamage"
import { describeResponse, respondToDamage, type Bindings } from "./damageResponse"

type Scene={
  units:readonly Combatant[]; walls:ReadonlySet<string>; bindings?:Bindings
  record:PowerRecord; damageType?:string; hurt:HitDamageOutcome[]
}
type Review={key:string; text:string; manual?:boolean}
function fromFlow(scene:Scene,h:HitDamageOutcome,i:number,before:Combatant):DamageReceipt{
  const {record,damageType}=scene
  const id=JSON.stringify([record.id,i,h.c.cid])
  const damageTypes=damageTypesOf(h.t.segments?.find(s=>s.damage>0)?.damageType ?? h.t.damageType ?? damageType)
  const single=damageTypes.length===1?damageTypes[0]:undefined
  const type=single==="untyped"?single:single && Object.hasOwn(DAMAGE_TYPE_LABEL,single)?single as DamageType:null
  const packets=h.packets!
  const parts=packets.map(({raw,damage,hpLoss},j)=>({
    packetId:JSON.stringify([record.id,i,h.c.cid,j]),raw,modifiers:null,
    halfAfterMods:!!damage.halfAfterMods,afterMods:damage.actual,absorbed:damage.absorbed,hpLoss,
  }))
  const fields=["hp","tempHp"] as const
  return {
    operation:{kind:"workflow",id,actor:record.actor,target:h.c.cid,packets,
      rule:{id:record.key,binding:record.actor,revision:"battle-hit:1"}},
    actionId:record.id,origin:"attack",source:record.actor,moment:record.moment,type,damageTypes,paid:[],
    before:state(before),after:state(h.c),
    result:{parts,hpLoss:before.hp-h.c.hp,absorbed:h.result.absorbed,pendingEffects:[],
      changes:fields.flatMap(field=>before[field]===h.c[field]?[]:[
        {entity:h.c.cid,field,before:before[field],after:h.c[field]}])},
  }
}

// 旧绑定仍允许逐项跳过。需要额外掷骰的旧爆炸只在快速记账有录骰界面，普通攻击保留满层。
function legacy(next:Combatant,receipt:DamageReceipt,skips:Set<string>,reviews:Review[]){
  if(!next.damageTrigger && !next.damageTriggers?.length)return
  for(const event of damagePackets(receipt)){
    const prefix=next.name+" · 受伤 "+event.amount+"，吸收 "+event.absorbed+"，扣血 "+event.hpLoss
    const key=(id:string,reset=false)=>JSON.stringify([event.packetId,reset?"reset":"legacy",id])
    const rules=next.damageTriggers??(next.damageTrigger?[next.damageTrigger]:[])
    if(!Array.isArray(rules))continue
    const skippedIds=rules.flatMap(r=>r && skips.has(key(r.id))?[r.id]:[])
    const skippedResets=Object.entries(next.customResources??{}).flatMap(([id,r])=>
      (r?.onFull && r.onFull!=="reset") || skips.has(key(id,true))?[id]:[])
    const start=receipt.triggers?.length??0
    projectTriggers(next,receipt,{skippedIds,skippedResets},event)
    for(const s of receipt.triggers?.slice(start)??[]){
      if(s.skipped || s.check?.status==="unmet" || (s.amount?.kind!=="unknown" && s.amount?.value===0))continue
      const manual=s.amount?.kind==="unknown" || s.check?.status==="unknown" || s.before===null
      reviews.push({key:key(s.rule.id),manual,text:prefix+"\n"+s.rule.id+" · "+(s.resource?.id??"临时生命")+
        (manual?" 无法判定": " "+s.before+" → "+s.after)})
      if(s.burst || s.unsupportedFull)
        reviews.push({key:key(s.full!.resourceId,true),manual:true,
        text:prefix+"\n"+s.full!.resourceId+" 满层，自动攻击不清零或掷爆炸骰，请人工处理"})
      else if(s.reset && !s.reset.skipped)reviews.push({key:key(s.full!.resourceId,true),
        text:prefix+"\n"+s.full!.resourceId+" 满层清零 "+s.reset.before+" → 0"})
    }
  }
}

/** 只读已经确定的工作流结果，绝不再次执行攻击、掷骰或费用。多段先结算原攻击，再逐包处理事后规则。 */
export function prepareAttackDamage(scene:Scene,skips=new Set<string>()){
  const receipts:DamageReceipt[]=[],reviews:Review[]=[],initial:Combatant[]=[]
  for(const [i,h] of scene.hurt.entries()){
    const before=scene.units.find(c=>c.cid===h.c.cid)
    if(!before || !h.packets?.length)continue
    const receipt=fromFlow(scene,h,i,before)
    const next={...h.c}
    legacy(next,receipt,skips,reviews)
    receipts.push(receipt)
    initial.push(next)
  }
  const changes=respondToDamage(scene.units,scene.walls,receipts,initial,[...skips],scene.bindings)
  for(const receipt of receipts){
    for(const row of receipt.responses??[]){
      if(row.status==="skipped" || row.status==="unmet")continue
      const event=receipt.result.parts.find(p=>p.packetId===row.packetId)!
      const victim=scene.units.find(c=>c.cid===receipt.operation.target)!
      reviews.push({key:row.key,manual:row.status==="unknown",text:victim.name+" · 受伤 "+event.afterMods+
        "，吸收 "+event.absorbed+"，扣血 "+event.hpLoss+"\n"+describeResponse(row)})
    }
  }
  return {receipts,changes,reviews}
}

/** 仅保存伤害回执。响应有待裁决时不能把试算的资源、治疗等变化提前写入。 */
export function originalAttackDamage(scene:Scene){
  return prepareAttackDamage({...scene,bindings:undefined,units:scene.units.map(withoutRules),
    hurt:scene.hurt.map(h=>({...h,c:withoutRules(h.c)}))})
}

/** 与现有威能确认相同的同步 DM 窗口。跳过后重新报价，最终按相同输入复核资格和目标。 */
export function reviewAttackDamage(scene:Scene,confirm:(message:string)=>boolean,notify:(message:string)=>void){
  const skips=new Set<string>(),approved=new Set<string>()
  let plan=prepareAttackDamage(scene)
  if(!plan.reviews.length)return plan
  for(;;){
    if(plan.reviews.length>128 || approved.size>128){
      notify("响应超过 128 项，只结算原伤害，请 DM 人工处理。")
      return originalAttackDamage(scene)
    }
    const prompt=plan.reviews.find(r=>!approved.has(r.key))
    if(!prompt)break
    if(prompt.manual)notify(prompt.text+"\n此项未执行，请 DM 核对。")
    else if(!confirm(prompt.text+"\n确定应用此响应，取消仅跳过此项。")){
      skips.add(prompt.key)
      plan=prepareAttackDamage(scene,skips)
    }
    approved.add(prompt.key)
  }
  const checked=prepareAttackDamage(scene,skips)
  if(JSON.stringify(checked.receipts)===JSON.stringify(plan.receipts))return checked
  notify("响应资格或目标已变化，只结算原伤害，请 DM 重新核对。")
  return originalAttackDamage(scene)
}
function withoutRules(c:Combatant):Combatant{
  return {...c,damageTrigger:undefined,damageTriggers:undefined,damageResponses:undefined}
}
