// node scripts/monster-turn-witness.mjs。开发版独立浏览器上下文，按分册逐卡核对。
import { createServer } from 'vite'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('../.workbuddy/tools/ui-test/node_modules/playwright-core')
const json = file => JSON.parse(readFileSync(file,'utf8'))
const cards = json('public/data/creature.json').filter(c=>c.source==='MM')
const classes = json('public/data/creature-class.json')
const cases = [
  ['050-幼年白龙 Young White Dragon','晕眩','dazed'],
  ['055-死亡使者龙巫妖 Deathbringer Dracolich','震慑','stunned'],
  ['060-老年红龙 Elder Red Dragon','支配','dominated'],
]
const server = await createServer({server:{host:'127.0.0.1',port:0,open:false}})
const browser = await chromium.launch({channel:'msedge'})
try {
  await server.listen()
  for (const [file,label,status] of cases) {
    const [raw] = json('../怪物数据/mm1~3怪物/MM/'+file+'.json')
    assert.equal(raw.source,'MM')
    const monster = cards.find(c=>c.id===raw.title)
    assert.equal(monster.sourceText,raw.text.replace(/\{\{!!([^}]+)\}\}/g,(_,k)=>raw[k]??'').replace(/''HP''/g,"''生命值''"))
    await verify(monster,label,status)
  }
} finally {
  await browser.close()
  await server.close()
}

async function verify(monster,label,status) {
  const {name} = monster
  const page = await browser.newPage({viewport:{width:1600,height:960}})
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',async d=>{errors.push(d.message());await d.dismiss()})
  page.setDefaultTimeout(7000)
  await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json/,route=>{
    const file = new URL(route.request().url()).pathname.split('/').pop()
    return route.fulfill({json:file==='creature.json'?[monster]:file==='creature-class.json'?{[name]:classes[name]}:[]})
  })
  await page.goto(server.resolvedUrls.local[0])
  const target = {name:'木靶',cid:'test1',kind:'pc',hp:100,maxHp:100,tempHp:0,bloodied:50,size:1,
    ac:16,ref:20,fort:20,will:20,init:-20,initResult:null,speed:6,conditions:[],pos:{x:16,y:3},attacks:[]}
  const data = {version:1,combatants:[target],map:{cols:18,rows:10},turnOrder:[],round:1,turnIndex:0,phase:'setup'}
  await page.locator('input[accept=".json,application/json"]').first().setInputFiles({
    name:'木靶.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  const token = n=>page.locator('.es-token').filter({hasText:n})
  await token(target.name).waitFor({timeout:20000})
  await page.locator('.es-setup-tab').filter({hasText:'怪物'}).first().click()
  await page.locator('.es-mon .es-search').fill(name)
  const item = page.locator('.es-mon .es-library-item').filter({hasText:name})
  assert.equal(await item.locator('.es-library-item-book').innerText(),'MM')
  await item.click()
  await page.locator('.es-cell').nth(3*18+5).click()
  await token(name).waitFor()
  await page.getByRole('button',{name:/投掷先攻/}).first().click()
  const cell = page.locator('tr').filter({hasText:name}).locator('td.c-conds').first()
  await cell.click()
  const popup = page.locator('.es-roster-pop-cond')
  for (const value of [label,'倒地']) await popup.getByRole('button',{name:value,exact:true}).click()
  await popup.locator('.es-roster-pop-close').click()
  const state = ()=>page.evaluate(async()=>{
    if (!await window.__FIGHTFLOW_HOT__.save()) throw Error('未能保存回合')
    const {loadHotSession} = await import('/src/storage/hotSession.ts')
    const {snapshot,undo,log} = await loadHotSession()
    const a = snapshot.combatants.find(c=>c.kind==='monster')
    const power = a.attacks.find(p=>p.turnResponse)
    return {id:a.id,cid:a.cid,rule:power.turnResponse,raw:a.rawText,actor:snapshot.turnOrder[snapshot.turnIndex],depth:undo.length,
      conditions:a.conditions,count:a.turnResponseHistory?.[power.key]?.count,source:power.effectText,
      logs:log.filter(e=>e.text.includes('【行动恢复】 回合结束第')).map(e=>e.text)}
  })
  const reload = async expected=>{
    await page.reload()
    await token(name).waitFor({timeout:20000})
    assert.deepEqual(await state(),expected)
  }
  const before = await state()
  assert.equal(before.id,monster.id)
  assert.equal(before.raw,monster.sourceText)
  assert.equal(before.actor,before.cid)
  assert.deepEqual(before.rule,{event:'turnEnd',when:{},target:'holder',
    effect:{op:'removeCondition',conditions:['dazed','stunned','dominated']},duration:'keep'})
  assert.deepEqual(before.conditions,[status,'prone'])
  assert.ok((await cell.innerText()).includes(label))
  const finish = async()=>{
    await page.locator('.es-init-next').click()
    await cell.filter({hasText:label}).waitFor({state:'hidden'})
    const after = await state()
    assert.equal(after.actor,target.cid)
    assert.deepEqual(after.conditions,['prone'])
    assert.equal(after.count,1)
    assert.equal(after.depth,before.depth+1)
    assert.deepEqual(after.logs,[name+'【行动恢复】 回合结束第 1 次触发，终止'+label+'。原文「'+before.source+'」'])
    assert.equal((await cell.innerText()).trim(),'倒地')
    return after
  }
  const after = await finish()
  await reload(after)
  await page.keyboard.press('Control+z')
  assert.deepEqual(await state(),before)
  await reload(before)
  assert.deepEqual(await finish(),after)
  assert.deepEqual(errors,[])
  console.log(monster.id,after.rule.event,after.rule.target,after.rule.effect.op,after.logs[0],'保留倒地，重载、撤回、重载、重结算一致')
  await page.close()
}
