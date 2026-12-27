// 仅统计解析产物。公式见 docs/底层规则完成度口径.md。
export function scoreResource(power) {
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
  const bodyOk = direct || (declared && !!(effects || power.multiRefs?.length))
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
  return { bodyOk, parts, okParts, ratio, tier, duplicates, unmatched, review, unverified }
}
