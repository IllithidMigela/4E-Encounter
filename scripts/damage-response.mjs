// node scripts/damage-response.mjs --pw=../.workbuddy/tools/ui-test/node_modules/playwright-core
import {createServer} from 'vite'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.argv.find(x=>x.startsWith('--pw='))?.slice(5) || 'playwright')
const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}})
const browser=await chromium.launch({channel:'msedge'})
const entries=key=>JSON.parse(readFileSync('public/data/categories/'+key+'.json','utf8'))
const power=entries('power').find(p=>p.source==='PH' && p.name==='冷冻射线')
const feat=entries('feat').find(p=>p.source==='Dragon' && p.nameEn?.startsWith('Heavenly Heritage'))
const race=entries('race').find(p=>p.source==='PH2' && p.nameEn==='Deva')
const rule={id:'增量转授',event:'takeDamage',when:{recipient:'holder',types:['acid']},steps:[
  {id:'gain',op:'gainResource',target:'holder',resourceId:'储备',amount:{event:'amount'}},
  {id:'share',op:'setTempHp',target:{around:'holder',relation:'ally',radius:1},
    when:{value:{step:'gain',field:'full'},atLeast:1},amount:{step:'gain',field:'delta'}}
]}
// 相同初始状态、同一界面和提交逻辑，只换受益关系与操作种类。
const variant=structuredClone(rule)
variant.steps[1].target.relation='enemy'
variant.steps[1].op='heal'
try{
  await server.listen()
  for(const binding of [rule,variant]){
    const page=await browser.newPage({viewport:{width:1600,height:960}})
    page.setDefaultTimeout(6000)
    const errors=[],dialogs=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('dialog',async d=>{dialogs.push(d.message());await d.accept()})
    await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json/,route=>
      route.fulfill({json:route.request().url().endsWith('creature-class.json')?{}:[]}))
    await page.goto(server.resolvedUrls.local[0])
    const combatants=['施法者','受击者','邻近盟友'].map((name,i)=>({
      name,cid:'d'+i,kind:'pc',team:i?'B':'A',hp:50,maxHp:80,tempHp:i===1?8:0,
      bloodied:40,size:1,ac:25,fort:25,ref:25,will:25,init:5,initResult:20-i,speed:6,
      conditions:[],pos:{x:2+i,y:3},attacks:[]
    }))
    const blank=await page.evaluate(async()=> (await import('/src/4ebuild/sheet/character.ts')).defaultCharacter())
    for(const c of combatants.slice(0,2)){
      const char=c.rawChar=structuredClone(blank)
      char.name=c.name
      char.level=20
      char.hpBonus=70
      char.hpNow={max:50}
      char.abilityBase={str:12,dex:10,con:10,int:18,wis:16,cha:18}
      char.abilities=char.abilityBase
    }
    combatants[0].rawChar.powerSlots.atWill=[power.id]
    Object.assign(combatants[1].rawChar,{featSlots:[feat.id],raceId:race.id,raceAbility2Choice:'int'})
    combatants[1].damageResponses=[binding]
    combatants[1].customResources={储备:{current:3,max:5}}
    const data={version:1,combatants,map:{cols:12,rows:10},turnOrder:combatants.map(c=>c.cid),round:1,turnIndex:0,phase:'action'}
    await page.locator('input[accept=".json,application/json"]').first().setInputFiles({
      name:'玩家.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
    const token=i=>page.locator('.es-token').filter({hasText:combatants[i].name})
    const state=()=>page.evaluate(async()=>{
      if(!await window.__FIGHTFLOW_HOT__.save())throw Error('战斗仍待决')
      const {loadHotSession}=await import('/src/storage/hotSession.ts')
      const {damageEvents}=await import('/src/battle/events.ts')
      const {snapshot:{combatants:list},undo}=await loadHotSession()
      const rows=undo.flatMap(u=>u.damages??(u.damage?[u.damage]:[]))
      return {life:list.map(c=>[c.hp,c.tempHp]),pool:list[1].customResources.储备.current,
        standard:list[0].actionBudget?.standard??true,uses:list[0].powerUses??{},
        depth:undo.length,events:[...damageEvents(undo)],responses:rows.flatMap(r=>r.responses??[])}
    })
    await token(0).waitFor({timeout:20000})
    const before=await state()
    const undo=async()=>{
      await page.keyboard.press('Control+z')
      assert.deepEqual(await state(),before)
    }
    if(binding===rule){
      await token(0).click()
      await page.locator('.gl-chip').filter({hasText:power.name}).locator('.gl-chip-atk').click()
      await page.evaluate(()=>{Math.random=()=>.65})
      await token(1).click()
      const apply=page.locator('.es-settle-apply')
      await apply.click()
      await page.locator('.es-oa-dialog').getByRole('button',{name:/跳过/}).click()
      await page.getByText(/结算效果（1 个目标）/).click()
      await page.keyboard.press('Control+z') // 先撤独立迟缓
      const s=await state()
      assert.equal(dialogs.length,1,JSON.stringify({dialogs,s,errors}))
      assert.ok(dialogs[0].includes(feat.fields.benefit))
      assert.deepEqual(s.life,[[50,0],[50,4],[50,0]])
      assert.equal(s.depth,1)
      assert.equal(s.standard,false)
      assert.deepEqual(s.uses,{})
      assert.equal(s.events.length,1)
      const e=s.events[0]
      assert.deepEqual([e.origin,e.source,e.cid,e.damageType,e.raw,e.amount,e.absorbed,e.hpLoss],
        ['attack','d0','d1','cold',8,8,8,0])
      assert.equal(s.responses[0].results[0].delta,4)
      await undo()
      console.log('PH 冷冻射线 → Dragon #374 天国传统，吸收 8，感知 +4，标准动作及有效历史撤回通过')
    }
    await page.getByRole('button',{name:'自动/手动'}).click()
    const form=page.locator('.quick-health')
    async function enter(type){
      await token(1).click({button:'right'})
      await form.getByLabel('伤害类型').selectOption(type)
      await form.getByLabel('快速记账数值').fill('8')
      assert.deepEqual(await state(),before)
    }
    const submit=async()=>{
      await form.evaluate(el=>{el.requestSubmit();el.requestSubmit()})
      await form.waitFor({state:'hidden'})
      const s=await state()
      assert.equal(s.events.length,1)
      const e=s.events[0]
      assert.deepEqual([e.origin,e.raw,e.source,e.amount,e.absorbed,e.hpLoss],['finalDamage',null,undefined,8,8,0])
      assert.equal(s.depth,1)
      assert.equal(s.standard,true)
      assert.deepEqual(s.uses,{})
      return s
    }
    if(binding===rule){
      for(const action of ['cancel','skip','accept']){
        await enter('cold')
        assert.ok((await form.innerText()).includes(feat.fields.benefit))
        if(action==='cancel'){
          await form.getByLabel('快速记账数值').press('Escape')
          assert.deepEqual(await state(),before)
          continue
        }
        if(action==='skip')await form.getByLabel(/本次跳过/).check()
        const s=await submit()
        assert.equal(s.life[1][1],action==='skip'?0:4)
        assert.equal(s.responses[0].status,action==='skip'?'skipped':'applied')
        await undo()
      }
      console.log('快速终值寒冰 8，同一专长取消、跳过、确认、重复提交、撤回通过')
    }
    await enter('acid')
    const s=await submit()
    assert.deepEqual(s.life,binding===rule?[[50,0],[50,0],[50,2]]:[[52,0],[50,0],[50,0]])
    assert.equal(s.pool,5)
    assert.deepEqual(s.responses[0].results.map(r=>r.delta),[2,2])
    await undo()
    assert.deepEqual(errors,[])
    console.log(binding.steps[1].target.relation,binding.steps[1].op,s.life,'储备 3→5，实际增量 2，撤回通过')
    await page.close()
  }
}finally{
  await browser.close()
  await server.close()
}
