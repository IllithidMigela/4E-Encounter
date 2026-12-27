// 仓库根目录运行 node scripts/monster-sentence-ledger.mjs [creature.json] [--json] [--out 文件]
// 句级账本：一条资源记为 1 分，内部按「它自己实际有几句逻辑」均分——不固定份数。
// 切分只看标点和连接词（句号、分号、且/并/以及/则/若…），每段是一个逻辑单元；
// 再用现有字段判断这一段能否被引擎表达，得到该资源的覆盖比例，最后按资源等权汇总。
// 这是「字段可表达」推算，不是战斗实测；可全自动档必须人工抽验校准后才能当读懂率引用。
// 结构化字段来自构建产物 public/data/powers.json（parseCreature 的预解析），白名单只看 creature.json 的 source。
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

const STATE_KINDS = new Set(['prone', 'ongoing', 'mark', 'hidden', 'condition', 'buff', 'zone', 'heal'])
const MOVE_KINDS = new Set(['move', 'push', 'slide', 'teleport', 'pull'])

/** 按标点和连接词切逻辑单元；短于 4 字的碎片并回上一段，避免把「且」当成一句。 */
function splitUnits(text) {
  const coarse = text.split(/[。；;]/).map(s => s.trim()).filter(Boolean)
  const units = []
  for (const sentence of coarse) {
    const parts = sentence.split(/(?=[，,]?(?:且|并且|并|以及|同时|然后|接着|则|那么|但|若|如果))/).map(s => s.trim()).filter(Boolean)
    for (const part of parts) {
      if (units.length && part.replace(/[，,]/g, '').length < 4) units[units.length - 1] += part
      else units.push(part)
    }
  }
  return units
}

const TYPES = [
  { key: '攻击', test: /对抗 ?(?:AC|强韧|反射|意志)|\+\d+ ?vs/ },
  { key: '伤害', test: /伤害|\d+d\d+/ },
  { key: '范围', test: /区域\d|爆发\d|近程爆发|远程爆发/ },
  { key: '时点', test: /触发|每当|首次重伤|前提|当(?:其|该|首次)/ },
  { key: '动作', test: /标准动作|次要动作|即时动作|自由动作|移动动作/ },
  { key: '次数', test: /随意|遭遇|充能|每日/ },
  { key: '移动', test: /推|滑|传送|拉|位移|移动|快步|击退/ },
  { key: '状态', test: /击倒|迟缓|眩晕|持续伤害|标记|隐蔽|虚弱|定身|目盲|耳聋|中毒|恐惧|昏迷|无力/ },
  { key: '期限', test: /直到|持续至|豁免终止|回合结束|回合开始|下回合/ },
  { key: '目标', test: /目标|一个生物|每个(?:敌人|盟友|生物)|范围内的|邻接/ },
  { key: '条件', test: /^(?:若|如果|当)|若(?:目标|它|该)/ },
]

function typeOf(unit) {
  for (const t of TYPES) if (t.test.test(unit)) return t.key
  return '其它'
}

/** 这一段能否被现有字段表达。只按类型找对应字段，不看卡名，也不猜语义。 */
function covered(power, type) {
  const specs = power.effectSpecs ?? []
  switch (type) {
    case '攻击': return power.attack != null
    case '伤害': return !!power.damageExpr
    case '范围': return !!power.range
    case '时点': return !!(power.turnResponse?.event || power.trigger)
    case '动作': return !!power.kind
    case '次数': return !!power.freq
    case '目标': return !!(power.target || power.turnResponse?.target)
    case '移动': return specs.some(s => MOVE_KINDS.has(s.kind))
    case '状态': return specs.some(s => STATE_KINDS.has(s.kind))
    case '期限': return !!(power.duration || power.turnResponse?.duration || specs.some(s => s.duration || s.saveOn))
    case '条件': return specs.some(s => s.condition || s.when) || !!power.turnResponse?.when
    default: return false
  }
}

