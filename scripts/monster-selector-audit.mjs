// 根目录运行 node scripts/monster-selector-audit.mjs [--json]
// 只读。序号是本次矩阵的零基行号，只用于定位审读记录，不是规则识别器。
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync, existsSync} from 'node:fs'
import {buildSync} from 'esbuild'
import {survey} from './monster-cross-matrix.mjs'

const read = name => JSON.parse(readFileSync('public/data/'+name+'.json','utf8'))
const books = {MM:'MM1',MM2:'MM2',MM3:'MM3'}
const {entries,sizes,total,known,rows} = survey() // 内部先按 source 白名单过滤再解析
assert(entries.every(e=>Object.hasOwn(books,e.source) && (!e.ddiId || e.books?.includes(e.source))))
assert.equal(new Set(entries.map(e=>e.id)).size,entries.length)
const refs = existsSync('public/data/monsters.json') ? read('monsters').filter(e=>
  e.bookMatched===true && Object.values(books).includes(e.book)) : []
const mod={exports:{}}
const files=['monsterParse','battle/statRules','battle/auraSpec','battle/auraRunner',
  'battle/effectiveStats','battle/triggers','battle/combatantUndo']
const bundle=buildSync({stdin:{resolveDir:process.cwd(),contents:files.map(f=>
  'export * from "./src/'+f+'.ts"').join('\n')},platform:'node',write:false,bundle:true,format:'cjs'})
Function('module','exports',bundle.outputFiles[0].text)(mod,mod.exports)
const {parseMonsterLibrary,readStatRule,readAura,completeAuraRange,auraCheckView,effectiveStatsOf,
  settleOABatch,detectMoveOA,detectPowerOA,oaPowerOf,snapshotBefore,restoreCombatants}=mod.exports
const cards=parseMonsterLibrary(entries,read('creature-class'),refs)
const powers=rows.map(e=>{
  const c=cards[e.index]
  assert.equal(c.id,entries[e.index].id)
  const matches=c.attacks.filter(p=>p.effectText===e.body && p.attack==null && !p.attackVar)
  assert.equal(matches.length,1,'同卡正文不唯一，停止套用审读记录')
  return matches[0]
})
const fingerprint=createHash('sha256').update(JSON.stringify(rows.map((e,i)=>[
  e.source,entries[e.index].id,e.name,e.header,e.body,powers[i].key,powers[i].kind,powers[i].range,e.coverage
]))).digest('hex')
assert.equal(fingerprint,'8a51e2cd97e54826d4d202535078d131e8c323136269df9d6894fd5fd2ac62e0',
  '母集、顺序、卡名、原文或解析改变，须重新审读，不能复用旧行号')
