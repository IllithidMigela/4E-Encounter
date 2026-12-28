// node scripts/monster-cross-matrix.mjs [creature.json] > matrix.md
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'

// 仅用于清点原文。事件指效果发生的时点，不把到期时间或触发前提当作新效果。
function events(text) {
  const s=text.replace(/(?:直[到至]|持续至|到)[^，。；,;]{0,14}?(?:下(?:一个)?回合(?:的)?(?:开始|结束)|遭遇结束)/g,'')
  const found=[]
  if (/开始(?:其|它的|他的|该生物的)?回合|回合(?:的)?开始|开始和结束回合/.test(s)) found.push('turnStart')
  if (/结束(?:其|它的|他的)?回合|回合(?:的)?结束|回合开始和结束/.test(s)) found.push('turnEnd')
  if (/进入(?:或|.{0,10}(?:灵气|区域|范围|爆发|结界|空间|格内|格子))/.test(s)) found.push('enterRange')
  if (/(?:当|每次|如果|^)[^，。；]{0,22}?(?:受到|承受|遭受)[^，。；\d]{0,8}伤害(?:时|后|$|[。，])/.test(s)) found.push('takeDamage')
  if (/命中(?!值|[:：])|被重击|一次重击/.test(s)) found.push('hit')
  if (/(?:生命值|HP)(?:被)?(?:降[至为到低]|减少[至到]|变为|为|归)[至到]?(?:0|零)|死亡时|被杀死/.test(s)) found.push('hpZero')
  if (/(?:首次|第一次)[^，。；]{0,12}重伤/.test(s)) found.push('firstBloodied')
  return found
}

function duration(s,op,projection) {
  if (['治疗','造成伤害','引用攻击','强制移动','去状态'].includes(op) && !/持续(?:性)?\d+点?.{0,5}伤害/.test(s)) return '立即'
  if (/(?:直[到至]|持续至|到).{0,12}下(?:一个)?回合(?:的)?开始/.test(s)) return '到下回合开始'
  if (/(?:直[到至]|持续至|到).{0,12}下(?:一个)?回合(?:的)?结束/.test(s)) return '到下回合结束'
  if (/(?:直到|直至|到|持续至).{0,4}遭遇结束/.test(s)) return '到遭遇结束'
  if (projection || /(?:直[至到]|到).{0,6}(?:离开|退出|移出)/.test(s)) return '直到离开范围'
  if (/立即|立刻|马上|充能[，。]|进行.{0,5}动作|(?:快步|瞬移|(?<!少)移动|飞行)(?:最多)?[一二两三四五六七八九十\d]+格/.test(s)) return '立即'
  return '未标明'
}

function target(s,op,holder) {
  // 权限的承受者是持有者。真正发动攻击时才按攻击对象分类。
  if (holder) return '自己'
  if (op==='治疗' && /(?:自己|自身|它)(?:恢复|回复)/.test(s)) return '自己'
  if (op==='造成伤害' && /(?:对|使)(?:一个)?敌人造成|敌人受到/.test(s)) return '敌人'
  if (op==='其他' && /充能|不会因|不引发|进行.{0,4}动作|可以在水下呼吸/.test(s)) return '自己'
  if (op==='改数值' && /对抗非水生|它的攻击骰|它对.{0,8}的攻击骰/.test(s)) return '自己'
  if (/触发(?:该|此|的|者)|进入者|该攻击者|该攻击的来源/.test(s)) return '触发者或进入者'
  if (/(?:爆发|喷射|灵气|范围|区域|结界|格内).{0,16}(?:所有|任何|每个|每一|各个)|(?:所有|每个|每一).{0,20}(?:范围|爆发|喷射|格内|灵气|结界|区域)|灵气内的生物/.test(s)) return '范围内群体'
  if (/盟友(?:的)?(?:可以|进行|攻击骰|获得|恢复|受到)|(?:一个|目标|所有|相邻的)盟友|骑手/.test(s)) return '盟友'
  if (/敌人(?:的)?(?:攻击骰|伤害骰|防御|豁免|速度|获得|受到|陷入|不能|迟缓|虚弱)|(?:对|一个|每个|相邻的|进入.{0,10}的)敌人|敌人$/.test(s)) return '敌人'
  if (/灵气|区域内|范围内/.test(s) && /盟友|敌人|生物/.test(s)) return /盟友/.test(s)?'盟友':/敌人/.test(s)?'敌人':'范围内群体'
  if (/自身|自己|其身上/.test(s)) return '自己'
  if (/目标|该生物|一个.{0,10}生物/.test(s) || op==='引用攻击' || op==='强制移动' || (op==='造成伤害' && /造成/.test(s))) return '未指明'
  if (/盟友/.test(s) && !/盟友.{0,8}(?:邻接|相邻)/.test(s)) return '盟友'
  if (/敌人/.test(s) && !/对抗|反对|夹击|敌人.{0,6}(?:相邻|邻接)/.test(s)) return '敌人'
  if (!s || /地面|格子变成|区域视为|光照|创造|创造出|召唤/.test(s)) return '未指明'
  return '自己'
}

