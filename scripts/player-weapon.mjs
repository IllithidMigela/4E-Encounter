// node scripts/player-weapon.mjs --pw=../.workbuddy/tools/ui-test/node_modules/playwright-core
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
  for(const [id,usage] of [['毁灭之路 Path of Destruction','daily'],['规避攻击 Evasive Strike','encounter']]){
    const card=powers.find(x=>x.id===id)
    const name=card.name
    const page=await browser.newPage({viewport:{width:1600,height:960}})
    page.setDefaultTimeout(6000)
    const errors=[]
    page.on('dialog',d=>{
      if(d.message().startsWith('仅提供主攻击检定')) return d.accept()
      errors.push(d.message())
      return d.dismiss()
    })
    page.on('pageerror',e=>errors.push(e.message))
    await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json/,route=>route.fulfill({json:route.request().url().endsWith('creature-class.json')?{}:[]}))
    await page.goto(server.resolvedUrls.local[0])
    const combatants=['施法者','近靶','远靶'].map((name,i)=>({
      name,cid:'t'+i,kind:i?'monster':'pc',team:i===0?'A':'B',hp:80,maxHp:80,tempHp:0,
      bloodied:40,size:1,ac:13,fort:13,ref:13,will:13,init:5,initResult:20-i,speed:6,
      conditions:[],pos:{x:[2,3,8][i],y:3},attacks:[]
    }))
    combatants[0].rawChar={...await page.evaluate(async()=> (await import('/src/4ebuild/sheet/character.ts')).defaultCharacter()),name:'施法者',level:10,abilities:{str:12,dex:22,con:10,int:18,wis:18,cha:10},
      powerSlots:{atWill:[],encounter:[],daily:[],utility:[],special:[],[usage]:[card.id]}}
    const char=combatants[0].rawChar
    char.abilityBase=char.abilities
    char.baseItems=['w:战斧 Battleaxe','w:长弓 Longbow']
    for(const rows of [char.combatMods.attacks,char.combatMods.damages]){
      Object.assign(rows[0],{ability:'str',profImplement:true})
      rows[1]={...rows[0],ability:'dex',enhanceSlot:1,profSlot:1}
    }
    combatants[0].attacks=['近战1','远程20'].map((range,i)=>({
      key:i?'basic-ranged':'basic-melee',name:range,kind:'standard',range,target:'一个生物',attack:0,defense:'ac',damageExpr:'1d10'
    }))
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
    const before=await state()
    const choices=page.locator('.ff-augment-choice')
    await chip.click()
    assert.deepEqual((await choices.allInnerTexts()).map(x=>x.split('\n')[1]),[
      '近战1 · 一个生物 · 攻击 +6 · 伤害 2d10+1','远程20 · 一个生物 · 攻击 +11 · 伤害 2d10+6'
    ])
    await page.getByRole('dialog').getByText('取消').click()
    assert.deepEqual(await state(),before)
    for(const [i,cancel] of [[1,true],[0,false],[1,false]]){
      await chip.click()
      await choices.nth(i).click()
      await page.evaluate(()=>{Math.random=()=>.65})
      await token(i+1).click()
      await apply.waitFor()
      assert.equal(await page.locator('.es-settle-row-plus').first().innerText(),i?'+11':'+6')
      assert.equal(await page.locator('.es-settle-range').innerText(),(i?'远程20':'近战1')+' · 一个生物')
      assert.equal(await page.locator('.es-settle-row-name').innerText(),combatants[i+1].name)
      if(cancel){
        await page.locator('.es-settle-cancel').click()
      }else{
        await apply.click()
        assert.deepEqual(await state(),{hp:i?[80,60]:[65,80],uses:{['pcp-'+id]:1},standard:false,depth:before.depth+1})
        await page.keyboard.press('Control+z')
      }
      assert.deepEqual(await state(),before)
      await token(0).click()
    }
    assert.deepEqual(errors,[])
    console.log(card.source,id,'近战1 +6 扣15，远程20 +11 扣20，选择及结算取消、单次消耗、撤回通过')
    await page.close()
  }
}finally{
  await browser.close()
  await server.close()
}
