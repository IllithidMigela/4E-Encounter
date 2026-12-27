import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parseCreature } from '../src/monsterParse'
import { planBoundary, applyBoundary } from '../src/app/turnBoundary'
import { applyAuraHit, auraCheckView, planAuraEntry, phaseTriggerCheck } from '../src/battle/auraRunner'
import { attackModOf } from '../src/battle/conditionRules'
import { defModOf } from '../src/engine'
import { tickNotes } from '../src/battle/ManualAttack'
import { defaultAuto } from '../src/uiPrefs'
import { scoreAtCalibration, scoreResource } from './monster-resource-score.mjs'

const cards = JSON.parse(readFileSync(new URL('../public/data/creature.json', import.meta.url), 'utf8'))
  .filter(c => ['MM', 'MM2', 'MM3'].includes(c.source))

// 按卡面独立列预期，不从读出的规则反推应该发生什么。
const cases = []
function add(book, owners, name, when, expected) {
  for (const card of owners.split(' ')) cases.push({ book, card, name, when, ...expected })
}
const all = { ac: -2, fort: -2, ref: -2, will: -2 }
const stench = { species: '活体', attack: -2 }
const slow = { status: 'slowed', until: 'start' }
const bite = { status: 'slowed', until: 'end' }
const advantage = { status: 'grantCA' }
add('MM1', '冰魔（奇鲁魔）', '虚弱寒气（寒冷）', 'start', { ...slow, byOwner: true })
add('MM1', '深狱炼魔', '恐惧灵气（恐惧）', 'owner', { status: 'marked', until: 'end', byOwner: true })
add('MM1', '深狱炼魔', '火焰灵气（火焰）', 'start', { enter: true, damage: 15, type: 'fire' })
add('MM1', '深渊食尸鬼 深渊食尸鬼吞噬者', '丧葬恶臭', 'inside', all)
add('MM1', '尸恐食腐怪 食腐怪 新生食腐怪', '食腐怪恶臭', 'inside', stench)
add('MM1', '死音响尾蛇', '死亡之鸣（恐惧）', 'inside', all)
add('MM1', '蝎尾狮天空猎手', '翅膀屏障', 'inside', { ally: true, ac: 2, ref: 2 })
add('MM1', '战蜥人穿刺者 战蜥人锤击者 战蜥人打击者 战蜥人叫嚣者', '战蜥人恶臭', 'inside', stench)
add('MM1', '战争鬣狗', '狩猎者', 'inside', advantage)
add('MM1', '蜘蛛集群', '集群攻击', 'start', slow)
add('MM1', '疯言憎恶者', '不自然的话语', 'inside', { attack: -2 })
add('MM2', '凋零魔', '衰竭灵气（魅惑）', 'inside', { status: 'weakened' })
add('MM2', '墓穴蜘蛛窝集群', '集群攻击', 'start', slow)
add('MM3', '豺狼精魂', '幽灵颔咬', 'start', bite)
add('MM3', '堕落懒鬼', '疲倦灵气', 'start', bite)
add('MM3', '苔藓人守卫', '忘记目的', 'start', bite)
add('MM3', '豺狼人战牙', '战牙防御', 'inside', { ally: true, ac: 2 })
add('MM3', '成年火山龙 幼年火山龙', '毒烟（毒素）', 'end', { damage: 5, type: 'poison' })
add('MM3', '大胃魔 胃魔', '血盆大口', 'inside', advantage)
add('MM3', '嚎兽恐怖化身', '恐怖化身（恐惧，心灵）', 'both', { damage: 10, type: 'psychic' })
add('MM3', '火山崽龙', '毒烟（毒素）', 'end', { damage: 3, type: 'poison' })
add('MM3', '凯沃斯之先驱', '缠绕之主（黯蚀）', 'start', { damage: 10, type: 'necrotic' })
add('MM3', '老年火山龙', '毒烟（毒素）', 'end', { damage: 10, type: 'poison' })
add('MM3', '炼狱四臂金刚 四臂金刚掠夺者 四臂金刚王', '威胁爪', 'inside', advantage)
add('MM3', '穆尔塔尔之狱', '恼人锁链', 'start', { status: 'marked', until: 'start' })
add('MM3', '蛇人毒咒守卫', '鳞片护体', 'inside', { ally: true, ac: 2, power: true })
add('MM3', '蛇人毒咒祝福者', '泽希尔的痛苦（毒素）', 'start', { damage: 15, type: 'poison' })
add('MM3', '石暴君之拳', '腐坏大地', 'start', slow)
add('MM3', '石暴君之拳', '石暴君的恩惠', 'inside', { ally: true, ac: 2, fort: 2, power: true })
add('MM3', '苔藓人蔓生者', '蔓藤之盾', 'inside', { species: '植物', ally: true, ac: 2, fort: 2, ref: 2, will: 2 })
add('MM3', '心智暴食者', '思维干扰', 'inside', { will: -2 })
add('MM3', '蝇群魔', '集群攻击（强酸）', 'start', { ...bite, damage: 10, type: 'acid' })
add('MM3', '远古火山龙', '毒烟（毒素）', 'end', { damage: 15, type: 'poison' })
add('MM3', '战斗编织者', '剑刃掌握', 'start', { damage: 10, status: 'marked', until: 'end', byOwner: true })
add('MM3', '蛰伏伪怪伏击者', '慎人悲鸣（恐惧）', 'inside', { attack: -2, without: 'deafened' })

