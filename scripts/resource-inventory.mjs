// 从主仓库运行 node scripts/resource-inventory.mjs
// 可选 --snapshot=本地新文件.json --against=本地旧文件.json。只写新文件，不更新旧审计表。
// --verify-ui 联跑成功对照与缺口复现，需要 Edge 和 .workbuddy 中的 Playwright。
// 清点原文与正式入口转换结果。一个字段通过或得到非空选项，均不证明整项理解。
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { buildSync } from 'esbuild'
import { mm1Source } from './mm1-source.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const data = file => JSON.parse(readFileSync(root + 'public/data/' + file + '.json', 'utf8'))
const hash = obj => createHash('sha256').update(JSON.stringify(obj)).digest('hex')
const sort = (a,b) => a < b ? -1 : a > b ? 1 : 0
const clean = text => (text ?? '').replace(/<[^>]*>|&nbsp;|&#160;|\s/g, '').normalize('NFKC')
const raw = data('creature')
const books = { MM1: mm1Source(raw, data('monsters')).cards }
const excluded = []
// source 与本地分册标题、展开后的正文三者均须相符。旧库重名和未匹配项不进入解析器。
for (const book of ['MM2','MM3']) {
  const folder = root + '../怪物数据/mm1~3怪物/' + book + '/'
  const originals = new Map()
  for (const file of readdirSync(folder).filter(x => x.endsWith('.json'))) {
    for (const t of JSON.parse(readFileSync(folder + file, 'utf8'))) {
      assert.equal(t.source, book)
      const body = t.text.replace(/\{\{!!([^}]+)\}\}/g, (_,k) => t[k] ?? '').replace(/''HP''/g,"''生命值''")
      assert.ok(!originals.has(t.title), '分册重名待核实 ' + t.title)
      originals.set(t.title, body)
    }
  }
  const selected = raw.filter(x => x.source === book)
  books[book] = selected.filter(x => originals.has(x.id) && originals.get(x.id) === x.sourceText)
  for (const x of selected) if (!books[book].includes(x)) excluded.push([book,x.id])
  assert.ok(books[book].length && new Set(books[book].map(x => x.id)).size === originals.size, book + ' 分册有卡未对齐')
}
console.log('核源通过', Object.entries(books).map(([b,a]) => [b,a.length]), '分册外另列', excluded.length)

const {outputFiles} = buildSync({ stdin: { resolveDir: root, contents: [
  'export {parseMonsterLibrary} from "./src/monsterParse.ts"',
  'export {encounterPower,itemPowers} from "./src/battle/pcPower.ts"',
  'export {parseDamageResponse} from "./src/compile/damageResponse.ts"',
].join('\n') }, bundle:true, write:false, format:'cjs', platform:'node' })
const mod = {exports:{}}
Function('module','exports',outputFiles[0].text)(mod,mod.exports)
const {parseMonsterLibrary,encounterPower,itemPowers,parseDamageResponse} = mod.exports

const rows = [], seen = new Set(), cards = [], extra = []
function add(kind, book, owner, part, text, meta = {}) {
  const id = JSON.stringify([kind,book,owner,part])
  assert.ok(!seen.has(id), id)
  seen.add(id)
  const row = {id, fingerprint: hash(text), status:'未核', execution:'未核', gaps:[], ...meta}
  rows.push(row)
  return row
}
function gap(row, name) {
  if (!row.gaps.includes(name)) row.gaps.push(name)
}
function counts(items) {
  const groups = new Map()
  for (const s of items) groups.set(s,(groups.get(s) ?? 0) + 1)
  return Object.fromEntries([...groups].sort(([a,x],[b,y]) => y-x || sort(a,b)))
}

