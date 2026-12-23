// 批次 1.5 隔离试验。只接受 JSON 数据；不扩展正式工作流入口。
import { DAMAGE_TYPE_LABEL, type DamageType } from "../../../types"

type Guard =
  | { test: "bloodied" | "myMark" }
  | { test: "noLossSinceEnd"; type: DamageType }
  | { test: "allyWithin"; range: number }

type Compare =
  | { from: string; field: "stop"; equals: "wall" | "occupied" | "complete"; not?: boolean }
  | { from: string; field: "value"; equals: number; not?: boolean }

export type Step = { when?: Compare } & (
  | { op: "pull"; distance: number; as: string }
  | { op: "shift"; distance: number; optional: true }
  | { op: "state"; state: "prone" | "slowed"; until: "manual" }
  | { op: "damage"; to: "target" | "enemies"; radius?: number; dice: string; type: DamageType }
  | { op: "charge"; key: string; cap: number; as: string }
  | { op: "reset"; key: string }
  | { op: "heal"; amount: number }
  | { op: "bonus"; amount: number }
  | { op: "onHit"; dice: string; type: DamageType }
  | { op: "redirect"; divisor: number; round: "floor"; cost: "immediate"; optional: true }
  | { op: "manual"; reason: string }
)

export interface Rule {
  id: string
  revision: number
  text: string
  at: "use" | "hurt" | "start" | "attack" | "incoming"
  guards: Guard[]
  oncePerTurn: boolean
  steps: Step[]
}

type Obj = Record<string,unknown>
const obj = (x: unknown): x is Obj => !!x && typeof x==="object" && !Array.isArray(x)
const exact = (x: Obj, ...keys: string[]) =>
  keys.every(k=>Object.hasOwn(x,k)) && Object.keys(x).every(k=>keys.includes(k))
const id = (x: unknown): x is string => typeof x==="string" && /^[a-z][a-zA-Z0-9_-]{0,39}$/.test(x)
const text = (x: unknown) => typeof x==="string" && !!x.trim()
const positive = (x: unknown): x is number => typeof x==="number" && Number.isSafeInteger(x) && x>0 && x<=1000
const damageType = (x: unknown) => typeof x==="string" && Object.hasOwn(DAMAGE_TYPE_LABEL,x)
const dice = (x: unknown) => typeof x==="string" && /^[1-9]d(4|6|8|10|12)$/.test(x)

function guard(x: unknown, at: unknown) {
  if (!obj(x)) return false
  switch (x.test) {
    case "bloodied": return exact(x,"test")
    case "myMark": return at==="attack" && exact(x,"test")
    case "noLossSinceEnd": return exact(x,"test","type") && damageType(x.type)
    case "allyWithin": return at==="incoming" && exact(x,"test","range") && positive(x.range)
    default: return false
  }
}

// 只允许引用前面必定执行且返回类型匹配的步骤。限制写法以免无意扩大作用范围。
function step(s: unknown, at: unknown, refs: Map<string,string>) {
  if (!obj(s)) return false
  const conditional = Object.hasOwn(s,"when")
  if (conditional) {
    const w = s.when
    if (!obj(w) || !exact(w,"from","field","equals",...(Object.hasOwn(w,"not")?["not"]:[])) ||
        !id(w.from) || refs.get(w.from)!==w.field || ("not" in w && typeof w.not!=="boolean")) return false
    if (w.field==="value" ? !positive(w.equals) :
        w.field!=="stop" || !["wall","occupied","complete"].some(v=>v===w.equals)) return false
  }
  const has = (...keys:string[])=>exact(s,"op",...keys,...(conditional?["when"]:[]))
  const bind = (field:string)=>{
    if (conditional || !id(s.as) || refs.has(s.as)) return false
    refs.set(s.as,field)
    return true
  }
  // 事前窗口没有结算普通效果的权限。
  if (at==="incoming" && s.op!=="redirect" && s.op!=="manual") return false
  if (at==="attack" && !["bonus","onHit","manual"].some(v=>v===s.op)) return false
  switch (s.op) {
    case "pull": return at==="use" && has("distance","as") && positive(s.distance) && bind("stop")
    case "shift": return at==="use" && has("distance","optional") && s.distance===1 && s.optional===true
    case "state": return at==="use" && has("state","until") && (s.state==="prone" || s.state==="slowed") && s.until==="manual"
    case "charge": return has("key","cap","as") && id(s.key) && positive(s.cap) && bind("value")
    case "reset": return has("key") && id(s.key)
    case "heal": return has("amount") && positive(s.amount)
    case "damage":
      return dice(s.dice) && damageType(s.type) && (s.to==="target"
        ? at==="use" && has("to","dice","type")
        : s.to==="enemies" && has("to","dice","type","radius") && positive(s.radius))
    case "bonus": return at==="attack" && has("amount") && positive(s.amount)
    case "onHit": return at==="attack" && has("type","dice") && damageType(s.type) && dice(s.dice)
    case "redirect": return at==="incoming" && has("divisor","round","cost","optional") &&
      positive(s.divisor) && s.divisor>=2 && s.round==="floor" && s.cost==="immediate" && s.optional===true
    case "manual": return has("reason") && text(s.reason)
    default: return false
  }
}

/** 格式与可执行子集校验，不能证明忠实翻译。 */
export function validRule(raw: unknown): raw is Rule {
  if (!obj(raw) || !exact(raw,"id","revision","text","at","guards","oncePerTurn","steps") ||
      !id(raw.id) || !positive(raw.revision) || !text(raw.text) || typeof raw.oncePerTurn!=="boolean" ||
      !["use","hurt","start","incoming","attack"].some(v=>v===raw.at) ||
      !Array.isArray(raw.guards) || raw.guards.length>8 || ![...raw.guards].every(g=>guard(g,raw.at)) ||
      !Array.isArray(raw.steps) || !raw.steps.length || raw.steps.length>32) return false
  if (raw.at==="incoming" && (raw.steps.length!==1 || !raw.guards.some(g=>g.test==="allyWithin"))) return false
  const refs = new Map<string,string>()
  return [...raw.steps].every(s=>step(s,raw.at,refs))
}
