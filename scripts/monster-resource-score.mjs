import { loadParsers } from './resource-parsers.mjs'

const { readAura, auraRules } = loadParsers('export { readAura, auraRules } from "./src/battle/auraSpec.ts"')

function hasEffect(effect) {
  switch (effect?.kind) {
    case 'damage': return Number.isSafeInteger(effect.amount) && effect.amount > 0
    case 'condition': return !!effect.status && !!effect.duration
    case 'modifier': return !!effect.checks?.length && Number.isSafeInteger(effect.value) &&
      effect.value !== 0 && !!effect.duration
    default: return false
  }
}

// 与 auraRunner 相同的整句入口。manual.event 仅供 DM 提示，不能作为自动触发证据。
function auraEvidence(power, ownerName) {
  if (!power.aura || power.statRule || power.turnResponse) return
  const reading = power.kind === 'aura' ? readAura(power, ownerName) : { mode: 'inactive' }
  if (reading.mode !== 'auto') {
    return { mode: reading.mode, missing: ['触发时点', '目标关系', '效果'] }
  }
  const rules = auraRules(reading).map(({ events, target, condition, effect }) =>
    ({ events, target, condition, effect }))
  const missing = []
  if (!rules.every(r => r.events?.length && r.events.every(e =>
    ['enter', 'ownerStart', 'targetStart', 'targetEnd'].includes(e)))) missing.push('触发时点')
  // any 没有指定敌我。现有运行路径排除持有者，不能推定为自己。
  if (!rules.every(r => ['enemy', 'ally'].includes(r.target))) missing.push('目标关系')
  if (!rules.every(r => hasEffect(r.effect))) missing.push('效果')
  return { mode: reading.mode, rules, missing }
}

// 仅统计解析产物。公式见 docs/底层规则完成度口径.md。
export function scoreResource(power, ownerName = '') {
  return scoreParts(power, auraEvidence(power, ownerName))
}

// 仅用于复现 2026-12-28 抽验的原分层、样本摘要与权重。
export function scoreAtCalibration(power) {
  return scoreParts(power)
}

function scoreParts(power, aura) {
  const specs = power.effectSpecs ?? []
  const manual = specs.filter(s => s.kind === 'manual')
  // 按出现次数一对一抵消镜像，保留原文中确实重复的效果。
  const copies = manual.map(s => s.raw)
  const unmatched = (power.unparsed ?? []).filter(raw => {
    const i = raw ? copies.indexOf(raw) : -1
    if (i < 0) return true
    copies.splice(i, 1)
    return false
  })
  const duplicates = (power.unparsed?.length ?? 0) - unmatched.length
  const effects = specs.filter(s => s.kind && s.kind !== 'manual').length
  const direct = Number.isFinite(power.attack) || !!(power.attackVar || power.damageExpr?.trim() ||
    power.turnResponse || power.statRule || power.opportunityReach || power.selfMove || power.movingAttack || power.passiveRegen)
  const declared = ['fully','partial'].includes(power.coverage)
  const bodyOk = direct || aura?.missing.length === 0 || (declared && !!(effects || power.multiRefs?.length))
  const unverified = power.coverage === 'fully' && !bodyOk
  const okParts = Number(bodyOk) + effects
  const base = 1 + specs.length + unmatched.length
  // 使用限制是独立裁决。其余未定位的非完整标记只在没有缺口时兜底一次。
  const review = power.usageReview ? '使用限制'
    : power.coverage !== 'fully' && base === okParts
      ? (power.triggerAction ? '触发动作' : '未定位缺口') : null
  const parts = base + Number(!!review)
  const ratio = okParts / parts
  const tier = !okParts ? '人工' : okParts === parts ? '完整' : '部分'
  return { bodyOk, parts, okParts, ratio, tier, duplicates, unmatched, review, unverified,
    ...(aura && { auraEvidence: aura }) }
}