// 按原文块头建立清单。残行和同名多解分开列出，不将位置错位当整项遗漏。
const classes = data('creature-class')
for (const [book, source] of Object.entries(books)) {
  const parsed = new Map(parseMonsterLibrary(source,classes).map(c => [c.id,c]))
  for (const c of source) {
    const card = parsed.get(c.id)
    const options = [...(card?.attacks ?? [])]
    const headers = [...c.sourceText.matchAll(/<div\b[^>]*\bbg-(category|power)\b[^>]*>([\s\S]*?)<\/div>/gi)]
    let section = '', parts = 0
    for (const [i,h] of headers.entries()) {
      if (h[1] === 'category') { section = clean(h[2]); continue }
      // 技能、属性值在原卡也使用 bg-power 背景。按内层结构识别，不能按样式当威能。
      if (/<div\b[^>]*\bability\b/i.test(h[2])) continue
      const title = clean(h[2].replace(/\{\{[^}]*\}\}/g,''))
      const name = title.split('✦')[0]
      const body = c.sourceText.slice(h.index+h[0].length, headers[i+1]?.index)
      const desc = clean(body.match(/<div\b[^>]*\bdescription\b[^>]*>([\s\S]*?)<\/div>/i)?.[1])
      const kind = section === '特性' || title.includes('灵气') ? '怪物特性及灵气' : '怪物动作'
      const row = add(kind,book,c.id,++parts,[section,h[2],body],{title,section,offset:h.index})
      // 紧凑格式会将括号内动作、频率和后置关键词拆出名称。仅允许同张卡内一对一匹配。
      const base = name.replace(/\((?:标准|次要|移动|触发|借机|自由|免费)(?:动作)?(?:;[^)]*)?\)(?:[·•].*)?$/,'')
      let index = options.findIndex(a => clean(a.name) === name)
      if(index<0 && base!==name) index=options.findIndex(a=>clean(a.name)===base)
      if (index < 0) {
        row.status = '待对齐'
        gap(row,!card ? '怪物整卡未读入' : !desc || !name || /[。；，]/.test(name) ? '怪物疑似残行或合并' : '怪物标题未对齐')
        continue
      }
      const [a] = options.splice(index,1)
      row.mapped = a.key
      if(base!==name) row.compact={name:a.name,kind:a.kind,attack:a.attack,freq:a.freq,expr:a.damageExpr}
      if (!desc) gap(row,'怪物空正文待查续行')
      if (/攻击[:(]/.test(desc) && /[+＋]\d+vs\.?(AC|意志|反射|强韧)/i.test(desc) && a.attack == null && !a.attackVar)
        gap(row,'怪物含固定检定未见攻值')
      if (desc && a.attack == null && !a.attackVar && !a.effectSpecs?.some(s => s.kind !== 'manual'))
        gap(row,'怪物无攻值且未见结构化附效')
    }
    cards.push({book,id:c.id, fingerprint:hash(c.sourceText), parts, mapped:card?.attacks.length ?? null})
    if (!parts || !card?.attacks.length || options.length)
      extra.push({book,id:c.id,parts,mapped:card?.attacks.length ?? null,unmatched:options.map(o=>o.name)})
  }
}

// 清单包含正式卡片类别中的全部条目。人物书页、物品小节、专长与威能保持不同计量单位。
const categories = readdirSync(root+'public/data/categories').filter(n=>n.endsWith('.json') && n!=='creature.json')
const players = Object.fromEntries(categories.sort().map(n => [n.slice(0,-5),data('categories/'+n.slice(0,-5))]))
const catalogue = {}
for (const [type,list] of Object.entries(players)) {
  catalogue[type] = {total:list.length, distinct:new Set(list.map(x=>x.id)).size}
  assert.ok(list.every(p=>p.id) && catalogue[type].distinct===list.length, type+' 资源 ID 缺失或重复')
}
const library = new Map(players.power.map(p=>[p.id,p]))
const profile = { characterLevel:20, halfLevel:10, mods:{str:1,con:2,int:3,cha:4,wis:5,dex:6},
  attacks:[], damages:[{ability:'str',dice:'1d8',total:1}], enhanceOf:()=>0 }
