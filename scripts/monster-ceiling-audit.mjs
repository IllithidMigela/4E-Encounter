// node scripts/monster-ceiling-audit.mjs [creature.json]  只读，不写入库或解析器。
import { createHash } from 'node:crypto'
import { survey } from './monster-cross-matrix.mjs'

// survey 在解析前精确筛选 source 为 MM、MM2、MM3 的记录。
const { rows, rank, sizes, known, total, entries } = survey(process.argv[2])
const cells = rank.slice(0, 10).map(([name]) => name)
const first = r => cells.findIndex(c => r.cells.includes(c))
const names = ['威胁触及', '夹击相关', '强制移动抵抗', '特殊通行', '其它']

// 重建矩阵文档的子类，优先把集群归入强移抵抗。
function sub({ header, body }) {
  if (header === '威胁触及') return 0
  if (/夹击/.test(body)) return 1
  if (/不能被近战或远程攻击拉动|无视强制移动|比该效果指定的少移动/.test(body)) return 2
  if (/(无视|忽略).*?(困难地形|蜘蛛网)|穿过|相位|挤过|挤入|相同的空间|移动到空间被/.test(body)) return 3
  return 4
}

const digest = s => createHash('sha256').update(s).digest('hex')
const key = r => digest(JSON.stringify(['257fcdf', r.source, r.name, r.header, r.body]))
const order = new Map(rows.map(r => [r, key(r)]))
const sorted = [...rows].sort((a, b) => order.get(a).localeCompare(order.get(b)))
function draw(pool, n = 5) {
  const cards = new Set()
  return pool.filter(r => !cards.has(r.index) && cards.add(r.index)).slice(0, n)
}

const groups = cells.map(c => sorted.filter(r => r.cells.includes(c)))
const parts = names.map((_, i) => groups[0].filter(r => sub(r) === i))
const strata = cells.map((_, i) => sorted.filter(r => first(r) === i))
const tail = sorted.filter(r => first(r) < 0)
const samples = [...groups, ...parts].map(g => draw(g))
// 总估算用互斥层。首格按子类，触及余项全读，最大子类和尾部扩样。
const remainingReach = parts[0].filter(r => !r.reach)
const others = draw(parts[4], 20)
const exclusive = strata.map(g => draw(g))
const outside = draw(tail, 40)
const extra = [remainingReach, others, ...exclusive.slice(1), outside]
const selected = [...new Set([...samples, ...extra].flat())]
const reach = rows.filter(r => r.reach).length
const fingerprint = digest(JSON.stringify([sizes, known, total, rank.slice(0, 10), selected.map(key),
  parts.map(g => g.length), strata.map(g => g.length), reach, digest(JSON.stringify(entries))]))

// 以下是人工逐条审读记录，仅绑定本次原文和顺序。每行五项，跨格复用同一结论。
const labels = { 直: '现有字段直通', 小: '小改可通', 新: '需新能力', 人: '只能人工' }
const notes = `
新检定后限定攻击者的一次易伤 新按动作计伤并封顶 新逐观察者保留躲藏 新以减攻击次数替代状态 新擒抱来源限定免骰伤害
新使敌重伤后追击 新移动中选攻击并豁免借机 新引用段未继承持续伤害 人禁用武器无法对名 新沿途借机计数增伤
新陷阱来源判定 新挤过同时豁免三项惩罚 小按目标持续毒素修正伤害 新邻接限定同族判定 新扩展重击区间并追加骰
新骑手或本体被失手反伤 人利爪追猎者主语错位 新换伤害类型与交易选项 人侏儒潜伏人主语待核 人优势授受方语序破碎
人空正文 新共格通行和强移豁免 新晕眩时改写动作额度 人疾病表被截为独立条目 小重击直接归零
新快步联动擒抱拖拽 新充能后回合外施放 新充能后回合外施放 新监听盟友首次重伤并攻击 新充能施放并免借机
新充能后回合外施放 新充能后回合外施放 新少移并插入倒地豁免 新定身来源联动拖行 新少移并插入倒地豁免
新随机扣除攻击段 新命中武器筛选与受伤充能 新优势命中并共用豁免 新命中武器筛选与受伤充能 新命中打断另选敌人
人命中者与时间窗不清 人分九头蛇主语错位 直固定两格 直固定三格 人荒神九头蛇主语待核
直固定两格 人莫里迪乌斯魔主语错位 小屏蔽夹击优势 小屏蔽夹击优势 小屏蔽夹击优势
新绑定树木占格并参与夹击 新强移减距与免倒地 新共格通行和强移豁免 新共格通行和强移豁免 新共格通行和强移豁免
新先攻插入穿行追击 小免困难地形 新按网与集群来源豁免 新需识别网构成的地形 小快步免困难地形
新多武器各自借机距离 人战棘战荆棘主语待核 人媒染剂九头蛇主语错位 小限定唯一爪击基本攻击 人未写触及格数
人土怒战荆棘主语待核 小视觉忽略隐形 新先攻时可选隐秘检定 新重伤限定多射线选择 人擒抱双方和否定不明
新攻击前插入伤害和减值 新两者同步换位 小补数词和已有重击表达式 新混合伤害分段继承 新水下呼吸与双方水生判定
小屏蔽基本攻击回退 新体型触及切换与恢复 新碎片资源及耗尽惩罚 新按观察者延长躲藏 新双击后接快步
小邻接盟友防御投射 新擒抱来源限定免骰伤害 人迟缓与攻击关系不明 新按创造者排先攻 新打断换目标并复核
新快步后可选检定免罚 新绑定主人及距离联动 新筛选可豁免效果再掷骰 人定身快跑者主语不清 新晕眩时额外标准动作
小回合末解控并列词 新元素伤害封锁下次再生 新灵气群体回合外攻击 新魅惑类别与自动豁免 新邻接支配来源联判
新按回合起点位移增伤 人黑龙恶龙幽网主语错位 新昏迷时受控行动 新失手换血后重算 新触发类型抗力替换及限次
新光耀封锁下次再生 新按种类双重光环加值 新快步前标记反击 新命中时视线真值 新归零时插入攻击
小雷鸣受伤筛选接防御减值 新技能检定接灵气修正 新邻接同类计数 小按目标状态修正伤害 小按盟友夹击赋优势
小回合末解控并列词 小补灵气头与重伤筛选 新受击触发群体滑移 新归零时插入攻击 新伤害转移链
新标记违例追踪与定向增益 新归零打断攻击 新入格掷骰分支 小灵气投射心灵易伤 新首次入格检定及例外
人译名错位且效果转移主体待核 新标记双触发借机 新回合初遍历擒抱对象 人重掷指令主客体错乱 新移动后追加有期限虚体
小回合末解控并列词 新邻接敌人数条件 人触发与转移目标错乱 小限定瞬移落点 新监听盟友使用指定资源
`.trim().split(/\s+/)

