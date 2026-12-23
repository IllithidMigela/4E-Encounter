import type { Combatant, DamageType } from "../../types"
import { DAMAGE_TYPE_LABEL } from "../../types"
import { applyTempHp, evaluateNetDamage } from "../rules/damage"
import { sameScene, type Change, type Operation, type Preview, type SceneVersion } from "./operation"

export type Packet = {
  id: string
  amount: number
  types: DamageType[]
  outcome: "hit" | "miss-half"
  evidence: { kind: "fixed" | "manual" } | { kind: "rolled"; rollId: string; faces: number[] }
}

export type LifeOperation = Operation & (
  | { kind: "attack"; packets: Packet[]; independentEffects: string[] }
  | { kind: "finalDamage"; amount: number; origin: "dm" }
  | { kind: "hpLoss"; amount: number; origin: "dm" }
)

type Unit = Pick<Combatant, "cid" | "kind" | "tier" | "pos" | "size" | "maxHp" | "hp" | "tempHp" | "conditions" |
  "ac" | "fort" | "ref" | "will" | "resistances" | "vulnerabilities" | "immunities" | "insubstantial" | "masterCid" | "effects">

export interface View extends SceneVersion {
  /** App 合并位置后的投影。仅限已判定攻击，不据此判定射程或支付。 */
  readonly units: readonly Unit[]
  readonly rule: Operation["rule"]
  readonly unresolved: readonly string[]
}

// 只复制计算与复核所需字段。不要将整张角色卡或 DM 备注带入结果。
function readUnit(c: Unit) {
  const {cid,kind,tier,masterCid,pos,size,maxHp,hp,tempHp,conditions,ac,fort,ref,will,
    resistances,vulnerabilities,immunities,insubstantial} = c
  const modifiers = c.effects?.map(({defMods,atkMods,dmgMods,grantCA})=>({defMods,atkMods,dmgMods,grantCA}))
  return structuredClone({modifiers,cid,kind,tier,masterCid,pos,size,maxHp,hp,tempHp,conditions,ac,fort,ref,will,
    resistances,vulnerabilities,immunities,insubstantial})
}
type Basis = { actor: ReturnType<typeof readUnit>; target: ReturnType<typeof readUnit> }

interface Part {
  packetId: string
  raw: number | null
  modifiers: ReturnType<typeof evaluateNetDamage> | null
  halfAfterMods: boolean
  exception?: "minion-miss" | "zero"
  afterMods: number
  absorbed: number
  hpLoss: number
}
interface Result {
  parts: Part[]
  hpLoss: number
  absorbed: number
  changes: Change<"hp" | "tempHp", number>[]
  /** 原操作已选中的独立效果仅保留引用，禁止根据 hpLoss 推断是否发动。 */
  pendingEffects: string[]
}
export type LifePreview = Preview<LifeOperation, Basis, Result>

const text = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0
const amount = (n: number) => Number.isSafeInteger(n) && n >= 0
const known = (t: string) => typeof t === "string" && Object.hasOwn(DAMAGE_TYPE_LABEL,t)
const only = (obj: object, keys: string[]) => Object.keys(obj).every(k=>keys.includes(k))

function validPacket(p: Packet) {
  if (!p || !only(p,["id","amount","types","outcome","evidence"]) || !text(p.id) ||
      !amount(p.amount) || !Array.isArray(p.types) || ![...p.types].every(known) ||
      !["hit","miss-half"].includes(p.outcome)) return false
  const e = p.evidence
  if (e?.kind === "fixed" || e?.kind === "manual") return only(e,["kind"])
  return e?.kind === "rolled" && only(e,["kind","rollId","faces"]) && text(e.rollId) &&
    Array.isArray(e.faces) && e.faces.length > 0 && [...e.faces].every(n=>amount(n) && n > 0)
}

function validDefenses(c: Unit) {
  const validKey = (k: string) => k === "all" || k === "untyped" || known(k)
  return [c.resistances,c.vulnerabilities].every(map => map === undefined ||
    (map && typeof map === "object" && !Array.isArray(map) &&
      Object.entries(map).every(([k,v])=> validKey(k) && amount(v)))) &&
    (c.immunities === undefined || (Array.isArray(c.immunities) && [...c.immunities].every(validKey)))
}

function attackPart(p: Packet, {actor,target}: Basis): Omit<Part,"absorbed" | "hpLoss"> {
  const raw = p.amount
  const miss = p.outcome === "miss-half"
  const exception = miss && target.tier === "杂兵" ? "minion-miss" : raw === 0 ? "zero" : undefined
  if (exception) return {packetId:p.id,raw,exception,modifiers:null,halfAfterMods:false,afterMods:0}
  const modifiers = evaluateNetDamage(target,{
    amount:raw, types:p.types, attackerWeakened:actor.conditions.includes("weakened")
  })
  const halfAfterMods = miss && !modifiers.immune
  const afterMods = halfAfterMods ? Math.floor(modifiers.afterMods / 2) : modifiers.afterMods
  return {packetId:p.id,raw,modifiers,halfAfterMods,afterMods}
}