const defenses=['ac','fort','ref','will']
const tally=items=>Object.fromEntries(Object.entries(Object.groupBy(items,x=>x)).map(([k,v])=>[k,v.length]))
const compact=s=>s.replace(/\s/g,'')
const signal=/加值|减值|罚值|攻击骰|伤害骰|攻击检定|防御|防守|强韧|反射|意志|AC|速度/i
const detail=rows.map((e,i)=>{
  const c=cards[e.index],p=powers[i],{start,end,ordinal}=p.monsterSource
  const current=readStatRule(e.body,e.name,p.range)
  assert(!current && !p.statRule && !p.effectSpecs?.some(x=>x.kind!=='manual'))
  return {i,book:books[e.source],id:c.id,ddiId:c.ddiId,name:e.name,ordinal,start,
    header:e.header,body:e.body,original:c.rawText.slice(start,end),
    parsed:{key:p.key,kind:p.kind,attack:p.attack,attackVar:!!p.attackVar,target:p.target,
      range:p.range,coverage:p.coverage,trigger:p.trigger,usageReview:p.usageReview,
      freq:p.freq,specs:p.effectSpecs??[],statRule:p.statRule??null,readStatRule:current??null,
      aura:p.kind==='aura'?readAura(p,c.name).mode:undefined,reach:p.opportunityReach},
    signal:signal.test(e.body+e.header),matrixCompound:e.compound}
})
const yes='可执行',dm='仅缺事实',no='不应接入',later='另需原语或核文',out='排除'
function mark(batch,status,reason,ids) {
  for(const i of ids){
    assert(!detail[i].status,'重复审读 '+i)
    Object.assign(detail[i],{batch,status,reason})
  }
}
const A='范围内盟敌',B='借机防御',C='持有者计数'
// 正例是逐条从原文转录的预期数据，仅喂给未改动的执行层。反例及待裁决从邻近句式另列。
function expected(i,batch,reason,rule) {
  const body=compact(detail[i].body)
  assert.deepEqual(body.match(/[+-]\d+/g)?.map(Number),[rule.value])
  assert(body.includes(rule.value>0?'加值':'减值'))
  if(batch===B) assert(body.includes('借机攻击') && body.includes('AC'))
  mark(batch,yes,reason,[i])
  detail[i].expected=rule
}
function field(i,relation,distance,stats,value,opponent) {
  const e=detail[i], aura=distance!=='adjacent'
  let reason=aura?'标题半径与单组数值':'邻接盟友受益，非灵气'
  if(distance===null){
    const reference=refs.filter(r=>r.book===e.book && r.id===e.id)
    const rule={target:{distance:null},aura:true}
    completeAuraRange(rule,powers[i].name,e.body,reference)
    const hits=reference.flatMap(r=>r.powers??[]).filter(p=>p.name===powers[i].name)
    const same=hits.flatMap(p=>{
      const text=compact(p.text), name=compact(p.name)
      const m=text.startsWith(name)&&/^(?:灵气|光环)([1-9]\d*)[：:；;](.+)$/.exec(text.slice(name.length))
      return m && m[2]===compact(e.body)?[{radius:+m[1],text:p.text}]:[]
    })
    e.radius={current:rule.target.distance,same,hits:hits.length}
    if(same.length!==1 || hits.length!==1){
      mark(A,dm,'同书同 ID 同名同正文的半径缺失或冲突',[i])
      return
    }
    distance=same[0].radius
    reason='分册缺标题，合订本唯一精确匹配，当前分隔符不认冒号'
  } else if(aura) assert.equal(powers[i].range,'灵气'+distance)
  expected(i,A,reason,{target:{relation,distance},stats,value,aura,opponent})
}
field(468,'ally','adjacent',['ac'],2)
field(868,'ally',2,defenses,2)
field(1001,'enemy',null,['will'],-2)
field(1035,'ally',null,['ac'],2)
for(const i of [1083,1084,1085]) field(i,'enemy',null,defenses,-2)
field(1100,'ally',null,['attack'],2)
field(1665,'ally',3,['attack'],2,{status:{condition:'bloodied'}})
if(existsSync('public/data/creature-en.json')){
  const en=read('creature-en')
  for(const [i,quote] of [[468,'Allies adjacent to the bearded devil gain a +2 bonus to AC.'],
    [868,'allies in the aura gain a +2 bonus to all defenses.']]){
    const e=detail[i],s=en[e.ddiId].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ')
    assert(s.includes(quote)&&s.includes('Published in Monster Manual,'))
    e.englishCheck=quote
  }
}
mark(A,no,'除缺活体判定，还存在 KEY-06 重叠罚值错误，不能仅补事实',[517,538,864,867,1441])
mark(A,no,'须保留威能加值并与其他威能取高，projectModifiers 目前写死 untyped',[889,908])
mark(A,no,'不能跳过恐惧免疫或把无符号减值直接当有符号值',[488,902])
mark(A,no,'需要等级比较、种类与阵营的合取或等级含义核准',[284,531])
mark(A,no,'多组数值、双方、特殊叠加、持有者门控或半径可变',[266,557,623,727,904,1122,1145,1879])
mark(A,no,'须按实际对手身份、关键词或战斗优势逐对判断',[94,1616,1617,1819,1842])
mark(A,no,'同时含易伤、豁免、行动许可、位移限制或改变其他灵气',[513,1000,1166,1169,1372,1374,1440,1461,1896])

