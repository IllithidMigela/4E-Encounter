// 由 monster-trait-inventory.mjs --coverage 调用。只分析导入结果，缺口标签不参与战斗。
// 先用正式信号取并集。移动和再生优先于附效，避免同一条被重复入账。
import assert from 'node:assert/strict'

function route(r, pure) {
  if (r.attack) return '攻击'
  if (r.reading?.mode === 'auto') return '灵气'
  if (pure.has(r)) return '纯引用'
  if (r.a.selfMove) return '自身移动'
  if (r.a.passiveRegen) return '固定再生'
  if (r.a.turnResponse) return '回合特性'
  if (r.spec) return '附效'
  return '待核'
}

// 按具体机制优先取主类，同时保留共现。仅表示依赖线索，不解析主语、分支或时序。
function labels({a,header,text:t}, {area,life,resist,move,state,formula}) {
  const s = header.normalize('NFKC') + '。' + t
  const tags = []
  if (a.kind === 'aura' || area.test(s)) tags.push('持久范围')
  const invocation = /(?:进行|(?<!不能|无法)使用|发动|做出|施展)[^,。;]{0,14}攻击(?!骰|威能)|基本攻击|攻击两次|(?:双重|多重|三重)攻击/
  if (invocation.test(s) || a.multiRefs?.some(p=>!/检定|豁免|先攻|动作/.test(p.name))) tags.push('攻击调用与附效继承')
  if (move.test(t)) tags.push('移动与地形')
  if (life.test(t) || /^再生/.test(header)) tags.push('生命与回复')
  const response = /(?:受到|承受|遭受)[^。;,]{0,12}伤害(?:时|后|前|则)|(?:触发:|每当|如果|若)[^。;,]{0,30}受[^。;,]{0,10}伤害|(?:只受|所受|减免|吸收|转移|分摊|忽略|减少|无视)[^。;,]{0,12}伤害|伤害[^。;,]{0,8}(?:转移|减少|降低|减半)/
  if (resist.test(t) || response.test(t)) tags.push('伤害响应')
  if (state.test(t) || /躲藏|隐藏|豁免检定/.test(t)) tags.push('状态与战斗优势')
  if (formula.test(t) || /加值|减值|额外.{0,4}伤害|伤害.{0,4}额外|[+-]\d+|(?:增加|降低|提高|减少)\d+/.test(t)) tags.push('数值修正与公式')
  if (a.trigger || a.triggerAction || /触发|每当|当[^。;]{1,40}时|每次|首次|第一次|一旦|(?:开始|结束)(?:其)?回合|回合(?:开始|结束)时|战斗开始|降至|降到|借机动作|(?:命中|失手|重击|死亡|重伤|伤害|攻击)时/.test(s)) tags.push('事件与触发')
  const relation = /盟友|敌人|敌方|目标|(?<!类人|中型|小型|大型|巨型)生物|骑手|坐骑|同伴|对手|友方|攻击者|攻击方|其他人|施法者|主人|仆从|伙伴|相邻|邻接|友军|格内|夹击|邻近|相接/
  if (relation.test(s)) tags.push('目标关系与计数')
  if (a.roundLimit || /每轮|每回合|一轮一次|先攻|(?:额外|标准|次要|借机|直觉|自由|移动)动作/.test(s) || /充能/.test(t)) tags.push('动作与资源')
  if (/若|如果|只要|只有|除非|重伤|要求|前提|必须|仅限|选择|不能|无法|否则|或者|或是?(?:使用|进行|发动|选择|做出)|期间|情况下|至少|至多|只能|仅在|处于|可选|可将|可使|可在|决定/.test(s)) tags.push('条件与选择')
  return tags.length ? tags : ['其他待裁决']
}

const total = rows => [rows.length,rows.filter(r=>r.route !== '待核').length]
function table(rows, key) {
  return Object.fromEntries(Object.entries(Object.groupBy(rows,key)).map(([k,list]) =>
    [k,total(list)]))
}

