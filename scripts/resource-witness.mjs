// 在主仓库运行 node scripts/resource-witness.mjs。真实原文经侧栏预览、确认和撤回。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'vite'

const { chromium } = createRequire(import.meta.url)(
  process.argv.find(a => a.startsWith('--pw='))?.slice(5) || '../.workbuddy/tools/ui-test/node_modules/playwright-core')
const powers = JSON.parse(readFileSync('public/data/categories/power.json', 'utf8'))
const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } })
let browser
const evidence = []
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  for (const [source, id, expectedText, expected] of [
    ['PH3', '不竭耐力 Immortal Endurance', '你获得等同于你重伤值的临时生命值。', '临时生命等于当前重伤值'],
    ['PrP', '坚韧活力 Relentless Surge', '你获得5 + 你体质调整值的临时生命值。', '临时生命 9'],
    ['PH2', '星海之风 Winds of the Astral Sea', '你传送4格。', '选择 4 格内合法落点'],
    ['HoFK', '晨雾步伐 Step of Morning Mist', '你传送最多5格，然后在所有防御上获得+5威能加值直到你下一回合结束', '传送后获得有期限的防御加值'],
    ['PH', '魔性坚韧 Fiendish Resilience', '你获得等于5 + 你的体质调整值的临时生命值。','临时生命 9'],
    ['PH3', '灵能活力 Psionic Vigor', '你获得等同于5 + 你魅力调整值的临时生命值。','临时生命 7'],
  ]) {
    const card = powers.find(p => p.id === id && p.source === source)
    assert.equal(card?.range, '自身')
    assert.ok(card.details.includes('<td>' + expectedText + '</td>'))
    const page = await browser.newPage({ viewport: { width: 1600, height: 960 } })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('dialog', async d => { errors.push(d.message()); await d.dismiss() })
    page.setDefaultTimeout(10000)
    await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json(\?|$)/, r =>
      r.fulfill({ json: r.request().url().includes('creature-class.json') ? {} : [] }))
    await page.goto(server.resolvedUrls.local[0])
    const char = await page.evaluate(async () => (await import('/src/4ebuild/sheet/character.ts')).defaultCharacter())
    char.name = '测试施法者'
    char.level = Number(card.level) || 22
    char.abilities = char.abilityBase = { str: 12, dex: 10, con: 18, int: 18, wis: 12, cha: 14 }
    char.powerSlots[card.usage === 'at-will' ? 'atWill' : card.usage] = [card.id]
    const actor = { name: char.name, cid: 'pc', kind: 'pc', team: 'A', hp: 65, maxHp: 80, tempHp: 0,
      bloodied: 40, size: 1, ac: 20, fort: 20, ref: 20, will: 20, init: 5, initResult: 20,
      speed: 6, conditions: [], pos: { x: 2, y: 3 }, attacks: [], rawChar: char }
    const encounter = { version: 1, combatants: [actor], map: { cols: 12, rows: 10 }, turnOrder: ['pc'], round: 1, turnIndex: 0, phase: 'action' }
    await page.locator('input[accept=".json,application/json"]').first().setInputFiles({
      name: '匿名.enc.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(encounter)) })
    const state = () => page.evaluate(async () => {
      await window.__FIGHTFLOW_HOT__.save()
      const { loadHotSession } = await import('/src/storage/hotSession.ts')
      const { snapshot: { combatants: [c] }, undo } = await loadHotSession()
      return { hp: c.hp, bloodied: c.bloodied, con: c.rawChar.abilities.con, tempHp: c.tempHp, pos: c.pos, uses: c.powerUses ?? {},
        defenses: [c.ac, c.fort, c.ref, c.will], budget: c.actionBudget, depth: undo.length, effects: c.effects ?? [] }
    })
    const token = page.locator('.es-token').filter({ hasText: char.name })
    await token.waitFor({ timeout: 25000 })
    const before = await state()
    assert.ok(before.bloodied > 0)
    if (source === 'PrP') assert.equal(before.con, 18)
    assert.equal(before.tempHp, 0)
    const preview = page.getByRole('region', { name:'威能效果预览' })
    const teleport = expectedText.includes('传送')
    const record = preview.getByRole('button',{name:teleport?'选择传送落点':'确认并应用'})
    const cell = x => page.locator('.es-cell').nth(3*12+x)
    for (const cancel of [true, false]) {
      await token.click()
      await page.locator('.gl-chip').filter({ hasText: card.name }).locator('.gl-chip-atk').click()
      await record.waitFor()
      assert.ok((await preview.textContent()).replace(/\s/g, '').includes(expectedText.replace(/\s/g, '')))
      if (teleport) {
        await record.click()
        await cell(10).click()
        assert.deepEqual(await state(),before)
        if(cancel) await cell(4).click({button:'right'})
        else await cell(4).click()
      } else if (cancel) await preview.getByText('取消', { exact: true }).click()
      else await record.evaluate(el=>{el.click();el.click()})
      await record.waitFor({ state: 'hidden' })
      if (!cancel) {
        const after = await state()
        assert.equal(after.depth, before.depth + 1)
        assert.equal(after.uses['pcp-' + id], 1)
        assert.equal(after.budget[teleport?'move':'minor'],false)
        assert.equal(after.hp,before.hp)
        assert.deepEqual(after.pos,teleport?{x:4,y:3}:before.pos)
        assert.equal(after.tempHp,teleport?0:id.startsWith('不竭耐力')?before.bloodied:id.startsWith('灵能活力')?7:9)
        if(source==='HoFK'){
          assert.equal(after.effects.length,1)
          assert.deepEqual(after.effects[0].defMods,{ac:5,fort:5,ref:5,will:5})
          assert.equal(after.effects[0].manualTimer.owner,'pc')
        }else assert.deepEqual(after.effects,before.effects)
        evidence.push({id,source,expected,tempHp:after.tempHp,pos:after.pos,bloodied:after.bloodied,con:after.con,uses:after.uses['pcp-'+id]})
        console.log('正式效果通过',source,card.name,expected)
        await page.keyboard.press('Control+z')
      }
      assert.deepEqual(await state(), before)
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally {
  await browser?.close()
  await server.close()
}
console.log(JSON.stringify(evidence))