for(const i of [11,13,196,669,1412,1479,1518,1589]){
  const value=[1479,1518,1589].includes(i)?4:2
  expected(i,B,'只在明确借机的上下文传入本次检定标签',{target:{relation:'self'},stats:['ac'],value,sourceType:'借机'})
}
mark(B,no,'种族加值暂无法保型，且部分限定移动引发',[600,662,665])
mark(B,no,'只限特定移动、施放或移动后时窗，不可常驻',[174,390,527,1109,1112,1127,1467,1474,1822])
mark(B,no,'借机者攻击或伤害、附带效果，不能映射成被借机者防御',[815,976,1036,1188,1480])

function near(i,relation,family,stats,value,distance='adjacent'){
  expected(i,C,distance===5?'标题完整限定，须在 trigger 和 usageReview 拦截前严格识别':'持有者为计数中心，满足一次即生效',
    {target:{relation:'self'},stats,value,count:{select:{relation,family,distance},min:1}})
}
near(3,'ally','矮人',['ac','ref'],4)
for(const i of [145,146]) near(i,'other','军团魔',['ac'],2)
near(987,'ally',undefined,['attack'],2)
near(1218,'ally',undefined,defenses,2)
for(const i of [1160,1162]) near(i,'ally','卓尔',['attack',...defenses],2,5)
mark(C,dm,'族属不全，班恩之手大地精只有地精标签且非名称前缀，现会静默判假',[675,679,682,967])
mark(C,no,'威能加值与无类型叠加不同，另有同名异译风险',[216,688,689])
mark(C,no,'主语异译、语序破碎或分档，不能从首个数值生成无条件加值',[661,713,820])
mark(C,no,'计数与近战限定必须同时满足',[546])
mark(C,no,'计数中心是目标或攻击区域，含阵营、近战、同名来源去重等额外限制',[344,346,576,700,888,891,919,1077,1584])

const hold=(reason,ids)=>mark(null,later,reason,ids)
const skip=(reason,ids)=>mark(null,out,reason,ids)
mark(null,dm,'水中战斗未传入，水域格不能替代战斗环境；呼吸保留人工，不能标整条 fully',
  [37,161,203,228,280,377,1462,1482,1501,1563,1567,1600,1634,1636,1637,1638,1661,1663,1666,1762])
