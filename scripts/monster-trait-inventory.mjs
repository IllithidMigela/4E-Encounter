// 只读正式库，默认盘点无攻值特性。--coverage 扩展至全部解析条目，不写回卡片或生成战斗规则。
// node scripts/monster-trait-inventory.mjs [--coverage] [--volumes] [--sample | --json]
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const data = name => JSON.parse(readFileSync(root + 'public/data/' + name + '.json', 'utf8'))
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const { outputFiles } = buildSync({
  stdin: { resolveDir: root, contents: [
    'export {parseMonsterLibrary} from "./src/monsterParse.ts"',
    'export {readAura, auraRules} from "./src/battle/auraSpec.ts"',
    'export {auraRadius} from "./src/engine.ts"',
    'export {powerEntry} from "./src/battle/powerEntry.ts"',
    'export {pureReference} from "./scripts/monster-reference.ts"',
  ].join('\n') },
  bundle:true, write:false, format:'cjs', platform:'node',
})
const mod = {exports:{}}
Function('module','exports',outputFiles[0].text)(mod,mod.exports)
const {parseMonsterLibrary, readAura, auraRules, auraRadius, powerEntry, pureReference} = mod.exports

const books = new Map([['MM','MM1'], ['MM2','MM2'], ['MM3','MM3']])
const classes = data('creature-class')
const source = data('creature').filter(c => books.has(c.source))
// 分册仅作历史范围对照。即使不在本机也能复跑 source 主表。
const compare = process.argv.includes('--volumes')
function volumeIds(code) {
  const dir = root + '../怪物数据/mm1~3怪物/' + code + '/'
  const ids = new Set()
  for (const file of readdirSync(dir).filter(f => f.endsWith('.json'))) {
    for (const item of JSON.parse(readFileSync(dir + file, 'utf8'))) {
      assert.equal(item.source,code)
      ids.add(item.title)
    }
  }
  return ids
}

const rows = []
const coverage = process.argv.includes('--coverage')
const entries = []
const stats = []
const allMoves = []
for (const [code,book] of books) {
  const selected = source.filter(c => c.source === code)
  const ids = compare ? volumeIds(code) : undefined
  const cards = parseMonsterLibrary(selected, classes)
  assert.equal(new Set(selected.map(c => c.id)).size, selected.length)
  const byId = new Map(cards.map(c => [c.id,c]))
  assert.equal(byId.size,selected.length,book + ' 有卡片未读入')
  if (ids) assert.ok([...ids].every(id=>byId.has(id)),book + ' 分册有 ID 未对齐')
  stats.push({book,cards:cards.length,volumeCards:ids?.size})
  for (const c of selected) {
    const card = byId.get(c.id)
    assert.ok(card && card.name === c.name, c.id)
    for (const a of card.attacks) {
      if (a.selfMove) {
        assert.equal(powerEntry(a,card.attacks).kind,'selfMove')
        allMoves.push({book,kind:a.selfMove.kind})
      }
      const attack = a.attack != null || !!a.attackVar
      const spec = !!a.effectSpecs?.some(s => s.kind !== 'manual')
      const legacy = !attack && !!a.effectText && !spec
      if (!legacy && !coverage) continue
      const id = [book,c.id,a.monsterSource.start]
      const header = c.sourceText.slice(id[2]).split('</div>',1)[0].replace(/<[^>]*>|\{\{[^}]*\}\}|\s/g,'')
      const raw = a.effectText ?? ''
      const row = {id,header,book,owner:card.name,matched:ids?.has(c.id),a,card,attack,spec,
        raw,text:raw.replace(/\s/g,'').normalize('NFKC')}
      if (coverage) {
        if (attack) assert.equal(powerEntry(a,card.attacks).kind,'attack')
        entries.push(row)
      }
      if (!legacy) continue
      // 与 auraRunner 使用同一识别函数，检查 auto 确实具备运行入口。
      const reading = readAura(a,card.name)
      assert.notEqual(reading.mode,'phase')
      if (reading.mode === 'auto') assert.ok(a.kind === 'aura' && auraRadius(a.range) !== null)
      row.reading = reading
      rows.push(row)
    }
  }
}
assert.equal(new Set(rows.map(r => JSON.stringify(r.id))).size,rows.length)
const auto = rows.filter(r => r.reading.mode === 'auto')
const rest = rows.filter(r => r.reading.mode !== 'auto')
function counts(list, key) {
  return Object.fromEntries(Object.entries(Object.groupBy(list,key)).map(([k,v])=>[k,v.length]))
}