/** 输入为内部已确定的单目标结算段，不读取骰源、React、事件总线或存档。 */
export function previewLife(view: View, op: LifeOperation): LifePreview {
  const {encounter,branch,version,rule} = view
  if (!Array.isArray(view.units)) return {status:"missing",reason:"缺少参战者列表"}
  if (![encounter,branch,op.id,op.actor,op.target,op.rule?.id,op.rule?.revision,op.rule?.binding].every(text) ||
      !amount(version)) return {status:"missing",reason:"缺少场景版本、实例或规则来源"}
  if (!only(op.rule,["id","revision","binding"])) return {status:"dm",reason:"未知的规则限制"}
  if (!rule || op.rule.id !== rule.id || op.rule.binding !== rule.binding || op.rule.revision !== rule.revision)
    return {status:"ineligible",reason:"规则绑定已改变"}
  if (!Array.isArray(view.unresolved)) return {status:"missing",reason:"缺少前置条件的复核结果"}
  if (view.unresolved.length) return {status:"dm",reason:view.unresolved.join("、")}
  const actors = view.units.filter(c=>c.cid===op.actor)
  const targets = view.units.filter(c=>c.cid===op.target)
  if (actors.length !== 1 || targets.length !== 1)
    return {status:"missing",reason:"发起者或目标不存在或身份不唯一"}
  const basis = {actor:readUnit(actors[0]),target:readUnit(targets[0])}
  const {actor,target} = basis
  if (!amount(target.maxHp) || !target.maxHp || !Number.isSafeInteger(target.hp) || !amount(target.tempHp) || !["monster","pc"].includes(target.kind))
    return {status:"missing",reason:"缺少可用的生命数据"}
  if (target.kind === "monster" && target.hp <= 0)
    return {status:"ineligible",reason:"本次计算不处理已死亡怪物"}
  const keys = ["id","actor","target","rule","kind"]
  const parts: Part[] = []
  let hp = target.hp, tempHp = target.tempHp
  if (op.kind === "hpLoss" || op.kind === "finalDamage") {
    if (!only(op,[...keys,"amount","origin"]) || op.origin !== "dm" || !amount(op.amount))
      return {status:"invalid",reason:"手填值必须标明含义且为非负整数"}
    if (op.kind === "hpLoss") hp -= op.amount
    else {
      const change = applyTempHp({hp,tempHp},op.amount)
      hp = change.hp
      tempHp = change.tempHp
      parts.push({packetId:op.id,raw:null,modifiers:null,halfAfterMods:false,afterMods:op.amount,
        absorbed:change.absorbed,hpLoss:target.hp - (target.kind === "pc" ? hp : Math.max(0,hp))})
    }
  } else if (op.kind === "attack") {
    if (!only(op,[...keys,"packets","independentEffects"]) || !Array.isArray(op.packets) ||
        !op.packets.length || op.packets.length > 1000 || ![...op.packets].every(validPacket) ||
        new Set(op.packets.map(p=>p.id)).size !== op.packets.length ||
        !Array.isArray(op.independentEffects) || ![...op.independentEffects].every(text))
      return {status:"invalid",reason:"无法识别伤害来源、类型、段号或效果引用"}
    if (!Array.isArray(actor.conditions) || !Array.isArray(target.conditions) ||
        (target.insubstantial !== undefined && typeof target.insubstantial !== "boolean") || !validDefenses(target))
      return {status:"dm",reason:"缺少条件或存在未规范化的伤害修正"}
    if (target.kind === "monster" && !target.tier && op.packets.some(p=>p.outcome==="miss-half") &&
        target.maxHp === 1) return {status:"dm",reason:"仅凭生命上限不能判断杂兵身份"}
    // App.masterHalfDamage 还要查另一棋子的灵气和空间关系，本阶段不能假设没有。
    if (target.masterCid) return {status:"dm",reason:"请先核对主人关联的半伤灵气"}
    for (const packet of op.packets) {
      if (hp <= 0 && target.kind === "monster")
        return {status:"dm",reason:"目标在前段死亡，需复核后续段"}
      const part = attackPart(packet,basis)
      if (!amount(part.afterMods) || (part.modifiers && !amount(part.modifiers.afterMods))) return {status:"invalid",reason:"伤害计算越界"}
      const change = applyTempHp({hp,tempHp},part.afterMods)
      const after = target.kind === "pc" ? change.hp : Math.max(0,change.hp)
      parts.push({...part,absorbed:change.absorbed,hpLoss:hp-after})
      hp = after
      tempHp = change.tempHp
    }
  } else return {status:"dm",reason:"不支持的操作"}
  if (target.kind === "monster") hp = Math.max(0,hp)
  if (!Number.isSafeInteger(hp) || !amount(target.hp-hp)) return {status:"invalid",reason:"生命变化越界"}
  const changes: Result["changes"] = []
  if (tempHp !== target.tempHp) changes.push({entity:target.cid,field:"tempHp",before:target.tempHp,after:tempHp})
  if (hp !== target.hp) changes.push({entity:target.cid,field:"hp",before:target.hp,after:hp})
  return {status:"ready",scene:{encounter,branch,version},basis,operation:structuredClone(op),
    result:{parts,changes,hpLoss:target.hp-hp,absorbed:target.tempHp-tempHp,
      pendingEffects:op.kind==="attack" ? [...op.independentEffects] : []}}
}

/** 保守失效检查。不能替代将来的权限、射程、支付及合法性复核。 */
export function stillCurrent(view: View, prior: LifePreview): boolean {
  if (prior.status !== "ready" || !sameScene(view,prior.scene)) return false
  const {actor,target,rule} = prior.operation
  if (!view.rule || view.unresolved?.length !== 0 || rule.id !== view.rule.id ||
      rule.revision !== view.rule.revision || rule.binding !== view.rule.binding) return false
  const matches = (cid: string, old: ReturnType<typeof readUnit>) => {
    const found = view.units.filter(c=>c.cid===cid)
    return found.length === 1 && JSON.stringify(readUnit(found[0])) === JSON.stringify(old)
  }
  return matches(actor,prior.basis.actor) && matches(target,prior.basis.target)
}