hold('呼吸主语与卡名不符，且缺水生战斗事实',[509,511])
mark(null,dm,'需可靠的擒抱施加者实例；本卡攻击未自动写入该关系，不能据裸状态计数',[311,320,337,652,878])
mark(null,dm,'需明确的冲锋期间或邪眼来源事实',[259,597])
hold('对手相对阵营、状态或来源与多项不同数值须联合判定',[229,578,656,794,798,799,1380,1400])
hold('需状态析取、持续伤害类型或夹击关系，方向不可颠倒',[654,655,990,991,1119,1646])
hold('自身重伤，涉及多段、种族加值、标题门控或译名不一致',[233,543,545,548,637,907,1737])
hold('入射攻击骰减值，需反向绑定实际目标，不能改写成目标防御',[252,400,447,823,825,826,914,1210,1250])
hold('攻击范围类别需独立于借机时机，未知、混合射程不能猜',[1020,1811])
hold('需神术来源与重伤正反分支，或水域和游泳速度排除',[1283,1333])
hold('需骑乘、守护、受困等绑定关系或专属资源，不能用邻接代替',[135,150,194,328,370,402,514,829,835,1261,1571,1601])
skip('已计入基础统计，禁止重复加值',[502])
skip('复合或替换效果，另含额外伤害、其他动作、豁免、治疗、抗力或特殊状态',[78,245,424,562,573,797,993,1092,1158,1221,1223,1377,1386,1389,1394,1396,1527,1671,1852])
skip('时点、持续、次数、消耗、选择、重掷或历史依赖',[20,43,129,206,277,294,306,308,348,366,396,416,484,486,487,489,528,533,534,601,604,633,677,730,737,739,814,817,833,880,1096,1099,1201,1242,1246,1265,1326,1498,1522,1559,1583,1664,1684,1685,1686,1721,1831])
skip('修正规则例外、免罚或替换既有加值',[86,89,123,192,309,404,1297,1302,1305,1307,1311,1315,1336,1338,1341])
skip('正文仍有攻值、二次攻击或另行攻击，字段空不代表特性',[438,515,521,648,707,708,722,811,974,1057,1174,1177,1561,1884])
skip('只有豁免、先攻、技能或其他检定相关修正',[989,1034,1043,1044,1071,1144,1190,1229,1230,1506,1508,1512,1539,1541,1576,1599,1602,1612,1639,1722,1723,1726,1791])
for(const e of detail){
  if(e.status) continue
  const reason=e.parsed.reach?'威胁触及已有专门字段，矩阵未扣':!e.body?'空正文，不推断':
    !e.signal?'无目标属性或加减值文字线索':
    !['trait','aura'].includes(e.parsed.kind)?'主动威能或响应，不是常驻投影':'词义无关或非目标数值'
  skip(reason,[e.i])
}
const cardOf=i=>cards[rows[i].index]
const token=(c,cid,x,team='甲')=>({...c,cid,pos:{x,y:4},team,conditions:[],initResult:1})
const view=all=>auraCheckView(all,30,12,new Set(),{auras:true,terrain:{水域:new Set(),困难地形:new Set()}})
const dice={d20:()=>10,damage:()=>4}
function roll(all,source,target,power){
  return settleOABatch([{enemyCid:source.cid,power,atIndex:0,fromCell:target.pos}],target,
    {combatants:all,cols:30,rows:12,obstacles:new Set()},dice).results[0]
}
const attacker=cards.find(c=>c.id==='Angel of Valor [MM]')
const basic=oaPowerOf(attacker)
assert(basic)
const statKeys=[...defenses,'attack','damage','speed']
function replay(all,index,patch,measure){
  const unit={before:{}}
  snapshotBefore(unit,all,all[index].cid)
  const change=xs=>xs.map((c,i)=>i===index?{...c,...patch}:c)
  const before=measure(all),after=measure(change(all))
  assert.notDeepEqual(before,after)
  const restored=restoreCombatants(change(all),new Map(Object.entries(unit.before)),new Map())
  assert.deepEqual(measure(restored),before)
  assert.deepEqual(measure(change(restored)),after)
  return {before,after,undo:true,replay:true}
}
// 手录规则不经过未来解析器。用当前正式函数检查可达、负例、撤回和重放；不写卡库或战斗。
function probe(e){
  const {i,expected:rule,batch}=e
  const owner=token(cardOf(i),'owner',2)
  owner.attacks=owner.attacks.map(p=>p===powers[i]?{...p,statRule:rule}:p)
  const self=batch!==A,oa=batch===B
  const group=self?rule.count?.select:rule.target
  const d=typeof group?.distance==='number'?group.distance:1
  const friend=group?.family?cards.find(c=>c.name.startsWith(group.family)&&c.id!==owner.id):attacker
  assert(friend)
  const receiver=token(friend,'other',2+owner.size-1+d,group?.relation==='enemy'?'乙':'甲')
  const beneficiary=self?owner:receiver
  const foe=token(attacker,'opponent',beneficiary.pos.x,beneficiary.team==='甲'?'乙':'甲')
  foe.pos.y=3
  if(rule.opponent) foe.hp=foe.bloodied
  const initial=oa?[owner,foe]:[owner,receiver,foe]
  const read=all=>{
    const field=view(all),who=field[self?0:1],opponent=field.at(-1)
    // 借机时机在真实 kind/slot 可得。这里只给检定副本传标签，现有调用者尚未传。
    const attack=oa?{...basic,sourceType:'借机'}:basic
    const stats=effectiveStatsOf(who,0,{...attack,opponent})
    const deltas=Object.fromEntries(statKeys.filter(k=>stats[k].delta).map(k=>[k,stats[k].delta]))
    if(rule.stats.includes('attack')){
      const result=roll(field,who,opponent,basic)
      assert.equal(result.attackBonus,basic.attack+stats.attack.delta)
    }
    for(const k of rule.stats.filter(k=>defenses.includes(k))){
      const power=k==='ac'?attack:cards.flatMap(c=>c.attacks).find(p=>p.attack!=null&&p.defense===k)
      assert.equal(roll(field,opponent,who,power).defense,who[k]+stats[k].delta)
    }
    return deltas
  }
  const check=replay(initial,oa?0:1,oa?{attacks:[]}:{pos:{...receiver.pos,x:receiver.pos.x+1}},read)
  assert.deepEqual(check.before,Object.fromEntries(rule.stats.map(k=>[k,rule.value])))
  assert.deepEqual(check.after,{})
  if(oa){
    const [target,source]=view(initial)
    const ctx={combatants:[target,source],cols:30,rows:12,obstacles:new Set()}
    const move=detectMoveOA(target,[{x:2,y:5}],ctx)
    const ranged=target.attacks.find(p=>p.attack!=null && /^(远程|射程)/.test(p.range))
    const power=ranged?detectPowerOA(target,ranged,ctx):[]
    assert.equal(move.length,1)
    assert.equal(power.length,ranged?1:0)
    for(const provokers of [move,power].filter(a=>a.length)){
      const settle=list=>settleOABatch(list,target,ctx,dice).results[0].defense
      assert.equal(settle(provokers),target.ac)
      assert.equal(settle(provokers.map(p=>({...p,power:{...p.power,sourceType:'借机'}}))),target.ac+rule.value)
    }
    check.detected={move:move.length,power:power.length,baseAC:target.ac,attacker:attacker.id}
    assert(effectiveStatsOf(target).ac.pending?.length)
    check.noTag='缺标签待裁决，基础 AC 不变'
  }else{
    if(group.relation!=='other') assert.deepEqual(read([owner,{...receiver,team:receiver.team==='甲'?'乙':'甲'},foe]),{})
    if(rule.opponent) assert.deepEqual(read([owner,receiver,{...foe,hp:foe.maxHp}]),{})
    if(rule.aura){
      const field=auraCheckView(initial,30,12,new Set(),{auras:false})
      assert(!field[1].effects?.some(x=>x.aura?.ownerCid===owner.cid))
    }
  }
  return check
}
// 孤立正例通过仍不保证安全。按规则库 KEY-06、HP-02/03 核对重叠和 1 HP 边界。
function checkEdge(e){
  const rule=e.expected
  if(e.batch!==A || !(rule.value<0 || rule.opponent)) return
  const owner=token(cardOf(e.i),'one',2)
  owner.attacks=owner.attacks.map(p=>p===powers[e.i]?{...p,statRule:rule}:p)
  const x=2+owner.size
  if(rule.value<0){
    const target=token(attacker,'target',x,'乙')
    const second={...owner,cid:'two',pos:{x:x+1,y:4}}
    const stat=rule.stats[0],actual=effectiveStatsOf(view([owner,second,target])[2])[stat].delta
    e.edge={test:'KEY-06 两只同种灵气同时覆盖',stat,expected:rule.value,actual}
  } else {
    const ally=token(attacker,'ally',x)
    const minion=token(cardOf(675),'minion',x+1,'乙')
    assert.equal(minion.maxHp,1)
    const field=view([owner,ally,minion])
    const actual=roll(field,field[1],field[2],basic).attackBonus-basic.attack
    e.edge={test:'HP-02/03 满血杂兵',id:minion.id,hp:minion.hp,bloodied:minion.bloodied,expected:0,actual}
  }
  if(e.edge.actual!==e.edge.expected){
    e.status=no
    e.reason+='；孤例成立但 '+e.edge.test+' 误算，排除'
  }
}
for(const e of detail.filter(e=>e.status===yes)){
  e.execution=probe(e)
  checkEdge(e)
}