function effects(s,names) {
  const ops=[]
  // 常驻许可、免受夹击、通行等改变规则，并没有在本条中发动被许可的攻击。
  const permission=/(?:可以|能够).*(?:进行|发动)借机攻击|不能.{0,10}通过夹击|无法通过夹击|不能获得战斗优势夹击/.test(s)
  if (permission || /水下呼吸|无视.*困难地形|不(?:会)?引发借机|可以看到|进行.{0,5}动作$|充能|改变形态|可以与.+占据|(?:快步|瞬移|飞行|(?<!少)移动)(?:最多)?[一二两三四五六七八九十\d]+格/.test(s)) ops.push('其他')
  if (/(?:加值|减值|(?:降低|增加|减|加|[+–−-]\d+点?)(?:攻击骰|伤害骰|防御|AC|豁免|速度)|(?:攻击骰|伤害骰|防御|速度|AC|豁免).{0,6}[+–−-]\d|抗力|易伤|半数伤害|一半伤害|伤害减半|半速|少移动|临时生命值)/i.test(s)) ops.push('改数值')
  const remove=/(?:解除|移除|结束|终止|去除).{0,8}(?:状态|效果|标记|震慑|晕眩|支配|减速|迟缓)|效果(?:终止|结束)|不再(?:被|处于)|进行.{0,6}豁免(?:掷骰|检定)?$/.test(s)
  if (remove) ops.push('去状态')
  const state=s.replace(/(?:看到|处于|被|如果|在)[^，。]{0,9}(?:隐形的生物|情况下|期间|时)|(?:已经|被)擒抱的/g,'')
  if (!remove && /(?:迟缓|减速|晕眩|震慑|倒地|支配|耳聋|目盲|失明|虚弱|恍惚|定身|受缚|石化|被标记|陷入|无法移动|不能瞬移|不能快步|变成虚体|获得隐蔽|变为隐形|获得隐形|变得隐形|被擒抱|持续\d+点?.{0,5}伤害)/.test(state)) ops.push('加状态')
  if (/(?:恢复|回复|回復|重获|重得)[^，。]{0,14}(?:生命值|HP)|花费.{0,5}(?:回复力|复原力).{0,8}治疗/.test(s)) ops.push('治疗')
  if (/(?:造成|受到|承受|遭受|额外的?|受|持续)[^，。；]{0,16}(?:\d|半数|额外)[^，。；]{0,10}伤害(?!骰|减值|加值)|\d+(?:d\d+)?点?(?:额外)?(?:火焰|黯蚀|心灵|寒冷|雷鸣|毒素|光耀|闪电|强酸)?伤害(?!骰|加值|减值)/.test(s)) ops.push('造成伤害')
  if (/(?:拉动|推开|推动|滑移|推离|拉向|推到|拉到)/.test(s) && !/受到.{0,8}拉动|不能被|免疫|少移动|比该效果/.test(s)) ops.push('强制移动')
  const named=names.some(name=>s.includes('使用'+name) || s.includes('次'+name))
  if (!permission && (named || /(?:进行|发动|作出|使用).{0,18}(?:次.{0,10}攻击|基本攻击|借机攻击)|使用(?!者|该威能|这个威能|一个|自由动作|直觉|此威能|该能力|此能力|移动动作|标准动作)[^，。]{1,18}(?:攻击|次|和)|使用它|立即使用|进行(?:一次|两次|三次|2次|3次).{1,10}(?:击|咬|斩|刺|喷吐|剑|爪)/.test(s))) ops.push('引用攻击')
  return {ops:ops.length?ops:['其他'],permission}
}

