// 仓库根目录：node scripts/monster-sentence-ledger.mjs [creature.json] [--monsters-only] [--json] [--out 文件]
// 隔离并行数据改动：node scripts/monster-sentence-ledger.mjs --data-ref 8d0385c
// 只将 JSON 固定到指定提交，玩家 TS 入口用当前代码经 esbuild 在内存中编译。
import { scoreResource } from './monster-resource-score.mjs'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  'monsters-only': { type: 'boolean' }, 'data-ref': { type: 'string' },
  json: { type: 'boolean' }, out: { type: 'string' },
} })
const file = positionals[0] ?? 'public/data/creature.json'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 128 * 1024 ** 2, windowsHide: true })
const dataRef = values['data-ref'] && git('rev-parse', '--verify', '--end-of-options', values['data-ref'] + '^{commit}').trim()
const read = path => JSON.parse(dataRef ? git('show', dataRef + ':' + path) : fs.readFileSync(path, 'utf8'))
const BOOKS = new Set(['MM', 'MM2', 'MM3'])

function row(meta, power) {
  return { ...meta, power: power.name, ...scoreResource(power), coverage: power.coverage ?? 'undefined',
    key: power.key, specs: (power.effectSpecs ?? []).map(s => s.kind), unparsed: power.unparsed?.length ?? 0 }
}

function monsterRows() {
  const book = new Map()
  for (const c of read(file)) {
    if (BOOKS.has(c.source)) book.set(c.id, { book: c.source === 'MM' ? 'MM1' : c.source, card: c.name })
  }
  const powers = read('public/data/powers.json').monsters ?? {}
  const rows = []
  let missingCards = 0
  for (const [id, meta] of book) {
    const card = powers[id]
    if (!card) { missingCards++; continue }
    for (const power of card.attacks ?? []) rows.push(row(meta, power))
  }
  return { rows, cards: book.size - missingCards, missingCards }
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

const monsters = monsterRows()
const { stats, bySource: byBook, byCoverage } = summarize(monsters.rows)
Object.assign(stats, { cards: monsters.cards, missingCards: monsters.missingCards })
// 原有怪物 JSON 顶层字段保留。合并明细由两组互斥的 rows 组成，每行只存一次。
const payload = { file, dataRef, generatedAt: new Date().toISOString(), stats, byBook, byCoverage, rows: monsters.rows }
if (!values['monsters-only']) {
  const { playerResources } = await import('./player-resources.mjs')
  const { resources, inventory } = playerResources(read)
  const rows = resources.map(({ meta, option }) => row(meta, option))
  payload.players = { ...summarize(rows), inventory, rows }
  payload.combined = summarize([...monsters.rows, ...rows])
}

function report({ stats: s, byCoverage, bySource }) {
  const pct = n => s.powers ? (n / s.powers * 100).toFixed(1) + '%' : '0%'
  const avg = s.powers ? (s.parts / s.powers).toFixed(2) : '0'
  const counts = '资源 ' + s.powers + ' · 解析部分 ' + s.parts + ' · 平均每条 ' + avg + ' 份'
  if (bySource) console.log('合并全量 ·', counts)
  else console.log('资料', file, '· 白名单卡', s.cards, '·', counts, '· powers.json 缺卡', s.missingCards)
  console.log('资源等权覆盖率：' + pct(s.scoreSum), '· 等值完整资源', s.scoreSum.toFixed(0), '／', s.powers)
  console.log('部分等权覆盖率（长条目权重更高，仅对照）：' + (s.partsOk / (s.parts || 1) * 100).toFixed(1) + '%')
  console.log('结构化三档：完整', s.auto, pct(s.auto), '｜部分', s.half, pct(s.half), '｜人工', s.manual, pct(s.manual), '· 其中多部分被判完整', s.complexAuto)
  console.log(bySource ? '按来源：' : '按书：', Object.entries(bySource ?? byBook).map(([b, v]) =>
    b + (bySource ? ' ' + (v.auto + v.half + v.manual) : '') + ' 完整 ' + v.auto + '／部分 ' + v.half + '／人工 ' + v.manual).join(' · '))
  console.log('按解析器 coverage：', Object.entries(byCoverage).map(([k, v]) => k + ' ' + v.n + ' 条均分 ' + (v.ratio / v.n * 100).toFixed(0) + '%').join(' · '))
  console.log('本体未计分', s.bodyMissing, '· 去除镜像', s.duplicates, '· fully 缺证', s.unverified, '· 独立待核', s.reviews, '· 已表达部分', s.partsOk)
}

if (!values.json || values.out) {
  console.log('怪物单列 · 数据', dataRef ?? '工作树')
  report(payload)
  if (payload.players) {
    const { inventory, stats: p } = payload.players
    const { missingSource, missingOption, missingItemActions } = inventory.excluded
    console.log('玩家纳入', p.powers, '· 缺来源', missingSource.length, '· 缺选项', missingOption.length,
      '· 物品威能段未生成动作', missingItemActions.reduce((n, e) => n + e.missing, 0))
    report(payload.combined)
  }
}
if (values.json) {
  const text = JSON.stringify(payload, null, 1)
  if (values.out) { fs.writeFileSync(values.out, text); console.log('明细已写入', values.out) }
  else console.log(text)
}