// 只做互斥归因。数值堆收窄到短句、固定加减，保留用途和位置限制。
const area = /灵气|光环|区域(?:内|中|持续|赋予|的格子)|(?:维持|创建|创造|产生).{0,10}区域|区域.{0,6}(?:保留|持续)/
const life = /再生|临时生命|回复力|复原力|治疗|医疗效果|回气|(?:恢复|回复|重获|获得|回复至|回复到)[^,。;]{0,9}(?:生命|HP)|(?:生命值|HP).{0,6}(?:恢复|回复|回到)/
const resist = /抗力|抗性|易伤|免疫|虚体|抵抗力|弱点|脆弱性/
const move = /移动|速度|飞行|飞过|飞至|飞出|掘穴|攀爬|游泳|快步|移步|瞬移|传送|传输|地形|穿过|穿越|通行|换位|交换位置|滑移|滑动|推离|推开|推动|推回|击退|拉近|拉动|拉扯|拖动|拉向|拉到|拖到|位移|冲锋|拖近|拖拽|牵引|掘地|跳跃|跳过.{0,4}格|腾跃|奔跑|疾跑|行走|占据.{0,5}格|离开.{0,6}格/
const state = /标记|隐蔽|掩蔽|隐身|隐形|隐匿|不可见|战斗优势|迟缓|减速|缓慢|震慑|晕眩|眩晕|目盲|耳聋|束缚|受缚|定身|石化|虚弱|倒地|击倒|俯卧|昏迷|失去意识|擒拿|擒抱|抓住|抓握|支配|恍惚|压制|无法行动|持续.{0,6}伤害|豁免终止|结束.{0,9}效果|解除.{0,6}效果|恐慌|濒死|脱离|夹击/
const formula = /\d+d\d+|每(?:多|长出).{0,10}(?:加|多)|等值于|等同|等于|相等|一半|半数|减半|重伤值|调整值|翻倍|加倍|[两二三\d]倍|每(?:有|多|少|个|位|名|只|失去|相差|受到\d|[一二三\d]+(?:个|位|名|只|点|格))[^。]{0,24}(?:加值|减值|额外|增加|减少|多造成)|等级[+-]\d/i
const restriction = /重伤|骑手|针对|时|夹击|攻击.*与|对|邻/
const gate = /触发|或是进行|或(?:使用|一个既定的|进行|做出)|至少|如果|若|每当|当.{1,45}时|时[,。]|时$|期间|重伤|只要|只有|仅限|可以|可选择|可用|可将|可使|可在|能够|选择|决定|除非|命中|失手|重击|每轮|每回合|每场|每次|首次|第一次|一旦|回合(?:开始|结束)|限[一二\d]次|借机|回合内|降至|降到|触及威胁|要求|前提|在.+情况下|遭遇一次|充能/
const others = /盟友|敌人|敌方|目标|生物|骑手|坐骑|对抗|衍生出|召唤|复制|协同|同伴|对手|友方|攻击者|攻击方|其他人|施法者|主人|仆从|伙伴|相邻|邻接|友军/
const ref = /(?:进行|使用|发动|做出|做|施展).{0,14}攻击|基本攻击|攻击两次/
const field = /AC|防御|防守|反射|强韧|意志|攻击骰|攻击检定|伤害骰|速度|豁免/
const fixed = /[+-]?\d+点?(?:威能|种族|无名)?(?:加值|减值)/
function group({a,text:t,header}) {
  if (a.kind === 'aura' || area.test(t+header)) return '范围持续'
  if (a.kind === 'trait' && !a.trigger && field.test(t) && fixed.test(t) &&
      !/[,;。].|并|且|同时|额外|进行|造成|可以|选择|触发|每|攻击两次|移动|冲锋|格内/.test(t) &&
      ![life,resist,formula].some(re=>re.test(t))) return '固定修正'
  if (life.test(t) || /^再生(?:✦|$)/.test(header)) return '生命恢复'
  if (resist.test(t)) return '抗力免疫'
  if (move.test(t)) return '移动地形'
  if (state.test(t)) return '状态关系'
  if (formula.test(t)) return '公式骰式'
  if (a.trigger || a.triggerAction || a.roundLimit || gate.test(t+header)) return '条件触发'
  if (a.multiRefs || ref.test(t)) return '攻击调用'
  if (others.test(t)) return '他人目标'
  return '其他裁决'
}
for (const r of rest) {
  r.group = group(r)
  r.rank = hash(r.id)
}
const grouped = Object.groupBy(rest,r=>r.group)
const sample = list => list.toSorted((a,b)=>a.rank.localeCompare(b.rank)).slice(0,10)

