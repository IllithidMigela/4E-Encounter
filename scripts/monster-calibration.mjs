// 仓库根目录运行。只读三册，统计与抽样均不依赖已有判读。
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { loadParsers } from './resource-parsers.mjs'
import { scoreAtCalibration, scoreResource } from './monster-resource-score.mjs'

const sources = new Set(['MM', 'MM2', 'MM3'])
const cards = JSON.parse(fs.readFileSync('public/data/creature.json', 'utf8')).filter(c => sources.has(c.source))
assert(cards.every(c => c.id) && new Set(cards.map(c => c.id)).size === cards.length)
const { planAttack, parseCreature, parseTargetSpec, auraCheckView, auraEnterDetect, phaseTriggerCheck,
  readAura, powerEntry, parseDiceExpr, parseRange } = loadParsers(`
  export { auraCheckView, auraEnterDetect, phaseTriggerCheck } from './src/battle/auraRunner.ts'
  export { planAttack } from './src/attackPlan.ts'
  export { parseCreature, parseTargetSpec } from './src/monsterParse.ts'
  export { readAura } from './src/battle/auraSpec.ts'
  export { powerEntry } from './src/battle/powerEntry.ts'
  export { parseDiceExpr } from './src/dice.ts'
  export { parseRange } from './src/engine.ts'
`)
// 以同一对相邻棋子检查正式灵气收集器。只把本次原卡选项交给持有者。
function auraEvidence(p, name) {
  const aura = readAura(p, name)
  if (aura.mode !== 'auto') return { aura }
  const token = { kind: 'monster', hp: 40, maxHp: 40, bloodied: 20, size: 1, conditions: [], species: '类人生物' }
  const owner = { ...token, cid: 'o', name, team: 'red', pos: { x: 2, y: 2 }, attacks: [p] }
  const target = { ...token, cid: 't', name: '目标', team: aura.target === 'ally' ? 'red' : 'blue',
    pos: { x: 3, y: 2 }, attacks: [] }
  const field = [owner, target]
  const projection = auraCheckView(field, 12, 12, new Set())[1].effects
  const enter = auraEnterDetect(target, { x: 10, y: 2 }, target.pos, field, 12, 12)
    .filter(h => !h.passive).map(h => h.eff)
  const phase = ['turnStart', 'turnEnd'].flatMap(at =>
    phaseTriggerCheck(at, target, field, 12, 12).map(({ kind, dmg, type, condition, expires, expiryOwner, auraEffect }) =>
      ({ at, kind, dmg, type, condition, expires, expiryOwner, timer: auraEffect?.effects?.[0]?.manualTimer })))
  return { aura, projection, enter, phase }
}

const groups = [24, 12, 14, 10, 14, 8, 12, 6, 10, 12, 10].map((n, i) =>
  ({ code: 'ABCDEFGHIJK'[i], n, pool: [] }))
function stratum(p, s) {
  if (s.ratio === 1) return s.parts >= 3 ? 0 : s.parts === 2 ? 1 : p.effectText.length >= 40 ? 2 : 3
  if (s.ratio > 0) return (p.coverage === 'partial' ? 4 : 6) + Number(!p.unparsed?.length)
  return s.unverified ? 8 : p.effectSpecs?.some(e => e.kind === 'manual') ? 9 : 10
}
const keys = new Set()
for (const c of cards) {
  const { attacks } = parseCreature(c)
  for (const p of attacks) {
    const key = JSON.stringify([c.id, p.key])
    assert(p.key && !keys.has(key), key)
    keys.add(key)
    const s = scoreAtCalibration(p)
    groups[stratum(p, s)].pool.push({ c, p, s, attacks })
  }
}

let state = 20261228
function random() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0
  return state / 4294967296
}
const sample = []
for (const { code, n, pool } of groups) {
  assert(pool.length >= n)
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(random() * (pool.length - i))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
    const { c, p, s, attacks } = pool[i]
    const { start, end, section } = p.monsterSource
    const original = c.sourceText.slice(start, end).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    const entry = powerEntry(p, attacks)
    const plan = entry.kind === 'reference' ? planAttack(p, attacks, 1) : undefined
    const probe = p.aura ? auraEvidence(p, c.name) : {
      entry: entry.kind, reason: entry.reason, target: entry.attack && parseTargetSpec(entry.attack.target),
      segments: plan?.segRefs,
      range: parseRange(entry.attack?.range ?? p.range),
      dice: p.damageExpr ? !!parseDiceExpr(p.damageExpr) : undefined,
    }
    sample.push({ id: code + String(i + 1).padStart(2, '0'), book: c.source === 'MM' ? 'MM1' : c.source,
      card: c.id, section, original, p, s, probe })
  }
}

