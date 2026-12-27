// 仓库根目录运行 node scripts/monster-sentence-ledger.mjs [creature.json] [--json] [--out 文件]
// 句级账本第一版：把一条卡文拆成「触发／目标／攻击／伤害／效果／期限」六个逻辑层，
// 只用现有结构化字段判断每层是否有可执行表达，再给整句三档（可全自动／半自动／仍需人工）。
// 这是「字段可表达」的推算，不是战斗实测，也不是读懂率；必须配合人工抽样校准才能引用比例。
// 结构化字段来自构建产物 public/data/powers.json（parseCreature 的预解析），白名单只看 creature.json 的 source。
import fs from 'node:fs'

const args = process.argv.slice(2)
const file = args.find(a => !a.startsWith('--')) ?? 'public/data/creature.json'
const powersFile = 'public/data/powers.json'
const asJson = args.includes('--json')
const outIndex = args.indexOf('--out')
const BOOKS = new Set(['MM', 'MM2', 'MM3'])

const cards = JSON.parse(fs.readFileSync(file, 'utf8'))
const powers = JSON.parse(fs.readFileSync(powersFile, 'utf8')).monsters ?? {}
const book = new Map()
for (const c of cards) if (BOOKS.has(c.source)) book.set(c.id, { book: c.source === 'MM' ? 'MM1' : c.source, name: c.name })

// 每层：原文提到该层的句式线索 + 现有字段能否表达。线索只按句式判断，不看卡名。
const layers = [
  { key: '触发', clue: /触发[：:]|前提[：:]|当首次|每当|首次重伤/, has: a => !!(a.turnResponse?.event || a.trigger) },
  { key: '目标', clue: /目标|一个生物|每个(?:敌人|盟友|生物)|范围内的|邻接/, has: a => !!(a.target || a.turnResponse?.target) },
  { key: '攻击', clue: /攻击[：:]|对抗 ?(?:AC|强韧|反射|意志)|\+\d+ ?vs/, has: a => a.attack != null },
  { key: '伤害', clue: /伤害/, has: a => !!a.damageExpr },
  { key: '效果', clue: /效果[：:]|以及|并使|则(?:该|目标|它)|且/, has: a => !!(a.effectSpecs?.length || a.effect) },
  { key: '期限', clue: /直到|持续|豁免终止|回合结束|回合开始|下回合/, has: a => !!(a.duration || a.turnResponse?.duration ||
    (a.effectSpecs ?? []).some(s => s.duration || s.saveOn)) },
]

const stats = { cards: 0, powers: 0, auto: 0, half: 0, manual: 0, complexAuto: 0, skipped: 0, missingCards: 0, scoreSum: 0 }
const byBook = new Map()
const missing = new Map(layers.map(l => [l.key, 0]))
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
    const text = String(power.effectText ?? '').replace(/\s+/g, '')
    // 只有标题、没有正文的条目按人工计，不猜。
    if (!text) { stats.manual++; bucket.manual++; rows.push({ book: source, card: meta.name, power: power.name, tier: '人工', gaps: ['无正文'] }); continue }
    const gaps = layers.filter(l => l.clue.test(text) && !l.has(power)).map(l => l.key)
    const hit = layers.filter(l => l.clue.test(text))
    const touched = hit.length
    // 内部拆分口径：本条识别出的维度均分权重，已具备字段的维度累加得分。
    const score = hit.length ? hit.filter(l => l.has(power)).length / hit.length : 0
    stats.scoreSum += score
    for (const key of gaps) missing.set(key, (missing.get(key) ?? 0) + 1)
    const structured = layers.some(l => l.has(power))
    // 一句都没被线索识别出的，不能判可全自动，按半自动待判，避免把「没识别」当成「都覆盖」。
    const clean = touched > 0 && gaps.length === 0 && power.coverage === 'fully' && !(power.unparsed ?? []).length && !power.usageReview
    const tier = !structured ? '人工' : clean ? '可全自动' : '半自动'
    const complex = (text.match(/[。；;]/g) ?? []).length >= 1 || text.length >= 60
    if (tier === '可全自动' && complex) stats.complexAuto++
    if (tier === '可全自动') { stats.auto++; bucket.auto++ }
    else if (tier === '半自动') { stats.half++; bucket.half++ }
    else { stats.manual++; bucket.manual++ }
    rows.push({ book: source, card: meta.name, power: power.name, tier, gaps, touched, complex, coverage: power.coverage ?? null })
  }
}

const pct = n => stats.powers ? (n / stats.powers * 100).toFixed(1) + '%' : '0%'
console.log('句级账本第一版（字段可表达推算，未经人工校准，不能当读懂率）')
console.log('资料', file, '· 白名单卡', stats.cards, '· 条目', stats.powers, '· powers.json 缺卡', stats.missingCards)
console.log('整句三档：可全自动', stats.auto, pct(stats.auto), '｜半自动', stats.half, pct(stats.half), '｜仍需人工', stats.manual, pct(stats.manual))
console.log('其中复合句（多句或 ≥60 字）被判可全自动', stats.complexAuto, '条，最需要人工抽验')
const weighted = stats.powers ? stats.scoreSum / stats.powers : 0
console.log('内部拆分折算（六维均分，最终口径）：' + (weighted * 100).toFixed(1) + '%',
  '· 等值完整资源', stats.scoreSum.toFixed(0), '／', stats.powers)
console.log('按书：', [...byBook].map(([b, v]) => b + ' 可全自动 ' + v.auto + '／半自动 ' + v.half + '／人工 ' + v.manual).join(' · '))
console.log('原文提到但字段缺：', [...missing].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => k + ' ' + v).join(' · '))
for (const tier of ['可全自动', '半自动', '人工']) {
  const sample = rows.filter(r => r.tier === tier).slice(0, 5)
  console.log('样本 · ' + tier + '：', sample.map(r => r.book + ' ' + r.card + '【' + r.power + '】' + (r.gaps?.length ? ' 缺 ' + r.gaps.join('/') : '')).join(' | '))
}
if (asJson) {
  const payload = { file, generatedAt: new Date().toISOString(), stats, byBook: Object.fromEntries(byBook), missing: Object.fromEntries(missing), rows }
  const text = JSON.stringify(payload, null, 1)
  if (outIndex >= 0 && args[outIndex + 1]) { fs.writeFileSync(args[outIndex + 1], text); console.log('明细已写入', args[outIndex + 1]) }
  else console.log(text)
}
