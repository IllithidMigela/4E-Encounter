import type { Combatant, CustomResource } from "../types"

type Pool = Combatant["customResources"]
type Lookup = {id:string; value:CustomResource} | {id:string; error:string}

/** 本包中某次有效增加造成的到顶事实，独立于是否配置、执行清零。 */
export type ResourceFull = {
  cid:string; resourceId:string; packetId:string; ruleId:string
  before:number; delta:number; max:number
}

export function reachedFull(fact:ResourceFull):ResourceFull|undefined {
  if(fact.delta>0 && fact.before<fact.max && fact.before+fact.delta===fact.max)return fact
}

export function readResource(pool:Pool,id:string):Lookup {
  if(typeof id!=="string" || !id.trim())return {id:"未指定",error:"资源标识无效"}
  if(!pool || typeof pool!=="object" || Array.isArray(pool) || !Object.hasOwn(pool,id))
    return {id,error:"此棋子未配置该资源"}
  const value=pool[id]
  if(!value || !Number.isSafeInteger(value.max) || value.max<=0)
    return {id,error:"资源上限须为正整数"}
  if(!Number.isSafeInteger(value.current) || value.current<0 || value.current>value.max)
    return {id,error:"资源当前值须为 0 至上限之间的整数"}
  return {id,value}
}

export function resourceSummary(pool:Pool){
  if(!pool || typeof pool!=="object" || Array.isArray(pool))return ""
  return Object.keys(pool).map(key=>{
    const item=readResource(pool,key)
    return "error" in item?`${item.id}（${item.error}）`:`${item.id} ${item.value.current}/${item.value.max}`
  }).join("　")
}