// 仅筛出能核对全句的保守子集，不能从 coverage 或生成段数推断子攻击附效。
const refs = rest.filter(r=>r.a.multiRefs && powerEntry(r.a,r.card.attacks).kind==='reference')
// 保留上一批 simple（次数前置）和 remaining。另列核对前后两种语序后的净余项。
const pure = new Map()
for (const r of refs) {
  const check = pureReference(r.a,r.card.attacks,r.header)
  if (check) pure.set(r,check)
}
// 保留历史分母。实际接入按正式解析结果及动作入口统计，不从短句推测。
const prefix = auto.filter(r=>/^效果[:：]/.test(r.raw))
const steps = rest.filter(r=>r.a.selfMove)
for (const r of steps) assert.equal(r.group,'移动地形')
const regen = rest.filter(r=>r.a.passiveRegen)
for (const r of regen) assert.equal(r.card.regeneration,r.a.passiveRegen)
function movementReason(r) {
  if (r.a.selfMove) return r.a.selfMove.kind
  if (!/快步|瞬移|传送/.test(r.text)) return '其他移动地形'
  if (!/(快步|瞬移|传送)\d+格/.test(r.text)) return '非直接数字格数'
  if (r.text.startsWith('该'+r.owner) && /^(快步|瞬移|传送)\d+格。?$/.test(r.text.slice(r.owner.length+1)))
    return '使用条件'
  return '非具名自身单句'
}
const order = ['范围持续','固定修正','生命恢复','抗力免疫','移动地形','状态关系','公式骰式','条件触发','攻击调用','他人目标','其他裁决']
assert.equal(order.reduce((sum,k)=>sum+(grouped[k]?.length ?? 0),0),rest.length)
const audit = order.flatMap(k=>sample(grouped[k] ?? []))
assert.equal(audit.length,10*order.length,'分堆变化，需重新抽查')
const totals = list => ({
  total:list.length, auto:list.filter(r=>r.reading.mode==='auto').length,
  remaining:list.filter(r=>r.group).length,
})
function report(list) {
  const pending = list.filter(r=>r.group)
  return {
    ...totals(list),
    books:stats.map(({book})=>({book,...totals(list.filter(r=>r.book===book))})),
    groups:counts(pending,r=>r.group),
    autoEffects:counts(list.filter(r=>!r.group),r=>auraRules(r.reading).map(s=>s.effect.kind).join('+')),
    manualAura:pending.filter(r=>r.a.kind==='aura').length,
    missingRadius:pending.filter(r=>r.a.kind==='aura' && auraRadius(r.a.range)===null).length,
    fixedWithoutLimits:pending.filter(r=>r.group==='固定修正' && !restriction.test(r.header+r.text)).length,
    trigger:counts(pending.filter(r=>r.a.trigger || r.a.triggerAction || /触发:/.test(r.text)),r=>r.group),
    multiRefs:pending.filter(r=>r.a.multiRefs).length,
    reference:pending.filter(r=>refs.includes(r)).length,
    simple:pending.filter(r=>pure.get(r)?.countFirst).length,
    pureReferences:pending.filter(r=>pure.has(r)).length,
    remainingAfterReferences:pending.filter(r=>!pure.has(r)).length,
    remainingAfterFixed:pending.filter(r=>!pure.has(r) && !r.a.selfMove && !r.a.passiveRegen).length,
    auraWithPrefix:list.filter(r=>r.a.kind==='aura' && /^效果[:：]/.test(r.raw)).length,
    prefix:list.filter(r=>prefix.includes(r)).length,
    regenerationTitles:list.filter(r=>r.a.kind==='trait' && r.header==='再生').length,
    movement:counts(pending.filter(r=>r.group==='移动地形'),movementReason),
    steps:pending.filter(r=>steps.includes(r)).length,
    regen:pending.filter(r=>regen.includes(r)).length,
  }
}
const summary = {
  allSelfMoves:counts(allMoves,r=>r.book+' '+r.kind),
  fingerprint:hash(rows.map(r=>[r.id,r.header,r.raw])), cards:stats, source:report(rows),
  volumes:compare ? report(rows.filter(r=>r.matched)) : undefined,
}
function detail(r) {
  const check = pure.get(r)
  const p = check?.child
  const child = p && {name:p.name,count:r.a.multiRefs[0].count,raw:p.effectText}
  return {
    id:r.id, matched:r.matched, owner:r.owner, header:r.header, raw:r.raw, group:r.group,
    sample:audit.includes(r), auto:r.group ? undefined : auraRules(r.reading),
    reference:refs.includes(r), simple:check?.countFirst ? child : undefined, pureReference:child,
    prefix:prefix.includes(r), regen:regen.includes(r), step:steps.includes(r), kind:r.a.kind,
  }
}
if (coverage) {
  const {reportCoverage} = await import('./monster-coverage.mjs')
  reportCoverage({entries,summary,pure,hash,counts,sample,area,life,resist,move,state,formula,powerEntry})
} else if (process.argv.includes('--json')) console.log(JSON.stringify({summary,rows:rows.map(detail)}))
else {
  console.log(JSON.stringify(summary,null,2))
  if (process.argv.includes('--sample')) {
    for (const r of audit) console.log(r.group,...r.id,r.header,r.raw)
  }
}
