import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { scoreResource } from './monster-resource-score.mjs'
import { playerResources, scoringOption } from './player-resources.mjs'

it('纯效果按已有操作计份，不补本体和覆盖标签，也不重复已有效果', () => {
  const raw = { powerEffects: { steps: [{ op: 'teleport' }, { op: 'defense' }] } }
  const option = scoringOption(raw)
  expect(raw).not.toHaveProperty('effectSpecs')
  expect(option).not.toHaveProperty('coverage')
  expect(scoreResource(option)).toMatchObject({ bodyOk: false, okParts: 2, parts: 3, tier: '部分' })
  const withSpecs = { ...raw, effectSpecs: [{ kind: 'manual' }] }
  expect(scoringOption(withSpecs)).toBe(withSpecs)
})

it('车卡器威能与物品动作逐条对账，保留零分、未解析段与独立待核', () => {
  const { resources, inventory } = playerResources(path => JSON.parse(readFileSync(path, 'utf8')))
  const { powers, itemSections, excluded } = inventory
  const missing = excluded.missingItemActions.reduce((sum, item) => sum + item.missing, 0)
  expect(resources.length + excluded.missingSource.length + excluded.missingOption.length + missing)
    .toBe(powers + itemSections)
  expect(new Set(resources.map(r => r.option.key)).size).toBe(resources.length)
  expect(resources.every(r => r.meta.source.trim() && r.meta.original)).toBe(true)
  const scores = resources.map(r => scoreResource(r.option))
  expect(scores.some(s => s.tier === '人工')).toBe(true)
  expect(scores.some(s => s.tier === '部分' && s.unmatched.length)).toBe(true)
  expect(scores.some(s => s.bodyOk && s.review)).toBe(true)
})
