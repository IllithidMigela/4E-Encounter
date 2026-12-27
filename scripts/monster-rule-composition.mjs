// node scripts/monster-rule-composition.mjs
// CSV 前九行按 event × target 排列，每行四个 effect。末行是卡数、无攻值、入格、排除。
// 只读整项。即使同一册出现两个相同 ID，也按各自原文分别解析。
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { parseMonsterLibrary } from '../src/monsterParse.ts'
import { readAura } from '../src/battle/auraSpec.ts'

const events = ['turnStart','turnEnd','enterAura']
const targets = ['holder','ally','enemy']
const effects = ['modifier','condition','removeCondition','heal']
const matrix = events.map(()=>targets.map(()=>effects.map(()=>0)))
const read = name=>JSON.parse(readFileSync(new URL('../public/data/'+name+'.json',import.meta.url),'utf8'))
const entries = read('creature').filter(c=>['MM','MM2','MM3'].includes(c.source))
const cards = parseMonsterLibrary(entries,read('creature-class'))
assert.equal(cards.length,entries.length)

function classify(card,p) {
  if (p.trigger || p.triggerAction || p.roundLimit || p.usageReview || p.multiRefs) return
  if (p.kind==='aura') {
    const r = readAura(p,card.name)
    // 仅在场投影、持有者周围群体、复合时点、下回合开始到期都不在本矩阵内。
    if (r.mode!=='auto' || r.additional || r.events.length!==1 || r.target==='any') return
    const event = {enter:'enterAura',targetStart:'turnStart',targetEnd:'turnEnd'}[r.events[0]]
    if (!event || !['ownerEnd','targetEnd'].includes(r.effect.duration)) return
    if (r.effect.kind==='condition' && r.effect.status==='grantCA') return
    return [event,r.target,r.effect.kind]
  }
  if (p.kind!=='trait' || p.freq) return
  const header = card.rawText.slice(p.monsterSource.start).split('</div>',1)[0].replace(/<[^>]*>|\s/g,'')
  if (header!==p.name || /[（(✦]/.test(header)) return
  const body = p.effectText.replace(/\s/g,'').replace(/^效果[:：]/,'')
  // 固定再生含回合开始、HP>0、即时恢复。正文另有主语时须能确认是本卡。
  if (header==='再生') {
    const m = /^(.+?)恢复[1-9]\d*生命值每当它开始回合并且至少有1生命值。?$/.exec(body)
    if (/^[1-9]\d*$/.test(body) || (m && card.name.includes(m[1]))) return ['turnStart','holder','heal']
  }
  const m = /^每当该([^，,]+?)(?:结束回合|回合结束)时[，,]其身上任何(.+?)效果终止。?$/.exec(body)
  if (!m || !card.name.includes(m[1]) || /敌人|盟友|目标|其他|相邻|邻接/.test(m[1])) return
  const words = m[2].split(/[、或]/).map(s=>s.replace(/^被支配$/,'支配'))
  if (new Set(words).size===words.length && words.every(w=>['晕眩','震慑','支配'].includes(w)))
    return ['turnEnd','holder','removeCondition']
}

let total=0, matched=0
for (const card of cards) for (const p of card.attacks) {
  const cell = p.attack==null && !p.attackVar ? classify(card,p) : undefined
  // 独立核对整库的自动绑定，含带攻值项和矩阵外反例。
  // 保留历史候选矩阵。新自动规则拒绝含「或」的枚举，固定再生归入回合开始。
  const expected=cell?.join('/')==='turnStart/holder/heal' ||
    (cell?.join('/')==='turnEnd/holder/removeCondition' && !p.effectText.includes('或'))
  assert.equal(!!p.turnResponse,expected,card.id+' '+p.key)
  if (p.attack!=null || p.attackVar) continue
  total++
  if (!cell) continue
  const [event,target,effect] = cell
  matrix[events.indexOf(event)][targets.indexOf(target)][effects.indexOf(effect)]++
  matched++
}
for (const row of matrix.flat()) console.log(row.join(','))
console.log([cards.length,total,matched,total-matched].join(','))