// 展示用摘要。完整原始选项和运行时检查结果见 --json。
function fields({ p, s, probe }) {
  const { coverage, kind, freq, range, target, attack, defense, damageExpr, damageType,
    effectSpecs = [], unparsed, name, key, monsterSource, effectText, hit, miss, effect, second,
    sustain, aura, ...other } = p
  const list = [coverage, kind, freq, range, target, attack == null ? '' : '+' + attack + '/' + defense,
    damageExpr, damageType, s.unverified && 'unverified', unparsed && 'unparsed×' + unparsed.length,
    s.review, ...Object.entries(other).map(([k, v]) => v && k + '=' + JSON.stringify(v))]
  for (const { kind, raw, label, when, note, ...data } of effectSpecs) {
    list.push([when, kind, label, ...Object.entries(data).map(([k, v]) => k + '=' + JSON.stringify(v))].filter(Boolean).join(' '))
  }
  if (probe.aura) {
    const { mode, target, events, condition } = probe.aura
    list.push('readAura=' + mode, target, events?.join('+'), condition?.creature,
      ...probe.projection?.map(e => e.label) ?? [],
      ...probe.phase?.map(h => [h.at, h.dmg, h.type, h.condition, h.expires].filter(Boolean).join('/')) ?? [],
      ...probe.enter?.map(t => 'enter/' + t.damage + '/' + t.damageType) ?? [])
  } else {
    list.push(probe.entry, probe.range.type + (probe.range.dist ?? ''), probe.dice === false && '无效骰', probe.reason,
      probe.segments && '计划×' + probe.segments.length)
  }
  return list.filter(Boolean).join(' · ')
}
function prefix(row) {
  const { id, book, p, s, section, original } = row
  return '| ' + [id, book, p.key, s.tier + ' ' + s.okParts + '/' + s.parts, section + ' · ' + original,
    fields(row)].map(v => v.replace(/\{\{\$:\/dnd\/images\/([^}]+)\}\}/g, '〔$1〕').replaceAll('|', '｜').replaceAll('\n', ' ')).join(' | ') + ' | '
}
const mode = process.argv[2]
if (mode === '--json') {
  console.log(JSON.stringify(sample, null, 2))
} else if (mode === '--sample') {
  for (const row of sample) console.log(prefix(row))
} else {
  assert(!mode, '可用参数 --json 或 --sample')
  const doc = fs.readFileSync(new URL('../docs/怪物资源抽验-20261228.md', import.meta.url), 'utf8')
  assert.deepEqual(groups.map(g => g.pool.length), [636, 1161, 334, 747, 429, 120, 431, 80, 48, 623, 1234],
    '总体分布已变，请复核权重和基线')
  const digest = createHash('sha256').update(JSON.stringify(sample)).digest('hex')
  assert(doc.includes(digest), '原卡、解析或运行证据变化，不能套用旧判读')
  const lines = doc.split(/\r?\n/).filter(line => /^\| [A-K]\d\d \|/.test(line))
  assert.equal(lines.length, sample.length)
  const tiers = ['人工', '部分', '完整']
  for (const [i, row] of sample.entries()) {
    const head = prefix(row)
    assert(lines[i].startsWith(head), row.id + ' 样本或证据变化，须重新判读')
    const cells = lines[i].slice(head.length).split(' | ')
    const [actual, reason] = cells
    assert(cells.length === 2 && tiers.includes(actual) && reason?.replace(/\|$/, '').trim(), row.id)
    row.actual = actual
    row.diff = tiers.indexOf(row.s.tier) - tiers.indexOf(actual)
  }
  const size = keys.size
  const combined = 16639 // 口径页四，未读取玩家资源
  const all = groups.flatMap(g => g.pool)
  console.log(cards.length, size, all.reduce((n, r) => n + r.s.parts, 0),
    all.reduce((n, r) => n + r.s.ratio, 0), '样本', sample.length)
  console.log('分册', ...[...sources].map(b => sample.filter(r => r.book === (b === 'MM' ? 'MM1' : b)).length))
  const counts = rows => [rows.length, rows.filter(r => r.diff > 0).length, rows.filter(r => r.diff < 0).length]
  console.log('层 / 总体 / 抽数 / 过判 / 漏判')
  for (const { code, pool } of groups) {
    console.log(code, pool.length, ...counts(sample.filter(r => r.id.startsWith(code))))
  }
  for (const t of [...tiers, '合计']) {
    const test = r => t === '合计' || r.s.tier === t
    const selected = sample.filter(test)
    console.log(t, all.filter(test).length, ...counts(selected), '复判完整/部分/人工',
      ...[...tiers].reverse().map(label => selected.filter(r => r.actual === label).length))
  }
  // 分层简单随机不放回的总量估计与有限总体方差。偏差为原得分减去判读情景值。
  function estimate(fn) {
    let sum = 0, variance = 0
    for (const { code, n, pool } of groups) {
      const values = sample.filter(r => r.id.startsWith(code)).map(fn)
      const mean = values.reduce((a, b) => a + b, 0) / n
      sum += pool.length * mean
      variance += pool.length * (pool.length - n) / n *
        values.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1)
    }
    return { sum, monsterPP: sum * 100 / size, combinedPP: sum * 100 / combined,
      combinedSE: Math.sqrt(variance) * 100 / combined }
  }
  for (const sign of [1, -1]) console.log('加权方向', sign, estimate(r => Number(Math.sign(r.diff) === sign)).monsterPP)
  for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
    console.log('仅跨档', fraction, estimate(r => !r.diff ? 0 :
      r.s.ratio - (r.actual === '部分' ? fraction : Number(r.actual === '完整'))))
  }
  console.log('所有部分按中点', estimate(r => r.s.ratio - tiers.indexOf(r.actual) / 2))
  // 原权重只适用于补证前的分层。固定原样本对照现分，不将旧估计套用到新总体。
  const changed = sample.filter(r => scoreResource(r.p, cards.find(c => c.id === r.card).name).ratio !== r.s.ratio)
  console.log('以上为首次抽验。按现口径同批变分', changed.length, changed.map(r => r.id).join(' '))
}