export function classify(header,body,names=[]) {
  const clean=s=>s.replace(/\s/g,'').replace(/[,;]/g,c=>c===','?'，':'；')
  const raw=clean(body), title=clean(header)
  const split=raw.split(/效果(?:[（(][^）)]*[）)])?[:：]/)
  const trigger=split.length>1?split.shift().replace(/^触发[:：]/,''):''
  const common=events(trigger||title)
  const cells=new Set()
  let operations=0
  let context='',prior=[]
  for (const sentence of split.join('。').split(/[。；]/).filter(Boolean).concat(raw?[]:[''])) {
    if (/^(?:近战|近程|近距|远程|射程|远距|区域|灵气)/.test(sentence) && !/造成|受到|获得|进行|使用|陷入|伤害|减值|加值/.test(sentence)) {context=sentence;continue}
    const local=events(sentence)
    const times=local.length?local:common.length?common:prior.length && /^(?:且|并|然后|该目标|该敌人|该生物|目标|若|如果)/.test(sentence)?prior:['无事件']
    prior=times
    const clause=sentence.replace(/^(?:每当|当|如果|若)[^，]+[时后]，/,'')
    const {ops,permission}=effects(clause,names)
    operations+=ops.length
    const antecedent=/^(?:它|其|他|该生物)/.test(clause) ? (sentence.slice(0,-clause.length)||trigger).match(/敌人|盟友/)?.[0] : ''
    const scope=context+(antecedent??'')+clause
    for (const op of ops) {
      const who=target(scope,op,permission && op==='其他')
      for (const event of times) {
        const projection=event==='无事件' && /灵气(?:内|中|范围)|在该区域内/.test(scope) && !/花费|每当|如果/.test(scope)
        const entrant=event==='enterRange' && !/自己|盟友|敌人/.test(who)
        cells.add([event,entrant?'触发者或进入者':who,op,duration(sentence,op,projection)].join('/'))
      }
    }
    context=''
  }
  if (!cells.size) cells.add('无事件/未指明/其他/未标明')
  return {cells:[...cells],compound:operations>1}
}

// 与 8d961a0 的五类并集 + 整条响应一致。仅在这里用解析结果筛选统计母集。
function loadRuntime() {
  const {outputFiles}=buildSync({stdin:{resolveDir:process.cwd(),contents:[
    'export {parseMonsterLibrary} from "./src/monsterParse.ts"',
    'export {readAura} from "./src/battle/auraSpec.ts"',
    'export {auraRadius} from "./src/engine.ts"',
    'export {pureReference} from "./scripts/monster-reference.ts"',
    'export {powerEntry} from "./src/battle/powerEntry.ts"',
  ].join('\n')},bundle:true,write:false,format:'cjs',platform:'node'})
  const mod={exports:{}}
  Function('module','exports',outputFiles[0].text)(mod,mod.exports)
  return mod.exports
}

export function survey(file='public/data/creature.json') {
  const {parseMonsterLibrary,readAura,auraRadius,pureReference,powerEntry}=loadRuntime()
  const read=f=>JSON.parse(readFileSync(f,'utf8'))
  const books=['MM','MM2','MM3']
  const entries=read(file).filter(c=>books.includes(c.source))
  const cards=parseMonsterLibrary(entries,read('public/data/creature-class.json'))
  assert.equal(cards.length,entries.length)
  let total=0,known=0
  const rows=[], counts=new Map()
  for (const [index,card] of cards.entries()) for (const p of card.attacks) {
    if (p.attack!=null || p.attackVar) continue
    total++
    const header=card.rawText.slice(p.monsterSource.start).split('</div>',1)[0].replace(/<[^>]*>|\{\{[^}]*\}\}|\s/g,'')
    const aura=p.kind==='aura' && auraRadius(p.range)!=null && readAura(p,card.name).mode==='auto'
    if (aura || pureReference(p,card.attacks,header) ||
        (p.selfMove && powerEntry(p,card.attacks).kind==='selfMove') ||
        (p.movingAttack && powerEntry(p,card.attacks).kind==='movingAttack') ||
        (p.passiveRegen && p.passiveRegen===card.regeneration) ||
        p.statRule || p.effectSpecs?.some(e=>e.kind!=='manual') || p.turnResponse) {known++;continue}
    const names=card.attacks.filter(a=>a!==p).map(a=>a.name.split(/[（(]/)[0].trim()).filter(Boolean)
    const result=classify(header,p.effectText,names)
    rows.push({index,source:card.source,name:card.name,header,body:p.effectText,reach:p.opportunityReach,coverage:p.coverage,...result})
    for (const cell of result.cells) counts.set(cell,(counts.get(cell)??0)+1)
  }
  assert.equal(rows.length,total-known)
  const rank=[...counts].sort((a,b)=>b[1]-a[1])
  const sizes=books.map(b=>entries.filter(c=>c.source===b).length)
  return {entries,sizes,total,known,rows,rank}
}

