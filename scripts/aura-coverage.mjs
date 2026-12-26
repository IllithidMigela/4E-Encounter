// node scripts/aura-coverage.mjs [--out=新文件.json] [--against=基线.json]
// 只解析分册核源后的卡。分类表示解析入口，不代表已经实战验收。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { books } from './mm-source.mjs'
import { parseCreature } from '../src/monsterParse.ts'
import { readAura } from '../src/battle/auraSpec.ts'

const arg = key => process.argv.find(a => a.startsWith('--' + key + '='))?.slice(key.length + 3)
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const rows = []
const types = [
  ['抗性', /抗性|抗力|抵抗/], ['易伤', /易伤/], ['速度', /速度|移动力/],
  ['治疗', /治疗|回复|恢复|临时生命/], ['强制移动', /拉动|拉近|推离|推开|击退|滑移|滑动|拖动/],
  ['状态', /倒地|定身|目盲|晕眩|眩晕|震慑|缓慢|减速|迟缓|束缚|支配|石化|虚弱|耳聋|标记|失去意识|隐形|虚体|战斗优势|持续.{0,4}伤害|豁免终止/],
]

// 人工项按可复核的文本线索归因，主因互斥，附加标签允许交叉。
function diagnose(p, text) {
  const reasons = []
  if (p.roundLimit || p.usageReview || (p.freq && p.freq !== p.range) || /每轮|每回合|首次|第一次|限一次/.test(text))
    reasons.push('频次或轮限')
  if (p.trigger || p.triggerAction || p.attack != null || /可以|选择|若|如果|重伤|除非|当.+时|每当|只有|只要|命中|失手|每有|瞬移的|冲锋攻击|降到/.test(text + p.range))
    reasons.push('条件/可选')
  if (/[；;。.]\S|且|以及|此外|同时|并(?:使|获得|受到)/.test(text)) reasons.push('多子句')
  if (/关键字|种族|活体|不死生物|类型的|以外|之外|除了|对抗|针对|来自|(?:内的|回合的)(?!(?:敌人|生物|盟友))/.test(text)
    || !/敌人|生物|盟友/.test(text)) reasons.push('目标筛选不明')
  for (const [kind, pattern] of types) if (pattern.test(text)) reasons.push('效果种类未支持/' + kind)
  return reasons.length ? reasons : ['句式未见']
}

for (const [book, cards] of Object.entries(books)) {
  for (const card of cards) {
    const seen = new Set()
    const parsed = parseCreature(card)
    assert.ok(parsed, '整卡未读入 ' + card.id)
    for (const p of parsed.attacks) {
      if (p.kind !== 'aura' && !p.aura && !/^灵气\s*\d+$/.test(p.range.trim())) continue
      const name = p.name.replace(/\s/g, '')
      if (seen.has(name)) continue
      seen.add(name)
      const reading = readAura(p, card.name)
      const raw = p.effectText ?? ''
      const id = JSON.stringify([book, card.id, name])
      const row = { id, book, range:p.range, raw, mode:reading.mode,
        fingerprint:hash([card.name, card.sourceText, p.range, p.freq, p.trigger, p.roundLimit, raw]),
        holdout:parseInt(hash([book, card.id]).slice(0, 8), 16) % 5 === 0 }
      if (reading.mode === 'auto') {
        for (const { events, effect } of [reading, ...(reading.additional ?? [])]) {
          assert.ok(events.length && (effect.kind === 'damage' ? effect.amount > 0 :
            effect.kind === 'condition' ? effect.status && effect.duration :
            effect.kind === 'modifier' && effect.checks.length && effect.value && effect.duration), id)
        }
        row.spec = reading
      } else if (reading.mode === 'manual') {
        row.reasons = diagnose(p, raw.replace(/\s/g, ''))
        row.reason = row.reasons[0]
      }
      rows.push(row)
    }
  }
}

function counts(values) {
  const map = new Map()
  for (const v of values) map.set(v, (map.get(v) ?? 0) + 1)
  return Object.fromEntries([...map].sort((a,b) => b[1] - a[1]))
}
// 即使仍是 auto，也要核对原有事件、目标、条件和效果。旧双时点的 keepPhase 对应目标开始。
function instructions(spec) {
  return [spec, ...(spec.additional ?? [])].flatMap(rule => {
    const events = rule.keepPhase ? [...rule.events, 'targetStart'] : rule.events
    return events.map(event => JSON.stringify([event, rule.target, rule.condition, rule.effect]))
  }).sort()
}
const manual = rows.filter(r => r.mode === 'manual')
const summary = { total:rows.length, auto:0, manual:0, phase:0, ...counts(rows.map(r => r.mode)),
  primary:counts(manual.map(r => r.reason)), tags:counts(manual.flatMap(r => r.reasons)) }
const report = { summary, rows }
const against = arg('against')
if (against) {
  const before = JSON.parse(readFileSync(against, 'utf8')).rows
  const old = new Map(before.map(r => [r.id, r]))
  assert.equal(old.size, before.length)
  assert.equal(old.size, rows.length)
  const changes = []
  const changedAuto = []
  for (const r of rows) {
    const prev = old.get(r.id)
    assert.equal(prev?.fingerprint, r.fingerprint, '清单或原文变化 ' + r.id)
    if (prev.mode !== r.mode) changes.push({ id:r.id, from:prev.mode, to:r.mode })
    else if (r.mode === 'auto' && hash(instructions(prev.spec)) !== hash(instructions(r.spec))) changedAuto.push(r.id)
    old.delete(r.id)
  }
  report.changes = changes
  report.changedAuto = changedAuto
  summary.added = changes.filter(c => c.from === 'manual' && c.to === 'auto').length
  summary.regressions = changedAuto.length + changes.filter(c => c.to === 'manual' || c.from === 'auto').length
  summary.transitions = counts(changes.map(c => c.from + ' → ' + c.to))
}
const out = arg('out') ?? join(tmpdir(), 'aura-coverage-' + Date.now() + '.json')
writeFileSync(out, JSON.stringify(report, null, 2) + '\n', { flag:'wx' })
console.log(summary, out)
