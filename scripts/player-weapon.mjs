// node scripts/player-weapon.mjs --pw=../.workbuddy/tools/ui-test/node_modules/playwright-core
// 加 --manual-only 仅验 PH 魔能爆的固定属性提示与手动结算。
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
  const weapon=[['近战1',6,'2d10+1',1,15],['远程20',11,'2d10+6',2,20]]
  for(const [id,usage,options] of [
    ['魔能爆 Eldritch Blast','atWill'],['魔能击 Eldritch Strike','atWill'],
    ['双月之触 Touch of the Two Moons','daily',[['近战1',6,'4d10+1',1,29,2],['近战1',11,'4d10+6',1,34,5]]],
    ['暗影长枪 Shadow Lance','encounter',[['远程10',11,'2d10+6',2,20],['远程10',6,'2d10+1',2,15]]],
    ['毁灭之路 Path of Destruction','daily',weapon],['规避攻击 Evasive Strike','encounter',weapon]
  ]){
    const blast=id==='魔能爆 Eldritch Blast'
    if(process.argv.includes('--manual-only') && !blast) continue
    const card=powers.find(x=>x.id===id)
    if(blast) assert.equal(card.source,'PH')
    const name=card.name
    const page=await browser.newPage({viewport:{width:1600,height:960}})
    page.setDefaultTimeout(6000)
    const errors=[],prompts=[]
    page.on('dialog',d=>{
      if(!options && d.type()==='confirm'){
        prompts.push(d.message())
        return prompts.length===1 ? d.dismiss() : d.accept()
      }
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
    Object.assign(char.abilities,{cha:12,con:22,int:22})
    char.abilityBase=char.abilities
    combatants[1].fort=14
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
    if(!options){
      for(let n=1;n<=2;n++){
        await chip.click()
        assert.equal(prompts.length,n)
        assert.match(prompts[n-1],/核对角色已选属性/)
        assert.match(prompts[n-1],/1级时.*不能再改变/)
        assert.equal(await page.getByText(/取消瞄准/).count(),0)
        assert.equal(await page.locator('.ff-augment-choice').count(),0)
        assert.equal(await apply.isVisible(),false)
        assert.deepEqual(await state(),before)
      }
      assert.deepEqual(errors,[])
      console.log(id,prompts[0].split('\n')[0])
      if(blast){
        const mode=page.getByRole('button',{name:'自动/手动'})
        await mode.click()
        assert.equal(await mode.getAttribute('aria-pressed'),'true')
        const snapshot=async()=>page.evaluate(async()=>{
          await window.__FIGHTFLOW_HOT__.save()
          const {loadHotSession}=await import('/src/storage/hotSession.ts')
          const {snapshot,log,links,undo}=await loadHotSession()
          // 选目标的提示会保留，只有行动记录属于这次结算。
          return {actions:log.filter(l=>l.phase==='action'),links,depth:undo.length,
            actors:snapshot.combatants.map(c=>({hp:c.hp,budget:c.actionBudget,uses:c.powerUses}))}
        })
        const start=await snapshot()
        assert.deepEqual(start.actions,[])
        assert.deepEqual(start.actors.slice(1).map(c=>c.hp),[80,80])
        const submit=page.getByRole('button',{name:'确认并记录'})
        for(const cancel of [true,false]){
          await chip.click()
          assert.equal(prompts.length,cancel?3:4)
          assert.match(prompts.at(-1),/核对角色已选属性/)
          assert.doesNotMatch(prompts.at(-1),/请切换到手动模式/)
          await token(2).click()
          await page.getByLabel('判定',{exact:true}).selectOption('命中')
          await page.getByLabel('最终伤害').fill('13')
          if(cancel){
            await page.locator('.manual-target').getByText('取消',{exact:true}).click()
            await submit.waitFor({state:'hidden'})
            assert.deepEqual(await snapshot(),start)
            await token(0).click()
            continue
          }
          await submit.click()
          await submit.waitFor({state:'hidden'})
          const result=await snapshot()
          const expected=structuredClone(start.actors)
          expected[2].hp=67
          assert.deepEqual(result.actors,expected)
          assert.equal(result.depth,start.depth+1)
          assert.equal(result.actions.length,1)
          const [hit]=result.actions
          assert.equal(hit.power,name)
          assert.equal(hit.act,'standard')
          assert.equal(hit.actorId,'t0')
          assert.deepEqual(hit.targetIds,['t2'])
          assert.equal(hit.tone,'hit')
          assert.match(hit.text,/远靶 · 命中 · 伤害 13$/)
          assert.equal(result.links.length,start.links.length+1)
          assert.equal(result.links.at(-1)[1],hit.undo)
          await page.keyboard.press('Control+z')
          assert.deepEqual(await snapshot(),start)
          assert.deepEqual(errors,[])
          console.log(hit.text,'取消无变化，预算与随意次数不变，单次撤回恢复血量和行动历史')
        }
      }
      await page.close()
      continue
    }
    const choices=page.locator('.ff-augment-choice')
    await chip.click()
    assert.deepEqual((await choices.allInnerTexts()).map(x=>x.split('\n')[1]),
      options.map(([range,attack,expr])=>range+' · 一个生物 · 攻击 +'+attack+' · 伤害 '+expr))
    await page.getByRole('dialog').getByText('取消').click()
    assert.deepEqual(await state(),before)
    const cases=[[1,true],[0,false],[1,false]]
    if(options[0][5]) cases.push([0,false,true],[1,false,true])
    for(const [i,cancel,miss] of cases){
      const [range,attack,,target,full,half]=options[i]
      await chip.click()
      await choices.nth(i).click()
      await page.evaluate(n=>{Math.random=()=>n},miss ? .05 : .65)
      await token(target).click()
      await apply.waitFor()
      assert.equal(await page.locator('.es-settle-row-plus').first().innerText(),'+'+attack)
      assert.equal(await page.locator('.es-settle-range').innerText(),range+' · 一个生物')
      assert.equal(await page.locator('.es-settle-row-name').innerText(),combatants[target].name)
      if(cancel){
        await page.locator('.es-settle-cancel').click()
      }else{
        await apply.click()
        const hp=[80,80]
        hp[target-1]-=miss?half:full
        assert.deepEqual(await state(),{hp,uses:{['pcp-'+id]:1},standard:false,depth:before.depth+1})
        assert.equal(await apply.isVisible(),false)
        await page.keyboard.press('Control+z')
      }
      assert.deepEqual(await state(),before)
      await token(0).click()
    }
    assert.deepEqual(errors,[])
    console.log(card.source,id,options,'选择及结算取消、单次消耗、撤回通过')
    await page.close()
  }
}finally{
  await browser.close()
  await server.close()
}
