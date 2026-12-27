// 仓库根目录：node scripts/monster-sentence-ledger.mjs [creature.json] [--monsters-only] [--json] [--out 文件]
// --data-ref 6fedcce 只固定 JSON，怪物与玩家均实时编译当前 TS。--snapshot 额外对账。
import { scoreResource } from './monster-resource-score.mjs'
import { loadParsers } from './resource-parsers.mjs'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { isDeepStrictEqual, parseArgs } from 'node:util'

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  'monsters-only': { type: 'boolean' }, 'data-ref': { type: 'string' },
  snapshot: { type: 'boolean' }, json: { type: 'boolean' }, out: { type: 'string' },
} })
const file = positionals[0] ?? 'public/data/creature.json'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 128 * 1024 ** 2, windowsHide: true })
const dataRef = values['data-ref'] && git('rev-parse', '--verify', '--end-of-options', values['data-ref'] + '^{commit}').trim()
const read = path => JSON.parse(dataRef ? git('show', dataRef + ':' + path) : fs.readFileSync(path, 'utf8'))
const BOOKS = new Set(['MM', 'MM2', 'MM3'])

function row(meta, power) {
  return { ...meta, power: power.name, ...scoreResource(power, meta.card), coverage: power.coverage ?? 'undefined',
    key: power.key, specs: (power.effectSpecs ?? []).map(s => s.kind), unparsed: power.unparsed?.length ?? 0 }
}

function monsterRows(cards, getCard) {
  const rows = []
  const attacks = new Map()
  const missing = []
  for (const c of cards) {
    const meta = { id: c.id, book: c.source === 'MM' ? 'MM1' : c.source, card: c.name }
    const card = getCard(c)
    if (!card) { missing.push(meta); continue }
    for (const power of card.attacks ?? []) {
      const r = row({ ...meta, original: power.effectText }, power)
      rows.push(r)
      if (values.snapshot) {
        const key = JSON.stringify([c.id, power.key])
        if (attacks.has(key)) throw Error('卡内资源键重复，无法对账：' + key)
        attacks.set(key, { power, row: r })
      }
    }
  }
  const { stats, bySource: byBook, byCoverage } = summarize(rows)
  Object.assign(stats, { cards: cards.length - missing.length, missingCards: missing.length })
  return { stats, byBook, byCoverage, missing, rows, attacks }
}

function compareAttacks(live, saved) {
  const differences = []
  const counts = { liveOnly: 0, snapshotOnly: 0, changed: 0, unparsed: 0 }
  for (const key of new Set([...live.keys(), ...saved.keys()])) {
    const a = live.get(key), b = saved.get(key)
    const status = !a ? 'snapshotOnly' : !b ? 'liveOnly' : 'changed'
    const fields = {}
    if (a && b) {
      // 快照没有 undefined 属性。按 JSON 语义比较完整攻击选项，保留不影响计分的变化。
      const current = JSON.parse(JSON.stringify(a.power))
      for (const k of new Set([...Object.keys(current), ...Object.keys(b.power)])) {
        if (!isDeepStrictEqual(current[k], b.power[k])) fields[k] = { snapshot: b.power[k], live: current[k] }
      }
      if (!Object.keys(fields).length) continue
      if (fields.unparsed) counts.unparsed++
    }
    counts[status]++
    differences.push({ status, snapshot: b?.row, live: a?.row, fields })
  }
  return { counts, differences }
}

function delta(live, saved) {
  return {
    powers: live.powers - saved.powers, parts: live.parts - saved.parts,
    partsOk: live.partsOk - saved.partsOk,
    coveragePP: 100 * (live.scoreSum / (live.powers || 1) - saved.scoreSum / (saved.powers || 1)),
  }
}

function summarize(rows) {
  const stats = { powers: rows.length, parts: 0, partsOk: 0, scoreSum: 0, auto: 0, half: 0, manual: 0,
    complexAuto: 0, bodyMissing: 0, duplicates: 0, unverified: 0, reviews: 0 }
  const bySource = {}, byCoverage = {}
  for (const r of rows) {
    const bucket = bySource[r.book ?? r.type] ??= { auto: 0, half: 0, manual: 0 }
    const tier = r.tier === '完整' ? 'auto' : r.tier === '部分' ? 'half' : 'manual'
    stats[tier]++
    bucket[tier]++
    if (!r.bodyOk) stats.bodyMissing++
    stats.duplicates += r.duplicates
    stats.unverified += Number(r.unverified)
    stats.reviews += Number(!!r.review)
    stats.parts += r.parts
    stats.partsOk += r.okParts
    stats.scoreSum += r.ratio
    if (r.tier === '完整' && r.parts >= 3) stats.complexAuto++
    const c = byCoverage[r.coverage] ??= { n: 0, ratio: 0 }
    c.n++
    c.ratio += r.ratio
  }
  return { stats, bySource, byCoverage, coverage: stats.scoreSum / (stats.powers || 1) }
}