// 期望只依据原文中是否明确写出统一格数。译名不一致、主语难核对的留给复核人。
function expectation(r) {
  if (r.header!=='威胁触及') return '不适用固定借机范围'
  const raw=r.body.replace(/\s/g,'')
  if (/爪击|啮咬|或/.test(raw) || !raw.includes('格')) return '需 DM 裁决'
  const subject=raw.match(/^(?:效果：)?该?(.+?)可以(?:对|在)/)?.[1]
  const number=raw.match(/([两三四五\d])格/)?.[1]
  if (!subject || !r.name.includes(subject) || !number || !raw.includes('敌人') || !raw.includes('借机攻击')) return '待人工'
  return '自身借机 '+({两:2,三:3,四:4,五:5}[number]??number)+' 格'
}

export function sample(rows,cell) {
  const pool=rows.filter(r=>r.cells.includes(cell))
  const selected=[],seen=new Set()
  for (const recognized of [true,false]) {
    const group=pool.filter(r=>!!r.reach===recognized)
    group.sort((a,b)=>Number(b.header==='威胁触及')-Number(a.header==='威胁触及'))
    const unique=group.filter(r=>{
      if (seen.has(r.name)) return false
      seen.add(r.name)
      return true
    })
    // 正例沿三册等距取样。反例优先保留相同标题的边界情形。
    for (let i=0;i<Math.min(15,unique.length);i++)
      selected.push(unique[recognized && unique.length>15?Math.floor(i*unique.length/15):i])
  }
  return selected
}

export function report({sizes,total,known,rows,rank}) {
  const added=rows.filter(r=>r.reach)
  assert.ok(added.every(r=>r.cells.length===1 && r.cells[0]===rank[0][0]))
  // 借机范围轴未识别的项，除下列已由「受令选招」等其它维度读通者外，仍应留在人工档。
  const otherAxis = new Set(['魔晶人支配者/压制精神（魅惑）', '蛇人毒咒祝福者/泽希尔的命令'])
  // 未接入项的判定档可以是 manual 或 partial（解析变细），但都不许自称 fully。
  assert.ok(rows.every(r => r.reach ? r.coverage === 'fully'
    : r.coverage !== 'fully' || otherAxis.has(r.name + '/' + r.header.replace(/✦.*$/, ''))))
  const lines=['# 四轴交叉矩阵','',
    'MM1 / MM2 / MM3 '+sizes.join(' / ')+' 张。无攻值 '+total+'，原已识别 '+known+'，未接入 '+rows.length+'，复合 '+rows.filter(r=>r.compound).length+'。',
    '固定借机范围新增 '+added.length+' 项，合计 '+(known+added.length)+' 项，剩余 '+(rows.length-added.length)+' 项需 DM 裁决。',
    '每项每格至多一次。多效果或多效果句标复合，单一效果有多个触发时点分别入格。常驻许可归持有者，未指定受击者的引用归未指明。未列格均为 0。','',
    '## Top 10','','|事件 / 目标 / 效果 / 期限|项数|','|---|---:|']
  const table=pairs=>pairs.map(([cell,n])=>'|'+cell+'|'+n+'|')
  lines.push(...table(rank.slice(0,10)),'','## 最大格 '+rank[0][0]+'（'+rank[0][1]+' 项，最多展示 20 项）','')
  for (const r of rows.filter(r=>r.cells.includes(rank[0][0])).slice(0,20))
    lines.push('- '+r.source+' '+r.name+'【'+r.header+'】'+(r.compound?'（复合）':'')+r.body)
  lines.push('','## 主管抽样核对','','|来源|卡名|原文|程序判断|期望判断|','|---|---|---|---|---|')
  for (const r of sample(rows,rank[0][0])) {
    lines.push('|'+[r.source,r.name,'【'+r.header+'】'+r.body,r.reach?'已识别 · '+r.reach+' 格':'未识别 · 需 DM 裁决',expectation(r)].join('|')+'|')
  }
  lines.push('','## 全部非空格','','|事件 / 目标 / 效果 / 期限|项数|','|---|---:|',...table(rank))
  return lines.join('\n')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url)
  console.log(report(survey(process.argv[2])))