const stats = { cards: 0, powers: 0, units: 0, covered: 0, scoreSum: 0, auto: 0, half: 0, manual: 0, complexAuto: 0, missingCards: 0 }
const byBook = new Map()
const byType = new Map()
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
    if (!text) {
      stats.manual++; bucket.manual++
      rows.push({ book: source, card: meta.name, power: power.name, tier: '人工', units: [], ratio: 0 })
      continue
    }
    const units = splitUnits(text).map(unit => {
      const type = typeOf(unit)
      const ok = covered(power, type)
      stats.units++
      if (ok) stats.covered++
      const row = byType.get(type) ?? { total: 0, ok: 0 }
      row.total++; if (ok) row.ok++
      byType.set(type, row)
      return { unit, type, ok }
    })
    const ratio = units.length ? units.filter(u => u.ok).length / units.length : 0
    stats.scoreSum += ratio
    const clean = units.length > 0 && units.every(u => u.ok) && power.coverage === 'fully' && !(power.unparsed ?? []).length && !power.usageReview
    const tier = units.length === 0 ? '人工' : clean ? '可全自动' : '半自动'
    const complex = units.length >= 2
    if (tier === '可全自动' && complex) stats.complexAuto++
    if (tier === '可全自动') { stats.auto++; bucket.auto++ }
    else if (tier === '半自动') { stats.half++; bucket.half++ }
    else { stats.manual++; bucket.manual++ }
    rows.push({ book: source, card: meta.name, power: power.name, tier, ratio, units })
  }
}

const pct = n => stats.powers ? (n / stats.powers * 100).toFixed(1) + '%' : '0%'
const avg = stats.powers ? (stats.units / stats.powers).toFixed(2) : '0'
const weighted = stats.powers ? stats.scoreSum / stats.powers : 0
console.log('句级账本（按每条实际逻辑单元均分，字段可表达推算，未经人工校准）')
console.log('资料', file, '· 白名单卡', stats.cards, '· 资源', stats.powers, '· 逻辑单元', stats.units, '· 平均每条', avg, '段 · powers.json 缺卡', stats.missingCards)
console.log('资源等权覆盖率（一条记 1 分，内部按实际逻辑段均分）：' + (weighted * 100).toFixed(1) + '%',
  '· 等值完整资源', stats.scoreSum.toFixed(0), '／', stats.powers)
console.log('逻辑单元等权覆盖率（长条文权重更高，仅对照）：' + (stats.covered / (stats.units || 1) * 100).toFixed(1) + '%')
console.log('整句三档：可全自动', stats.auto, pct(stats.auto), '｜半自动', stats.half, pct(stats.half), '｜仍需人工', stats.manual, pct(stats.manual), '· 其中复合句被判可全自动', stats.complexAuto)
console.log('按书：', [...byBook].map(([b, v]) => b + ' 可全自动 ' + v.auto + '／半自动 ' + v.half + '／人工 ' + v.manual).join(' · '))
console.log('按逻辑类型覆盖：', [...byType].sort((a, b) => b[1].total - a[1].total)
  .map(([k, v]) => k + ' ' + v.ok + '/' + v.total + '（' + (v.ok / v.total * 100).toFixed(0) + '%）').join(' · '))
for (const tier of ['可全自动', '半自动', '人工']) {
  const sample = rows.filter(r => r.tier === tier).slice(0, 4)
  console.log('样本 · ' + tier + '：', sample.map(r => r.book + ' ' + r.card + '【' + r.power + '】' +
    (r.units.length ? ' ' + r.units.map(u => (u.ok ? '✓' : '✗') + u.unit.slice(0, 12)).join(' ') : ' 无正文')).join(' | '))
}
if (asJson) {
  const payload = { file, generatedAt: new Date().toISOString(), stats, byBook: Object.fromEntries(byBook), byType: Object.fromEntries(byType), rows }
  const text = JSON.stringify(payload, null, 1)
  if (outIndex >= 0 && args[outIndex + 1]) { fs.writeFileSync(args[outIndex + 1], text); console.log('明细已写入', args[outIndex + 1]) }
  else console.log(text)
}