const cards = read(file).filter(c => BOOKS.has(c.source))
if (cards.some(c => !c.id) || new Set(cards.map(c => c.id)).size !== cards.length) throw Error('白名单卡 ID 重复或缺失')
const { parseCreature } = loadParsers('export { parseCreature } from "./src/monsterParse.ts"')
const { attacks, ...monsters } = monsterRows(cards, parseCreature)
// 原有怪物 JSON 顶层字段保留。合并明细由两组互斥的 rows 组成，每行只存一次。
const payload = { file, dataRef, generatedAt: new Date().toISOString(), ...monsters }
let savedRows
if (values.snapshot) {
  const snapshot = read('public/data/powers.json')
  const { attacks: saved, rows, ...summary } = monsterRows(cards, c => snapshot.monsters[c.id])
  savedRows = rows
  payload.snapshot = { generatedAt: snapshot.generatedAt, ...summary,
    delta: delta(monsters.stats, summary.stats), ...compareAttacks(attacks, saved) }
}
if (!values['monsters-only']) {
  const { playerResources } = await import('./player-resources.mjs')
  const { resources, inventory } = playerResources(read)
  const rows = resources.map(({ meta, option }) => row(meta, option))
  payload.players = { ...summarize(rows), inventory, rows }
  payload.combined = summarize([...monsters.rows, ...rows])
  if (savedRows) {
    const combined = summarize([...savedRows, ...rows])
    payload.snapshot.combined = { ...combined, delta: delta(payload.combined.stats, combined.stats) }
  }
}

function report({ stats: s, byCoverage, bySource, byBook }) {
  const pct = n => s.powers ? (n / s.powers * 100).toFixed(1) + '%' : '0%'
  const avg = s.powers ? (s.parts / s.powers).toFixed(2) : '0'
  const counts = '资源 ' + s.powers + ' · 解析部分 ' + s.parts + ' · 平均每条 ' + avg + ' 份'
  if (bySource) console.log('合并全量 ·', counts)
  else console.log('资料', file, '· 已解析白名单卡', s.cards, '·', counts, '· 未解析卡', s.missingCards)
  console.log('资源等权覆盖率：' + pct(s.scoreSum), '· 等值完整资源', s.scoreSum.toFixed(0), '／', s.powers)
  console.log('部分等权覆盖率（长条目权重更高，仅对照）：' + (s.partsOk / (s.parts || 1) * 100).toFixed(1) + '%')
  console.log('结构化三档：完整', s.auto, pct(s.auto), '｜部分', s.half, pct(s.half), '｜人工', s.manual, pct(s.manual), '· 其中多部分被判完整', s.complexAuto)
  console.log(bySource ? '按来源：' : '按书：', Object.entries(bySource ?? byBook).map(([b, v]) =>
    b + (bySource ? ' ' + (v.auto + v.half + v.manual) : '') + ' 完整 ' + v.auto + '／部分 ' + v.half + '／人工 ' + v.manual).join(' · '))
  console.log('按解析器 coverage：', Object.entries(byCoverage).map(([k, v]) => k + ' ' + v.n + ' 条均分 ' + (v.ratio / v.n * 100).toFixed(0) + '%').join(' · '))
  console.log('本体未计分', s.bodyMissing, '· 去除镜像', s.duplicates, '· fully 缺证', s.unverified, '· 独立待核', s.reviews, '· 已表达部分', s.partsOk)
}

if (!values.json || values.out) {
  console.log('怪物单列 · 实时解析 · 数据', dataRef ?? '工作树')
  report(payload)
  if (payload.players) {
    const { inventory, stats: p } = payload.players
    const { missingSource, missingOption, missingItemActions } = inventory.excluded
    console.log('玩家纳入', p.powers, '· 缺来源', missingSource.length, '· 缺选项', missingOption.length,
      '· 物品威能段未生成动作', missingItemActions.reduce((n, e) => n + e.missing, 0))
    report(payload.combined)
  }
  if (payload.snapshot) {
    const { stats: s, counts, differences, combined } = payload.snapshot
    const pct = s => (100 * s.scoreSum / (s.powers || 1)).toFixed(1) + '%'
    const change = d => '实时减快照 · 资源 ' + d.powers + ' · 解析部分 ' + d.parts +
      ' · 已表达部分 ' + d.partsOk + ' · 资源等权 ' + d.coveragePP.toFixed(3) + 'pp'
    console.log('快照怪物 · 资源', s.powers, '· 解析部分', s.parts, '· 资源等权', pct(s), '· 缺卡', s.missingCards)
    console.log('怪物', change(payload.snapshot.delta))
    if (combined) {
      console.log('快照怪物＋实时玩家 · 资源', combined.stats.powers, '· 解析部分', combined.stats.parts, '· 资源等权', pct(combined.stats))
      console.log('合并', change(combined.delta))
    }
    console.log('同键变动', counts.changed, '· 其中 unparsed', counts.unparsed, '· 仅实时', counts.liveOnly, '· 仅快照', counts.snapshotOnly)
    if (!values.json) {
      const parts = r => r ? r.okParts + '/' + r.parts : '—'
      for (const d of differences) {
        const r = d.live ?? d.snapshot
        console.log(r.book, r.id, r.key, parts(d.snapshot), '→', parts(d.live), Object.keys(d.fields).join(','))
      }
    }
  }
}
if (values.json) {
  const text = JSON.stringify(payload, null, 1)
  if (values.out) { fs.writeFileSync(values.out, text); console.log('明细已写入', values.out) }
  else console.log(text)
}
