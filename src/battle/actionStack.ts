/** Pure data. Step IDs are local to one action and cannot be reused after a return. */
export const MAX_STEP_DEPTH = 16

export type StepResult<T> =
  | {status:"success"; value:T}
  | {status:"failed"; reason:string}
  | {status:"declined" | "noOptions"}

type Identity = {id:string; kind:string; parent:string|null}
export type Action<Input, Pending, Cost, Value> = {
  id:string
  rootKind:string
  actor:string
  inputVersion:number
  targets:string[]
  rule:{id:string; revision:string}
  input:Input
  paid:Cost[]
  reserved:Cost[]
  eligible:{actor:string; key:string}[]
  diceRefs:string[]
  steps:(Identity & {pending:Pending|null})[]
  results:(Identity & {result:StepResult<Value>})[]
}

type AnyAction = Action<unknown,unknown,unknown,unknown>

// JSON.stringify alone silently drops functions/symbols and turns Map, holes and NaN into other values.
export function assertJson(value:unknown, path="$", ancestors=new Set<object>(), omitOptional=false):void {
  if(value===null || typeof value==="string" || typeof value==="boolean" ||
     (typeof value==="number" && Number.isFinite(value) && !Object.is(value,-0)))return
  if(typeof value!=="object" || ancestors.has(value))throw Error("不可序列化："+path)
  const array=Array.isArray(value)
  const proto=Object.getPrototypeOf(value)
  if(array ? proto!==Array.prototype || Object.keys(value).length!==value.length : proto!==Object.prototype)
    throw Error("非普通数据："+path)
  if(!array && Object.hasOwn(value,"current") && Reflect.ownKeys(value).length===1)
    throw Error("不可保存引用："+path)
  ancestors.add(value)
  for(const key of Reflect.ownKeys(value)){
    if(array && key==="length")continue
    const desc=Object.getOwnPropertyDescriptor(value,key)!
    if(typeof key!=="string" || !desc.enumerable || !("value" in desc) ||
       (array && (String(Number(key))!==key || !Number.isInteger(+key) || +key<0 || +key>=value.length)))
      throw Error("不可序列化的字段："+path)
    if(!array && omitOptional && desc.value===undefined)continue
    assertJson(desc.value,path+"."+key,ancestors,omitOptional)
  }
  ancestors.delete(value)
}

/** Runtime DTOs often set optional properties to undefined. Omit only those properties. */
export function snapshotData<T>(value:T):T {
  assertJson(value,"$",new Set(),true)
  return JSON.parse(JSON.stringify(value))
}

export function startAction<I,P,C,V>(data:Omit<Action<I,P,C,V>,"steps"|"results">):Action<I,P,C,V>{
  assertJson(data)
  return {...data,steps:[{id:data.id,kind:data.rootKind,parent:null,pending:null}],results:[]}
}

export function currentStep<A extends AnyAction>(a:A):A["steps"][number] {
  const step=a.steps.at(-1)
  if(!step)throw Error("行动已结束")
  return step
}

export function pushStep<A extends AnyAction>(a:A,id:string,kind:string,pending:A["steps"][number]["pending"]=null):A {
  const parent=currentStep(a).id
  if(a.steps.length>=MAX_STEP_DEPTH)throw Error("步骤深度超限")
  if(!id || [...a.steps,...a.results].some(s=>s.id===id))throw Error("步骤编号缺失或重复")
  const step={id,kind,parent,pending}
  assertJson(step)
  return {...a,steps:[...a.steps,step]}
}

function requireResult(id:string,result:StepResult<unknown> | undefined) {
  if(!result || !["success","failed","declined","noOptions"].includes(result.status) ||
     (result.status==="success" && result.value===undefined) ||
     (result.status==="failed" && !result.reason))throw Error("缺少步骤结果："+id)
  assertJson(result)
}

export function resultOf<A extends AnyAction>(a:A,id:string):A["results"][number]["result"] {
  const result=a.results.find(s=>s.id===id)?.result
  requireResult(id,result)
  return result!
}

/** Completing a step returns control to its direct parent. Only a completed root empties the stack. */
export function completeStep<A extends AnyAction>(a:A,id:string,result:A["results"][number]["result"]):A {
  const step=currentStep(a)
  if(step.id!==id)throw Error("当前步骤不匹配")
  const steps=a.steps.slice(0,-1)
  if(step.parent!==(steps.at(-1)?.id??null))throw Error("父步骤不匹配")
  requireResult(id,result)
  return {...a,steps,results:[...a.results,{id,kind:step.kind,parent:step.parent,result}]}
}

export function cancelStep<A extends AnyAction>(a:A,id:string):A {
  return completeStep(a,id,{status:"declined"})
}