const wired=cards.flatMap(c=>c.attacks.filter(p=>p.statRule).map(p=>({
  book:books[c.source],id:c.id,name:c.name,body:p.effectText,coverage:p.coverage,rule:p.statRule,
  state:p.statRule.environment?'缺环境':p.statRule.sourceType?'缺来源':
    p.statRule.target.distance===null?'缺半径':'现有事实可达'
})))
assert.equal(wired.length,16)
// 借机真卡只有 AC 一种效果，以下额外重组仅验证数据表达力，绝不计作新增真卡。
const recombinations=[
  {target:{relation:'self'},stats:['ac'],value:2},
  {target:{relation:'enemy',distance:'adjacent'},stats:['attack'],value:-1},
  {target:{relation:'self'},stats:['attack','damage'],value:3}
].map((rule,index)=>{
  const owner=token(cardOf(11),'owner',2), other=token(attacker,'other',3,'乙')
  owner.attacks=[{...powers[11],statRule:{...rule,sourceType:'借机'}}]
  const measure=all=>{
    const [a,b]=view(all)
    const [source,target]=index===2?[a,b]:[b,a]
    const result=roll([a,b],source,target,{...basic,sourceType:'借机'})
    return [result.defense-target.ac,result.attackBonus-basic.attack,
      effectiveStatsOf(source,0,{sourceType:'借机',opponent:target}).damage.delta]
  }
  const check=replay([owner,other],0,{attacks:[]},measure)
  assert.deepEqual(check.before,[[2,0,0],[0,-1,0],[0,3,3]][index])
  assert.deepEqual(check.after,[0,0,0])
  return {rule,check}
})
const missed=detail[967]
const counter=token(cards.find(c=>c.nameEn==='Hobgoblin Hand of Bane'),'other',3)
const holder=token(cardOf(missed.i),'owner',2)
holder.attacks=[{...powers[missed.i],statRule:{target:{relation:'self'},stats:['ac'],value:2,
  count:{select:{relation:'ally',family:'大地精',distance:'adjacent'},min:1}}}]
