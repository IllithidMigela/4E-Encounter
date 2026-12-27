// 仓库根目录运行 node scripts/monster-mechanism-map.mjs [creature.json]
// 沿用审计的来源白名单、原文指纹和逐项判读。子进程失败时不使用部分输出。
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const audit = fileURLToPath(new URL('./monster-ceiling-audit.mjs', import.meta.url))
const output = execFileSync(process.execPath, [audit, ...process.argv.slice(2)], { encoding: 'utf8' })
const [before, after] = output.split('去重加权，')
if (!after) throw Error('未找到审计分层')

// 以审读理由区分复合条目的主要缺口，正文补充句式线索。禁止按编号或卡名分流。
const rules = [
  ['触发后插入额外攻击', /回合外|使敌重伤|盟友首次重伤|充能施放/, /生命值降[至到]0.*攻击|首次重伤.*充能/],
  ['按来源、种类和邻接数修正数值', /陷阱来源|同族|水生|邻接支配|按种类|邻接同类/, /相邻只剩下一个敌人/],
  ['移动途中或结束时接攻击和效果', /沿途借机|穿行追击|双击后|起点位移|移动后追加/, /移动中的任一时点.*攻击/],
  ['按绑定关系找目标', /擒抱来源|遍历擒抱|绑定/, /或其骑手|紧接在其创造者/],
  ['多段攻击选招并继承附效', /引用段|分段继承/, /进行四种.+攻击/],
  ['按武器、选项或骰面改写攻击', /重击区间|命中武器|多武器/, /伤害都可以改为/],
  ['打断攻击并重算或转移结果', /命中打断|攻击前插入|打断换目标|伤害转移/, /失手.*受到.+伤害来让该攻击骰/],
  ['状态改变动作或攻击次数', /晕眩时|昏迷时/, /晕眩或震慑时.*改为失去.*攻击/],
  ['额外豁免或一次豁免解除多效', /倒地豁免|可豁免效果/, /豁免终止两者|自动豁免/],
  ['改变占格、通行和强移限制', /挤过|强移减距|网与集群|网构成|体型触及/, /占据同一[个]?空间/],
  ['多目标联动位移', /拖拽|拖行|群体滑移/, /互换位置/],
  ['逐个观察者判定躲藏与可见性', /观察者|视线真值/, /隐秘检定/],
  ['检定加减值与掷骰后分支', /检定后限定|入格掷骰|入格检定/, /技能检定受到/],
  ['按动作、标记违例或资源消耗触发', /按动作计伤|碎片资源|使用指定资源/, /标记的敌人.*(?:快步|目标不包括)/],
  ['按受伤类型暂停或替换效果', /类型抗力替换/, /受到.*伤害.*再生.*(?:无效|不起作用)/],
].map(([name, clue, phrase]) => ({ name, clue, phrase, items: [], estimate: 0 }))

// 首格的三个普通子层复用独立外推行。其余只取去重段（含触及余项和其它扩样）。
const weights = new Map()
const strata = before.split(/\r?\n/).filter(s => /^(夹击相关|强制移动抵抗|特殊通行) /.test(s))
for (const line of [...strata, ...after.split(/\r?\n/)]) {
  const m = line.match(/^(\S+) (\d+) [\d/]+ 可通 .* 样本 ([\d,]+)$/)
  if (!m) continue
  const [, layer, size, sample] = m
  const ids = sample.split(',')
  for (const id of ids) {
    if (weights.has(id)) throw Error('互斥层重复 #' + id)
    weights.set(id, { layer, weight: Number(size) / ids.length })
  }
}

const seen = new Set()
for (const line of before.split(/\r?\n/)) {
  if (!line.includes('→ 需新能力 · ')) continue
  const m = line.match(/^(\d+) (MM[23]?) (.+?) (【.*) → 需新能力 · (.+)$/)
  if (!m) throw Error('无法读取判读 ' + line)
  const [, id, book, name, original, reason] = m
  if (seen.has(id)) throw Error('审计编号重复 #' + id)
  seen.add(id)
  const body = original.slice(original.indexOf('】') + 1).replace(/\s/g, '')
  const hits = rules.filter(r => r.clue.test(reason) || r.phrase.test(body))
  if (hits.length !== 1) throw Error('请复核归类 #' + id + ' ' + reason)
  const { layer, weight } = weights.get(id) ?? { layer: '仅分格对照', weight: 0 }
  const card = (book === 'MM' ? 'MM1' : book) + ' ' + name
  hits[0].items.push({ id, card, original, reason, layer, weight })
  hits[0].estimate += weight
}

const total = rules.reduce((n, r) => n + r.estimate, 0)
const engine = after.match(/四类合计 \[ [\d.]+, [\d.]+, ([\d.]+),/)
if (!engine || total.toFixed(2) !== Number(engine[1]).toFixed(2)) throw Error('分层合计与原审计不符')
rules.sort((a, b) => b.estimate - a.estimate)
console.log('去重样本', seen.size, '入权', [...seen].filter(id => weights.has(id)).length, '估计', total.toFixed(2))
for (const { name, items, estimate } of rules) {
  const used = items.filter(x => x.weight)
  // 优先显示入权且判读理由不同的卡，每类至多五张。
  const examples = new Map()
  for (const item of [...used, ...items]) {
    if (!examples.has(item.reason)) examples.set(item.reason, item.card)
  }
  const cards = [...new Set(examples.values())].slice(0, 5)
  console.log(`|${name}|${estimate.toFixed(2)}（${items.length}/${used.length}）|${cards.join('、')}|`)
}
for (const { name, items } of rules) {
  console.log('\n' + name)
  for (const x of items) console.log(`#${x.id} ${x.layer} ×${x.weight} ${x.card}${x.original} → ${x.reason}`)
}