function token(cid, team, x) {
  return { kind: 'monster', cid, name: cid, team, size: 1, pos: { x, y: 2 }, attacks: [],
    hp: 40, maxHp: 40, tempHp: 0, bloodied: 20, conditions: [], species: '人类' }
}
const outside = { x: 10, y: 2 }
function settle(owner, target, at) {
  const input = { combatants: [owner, target], turnOrder: [owner.cid, target.cid],
    turnIndex: at === 'owner' ? 0 : 1, round: 1, mapCols: 12, mapRows: 12,
    obstacles: new Set(), zones: [], settings: { auto: defaultAuto() } }
  const phase = at === 'end' ? 'end' : 'start'
  let plan = planBoundary(input, phase)
  if (plan.kind === 'prompt') {
    plan = planBoundary(input, phase, { order: plan.items.map(i => i.id), declined: [] })
  }
  expect(plan.kind).toBe('ready')
  return applyBoundary(plan, 1, () => { throw Error('不应掷骰') }).combatants[1]
}

it('MM1 穴居人恶臭缺整句规则，炽焰骷髅未限定敌我，均维持人工', () => {
  for (const [id, mode, missing] of [
    ['Troglodyte Curse Chanter [MM]', 'manual', ['触发时点', '目标关系', '效果']],
    ['炽焰骷髅 Blazing Skeleton', 'auto', ['目标关系']],
  ]) {
    const card = cards.find(c => c.source === 'MM' && c.id === id)
    const aura = parseCreature(card).attacks.find(p => p.aura)
    expect(scoreResource(aura, card.name)).toMatchObject({ tier: '人工', auraEvidence: { mode, missing } })
  }
})

for (const row of cases) it(`${row.book} ${row.card}【${row.name}】`, () => {
  const source = row.book === 'MM1' ? 'MM' : row.book
  const entries = cards.filter(c => c.source === source && c.name.replace(/\[$/, '') === row.card)
  expect(entries).toHaveLength(1)
  const [entry] = entries
  const power = parseCreature(entry).attacks.find(p => p.kind === 'aura' && p.name === row.name)
  expect(power?.aura).toBe(true)
  expect(scoreAtCalibration(power).ratio).toBe(0)
  const score = scoreResource(power, entry.name)
  expect(score).toMatchObject({ parts: 1, ratio: 1, auraEvidence: { mode: 'auto', missing: [] } })
  const owner = { ...token('o', 'red', 2), name: entry.name, attacks: [power] }
  const target = { ...token('t', row.ally ? 'red' : 'blue', 3), species: row.species ?? '人类' }
  const opposite = { ...target, team: row.ally ? 'blue' : 'red' }
  const far = { ...target, pos: outside }
  if (row.when === 'inside') {
    const view = t => auraCheckView([owner, t], 12, 12, new Set())[1]
    const projected = view(target)
    expect(projected.effects).toHaveLength(1)
    expect(projected.effects[0].bonusType).toBe(row.power ? 'power' : undefined)
    for (const key of ['ac', 'fort', 'ref', 'will']) expect(defModOf(projected, key)).toBe(row[key] ?? 0)
    expect(attackModOf(projected)).toBe(row.attack ?? 0)
    if (row.status === 'grantCA') expect(projected.effects[0].grantCA).toBe(true)
    else if (row.status) expect(projected.conditions).toContain(row.status)
    expect(view(opposite).effects ?? []).toEqual([])
    expect(view({ ...projected, pos: outside }).effects ?? []).toEqual([])
    if (row.species) expect(view({ ...target, species: '不死' }).effects ?? []).toEqual([])
    if (row.without) expect(view({ ...target, conditions: [row.without] }).effects ?? []).toEqual([])
    expect(target.effects).toBeUndefined()
    return
  }

  const enter = t => planAuraEntry(t, outside, t.pos,
    { combatants: [owner, t], cols: 12, rows: 12 }, t.cid)
  expect(enter(opposite)).toHaveLength(0)
  const hits = enter(target)
  expect(hits).toHaveLength(row.enter ? 1 : 0)
  if (row.enter) {
    expect(hits[0].hit.eff.damageType).toBe(row.type)
    expect(applyAuraHit(target, hits[0].hit).hp).toBe(target.hp - row.damage)
  }
  for (const at of ['start', 'end', 'owner']) {
    const next = settle(owner, target, at)
    if (row.when !== at && !(row.when === 'both' && at !== 'owner')) {
      expect(next.hp).toBe(target.hp)
      expect(next.conditions).toEqual([])
      continue
    }
    for (const other of [far, opposite]) {
      const excluded = settle(owner, other, at)
      expect(excluded.hp).toBe(target.hp)
      expect(excluded.conditions).toEqual([])
    }
    expect(next.hp).toBe(target.hp - (row.damage ?? 0))
    if (row.damage) {
      const phase = at === 'start' ? 'turnStart' : 'turnEnd'
      const damage = phaseTriggerCheck(phase, target, [owner, target], 12, 12).filter(h => h.kind === 'auraDamage')
      expect(damage.map(h => h.type)).toEqual([row.type])
    }
    if (row.status) {
      expect(next.conditions).toContain(row.status)
      const anchor = row.byOwner ? owner.cid : target.cid
      const skip = row.until === 'end' && anchor === (at === 'owner' ? owner.cid : target.cid)
      expect(next.effects[0].manualTimer).toMatchObject({ owner: anchor, at: row.until, skip })
      const first = tickNotes(next, anchor, row.until)
      if (skip) expect(first.conditions).toContain(row.status)
      expect((skip ? tickNotes(first, anchor, row.until) : first).conditions).not.toContain(row.status)
    }
  }
})