const ac=effectiveStatsOf(view([holder,counter])[0]).ac
assert.equal(ac.delta,0)
assert(!ac.pending)
missed.falseNegative={name:counter.name,book:books[counter.source],id:counter.id,species:counter.species,
  tags:counter.creatureKeywords,delta:ac.delta,pending:ac.pending??[],expected:2}
const plan=[
  {batch:A,pattern:'单组盟友在固定灵气内或邻接持有者，获得固定无类型加值',
    change:'statRules.readStatRule 严格识别前后置集合和省略的「的」；completeAuraRange 允许中英文冒号，保持同书、ID、威能、正文唯一。保留 readFixedTrait 对 readAura 和触发的互斥。无需改投影、引入新战斗事实或流程。',
    combinations:['相邻盟友 AC +2，非灵气','半径 2 盟友四防 +2','半径 3 盟友 AC +2','半径 4 盟友攻击 +2'],
    counterexample:1083,guard:'不可直接开放罚值和重伤对手。engine.effectModifier 同名灵气分来源累加违反 KEY-06，statSelectors.status 还会把满血 1 HP 杂兵当重伤。无合订本只能保留 2 条正例。'},
  {batch:B,pattern:'对抗借机攻击的 AC 获得固定无类型加值',
    change:'readStatRule 绑定对抗时机。OABar 和 reactionOrder.settleReactions 必须区分 move、power 与 reaction，传至 settleOABatch；ManualAttack 用 responseOptions 的 slot。生产宜在 CheckFacts / StatCheck 增加独立的 opportunity 布尔条件，不能覆盖陷阱等来源。现有事件足够，无新流程。',
    combinations:['移动借机 AC +2','远程施放引发借机 AC +4','被命中反应 AC +0（应有的负例）','结构探针另测相邻敌人借机攻击 -1、自身借机攻伤 +3，均不计真卡'],
    counterexample:1109,guard:'跳跃期间才生效。不得靠近战基本攻击或进入 settleOABatch 就判为借机；探针只借用已有 sourceType 传值检验匹配，未证明生产端传参。'},
  {batch:C,pattern:'持有者邻接至少一个指定集合成员或位于其 N 格内，自身受益一次',
    change:'readStatRule 的 group、adjacent 和前后置主语解析，组合 relation、family、distance、min。两条标题条件需在 monsterParse.abilityHeader / readFixedTrait 严格识别完整静态条件，不能全局跳过 trigger 或 usageReview。无新流程，缺族属时须单独完善事实。',
    combinations:['其他同族相邻 AC +2','相邻盟友攻击 +2','卓尔盟友 5 格内攻击与四防 +2','相邻矮人盟友 AC 和反射 +4'],
    counterexample:344,guard:'不能把目标旁没有其盟友当成持有者没有邻接盟友；大地精不能放宽为地精。仅正文 5 项。'}
].map(p=>{
  const list=detail.filter(e=>e.batch===p.batch)
  const candidates=list.filter(e=>e.status===yes)
  const representative=candidates[0]
  return {...p,representative,negative:detail[p.counterexample],
    counts:Object.fromEntries([yes,dm,no].map(k=>[k,list.filter(e=>e.status===k).length])),
    rows:list.map(e=>e.i),positive:candidates.map(e=>e.i),books:tally(candidates.map(e=>e.book)),
    distinctCards:new Set(candidates.map(e=>e.id)).size,
    distinctBodies:new Set(candidates.map(e=>compact(e.body))).size}
}).sort((a,b)=>b.counts[yes]-a.counts[yes])
const accepted=detail.filter(e=>e.status===yes)
const summary={baseline:'2c6e4ab + 当前工作树',fingerprint,sizes,cardCount:entries.length,
  powers:cards.reduce((n,c)=>n+c.attacks.length,0),total,known,remaining:rows.length,
  perBook:tally(detail.map(e=>e.book)),coverage:tally(detail.map(e=>e.parsed.coverage)),
  prior:tally(wired.map(x=>x.state)),signals:detail.filter(e=>e.signal).length,
  counts:tally(detail.map(e=>e.status)),other:tally(detail.filter(e=>!e.batch).map(e=>e.status)),
  distinctCandidateCards:new Set(accepted.map(e=>e.id)).size,
  isolated:detail.filter(e=>e.execution).length,edgeFailures:detail.filter(e=>e.edge&&e.status===no).map(e=>e.i),
  matchesFullHpOne:cards.filter(c=>c.maxHp===1&&c.bloodied===1).length,
  checks:accepted.filter(e=>e.execution.undo && e.execution.replay).length}
