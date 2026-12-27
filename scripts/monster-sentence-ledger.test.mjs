import { expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

it('没有快照也能逐册实时解析，对账缺卡不改变主读数', () => {
  const library = JSON.parse(readFileSync(new URL('../public/data/creature.json', import.meta.url), 'utf8'))
  const cards = ['MM', 'MM2', 'MM3'].map(book => library.find(c => c.source === book))
  const script = fileURLToPath(new URL('./monster-sentence-ledger.mjs', import.meta.url))
  const cwd = mkdtempSync(join(tmpdir(), 'monster-ledger-'))
  const run = (...args) => JSON.parse(execFileSync(process.execPath,
    [script, '--monsters-only', '--json', ...args], { cwd, encoding: 'utf8' }))
  try {
    const data = join(cwd, 'public/data')
    mkdirSync(data, { recursive: true })
    writeFileSync(join(data, 'creature.json'), JSON.stringify(cards))
    const live = run()
    expect(live.stats).toMatchObject({ cards: 3, missingCards: 0 })
    expect(Object.keys(live.byBook).sort()).toEqual(['MM1', 'MM2', 'MM3'])
    expect(live.snapshot).toBeUndefined()
    expect(live.players).toBeUndefined()
    writeFileSync(join(data, 'powers.json'), JSON.stringify({ monsters: {} }))
    const checked = run('--snapshot')
    expect(checked.rows).toEqual(live.rows)
    expect(checked.stats).toEqual(live.stats)
    expect(checked.snapshot.stats.missingCards).toBe(3)
    expect(checked.snapshot.counts.liveOnly).toBe(live.stats.powers)
    expect(checked.snapshot.differences.map(d => d.live)).toEqual(live.rows)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
