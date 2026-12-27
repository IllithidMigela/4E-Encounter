// node scripts/monster-reach-witness.mjs [creature.json] [--fill]。独立浏览器，不写入用户存档。
// 每次由原卡重新解析；用正式借机面板固定骰值，验证同一移动的撤回和重放。
import {createServer} from 'vite'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)('../.workbuddy/tools/ui-test/node_modules/playwright-core')
const read=f=>JSON.parse(readFileSync(f,'utf8'))
const args=process.argv.slice(2)
const library=read(args.find(a=>a!=='--fill')??'public/data/creature.json').filter(c=>['MM','MM2','MM3'].includes(c.source))
const classes=read('public/data/creature-class.json')
const cases=args.includes('--fill')?[
  ['MM','骨爪',3],['MM','战争巨魔',2],['MM','大地精枪矛兵',2],
]:[
  ['MM','大地精枪矛兵',2],['MM','位移兽',2],['MM2','英雄杀手多头蛇蜥',3],
  ['MM2','英雄杀手多头蛇蜥',2,'触及范围（3 格）','触及范围（2 格）'],
  // 冻结后只追加数据。三张命中无需附带裁决，另留整册 MM3 验证失手仍扣借机。
  ['MM','火吻多头蛇蜥',2],['MM2','碎骨者骷髅',2],['MM2','成年银龙',2],
  ['MM3','海巨妖',3],['MM3','食人魔无畏者',2],['MM3','星辰巨妖',4],
]
const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}})
const browser=await chromium.launch({channel:'msedge'})
try {
  await server.listen()
  const {parseMonsterLibrary}=await server.ssrLoadModule('/src/monsterParse.ts')
  for (const [book,name,n,from,to] of cases) {
    const entries=library.filter(c=>c.source===book && c.name===name)
    assert.equal(entries.length,1,name)
    const entry={...entries[0]}
    if (from) {
      assert.equal(entry.sourceText.split(from).length,2)
      entry.sourceText=entry.sourceText.replace(from,to)
    }
    const [owner]=parseMonsterLibrary([entry],classes)
    assert.equal(owner.rawText,entry.sourceText)
    const rule=owner.attacks.find(p=>p.opportunityReach)
    assert.equal(rule?.opportunityReach,n,name)
    const page=await browser.newPage({viewport:{width:1680,height:1000}})
    try {
      const log=await verify(page,entry,owner,rule,n,book==='MM3'?1:19)
      console.log('|'+[book+' '+name+(from?'（变参）':''),rule.effectText,log].join('|')+'|')
    } finally {await page.close()}
  }
} finally {await browser.close();await server.close()}

async function verify(page,entry,owner,rule,n,d20) {
  const errors=[]
  page.setDefaultTimeout(7000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',async d=>{errors.push(d.message());await d.dismiss()})
  await page.addInitScript(()=>localStorage.setItem('es.settings',JSON.stringify({auto:{trigger:{oppResolve:false}}})))
  await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json/,route=>{
    const file=new URL(route.request().url()).pathname.split('/').pop()
    return route.fulfill({json:file==='creature.json'?[entry]:file==='creature-class.json'?{[entry.name]:classes[entry.name]}:[]})
  })
  await page.goto(server.resolvedUrls.local[0])
  const enemy={...owner,cid:'guard',hp:owner.maxHp,conditions:[],initResult:null,pos:{x:1,y:3}}
  const x=owner.size+n
  const mover={name:'木靶',cid:'target',kind:'pc',hp:100,maxHp:100,tempHp:0,bloodied:50,size:1,
    ac:16,ref:16,fort:16,will:16,init:100,initResult:null,speed:6,conditions:[],pos:{x,y:3},attacks:[]}
  const data={version:1,combatants:[enemy,mover],map:{cols:14,rows:10},turnOrder:[],round:1,turnIndex:0,phase:'setup'}
  const token=name=>page.locator('.es-token').filter({hasText:name})
  const state=()=>page.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    if (!await window.__FIGHTFLOW_HOT__.save()) throw Error('移动未结束')
    const {loadHotSession}=await import('/src/storage/hotSession.ts')
    const {snapshot:s,log,undo}=await loadHotSession()
    const target=s.combatants.find(c=>c.cid==='target'), guard=s.combatants.find(c=>c.cid==='guard')
    return {actor:s.turnOrder[s.turnIndex],hp:target.hp,pos:target.pos,move:target.actionBudget.move,
      oa:guard.actionBudget.opportunity,depth:undo.length,logs:log.map(e=>e.text).filter(t=>t.includes('借机攻击：'))}
  })
  await page.locator('input[accept=".json,application/json"]').first().setInputFiles({
    name:'借机.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  await token(mover.name).waitFor({timeout:20000})
  await page.getByRole('button',{name:/投掷先攻/}).first().click()
  await token(owner.name).click()
  const power=p=>page.locator('.wst-power[data-ability="'+p.monsterSource.ordinal+'"]')
  assert.ok((await power(rule).innerText()).includes('已识别 · 借机 '+n+' 格'))
  const rejected=owner.attacks.find(p=>p.attack===null && !p.attackVar && p.coverage==='manual')
  if (rejected) assert.ok((await power(rejected).innerText()).includes('需 DM 裁决'))
  await token(mover.name).click()
  const before=await state()
  assert.deepEqual(before,{actor:'target',hp:100,pos:mover.pos,move:true,oa:true,depth:before.depth,logs:[]})
  const move=async()=>{
    await token(mover.name).hover()
    const end=await page.locator('.es-cell').nth(3*14+x+2).boundingBox()
    await page.mouse.down()
    await page.waitForTimeout(400)
    await page.mouse.move(end.x+end.width/2,end.y+end.height/2,{steps:5})
    await page.mouse.up()
    await page.locator('.es-move-confirm').click()
    await page.locator('.es-settle-row-edit input[type=number]').fill(String(d20))
    await page.locator('.es-settle-row-edit input[type=text]').fill('12')
    await page.locator('.es-settle-apply').click()
    await page.locator('.es-move-confirm').waitFor({state:'hidden'})
    const after=await state()
    assert.equal(after.logs.length,1)
    assert.ok(after.logs[0].startsWith('威胁触及 '+n+' 格 · '))
    assert.ok(after.logs[0].includes(owner.name+' 对 木靶 借机攻击：d20 '+d20+' '))
    assert.ok(after.logs[0].endsWith(d20===1?'未命中。':'命中 12 点伤害。'))
    assert.deepEqual(after,{actor:'target',hp:d20===1?100:88,pos:{x:x+2,y:3},move:false,oa:false,depth:before.depth+1,logs:after.logs})
    return after
  }
  const after=await move()
  await page.keyboard.press('Control+z')
  const undone=await state()
  assert.deepEqual(undone,before)
  assert.deepEqual(await move(),after)
  assert.deepEqual(errors,[])
  return after.logs[0]+' HP '+before.hp+' → '+after.hp+'，撤回 '+undone.hp+'，重放 '+after.hp+'。'
}