summary.excludedWithSignal=tally(detail.filter(e=>e.signal&&e.status===out).map(e=>e.reason))
assert.equal(summary.powers-total,cards.flatMap(c=>c.attacks).filter(p=>p.attack!=null||p.attackVar).length)
assert.equal(detail.length,total-known)
assert.equal(new Set(detail.map(e=>JSON.stringify([e.book,e.id,e.ordinal]))).size,detail.length)
const method=[
  'source=MM 映射 MM1，MM2/MM3 原样。按 source、卡 ID、原文块 ordinal 计，保留不同卡同模板和译名重复，复合整条至多一次。distinctBodies 只合并去空白后逐字相同的正文。',
  '先用 survey 扣攻值、变量攻值和既有并集，再核回逐卡原文与当前解析。全池扫描标题正文，复核数值、速度异写和攻值漏读；无信号不作语义穷尽保证。未抽样、未外推。',
  '比较约束为单一选择器中心、固定同额、现有叠加和事实；允许修句法、严格恢复半径、转传已有上下文。按整条数值语义判断。分组互斥，反例仅在各组边界计数，组外留项另列。',
  '可执行为候选接入后已有执行层可承接，当前新增接入为零。expected 为逐条转录，execution 为冻结函数的数值、离界或移除、撤回与重放探针，无界面验收。借机探针显式注入缺少的上下文。',
  '仅缺事实指语义可定但事实缺失或不可靠，需 DM。另需原语或核文不计入三批；不应接入指不宜由该批自动执行。coverage 只表示字段。',
  '按有把握的执行项排序。借机组数量最多但仅一种真实效果，需贯通多个检定入口；计数组受族属与标题限制；范围组的罚值与重伤负例使原有收益缩水。建议停止机制①以数量为目标的扩批。'
]
if(process.argv.includes('--json')) console.log(JSON.stringify({summary,method,plan,recombinations,wired,detail},null,2))
else {
  console.log(JSON.stringify(summary,null,2))
  for(const p of plan) console.log(p.batch,JSON.stringify(p.counts),p.positive.join(','))
  console.log('加 --json 查看完整原文、当前解析、核对依据、组合、反例和各项执行层探针。')
}
