// 仓库根目录运行 node scripts/monster-sentence-ledger.mjs [creature.json] [--json] [--out 文件]
// 统计口径：一条资源记 1 分，内部按「解析器自己拆出的部分」均分，不再自造切句规则。
// 部分来源只有解析产物 public/data/powers.json：
//   ① 条目本体 1 份（攻击／伤害等结构化字段，有 attack 或 damageExpr 即可执行）
//   ② 每个 effectSpec 1 份（kind 为 manual 视为不可执行）
//   ③ unparsed 里每段未结构化的原文 1 份（不可执行）
// 资源得分＝可执行份数÷该条总份数，汇总＝Σ资源得分÷资源数。切分与判定全部来自解析器，脚本只做加减。
import fs from 'node:fs'

const args = process.argv.slice(2)
const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out')
const file = positional[0] ?? 'public/data/creature.json'
const powersFile = 'public/data/powers.json'
const asJson = args.includes('--json')
const outIndex = args.indexOf('--out')
const BOOKS = new Set(['MM', 'MM2', 'MM3'])

const cards = JSON.parse(fs.readFileSync(file, 'utf8'))
const powers = JSON.parse(fs.readFileSync(powersFile, 'utf8')).monsters ?? {}
const book = new Map()
for (const c of cards) if (BOOKS.has(c.source)) book.set(c.id, { book: c.source === 'MM' ? 'MM1' : c.source, name: c.name })

const stats = { cards: 0, powers: 0, parts: 0, partsOk: 0, scoreSum: 0, auto: 0, half: 0, manual: 0, complexAuto: 0, missingCards: 0, bodyMissing: 0 }
const byBook = new Map()
const byCoverage = new Map()
const rows = []

for (const [id, meta] of book) {
  const card = powers[id]
  if (!card) { stats.missingCards++; continue }
  stats.cards++
  const source = meta.book
  const bucket = byBook.get(source) ?? { auto: 0, half: 0, manual: 0 }
  byBook.set(source, bucket)
  for (const power of card.attacks ?? []) {
    stats.powers++
    const specs = power.effectSpecs ?? []
    const unparsed = power.unparsed ?? []
    const bodyOk = power.coverage === 'fully' || power.coverage === 'partial'
    if (!bodyOk) stats.bodyMissing++
    const parts = 1 + specs.length + unparsed.length
    const okParts = (bodyOk ? 1 : 0) + specs.filter(s => s.kind !== 'manual').length
    stats.parts += parts
    stats.partsOk += okParts
    const ratio = okParts / parts
    stats.scoreSum += ratio
    const clean = bodyOk && unparsed.length === 0 && specs.every(s => s.kind !== 'manual') && power.coverage === 'fully'
    const tier = !bodyOk && !specs.length ? '人工' : clean ? '可全自动' : '半自动'
    const complex = parts >= 3
    if (tier === '可全自动' && complex) stats.complexAuto++
    if (tier === '可全自动') { stats.auto++; bucket.auto++ }
    else if (tier === '半自动') { stats.half++; bucket.half++ }
    else { stats.manual++; bucket.manual++ }
    const cov = power.coverage ?? 'undefined'
    const c = byCoverage.get(cov) ?? { n: 0, ratio: 0 }
    c.n++; c.ratio += ratio
    byCoverage.set(cov, c)
    rows.push({ book: source, card: meta.name, power: power.name, tier, ratio, parts, okParts, specs: specs.map(s => s.kind), unparsed: unparsed.length })
  }
}

const pct = n => stats.powers ? (n / stats.powers * 100).toFixed(1) + '%' : '0%'
const avg = stats.powers ? (stats.parts / stats.powers).toFixed(2) : '0'
const weighted = stats.powers ? stats.scoreSum / stats.powers : 0
console.log('句级账本（按解析器拆出的部分均分；只读 powers.json，不自造切句）')
console.log('资料', file, '· 白名单卡', stats.cards, '· 资源', stats.powers, '· 解析部分', stats.parts, '· 平均每条', avg, '份 · powers.json 缺卡', stats.missingCards)
console.log('资源等权覆盖率：' + (weighted * 100).toFixed(1) + '%', '· 等值完整资源', stats.scoreSum.toFixed(0), '／', stats.powers)
console.log('部分等权覆盖率（长条目权重更高，仅对照）：' + (stats.partsOk / (stats.parts || 1) * 100).toFixed(1) + '%')
console.log('整句三档：可全自动', stats.auto, pct(stats.auto), '｜半自动', stats.half, pct(stats.half), '｜仍需人工', stats.manual, pct(stats.manual), '· 其中多部分被判可全自动', stats.complexAuto)
console.log('按书：', [...byBook].map(([b, v]) => b + ' 可全自动 ' + v.auto + '／半自动 ' + v.half + '／人工 ' + v.manual).join(' · '))
console.log('按解析器 coverage：', [...byCoverage].map(([k, v]) => k + ' ' + v.n + ' 条均分 ' + (v.ratio / v.n * 100).toFixed(0) + '%').join(' · '))
console.log('本体无攻击/伤害字段的资源', stats.bodyMissing, '条（这部分按 0 分计，属解析缺口）')
for (const tier of ['可全自动', '半自动', '人工']) {
  const sample = rows.filter(r => r.tier === tier).slice(0, 4)
  console.log('样本 · ' + tier + '：', sample.map(r => r.book + ' ' + r.card + '【' + r.power + '】 ' + Math.round(r.ratio * 100) + '% ' +
    (r.specs.length ? r.specs.join('/') : '无效果段') + (r.unparsed ? ' · 未解析 ' + r.unparsed : '')).join(' | '))
}
if (asJson) {
  const payload = { file, generatedAt: new Date().toISOString(), stats, byBook: Object.fromEntries(byBook), byCoverage: Object.fromEntries(byCoverage), rows }
  const text = JSON.stringify(payload, null, 1)
  if (outIndex >= 0 && args[outIndex + 1]) { fs.writeFileSync(args[outIndex + 1], text); console.log('明细已写入', args[outIndex + 1]) }
  else console.log(text)
}
