// node scripts/level-hit.mjs --pw=../.workbuddy/tools/ui-test/node_modules/playwright-core
import {createServer} from 'vite'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {verifySourceEnd} from './source-end.mjs'
const {chromium}=createRequire(import.meta.url)(process.argv.find(x=>x.startsWith('--pw='))?.slice(5) || 'playwright')
const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}})
const browser=await chromium.launch({channel:'msedge'})
try{
  await server.listen()
  const powers=JSON.parse(readFileSync('public/data/categories/power.json','utf8'))
  // 固定随机数 .65 时 d6/d8/d10 分别为 4/6/7，智力与魅力修正为 +4/+5。
  for(const [source,name,type,low,high,slow] of [
    ['PH','冷冻射线','寒冰',8,13,true],
    ['Dragon','奥法长枪','雷鸣',6,12,true],
    ['PH2','强酸球','强酸',11,19,false],
  ]) for(const level of name==='冷冻射线'?[21,20,undefined]:[21,20]){
    const card=powers.find(x=>x.source===source && x.name===name)
    const page=await browser.newPage({viewport:{width:1600,height:960}})
    page.setDefaultTimeout(6000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json/,route=>route.fulfill({json:route.request().url().endsWith('creature-class.json')?{}:[]}))
    await page.goto(server.resolvedUrls.local[0])
    const combatants=['施法者','匿名靶'].map((name,i)=>({
      name,cid:'test'+i,kind:i?'monster':'pc',team:i?'B':'A',hp:80,maxHp:80,tempHp:0,
      bloodied:40,size:1,ac:25,fort:25,ref:25,will:25,init:5,initResult:20-i,speed:6,
      conditions:[],pos:{x:2+i,y:3},attacks:[]
    }))
    const char=await page.evaluate(async()=> (await import('/src/4ebuild/sheet/character.ts')).defaultCharacter())
    char.name='施法者'
    char.level=level
    char.abilityBase={str:12,dex:10,con:10,int:18,wis:12,cha:18}
    char.abilities=char.abilityBase
    char.powerSlots.atWill=[card.id]
    combatants[0].rawChar=char
    const data={version:1,combatants,map:{cols:12,rows:10},turnOrder:combatants.map(c=>c.cid),round:1,turnIndex:0,phase:'action'}
    await page.locator('input[accept=".json,application/json"]').first().setInputFiles({name:'匿名.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
    const token=i=>page.locator('.es-token').filter({hasText:combatants[i].name})
    const apply=page.locator('.es-settle-apply')
    const aim=async miss=>{
      await token(0).click()
      await page.locator('.gl-chip').filter({hasText:name}).locator('.gl-chip-atk').click()
      await page.evaluate(n=>{Math.random=()=>n},miss ? .05 : .65)
      await token(1).click()
      await apply.waitFor()
    }
    const state=()=>page.evaluate(async()=>{
      await window.__FIGHTFLOW_HOT__.save()
      const {loadHotSession}=await import('/src/storage/hotSession.ts')
      const {snapshot:{combatants:[a,b]},undo}=await loadHotSession()
      return {hp:b.hp,conditions:b.conditions,uses:a.powerUses??{},standard:a.actionBudget?.standard??true,depth:undo.length}
    })
    const damage=level===20?low:high
    await token(0).waitFor({timeout:20000})
    const before=await state()
    if(level===undefined){
      await token(0).click()
      let prompt=''
      page.once('dialog',async d=>{prompt=d.message(); await d.accept()})
      await page.locator('.gl-chip').filter({hasText:name}).locator('.gl-chip-atk').click()
      assert.match(prompt,/核对角色等级与伤害条件/)
      assert.equal(await page.getByText(/取消瞄准/).count(),0)
      assert.deepEqual(await state(),before)
      await page.close()
      continue
    }
    for(const miss of [true,false]){
      await aim(miss)
      assert.equal(before.standard,true)
      if(!miss) assert.equal(await page.locator('.es-settle-row-dmg').first().innerText(),damage+' 伤害 '+type)
      await apply.click()
      if(!miss && slow) await page.getByText(/结算效果（1 个目标）/).click()
      const after=await state()
      console.log(name,level,miss?'失手':'命中',after)
      const paid={hp:80-(miss?0:damage),conditions:[],uses:{},standard:false,depth:before.depth+1}
      if(!miss && slow){
        assert.deepEqual(after,{...paid,conditions:['slowed'],depth:paid.depth+1})
        await page.keyboard.press('Control+z')
      }
      assert.deepEqual(await state(),paid)
      await page.keyboard.press('Control+z')
      assert.deepEqual(await state(),before)
    }
    if(slow){
      await aim(false)
      await verifySourceEnd(page,aim,'slowed',false)
    }
    assert.deepEqual(errors,[])
    await page.close()
  }
}finally{
  await browser.close()
  await server.close()
}
