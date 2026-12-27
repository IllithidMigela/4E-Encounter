// node scripts/monster-effect-array.mjs
// 前八行依次为事件 × 1/2/3 个效果。末两行：池、命中、未中；全部、原五类、并入响应、净增。
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
const {outputFiles} = buildSync({stdin:{resolveDir:process.cwd(),contents:[
  'export {parseMonsterLibrary} from "./src/monsterParse.ts"',
  'export {readAura} from "./src/battle/auraSpec.ts"',
  'export {auraRadius} from "./src/engine.ts"',
  'export {pureReference} from "./scripts/monster-reference.ts"',
  'export {powerEntry} from "./src/battle/powerEntry.ts"',
].join('\n')},bundle:true,write:false,format:'cjs',platform:'node'})
const mod={exports:{}}
Function('module','exports',outputFiles[0].text)(mod,mod.exports)
const {parseMonsterLibrary,readAura,auraRadius,pureReference,powerEntry}=mod.exports
const events=['turnStart','turnEnd','targetStart','targetEnd','enterAura','takeDamage','hit','hpZero']
const matrix=events.map(()=>[0,0,0])
const data=name=>JSON.parse(readFileSync(new URL('../public/data/'+name+'.json',import.meta.url),'utf8'))
const source=data('creature'), classes=data('creature-class')
let total=0, base=0, expanded=0, pool=0, matched=0
for(const [book,size,pending] of [['MM',682,945],['MM2',306,561],['MM3',303,452]]) {
  const cards=parseMonsterLibrary(source.filter(c=>c.source===book),classes)
  assert.equal(cards.length,size)
  const before=pool
  for(const card of cards) for(const p of card.attacks) {
    if(p.attack!=null || p.attackVar) continue
    total++
    const header=card.rawText.slice(p.monsterSource.start).split('</div>',1)[0].replace(/<[^>]*>|\{\{[^}]*\}\}|\s/g,'')
    const aura=p.kind==='aura' && auraRadius(p.range)!=null && readAura(p,card.name).mode==='auto'
    const spec=p.effectSpecs?.some(e=>e.kind!=='manual')
    const known=!!(aura || pureReference(p,card.attacks,header) ||
      (p.selfMove && powerEntry(p,card.attacks).kind==='selfMove') ||
      (p.passiveRegen && p.passiveRegen===card.regeneration) || spec)
    const rule=p.turnResponse
    if(rule) assert.doesNotMatch(p.effectText,/如果|每当.*才|选择|或|每轮|直到/)
    if(known) base++
    if(known || rule) expanded++
    // d3c40f2 尚不剥离灵气的「效果：」前缀。按记录逐条计数，保留同 ID 异文。
    if(!p.effectText || spec || (aura && !/^效果[:：]/.test(p.effectText))) continue
    pool++
    // 此处只统计整条已识别且没有禁用语法的事件响应，不把描述中的孤立关键词算作效果。
    if(!rule) continue
    const effects=rule.effects
    assert.ok(Array.isArray(effects))
    assert.ok(events.includes(rule.event) && effects.length>=1 && effects.length<=3)
    assert.ok(effects.every(e=>['modifier','condition','removeCondition','heal'].includes(e.op)))
    matrix[events.indexOf(rule.event)][effects.length-1]++
    matched++
  }
  assert.equal(pool-before,pending)
}
assert.deepEqual([pool,total,base],[1958,2549,624])
for(const row of matrix) console.log(row.join(','))
console.log([pool,matched,pool-matched].join(','))
console.log([total,base,expanded,expanded-base].join(','))
