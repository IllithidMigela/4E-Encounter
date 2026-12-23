import type { Operation, SceneVersion } from "./operation"

export type Moment = SceneVersion & {round:number; active?:string; phase:string}
export type Receipt<I extends Operation,R> = {
  operation:I
  moment:Moment
  result:R
  source:string|null
  paid:string[]
}

/** Local, single-writer capability. Never accept serialized window messages as a live preview.
 * Receipts are deterministic JSON data. Callers re-evaluate authority and rules before claiming.
 */
export function claim<T extends Receipt<Operation,unknown>>(
  live:{current:Moment|null}, expected:T, checked:T, recorded:(id:string)=>boolean
){
  if(!live.current || live.current!==expected.moment || checked.moment!==live.current ||
    recorded(checked.operation.id) || JSON.stringify(expected)!==JSON.stringify(checked))return false
  live.current=null
  return true
}