const matched = fingerprint === '8b6e56e6df5bb298dc4deb5c134aeaff14ed015f1e1c0a1cbf83f012373623ed'
  && notes.length === selected.length && notes.every(n => labels[n[0]])
const ids = new Map(selected.map((r, i) => [r, i + 1]))
console.log('MM1/2/3', sizes, '无攻值', total, '原识别', known, '母集', rows.length, '已接入触及', reach)
for (const [i, r] of selected.entries()) {
  const note = matched ? labels[notes[i][0]] + ' · ' + notes[i].slice(1) : '待重审'
  console.log(i + 1, r.source, r.name, '【' + r.header + '】', r.body || '（空正文）', '→', note)
}
if (!matched) throw Error('样本或统计口径变化，已停用旧判读。请核对 257fcdf 和资料快照。')

function estimate(name, size, sample) {
  const codes = sample.map(r => notes[ids.get(r) - 1][0])
  const counts = Object.keys(labels).map(c => codes.filter(x => x === c).length)
  const values = counts.map(n => n * size / sample.length)
  console.log(name, size, counts.join('/'), '可通', Math.round(values[0] + values[1]),
    '需新能力', Math.round(values[2]), '只能人工', Math.round(values[3]),
    '样本', sample.map(r => ids.get(r)).join(','))
  return values
}

console.log('\n各格独立外推，顺序为直/小/新/人')
const pools = [...groups, ...parts]
const raw = samples.map((s, i) => estimate([...cells, ...names][i], pools[i].length, s))

console.log('\n去重加权，威胁触及以现有字段全数和余项逐读替代五张外推')
const totals = [
  [reach, 0, 0, 0], estimate('触及余项', remainingReach.length, remainingReach),
  ...raw.slice(11, 14), estimate('其它扩样', parts[4].length, others)
]
const sum = () => Object.keys(labels).map((_, i) => Number(totals.reduce((a, v) => a + v[i], 0).toFixed(2)))
console.log('首格分层估计', sum())
for (let i = 1; i < cells.length; i++) {
  if (strata[i].length) totals.push(estimate('第' + (i + 1) + '格独有及优先归入', strata[i].length, exclusive[i]))
}
totals.push(estimate('前十格外', tail.length, outside))
const [direct, small, engine, manual] = sum()
console.log('四类合计', sum(), '现有或小改', Math.round(direct + small), '小改后仍需接管', Math.round(engine + manual))
// 同快照三册带攻值条目 3307，沿用覆盖率基线的清单口径。
const attacks = 3307
const base = attacks + known
for (const n of [base + direct, base + direct + small, base + direct + small + engine]) {
  console.log(Math.round(n), ...[attacks + total, 5865].map(d => '占' + d + '的' + (100 * Math.round(n) / d).toFixed(1) + '%'))
}
