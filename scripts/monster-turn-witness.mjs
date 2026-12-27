// node scripts/monster-turn-witness.mjs。开发版独立浏览器上下文，逐卡核对库源、原文、结算、撤回和重放。
import { createServer } from 'vite'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('../.workbuddy/tools/ui-test/node_modules/playwright-core')
const json = file => JSON.parse(readFileSync(file,'utf8'))
const cards = json('public/data/creature.json').filter(c=>c.source==='MM')
const classes = json('public/data/creature-class.json')
const cases = [
  ['恶鬼法师','Oni Mage [MM]',5],
  ['大烈焰颅骨','Great Flameskull [MM]',10],
  ['神佣兵剑术大师','Marut Blademaster [MM]',20],
]
const server = await createServer({server:{host:'127.0.0.1',port:0,open:false}})
const browser = await chromium.launch({channel:'msedge'})
try {
  await server.listen()
  for (const [name,id,amount] of cases) {
    const matches=cards.filter(c=>c.id===id && c.name===name)
    assert.equal(matches.length,1)
    assert.equal(matches[0].source,'MM')
    await verify(matches[0],amount)
  }
  await verifyCombinations()
} finally {
  await browser.close()
  await server.close()
}

async function verify(monster,amount) {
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
    ac:16,ref:20,fort:20,will:20,init:100,initResult:null,speed:6,conditions:[],pos:{x:16,y:3},attacks:[]}
  const data = {version:1,combatants:[target],map:{cols:18,rows:10},turnOrder:[],round:1,turnIndex:0,phase:'setup'}
  await page.locator('input[accept=".json,application/json"]').first().setInputFiles({
    name:'木靶.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  const token = n=>page.locator('.es-token').filter({hasText:n})
  await token(target.name).waitFor({timeout:20000})
  await page.locator('.es-setup-tab').filter({hasText:'怪物'}).first().click()
  await page.locator('.es-mon .es-search').fill(name)
  const item = page.locator('.es-mon .es-library-item').filter({hasText:name})
  assert.match(await item.locator('.es-library-item-book').innerText(),/^MM(?: \+\d+)?$/)
  await item.click()
  await page.locator('.es-cell').nth(3*18+5).click()
  await token(name).waitFor()
  await page.getByRole('button',{name:/投掷先攻/}).first().click()
  const cell = page.locator('tr').filter({hasText:name}).locator('td.c-hp').first()
  const state = ()=>page.evaluate(async()=>{
    if (!await window.__FIGHTFLOW_HOT__.save()) throw Error('未能保存回合')
    const {loadHotSession} = await import('/src/storage/hotSession.ts')
    const {snapshot,log} = await loadHotSession()
    const a = snapshot.combatants.find(c=>c.kind==='monster')
    const power = a.attacks.find(p=>p.turnResponse)
    return {id:a.id,cid:a.cid,rule:power?.turnResponse,raw:a.rawText,actor:snapshot.turnOrder[snapshot.turnIndex],
      hp:a.hp,max:a.maxHp,count:a.turnResponseHistory?.[power?.key]?.count,source:power?.effectText,
      logs:log.filter(e=>e.text.includes('【再生】 回合开始第')).map(e=>e.text)}
  })
  await cell.click()
  const input=page.locator('.es-roster-hp-exact input')
  await input.fill('-25')
  await input.press('Enter')
  await page.locator('.es-roster-pop-close').click()
  const before=await state()
  assert.equal(before.id,monster.id)
  assert.equal(before.raw,monster.sourceText)
  assert.equal(before.actor,target.cid)
  assert.equal(before.hp,before.max-25)
  assert.deepEqual(before.rule,{event:'turnStart',when:{},target:'holder',
    effects:[{op:'heal',amount}],duration:'keep'})
  const finish=async()=>{
    await page.locator('.es-init-next').click()
    await cell.locator('b').filter({hasText:String(before.hp+amount)}).waitFor()
    const after=await state()
    assert.equal(after.actor,before.cid)
    assert.equal(after.hp,before.hp+amount)
    assert.equal(after.count,1)
    assert.deepEqual(after.logs,[name+'【再生】 回合开始第 1 次触发，治疗 HP '+before.hp+' → '+after.hp+'。原文「'+before.source+'」'])
    return after
  }
  const after=await finish()
  await page.keyboard.press('Control+z')
  await cell.locator('b').filter({hasText:String(before.hp)}).waitFor()
  assert.deepEqual(await state(),before)
  assert.deepEqual(await finish(),after)
  assert.deepEqual(errors,[])
  console.log(monster.id,after.rule.event,after.rule.effects.map(e=>e.op).join(' → '),after.logs[0],'撤回',before.hp,'重放',after.hp)
  await page.close()
}

// 临时卡只换数据。使用 MM2 原卡的翻滚和刺拳驱动移动、命中，新增的三个特性不算原文识别。
async function verifyCombinations(){
  const source=json('public/data/creature.json').filter(c=>c.source==='MM2' && c.id==='石拳防御者 Stonefist Defender')
  assert.equal(source.length,1)
  const {parseMonsterLibrary}=await server.ssrLoadModule('/src/monsterParse.ts')
  const [card]=parseMonsterLibrary(source,classes)
  const rule=(event,target,effects)=>({
    key:event,name:event,kind:event==='enterAura'?'aura':'trait',range:event==='enterAura'?'灵气1':'',
    effectText:'临时验证',attack:null,target:'',damageExpr:'',defense:'ac',
    turnResponse:{event,target,effects,duration:'keep',when:{}},
  })
  const actor={...card,cid:'actor',team:'red',hp:card.maxHp-15,pos:{x:1,y:3},initResult:null,conditions:[],
    attacks:[...card.attacks,rule('turnStart','holder',[{op:'heal',amount:3}]),
      rule('hit','holder',[{op:'modifier',stat:'damage',value:2},{op:'condition',condition:'deafened'},{op:'heal',amount:5}])]}
  const target={cid:'dummy',kind:'pc',team:'blue',name:'木靶',hp:100,maxHp:100,bloodied:50,tempHp:0,
    pos:{x:4,y:3},size:1,init:100,initResult:null,ac:5,fort:5,will:5,ref:5,speed:6,conditions:[],
    attacks:[rule('enterAura','enemy',[{op:'condition',condition:'slowed'},{op:'modifier',stat:'attack',value:-2}])]}
  const page=await browser.newPage({viewport:{width:1600,height:960}})
  page.setDefaultTimeout(6500)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',async d=>{errors.push(d.message());await d.dismiss()})
  await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json/,route=>route.fulfill({json:[]}))
  await page.goto(server.resolvedUrls.local[0])
  const data={version:1,combatants:[actor,target],map:{cols:12,rows:10},turnOrder:[],round:1,turnIndex:0,phase:'setup'}
  await page.locator('input[accept=".json,application/json"]').first().setInputFiles({
    name:'组合.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  const token=n=>page.locator('.es-token').filter({hasText:n})
  await token(actor.name).waitFor()
  await page.getByRole('button',{name:/投掷先攻/}).first().click()
  const state=()=>page.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
    if(!await window.__FIGHTFLOW_HOT__.save())throw Error('未完成')
    const {loadHotSession}=await import('/src/storage/hotSession.ts')
    const {snapshot:s,log}=await loadHotSession()
    const c=s.combatants.find(c=>c.cid==='actor'), t=s.combatants.find(c=>c.cid==='dummy')
    return {pos:c.pos,hp:c.hp,target:t.hp,conditions:c.conditions,history:[c.turnResponseHistory,t.turnResponseHistory],
      effects:c.effects??[],logs:log.map(l=>l.text).filter(x=>x.includes('临时验证'))}
  })
  const power=async name=>{
    await token(actor.name).click()
    const p=card.attacks.find(p=>p.name===name)
    await page.locator('.wst-power[data-ability="'+p.monsterSource.ordinal+'"]').click()
  }
  const replay=async(run,check)=>{
    const before=await state()
    await run()
    const after=await state()
    check(after)
    assert.equal(after.logs.length,before.logs.length+1)
    await page.keyboard.press('Control+z')
    assert.deepEqual(await state(),before)
    await run()
    assert.deepEqual(await state(),after)
    console.log(after.logs.at(-1),'撤回、重放一致')
  }
  await replay(()=>page.locator('.es-init-next').click(),s=>{
    assert.equal(s.hp,actor.hp+3)
    assert.match(s.logs.at(-1),/回合开始.*治疗 HP/)
  })
  await replay(async()=>{
    await power('翻滚')
    await page.locator('.es-cell').nth(3*12+3).click()
  },s=>{
    assert.deepEqual(s.pos,{x:3,y:3})
    assert.ok(s.conditions.includes('slowed'))
    assert.equal(s.effects.find(e=>e.atkMods)?.atkMods,-2)
    assert.match(s.logs.at(-1),/进入灵气.*迟缓.*→.*攻击骰-2/)
  })
  await replay(async()=>{
    await power('刺拳')
    await page.evaluate(()=>{window.originalRng=Math.random;Math.random=()=>0.55})
    await page.locator('.es-token-pc.es-token-aim-ok').click()
    await page.locator('.es-settle-apply').waitFor()
    await page.evaluate(()=>{Math.random=window.originalRng;delete window.originalRng})
    await page.locator('.es-settle-apply').click()
    await page.locator('.es-settle-apply').waitFor({state:'hidden'})
  },s=>{
    assert.ok(s.target<target.hp)
    assert.equal(s.hp,actor.hp+8)
    assert.ok(s.conditions.includes('deafened'))
    assert.equal(s.effects.find(e=>e.dmgMods)?.dmgMods,2)
    assert.match(s.logs.at(-1),/攻击命中.*伤害骰\+2.*→.*耳聋.*→.*治疗 HP/)
  })
  assert.deepEqual(errors,[])
  await page.close()
}
