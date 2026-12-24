// node scripts/player-primary.mjs --pw=../.workbuddy/tools/ui-test/node_modules/playwright-core
import {createServer} from 'vite'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.argv.find(x=>x.startsWith('--pw='))?.slice(5) || 'playwright')
const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}})
const browser=await chromium.launch({channel:'msedge'})
try{
  await server.listen()
  const powers=JSON.parse(readFileSync('public/data/categories/power.json','utf8'))
  for(const [id,radius,first,second] of [['力场球 Force Orb',1,12,7],['链焰 Chainfire',2,12,8]]){
    const card=powers.find(x=>x.id===id)
    const name=card.name
    const page=await browser.newPage({viewport:{width:1600,height:960}})
    page.setDefaultTimeout(6000)
    const errors=[]
    page.on('dialog',d=>{errors.push(d.message());d.dismiss()})
    page.on('pageerror',e=>errors.push(e.message))
    await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json/,route=>route.fulfill({json:route.request().url().endsWith('creature-class.json')?{}:[]}))
    await page.goto(server.resolvedUrls.local[0])
    const combatants=['施法者','主靶','次靶','友军','远敌'].map((name,i)=>({
      name,cid:'t'+i,kind:i?'monster':'pc',team:i===0||i===3?'A':'B',hp:80,maxHp:80,tempHp:0,
      bloodied:40,size:1,ac:13,fort:13,ref:13,will:13,init:5,initResult:20-i,speed:6,
      conditions:[],pos:{x:[2,6,6+radius,6,10][i],y:i===3?4:3},attacks:[]
    }))
    combatants[0].rawChar={...await page.evaluate(async()=> (await import('/src/4ebuild/sheet/character.ts')).defaultCharacter()),name:'施法者',level:10,abilities:{str:10,dex:10,con:10,int:18,wis:18,cha:10},
      powerSlots:{atWill:[],encounter:[card.id],daily:[],utility:[],special:[]}}
    const data={version:1,combatants,map:{cols:12,rows:10},turnOrder:combatants.map(c=>c.cid),round:1,turnIndex:0,phase:'action'}
    await page.locator('input[accept=".json,application/json"]').first().setInputFiles({name:'匿名.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
    const token=i=>page.locator('.es-token').filter({hasText:combatants[i].name})
    await token(0).click()
    const chip=page.locator('.gl-chip').filter({hasText:name}).locator('.gl-chip-atk')
    const state=()=>page.evaluate(async()=>{
      await window.__FIGHTFLOW_HOT__.save()
      const {loadHotSession}=await import('/src/storage/hotSession.ts')
      const {snapshot:{combatants:c},undo}=await loadHotSession()
      return {hp:c.slice(1).map(x=>x.hp),uses:c[0].powerUses??{},standard:c[0].actionBudget?.standard??true,depth:undo.length}
    })
    const apply=page.locator('.es-settle-apply')
    const aim=async sample=>{
      await chip.click()
      await page.evaluate(n=>{window.rng=Math.random;Math.random=()=>n},sample)
      await token(1).click()
      await apply.waitFor()
      assert.deepEqual(await page.locator('.es-settle-row-name').allInnerTexts(),['主靶'])
      await apply.click()
    }
    const undo=()=>page.keyboard.press('Control+z')
    const before=await state()
    const paid={uses:{['pcp-'+id]:1},standard:false}
    const spent={...paid,hp:[80-first,80,80,80],depth:before.depth+1}
    await aim(.65)
    await apply.waitFor()
    assert.deepEqual(await page.locator('.es-settle-row-name').allInnerTexts(),['次靶'])
    await apply.click()
    assert.deepEqual(await state(),{...paid,hp:[80-first,80-second,80,80],depth:before.depth+2})
    await undo()
    assert.deepEqual(await state(),spent)
    await undo()
    const restored=async()=>{
      const now=await state()
      assert.equal(now.uses['pcp-'+id]??0,0)
      assert.equal(now.standard,true)
      assert.deepEqual(now.hp,before.hp)
      assert.equal(now.depth,before.depth)
    }
    await restored()
    await token(0).click()
    await aim(.10)
    await page.locator('.es-settle-apply').waitFor({state:'hidden'})
    assert.deepEqual(await state(),{...paid,hp:before.hp,depth:before.depth+1})
    await undo()
    await restored()
    assert.deepEqual(errors,[])
    console.log(card.source,card.id,'主次命中',first,second,'主失手不发动，动作、次数及分段撤回通过')
    await page.close()
  }
}finally{
  await browser.close()
  await server.close()
}