export function reportCoverage(context) {
  const {entries,summary,pure,hash,counts,sample} = context
  assert.equal(new Set(entries.map(r=>JSON.stringify(r.id))).size,entries.length)
  for (const r of entries) {
    r.route = route(r,pure)
    if (r.route !== '待核') continue
    r.tags = r.raw ? labels(r,context) : ['空正文']
    r.rank = hash(r.id)
  }
  const pending = entries.filter(r=>r.tags)
  const byKind = rows => table(rows,r=>r.attack ? '带攻值' : r.a.kind)
  const books = list => Object.fromEntries(summary.cards.map(({book})=>{
    const rows = list.filter(r=>r.book===book)
    return [book,{
      total:total(rows), kinds:table(rows,r=>r.a.kind), split:byKind(rows),
      routes:counts(rows,r=>r.route), spec:rows.filter(r=>!r.attack && r.spec).length,
      empty:rows.filter(r=>!r.raw).length,
    }]
  }))
  function scope(list, old) {
    const gaps = list.filter(r=>r.tags)
    // 保留旧清单的历史分母，新增入口从其中单列扣除。
    assert.equal(gaps.filter(r=>r.raw).length+list.filter(r=>r.route==='回合特性').length,old.remainingAfterFixed)
    return {
      total:total(list), books:books(list), kinds:table(list,r=>r.a.kind), split:byKind(list),
      routes:counts(list,r=>r.route), old:old.remainingAfterFixed,
      spec:list.filter(r=>!r.attack && r.spec).length,
      specEntries:counts(list.filter(r=>!r.attack && r.spec),r=>context.powerEntry(r.a,r.card.attacks).kind),
      attackCoverage:counts(list.filter(r=>r.attack),r=>r.a.coverage),
      attackVar:list.filter(r=>r.a.attackVar).length,
      movesWithSpec:list.filter(r=>r.a.selfMove && r.spec).length,
      dependencies:counts(gaps,r=>r.tags.length),
      multiRefs:gaps.filter(r=>r.a.multiRefs).length,
      explicitTriggers:gaps.filter(r=>r.a.trigger || r.a.triggerAction).length,
    }
  }
  const audit = []
  const sampled = new Set()
  // 小类优先，跨类不复用样本。每类内部沿用原清单的 ID 指纹顺序。
  const byLabel = new Map()
  for (const r of pending) for (const tag of r.tags) {
    if (!byLabel.has(tag)) byLabel.set(tag,[])
    byLabel.get(tag).push(r)
  }
  const groups = [...byLabel].sort((a,b)=>a[1].length-b[1].length).map(([label,hits])=>{
    const primary = hits.filter(r=>r.tags[0]===label)
    const sole = hits.filter(r=>r.tags.length===1)
    const selected = sample(hits.filter(r=>!sampled.has(r)))
    assert.equal(selected.length,label==='空正文' ? Math.min(10,hits.length) : 10,label)
    for (const r of selected) {
      sampled.add(r)
      r.sample = label
      audit.push([label,r])
    }
    const co = counts(hits.flatMap(r=>r.tags.filter(t=>t!==label)),x=>x)
    return {
      label,hits:hits.length,primary:primary.length,sole:sole.length,
      soleEntries:counts(sole,r=>context.powerEntry(r.a,r.card.attacks).kind),
      volumes:summary.volumes ? hits.filter(r=>r.matched).length : undefined,
      common:Object.entries(co).sort((a,b)=>b[1]-a[1]).slice(0,3),
    }
  }).sort((a,b)=>b.hits-a.hits)
  assert.equal(groups.reduce((n,g)=>n+g.primary,0),pending.length)
  const top = groups.slice(0,5).map(g=>g.label)
  const result = {
    topUnion:pending.filter(r=>r.tags.some(t=>top.includes(t))).length,
    topOnly:pending.filter(r=>r.tags.every(t=>top.includes(t))).length,
    cards:summary.cards, legacyFingerprint:summary.fingerprint,
    fingerprint:hash(entries.map(r=>[r.id,r.header,r.raw])),
    source:scope(entries,summary.source),
    volumes:summary.volumes ? scope(entries.filter(r=>r.matched),summary.volumes) : undefined,
    groups,samples:audit.length,sampleFingerprint:hash(audit.map(([label,r])=>[label,r.id])),
  }
  if (process.argv.includes('--json')) {
    const rows = entries.map(r=>({id:r.id,matched:r.matched,header:r.header,raw:r.raw,kind:r.a.kind,
      route:r.route,spec:r.spec,tags:r.tags,sample:r.sample}))
    console.log(JSON.stringify({summary:result,rows}))
  } else {
    console.log(JSON.stringify(result,null,process.argv.includes('--sample') ? 0 : 2))
    if (process.argv.includes('--sample'))
      for (const [label,r] of audit) console.log(label,...r.id,r.header,r.raw)
  }
}