const effects = [
  ['临时生命',/临时生命/], ['传送',/传送|瞬移/], ['快步',/快步/], ['豁免',/豁免检定/],
  ['治疗与回复力',/回复力|回气|恢复.{0,20}生命/], ['数值修正',/加值|减值/],
  ['抗力',/抗力/], ['强迫移动',/推动|推离|拉动|拉近|滑移|滑动/], ['状态或隐蔽',/隐蔽|隐形|倒地|定身|迟缓|目盲/]
]
const groups = []
for (const p of players.power) {
  const html = p.details ?? p.fields?.details ?? ''
  const fields = [...html.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/gi)]
    .map(m => [clean(m[1]).replace(/:/g,''),clean(m[2])])
  const labels = fields.map(([key])=>key)
  const row = add('玩家威能',p.source,p.id,'details',[html,p.fields?.details,p.range,p.actionType,p.usageZh,p.keywords,p.level],{labels})
  const a = encounterPower(p,profile,[])
  const hasEffect = !!a.powerEffects || a.effectSpecs?.some(s=>s.kind!=='manual')
  if (a.powerEffects) {
    row.program=a.powerEffects
    row.status='已生成操作，待独立核验'
  }
  const hasRoll = labels.some(k=>/攻击$/.test(k))
  const body = fields.filter(([k])=>k==='效果').map(([,v])=>v).join('。')
  if (!html || !fields.length) gap(row,'玩家威能无有效表格')
  if (p.fields?.details && p.details!==p.fields.details) gap(row,'玩家威能原文字段冲突')
  if (hasRoll && a.attack==null) gap(row,'玩家有攻击栏但默认映射无检定（含待选择）')
  if (labels.some(k=>/^(次攻击|第三攻击)/.test(k)) && !a.primary?.onHit) gap(row,'玩家后续攻击待核')
  if (/失手|未命中/.test(labels.join()) && !a.halfDamageOnMiss && !a.effectSpecs?.some(s=>s.when==='miss'&&s.kind!=='manual'))
    gap(row,'玩家失手栏未见半伤或结构化附效')
  // 仅将单一、无攻击分支的效果表纳入同一路径。多档、主次攻击、装备与角色选择另核。
  const plain = /^(目标,)?效果$/.test(labels.join()) && body && (html.match(/<table\b/gi)??[]).length===1
    && !/强化|攻击招数/.test(html + p.actionType)
  if (plain && a.attack==null && !a.primary && !hasEffect && !a.damageExpr) {
    gap(row,'玩家单一效果表未生成结构化附效')
    const tags = effects.filter(([,re])=>re.test(body)).map(([k])=>k)
    row.tags = tags
    row.self = p.range==='自身' && labels.length===1
    groups.push(row)
  } else if (body && !hasRoll && !hasEffect && a.attack==null) {
    gap(row,labels.includes('触发') ? '玩家含触发的无攻击效果表待核' :
      labels.some(k=>k.includes('维持')) ? '玩家含维持的无攻击效果表待核' :
      '玩家其他多栏效果表待核')
  }
  // 独立原文预期仅覆盖确定的完整句。避免把对结构字段的猜测转成整项理解率。
  if (row.self && /^(?:你获得(?:等同于你重伤值|5\+你体质调整值)的临时生命值。|你传送\d+格。|你传送最多\d+格,然后在所有防御上获得\+\d+威能加值直到你下一回合结束)$/.test(body)) {
    row.status='错漏'
    row.evidence=body
  }
  if (p.id==='冷冻射线 Ray of Frost' && p.source==='PH') {
    const high = encounterPower(p,{...profile,characterLevel:21},[])
    const match = (opt,expr)=>opt.kind==='standard' && opt.freq==='随意' && opt.range==='远程10'
      && opt.target==='一个生物' && opt.attack===13 && opt.defense==='fort'
      && opt.damageExpr===expr && opt.damageType==='cold'
      && opt.effectSpecs?.some(s=>s.when==='hit' && s.condition==='slowed' && s.untilSourceEnd)
    if (labels.join()==='目标,攻击,命中' && fields[0][1]==='一个生物' && fields[1][1]==='智力vs.强韧'
        && fields[2][1]==='1d6+智力调整值的寒冰伤害,且目标迟缓直到你下一回合结束21级:2d6+智力调整值的寒冰伤害。'
        && match(a,'1d6+3') && match(high,'2d6+3')) {
      row.status='主条款核对通过'
      row.evidence='目标、动作、频率、射程、攻防、两档伤害、迟缓与来源期限。正式复验见 level-hit.mjs'
    } else gap(row,'冷冻射线对照不符')
  }
}
for (const p of players.feat) {
  const benefit = p.fields?.benefit ?? ''
  const row = add('专长',p.source,p.id,'benefit',[p.benefit,benefit,p.prerequisite])
  if (!benefit || (p.benefit!=null && p.benefit!==benefit)) gap(row,'专长增益缺失或冲突')
  else if (/受到.{0,12}伤害时/.test(benefit) && !parseDamageResponse(p.id,benefit))
    gap(row,'专长含受伤字样但不适用当前受伤响应句式')
}
for (const p of players.equipment) {
  const html = p.details ?? p.fields?.details ?? ''
  const blocks = [...html.matchAll(/<div\b[^>]*\bbg-item\b[^>]*>([\s\S]*?)<\/div>/gi)]
  const actions = itemPowers(p,library)
  for (const [i,m] of blocks.entries()) {
    const title = clean(m[1]), text = html.slice(m.index+m[0].length,blocks[i+1]?.index)
    const power = title.startsWith('威能')
    const row = add(power?'装备威能块':'装备其他块',p.source,p.id,i+1,[title,text],{title,offset:m.index})
    if (power) {
      const ref = text.match(/\[\[([^\]]+)\]\]/)?.[1]
      if (ref && library.has(ref)) row.linked = ref
      const order = (html.slice(0,m.index).match(/<div[^>]*>\s*威能[^<]*<\/div>/gi)??[]).length
      if (!actions.some(a=>a.id==='item:'+p.id+':'+order)) gap(row,'装备威能块未生成入口')
    }
  }
  if (!blocks.length) add('装备未分块',p.source,p.id,'details',html)
}
for (const [category,list] of Object.entries(players)) {
  if (['power','feat','equipment'].includes(category)) continue
  for (const p of list) {
    const text = p.sourceText ?? ''
    const heads = category==='race' ? /^[ \t　]*''([^'：\n]+)：''/gm : /^!!+\s*([^\n]+)/gm
    const labels = [...text.matchAll(heads)].map(m=>m[1].trim())
    add('待拆页/'+category,p.source,p.id,'sourceText',[text,p.fields],{headings:labels.length})
  }
}
rows.sort((a,b)=>sort(a.id,b.id))
const population = hash(rows.map(r=>[r.id,r.fingerprint]).concat(cards.map(c=>[c.book,c.id,c.fingerprint])))
if (process.argv.includes('--verify-ui')) {
  const run = (...args) => execFileSync(process.execPath,args,{cwd:root,encoding:'utf8'})
  const verified = run('scripts/level-hit.mjs','--pw=../.workbuddy/tools/ui-test/node_modules/playwright-core')
  const reproduced = run('scripts/resource-witness.mjs')
  const evidence = JSON.parse(reproduced.trim().split(/\r?\n/).at(-1))
  assert.ok(evidence.length >= 3)
  for (const row of rows) {
    const [kind,book,id] = JSON.parse(row.id)
    if (kind!=='玩家威能') continue
    const success = evidence.find(t=>t.source===book && t.id===id)
    if (success) {
      assert.ok(row.program)
      row.execution = '效果、动作、次数、取消与撤回通过'
      row.status = '主条款核对通过'
      row.observed = success
    }
    if (row.status==='主条款核对通过' && id==='冷冻射线 Ray of Frost') {
      for (const level of [20,21]) for (const result of ['命中','失手'])
        assert.ok(verified.includes('冷冻射线 '+level+' '+result))
      row.execution = '20/21级命中、失手、期限与撤回通过'
    }
  }
  assert.equal(rows.filter(r=>r.observed).length,evidence.length)
  console.log('正式界面效果验证通过',evidence.map(e=>e.id))
}
const summary = {
  categories:counts(rows.map(r=>JSON.parse(r.id)[0])), status:counts(rows.map(r=>r.status)),
  execution:counts(rows.map(r=>r.execution)),
  missing:counts(rows.flatMap(r=>r.gaps)), simple:groups.length, self:groups.filter(r=>r.self).length,
  tags:counts(groups.flatMap(r=>r.tags)), selfTags:counts(groups.filter(r=>r.self).flatMap(r=>r.tags)),
  equipmentLinks:rows.filter(r=>r.linked).length,
}
const version = execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
const snapshot = {schema:1, version, population, catalogue, summary, excluded, cards, extra, rows}
console.log('正式入口源码',version,'清单',population)
console.log('不同单位不可相加。缺口按条目去重，跨组可重叠。效果标签仅供分流，不能代表完整语义。',summary)
console.log('整卡漏拆或有孤立映射',extra.length,'其中无块头或无映射',extra.filter(c=>!c.parts||!c.mapped))
if (process.argv.includes('--inspect')) {
  console.log('操作清单',rows.filter(r=>r.program).map(r=>JSON.parse(r.id)[2]))
  console.log('未对齐的映射',extra.flatMap(c=>c.unmatched))
  console.log('对齐疑点',rows.filter(r=>r.gaps.includes('怪物标题未对齐')).slice(0,10).map(r=>[r.id,r.title]))
  console.log('缺口对照',rows.filter(r=>r.status==='错漏').map(r=>[r.id,r.evidence]))
  console.log('标题、角色页及威能只能分别统计',catalogue)
}
const option = key => process.argv.find(s=>s.startsWith('--'+key+'='))?.split('=').slice(1).join('=')
if (option('against')) {
  const old = JSON.parse(readFileSync(option('against'),'utf8'))
  assert.equal(old.schema,snapshot.schema)
  assert.equal(old.population,population,'清单变化，请按同一资料快照重跑')
  const changes = []
  for (const [i,r] of rows.entries()) {
    const was = old.rows[i]
    assert.equal(was.id,r.id)
    if ((r.status!==was.status && !(was.observed && r.program && r.execution==='未核' && was.status==='主条款核对通过')) || r.gaps.join()!==was.gaps.join() ||
        (r.execution!=='未核' && was.execution!=='未核' && r.execution!==was.execution))
      changes.push([r.id,was.status,was.gaps,was.execution,r.status,r.gaps,r.execution])
  }
  console.log('待复核变化',changes.length,changes.slice(0,6))
}
if (option('snapshot')) writeFileSync(option('snapshot'),JSON.stringify(snapshot)+'\n',{flag:'wx'})
