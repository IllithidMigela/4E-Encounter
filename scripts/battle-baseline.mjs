// Run from the project root with Playwright installed or --pw=<absolute Playwright module path>.
// Use --desktop for Electron. All data and downloads are isolated.
import { createRequire } from 'node:module'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
const { chromium, _electron } = createRequire(import.meta.url)(process.argv.find(a=>a.startsWith('--pw='))?.slice(5) || 'playwright')
const desktop = process.argv.includes('--desktop')
const server = await createServer({server:{host:'127.0.0.1',port:0,open:false}})
await server.listen()
const url = server.resolvedUrls.local[0]
const dir = await mkdtemp(join(tmpdir(),'fightflow-baseline-'))
let app
try {
  const launchDesktop=()=>_electron.launch({
    executablePath:createRequire(import.meta.url)('electron'),
    args:['--user-data-dir='+dir, 'desktop/main.cjs'],
    env:{...process.env,PORTABLE_EXECUTABLE_DIR:dir,FIGHTFLOW_DEV_URL:url}
  })
  app = desktop ? await launchDesktop() : await chromium.launch({channel:'msedge'})
  let page = desktop ? await app.firstWindow() : await (await app.newContext({viewport:{width:1600,height:960}})).newPage()
  if(desktop) assert.equal(await app.evaluate(({app})=>app.getPath('userData')),join(dir,'4E-FightFlow-Data'))
  else await page.goto(url)
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  page.on('dialog',d=>d.accept())
  const attack={key:'ice',name:'冰针',kind:'standard',range:'远程 10',target:'一个生物',attack:20,defense:'ac',damageExpr:'12',damageType:'cold',effectText:''}
  const combatants=['冬鸦','木靶','石靶'].map((name,i)=>({
    name,cid:'test'+i,kind:'monster',team:i?'B':'A',hp:40,maxHp:40,tempHp:i===1?3:0,
    resistances:{cold:i===1?5:0},bloodied:20,size:1,ac:10,fort:10,ref:10,will:10,
    init:5,initResult:20-i,speed:6,conditions:[],pos:{x:2+i*2,y:3},attacks:i?[]:[attack]
  }))
  const data={version:1,combatants,map:{cols:12,rows:10},turnOrder:combatants.map(c=>c.cid),round:1,turnIndex:0,phase:'action'}
  const upload=async obj=>page.locator('input[accept=".json,application/json"]').first().setInputFiles({name:'冰原.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj))})
  if(desktop) await app.evaluate(({session},path)=>session.defaultSession.on('will-download',(_,item)=>item.setSavePath(path)),join(dir,'sample.enc.json'))
  const click=async text=>page.getByText(text,{exact:true}).filter({visible:true}).first().click()
  combatants[1].attacks.push({...attack,key:'reply',name:'回声',kind:'immediate',attack:null,trigger:'你被攻击命中',range:'自身',effectText:'记录回声'})
  combatants[2].vulnerabilities={cold:6}
  combatants[2].immunities=['fire']
  combatants[0].attacks.push({...attack,key:'fire',name:'火针',damageType:'fire'})
  const shield=Number(process.argv.find(a=>a.startsWith('--shield='))?.split('=')[1]??0)
  if(process.argv.includes('--quick')){
    if(shield){
      const sample=JSON.parse(await readFile('docs/examples/stress-shield.enc.json','utf8'))
      const binding=sample.combatants[1].damageTrigger
      binding.effect.amount=shield
      combatants[1].damageTrigger=binding
      combatants[2].damageTrigger=binding
    }
    combatants[0].name='巨魔'
    combatants[1].name='鲜血魔像'
    combatants[1].attacks=[]
    attack.freq='每遭遇2次'
  }
  const partial=process.argv.includes('--partial')
  const mixed=process.argv.includes('--mixed')
  const area=process.argv.includes('--area')
  const multi=area||mixed||partial||process.argv.includes('--multi')
  const protect=partial||process.argv.includes('--protect')
  const autoPause=process.argv.includes('--pause-auto')
  const reaction=process.argv.includes('--reaction')
  const skipReaction=process.argv.includes('--skip-reaction')
  const pause=multi||reaction||autoPause||process.argv.includes('--pause')
  const interrupt=pause||protect||process.argv.includes('--interrupt')
  if(interrupt){
    await page.evaluate(oppResolve=>localStorage.setItem('es.settings',JSON.stringify({auto:{trigger:{oppResolve}}})),autoPause)
    await page.reload()
    attack.freq='每遭遇2次'
    combatants[1].attacks=[]
    combatants[2].pos={x:3,y:3}
    combatants[2].attacks=[{...attack,key:'bite',name:'反咬',kind:'immediate',trigger:'借机',range:'近战1',damageExpr:'5'}]
  }
  if(reaction){
    combatants[2].attacks=[]
    combatants[1].attacks=[{...attack,key:'reply',name:'回击',kind:'immediate',trigger:'被命中',damageExpr:'5'}]
    attack.effectSpecs=[{kind:'condition',condition:'slowed'}]
  }
  if(multi){
    const reply={...attack,key:'reply',name:'回击',kind:'immediate',trigger:'被命中',damageExpr:'5'}
    combatants[1].attacks=[reply]
    combatants[2].attacks=partial?[...combatants[2].attacks,reply]:[reply]
    if(mixed)combatants[2].ac=99
    attack.target=area?'区域内每个生物':'两个生物'
    if(area){attack.range='区域10爆发1';attack.damageExpr='1d6+10'}
    attack.effectSpecs=[{kind:'condition',condition:'slowed',when:'hit'},{kind:'condition',condition:'immobilized',when:'miss'}]
  }
  if(protect){
    attack.range='远程 3'
    combatants.push({...combatants[0],cid:'guard',name:'守卫',pos:{x:1,y:1},initResult:10,
      attacks:[{...attack,key:'guard',name:'援护',kind:'immediate',freq:'每日',trigger:'盟友遇险'}]})
    data.turnOrder.push('guard')
    data.zones=[7,50].map((damage,i)=>({id:'fire'+i,kind:'zone',cells:[(4+i)+',6'],
      source:{name:'火池',powerKey:'fire'},effect:{kind:'auto',target:{cid:'',conditions:[],damage,damageType:'fire'}},
      trigger:'enter',duration:'encounter',ownerCid:'test2'}))
  }
  const threshold=process.argv.includes('--threshold')
  const dual=(threshold || process.argv.includes('--dual')) && JSON.parse(await readFile(
    threshold?'docs/examples/threshold-shield.enc.json':'docs/examples/dual-shield.enc.json','utf8'))
  if(threshold && process.argv.includes('--five'))dual.combatants[1].damageTriggers[1].when.hpLossAtLeast=5
  const barrier=process.argv.includes('--barrier') && JSON.parse(await readFile('docs/examples/blood-barrier.enc.json','utf8'))
  if(barrier){
    const amount=barrier.combatants[1].damageTriggers[0].effect.amount
    if(process.argv.includes('--third'))Object.assign(amount,{denominator:3,cap:8})
    if(process.argv.includes('--invalid'))amount.denominator=0
  }
  const burst=process.argv.includes('--burst') && JSON.parse(await readFile('docs/examples/blood-burst.enc.json','utf8'))
  if(burst && process.argv.includes('--chain'))burst.combatants[2].customResources.鲜血.current=4
  const reset=process.argv.includes('--reset')
  const charge=(reset || process.argv.includes('--charge')) && JSON.parse(await readFile(
    reset?'docs/examples/blood-reset.enc.json':'docs/examples/blood-charge.enc.json','utf8'))
  if(charge){
    const target=charge.combatants[1]
    if(reset && process.argv.includes('--seven'))target.customResources.鲜血.max=7
    if(process.argv.includes('--cap')){
      target.customResources.鲜血.current=4
      target.damageTriggers[0].effect.amount=2
    }
    if(process.argv.includes('--shield'))target.damageTriggers.unshift({
      id:'应激护盾',event:'takeDamage',when:{recipient:'holder'},effect:{op:'setTempHp',amount:2}
    })
    if(process.argv.includes('--missing'))delete target.customResources
  }
  await upload(burst || charge || barrier || dual || data)
  await page.getByText('加载怪物数据…').waitFor({state:'hidden',timeout:30000})
  await page.locator('.es-token').first().waitFor()
  const token=i=>page.locator('.es-token').filter({hasText:combatants[i].name})
  if(burst){
    const {verifyBurst}=await import('./blood-burst.mjs')
    await verifyBurst(page,burst,click)
  }else if(charge){
    const {verifyCharge}=await import('./blood-charge.mjs')
    await verifyCharge(page,charge,click)
  }else if(barrier){
    const {verifyBarrier}=await import('./dual-shield.mjs')
    await verifyBarrier(page,barrier,click)
  }else if(dual){
    const {verifyDual}=await import('./dual-shield.mjs')
    await verifyDual(page,dual,click)
  }else if(pause){
    const restart=async()=>{
      if(desktop){
        await app.close()
        app=await launchDesktop()
        page=await app.firstWindow()
        assert.equal(await app.evaluate(({app})=>app.getPath('userData')),join(dir,'4E-FightFlow-Data'))
      }else{
        const previous=page
        page=await previous.context().newPage()
        await previous.close()
        await page.goto(url)
      }
      page.setDefaultTimeout(10000)
      page.on('pageerror',e=>errors.push(e.message))
      page.on('dialog',d=>{errors.push(d.message());return d.accept()})
    }
    const snapshot=()=>page.evaluate(async()=>{
      const {loadHotSession}=await import('/src/storage/hotSession.ts')
      const data=await loadHotSession()
      if(!data)return null
      const [actor,target,enemy]=data.snapshot.combatants
      return {uses:[actor.powerUses?.ice??0,enemy.powerUses?.bite??0],hp:[actor.hp,target.hp,target.tempHp],
        reply:target.powerUses?.reply??0,conditions:target.conditions,immediate:target.actionBudget?.immediate,
        shared:data.pause?.job.attack.dice.filter(e=>e.key===JSON.stringify(['共享伤害'])).at(-1)?.total,
        second:enemy.hp,secondReply:enemy.powerUses?.reply??0,secondConditions:enemy.conditions,
        pending:data.pause?.job.id,record:data.undo.at(-1)?.powerRecord}
    })
    if(multi){
      const apply=()=>page.locator('button').filter({hasText:'应用（'}).first()
      const oa=()=>page.locator('.es-oa-dialog')
      const faces=()=>page.locator('.es-settle-row-dice b').allInnerTexts()
      for(let i=0;i<8;i++){
        await token(0).click()
        await page.locator('.estk-attack').first().click()
        await token(1).click()
        if(!area)await token(2).click()
        await apply().waitFor()
        const dice=(await faces()).map(Number)
        if((!area || !dice.includes(20)) && dice[0]>1 && (mixed?dice[1]<20:dice[1]>1))break
        await page.keyboard.press('Escape')
      }
      const original=await faces()
      assert.equal(original.length,2)
      await apply().click()
      const suspend=async()=>{
        await click('保存并暂停')
        await page.getByText(/已保存，可以关闭窗口/).waitFor({timeout:4000})
        const saved=await snapshot()
        assert.ok(saved.pending)
        const accepted=await page.evaluate(async()=>{
          const {loadHotSession}=await import('/src/storage/hotSession.ts')
          const {checkPause}=await import('/src/battle/powerPause.ts')
          const {pause,snapshot,undo}=await loadHotSession()
          const altered=fn=>{
            const p=structuredClone(pause)
            fn(p)
            return checkPause(p,snapshot,undo,p.auto)
          }
          return [
            altered(p=>p.unit.powerRecord.targets.push('test2')),
            altered(p=>p.job.attack.targets.at(-1).roll=0),
            altered(p=>{
              if(p.unit.powerRecord.invalidTargets?.length)p.unit.powerRecord.invalidTargets=[]
              else p.job.attack.targets.reverse()
            }),
            altered(p=>{
              if(p.job.applied)p.job.applied.at(-1).hp++
              else p.job.basis.delete('test1')
            })
          ]
        })
        assert.deepEqual(accepted,[false,false,false,false])
        await restart()
        await oa().waitFor({timeout:20000})
        return saved
      }
      if(partial){
        const originalSave=await suspend()
        assert.deepEqual(originalSave.hp,[40,40,3])
        await click('保护位移')
        await page.locator('[name=x]').fill('1')
        await page.getByLabel('裁决依据').fill('救援')
        assert.match(await page.locator('output').last().innerText(),/1 个原目标失效/)
        await click('确认保护位移')
        await apply().waitFor()
        assert.deepEqual(await faces(),original.slice(1))
        await apply().click()
      }
      await page.getByRole('dialog',{name:'被命中反应'}).waitFor()
      const count=mixed||partial?1:2
      const rows=()=>oa().locator('.es-settle-row')
      assert.equal(await rows().count(),count)
      for(let i=0;i<count;i++){
        await rows().nth(i).locator('input[type=number]').fill(String(10+i))
        await rows().nth(i).locator('input[type=text]').fill(String(5+i))
      }
      if(count===2)await oa().getByTitle('提前结算').last().click()
      const saved=await suspend()
      const base=area?saved.shared:12
      if(area)assert.ok(base>=11 && base<=16)
      assert.deepEqual(saved.hp,partial?[40,40,3]:[40,48-base,0])
      assert.equal(saved.second,mixed?40:34-base)
      assert.equal(await rows().first().locator('input[type=number]').inputValue(),count===2?'11':'10')
      await oa().locator('.es-settle-apply').click()
      const effect=()=>page.getByText(/结算效果（\d+ 个目标）/)
      await effect().click()
      if(mixed)await effect().click()
      const read=async()=>{
        await page.waitForFunction(()=>window.__FIGHTFLOW_HOT__.save(),null,{timeout:3000})
        return snapshot()
      }
      const done=await read()
      assert.equal(done.conditions.includes('slowed'),!partial)
      assert.ok(done.secondConditions.includes(mixed?'immobilized':'slowed'))
      assert.deepEqual(done.hp,[count===2?29:35,saved.hp[1],saved.hp[2]])
      assert.equal(done.second,saved.second)
      for(let i=0;i<(mixed?2:1);i++)await page.keyboard.press('Control+z')
      const hit=await read()
      assert.equal(hit.record.id,saved.pending)
      assert.deepEqual(hit.record.results.map(r=>r.roll),original.slice(partial?1:0).map(Number))
      assert.deepEqual(hit.record.results.map(r=>r.hpLoss),partial?[18]:[base-8,mixed?0:base+6])
      const order=hit.record.charges.filter(c=>c.role==='reaction').map(c=>c.actor)
      assert.deepEqual(order,partial?['test2']:mixed?['test1']:['test2','test1'])
      assert.deepEqual([hit.uses[0],hit.reply,hit.secondReply],[1,partial?0:1,mixed?0:1])
      await page.keyboard.press('Control+z')
      const undo=await read()
      assert.deepEqual(undo.hp,[40,40,3])
      assert.deepEqual([undo.second,undo.reply,undo.secondReply,undo.uses[0]],[40,0,0,0])
      assert.equal(undo.record,undefined)
      console.log('multi-target pause, effects and undo ok')
    }else{
    for(let attempt=0;attempt<8;attempt++){
      await token(0).click()
      await page.locator('.estk-attack').first().click()
      await token(1).click()
      if(!reaction || (await page.locator('button').filter({hasText:'应用（'}).first().innerText()).includes('1/1 命中'))break
      await page.keyboard.press('Escape')
    }
    const die=await page.locator('.es-settle-row-dice b').first().innerText()
    const apply=()=>page.locator('button').filter({hasText:'应用（'}).first().click()
    await apply()
    const oa=()=>page.locator('.es-oa-dialog')
    let rolled
    if(autoPause){
      await oa().locator('.es-settle-apply').click()
      rolled=await oa().locator('.es-settle-row-dice b').innerText()
      assert.match(rolled,/^\d+$/)
    }else{
      await oa().locator('input[type=number]').fill('10')
      await oa().locator('input[type=text]').fill('25')
    }
    await click('保存并暂停')
    await page.getByText(reaction?'被命中反应已保存，可以关闭窗口':'借机裁决已保存，可以关闭窗口').waitFor({timeout:4000})
    const saved=await snapshot()
    assert.ok(saved.pending)
    if(reaction){
      assert.deepEqual(saved.hp,[40,36,0])
      assert.equal(saved.reply,0)
      assert.ok(!saved.conditions.includes('slowed'))
    }
    assert.deepEqual(saved.uses,[1,0])
    const checks=await page.evaluate(async()=>{
      const {loadHotSession}=await import('/src/storage/hotSession.ts')
      const {checkPause}=await import('/src/battle/powerPause.ts')
      const data=await loadHotSession()
      function verify(edit){
        const copy=structuredClone(data)
        edit(copy)
        return checkPause(copy.pause,copy.snapshot,copy.undo,data.pause.auto)
      }
      return [
        verify(d=>d.pause.version=d.pause.version===1?2:1),
        verify(d=>{if(d.pause.version===2)d.snapshot.combatants[1].hp++;else d.pause.job.actor='unknown'}),
        verify(d=>d.pause.job.id='obsolete'),
        verify(d=>d.snapshot.combatants[0].powerUses.ice=0),
        verify(d=>d.pause.job.attack.targets[0].roll=99),
        verify(d=>d.pause.draft.order=[]),
        verify(d=>d.pause.auto.trigger.oppResolve=!d.pause.auto.trigger.oppResolve)
      ]
    })
    assert.deepEqual(checks,Array(7).fill(false))
    await restart()
    await oa().waitFor({timeout:20000})
    assert.equal(await snapshot(),null)
    if(autoPause){
      assert.equal(await oa().locator('.es-settle-row-dice b').innerText(),rolled)
      assert.equal(await oa().locator('.es-oa-cancel').isDisabled(),true)
    }else{
      assert.equal(await oa().locator('input[type=number]').inputValue(),'10')
      assert.equal(await oa().locator('input[type=text]').inputValue(),'25')
    }
    if(skipReaction)await oa().getByRole('button',{name:/跳过/}).click()
    else await oa().locator('.es-settle-apply').evaluate(el=>{el.click();el.click()})
    if(reaction){
      await page.getByText(/结算效果（1 个目标）/).click()
      await page.waitForFunction(()=>window.__FIGHTFLOW_HOT__.save())
      const effect=await snapshot()
      assert.ok(effect.conditions.includes('slowed'))
      assert.equal(effect.hp[1],36)
      await page.keyboard.press('Control+z')
    }else if(!autoPause){
      await page.getByText(/中断后复核（沿用原骰）/).first().waitFor()
      assert.equal(await page.locator('.es-settle-row-dice b').first().innerText(),die)
      await apply()
    }
    await page.waitForFunction(()=>window.__FIGHTFLOW_HOT__.save())
    const after=await snapshot()
    assert.equal(after.record.id,saved.pending)
    assert.equal(after.hp[0],skipReaction?40:autoPause?(rolled==="1"?40:35):15)
    assert.deepEqual(after.uses,[1,reaction?0:1])
    if(reaction){
      assert.equal(after.reply,skipReaction?0:1)
      if(!skipReaction)assert.equal(after.immediate,false)
      assert.equal(after.hp[1],36)
      assert.ok(!after.conditions.includes('slowed'))
    }
    await page.keyboard.press('Control+z')
    assert.ok(await page.evaluate(()=>window.__FIGHTFLOW_HOT__.save()))
    const restored=await snapshot()
    assert.deepEqual(restored.hp,[40,40,3])
    assert.deepEqual(restored.uses,[0,0])
    assert.equal(restored.record,undefined)
    assert.equal(restored.reply,0)
    assert.notEqual(restored.immediate,false)
    console.log('pause, restart, review and undo ok')
    }
  }else if(interrupt){
    const state=()=>page.evaluate(async()=>{
      if(!await window.__FIGHTFLOW_HOT__.save())throw Error('save blocked')
      const {loadHotSession}=await import('/src/storage/hotSession.ts')
      const {undo,snapshot}=await loadHotSession()
      const [a,t,b]=snapshot.combatants
      return {uses:[a.powerUses?.ice??0,b.powerUses?.bite??0],hp:[a.hp,t.hp,t.tempHp],
        reply:t.powerUses?.reply??0,record:undo.at(-1)?.powerRecord,slots:[a.actionBudget?.standard,b.actionBudget?.opportunity]}
    })
    const oa=page.locator('.es-oa-dialog')
    const apply=page.locator('button').filter({hasText:'应用（'}).first()
    if(protect){
      const inspect=async()=>{
        const current=await state()
        const extra=await page.evaluate(async()=>{
          const {loadHotSession}=await import('/src/storage/hotSession.ts')
          const {snapshot}=await loadHotSession()
          const guard=snapshot.combatants.find(c=>c.cid==='guard')
          return {pos:snapshot.combatants[0].pos,spent:guard.powerUses?.guard??0,immediate:guard.actionBudget?.immediate}
        })
        return {...current,...extra}
      }
      for(const [x,y,hp,valid,retained] of [[1,3,40,true,0],[10,3,40,false,0],[4,6,33,true,0],[5,6,0,false,0],[3,4,40,true,1]]){
        await token(0).click()
        await page.locator('.estk-attack').first().click()
        await token(1).click()
        const die=page.locator('.es-settle-row-dice b').first()
        const rolled=await die.innerText()
        await apply.click()
        await click('保护位移')
        const form=page.getByRole('dialog',{name:'保护位移'})
        await form.getByLabel('裁决依据').fill('盟友遇险')
        const col=form.locator('[name=x]')
        const row=form.locator('[name=y]')
        await col.fill('5')
        await form.getByText('确认保护位移').click()
        await form.getByRole('alert').filter({hasText:'占用'}).waitFor()
        await col.fill(String(x+1))
        await row.fill(String(y+1))
        const text=await form.locator('output').innerText()
        assert.ok(text.includes('预计保留 '+retained),text)
        if(x===10)assert.match(text,/超出射程/)
        if(y===6)assert.match(text,/进入效果/)
        await form.evaluate(el=>{el.requestSubmit();el.requestSubmit()})
        await form.waitFor({state:'hidden'})
        if(retained)await oa.getByRole('button',{name:/跳过/}).click()
        if(valid){
          await page.getByText(/中断后复核（沿用原骰）/).first().waitFor()
          assert.equal(await die.innerText(),rolled)
          await apply.click()
        }
        await page.waitForFunction(()=>window.__FIGHTFLOW_HOT__.save(),null,{timeout:3000})
        const after=await inspect()
        assert.deepEqual(after.pos,{x,y})
        assert.equal(after.spent,1)
        assert.equal(after.immediate,false)
        assert.deepEqual(after.uses,[1,0])
        assert.equal(after.record.outcome,valid?'resolved':'interrupted')
        assert.deepEqual(after.record.charges.map(c=>c.role),['original','protection'])
        const landing=after.record.protection
        assert.equal(landing.landed.hp,hp)
        assert.equal(landing.retained.length,retained)
        assert.equal(after.hp[0],hp)
        if(!valid)assert.deepEqual(after.hp.slice(1),[40,3])
        if(x===10)assert.deepEqual(after.record.invalidTargets,['test1'])
        if(y===6)assert.deepEqual(landing.zones,['fire'+(x-4)])
        if(hp===0){
          await page.reload()
          await token(1).waitFor({timeout:30000})
          assert.deepEqual(await inspect(),after)
        }
        await page.keyboard.press('Control+z')
        const restored=await inspect()
        assert.deepEqual(restored.pos,{x:2,y:3})
        assert.deepEqual(restored.hp,[40,40,3])
        assert.deepEqual(restored.uses,[0,0])
        assert.equal(restored.spent,0)
        assert.notEqual(restored.immediate,false)
        assert.equal(restored.record,undefined)
        console.log('protection',x,y,'ok')
      }
    }else{
    for(const mode of ['cancel','skip','hit','review','fatal']){
      await token(0).click()
      await page.locator('.estk-attack').first().click()
      await token(1).click()
      const die=page.locator('.es-settle-row-dice b').first()
      const rolled=await die.innerText()
      await apply.click()
      await oa.waitFor()
      assert.match(await oa.innerText(),/原威能已用 1\/2/)
      assert.equal(await page.evaluate(()=>window.__FIGHTFLOW_HOT__.save()),false)
      const used=mode==='hit'||mode==='fatal'||mode==='review'
      if(used){
        await oa.locator('input[type=number]').fill('10')
        await oa.locator('input[type=text]').fill(mode==='fatal'?'50':mode==='review'?'25':'5')
      }
      const btn=mode==='skip'?oa.getByRole('button',{name:/跳过/}):oa.locator(used?'.es-settle-apply':'.es-oa-cancel')
      await btn.evaluate(el=>{el.click();el.click()})
      await oa.waitFor({state:'hidden'})
      if(mode==='review'){
        await page.getByText(/中断后复核（沿用原骰）/).first().waitFor()
        assert.equal(await die.innerText(),rolled)
        await apply.click()
      }
      const result=await state()
      if(mode==='review')assert.equal(result.record.reviewed,true)
      assert.deepEqual(result.uses,[1,used?1:0])
      assert.equal(result.record.charges.length,used?2:1)
      assert.equal(result.record.outcome,mode==='cancel'?'abandoned':mode==='fatal'?'interrupted':'resolved')
      assert.equal(result.hp[0],mode==='fatal'?0:mode==='review'?15:used?35:40)
      if(mode==='fatal'||mode==='cancel')assert.deepEqual(result.hp.slice(1),[40,3])
      if(used)assert.deepEqual(result.slots,[false,false])
      if(mode==='fatal'){
        await page.reload()
        await token(1).waitFor({timeout:30000})
        assert.deepEqual(await state(),result)
      }
      await page.keyboard.press('Control+z')
      const restored=await state()
      assert.deepEqual(restored.uses,[0,0])
      assert.deepEqual(restored.hp,[40,40,3])
      assert.equal(restored.record,undefined)
      console.log('interrupt '+mode+' ok')
    }
    combatants[1].attacks=[{...attack,key:'reply',name:'回击',kind:'immediate',trigger:'被命中',damageExpr:'4'}]
    await upload(data)
    for(let attempt=0;attempt<8;attempt++){
      await token(0).click()
      await page.locator('.estk-attack').first().click()
      await token(1).click()
      if((await apply.innerText()).includes('1/1 命中'))break
      await page.keyboard.press('Escape')
    }
    await apply.click()
    await oa.getByRole('button',{name:/跳过/}).click()
    await page.getByRole('dialog',{name:'被命中反应'}).waitFor()
    await oa.locator('input[type=number]').fill('10')
    await oa.locator('.es-settle-apply').click()
    const reacted=await state()
    assert.deepEqual(reacted.record.charges.map(c=>c.role),['original','reaction'])
    assert.equal(reacted.reply,1)
    assert.deepEqual(reacted.hp,[36,36,0])
    await page.keyboard.press('Control+z')
    const before=await state()
    assert.deepEqual(before.hp,[40,40,3])
    assert.equal(before.reply,0)
    assert.deepEqual(before.uses,[0,0])
    console.log('hit reaction and undo ok')
    }
  }else if(process.argv.includes('--quick')){
    const form=page.locator('.quick-health')
    const read=()=>page.evaluate(async()=>{
      if(!await window.__FIGHTFLOW_HOT__.save())throw Error('hot save blocked')
      const {loadHotSession}=await import('/src/storage/hotSession.ts')
      const {damageSince}=await import('/src/battle/quickDamage.ts')
      const {damageEvents}=await import('/src/battle/events.ts')
      const {undo,log}=await loadHotSession()
      const end={cid:'test0',round:1}
      return {events:[...damageEvents(undo)],facts:undo.filter(u=>u.damage).map(u=>u.damage),logs:log.filter(l=>l.text.includes('快速记账')).length,
        fire:damageSince(undo,'test0',end,'fire'),hurt:damageSince(undo,'test1',end)}
    })
    await click('自动')
    const cast=async()=>{
      await token(0).click()
      await page.locator('.estk-attack').first().click()
      await token(1).click()
      await page.getByLabel('判定',{exact:true}).first().waitFor()
    }
    const paid=()=>page.evaluate(async()=>{
      if(!await window.__FIGHTFLOW_HOT__.save())throw Error('save blocked')
      const {loadHotSession}=await import('/src/storage/hotSession.ts')
      const {undo,snapshot}=await loadHotSession()
      const [actor,target]=snapshot.combatants
      return [actor.powerUses?.ice??0,target.hp,target.tempHp,undo.filter(u=>u.damage).length]
    })
    await cast()
    await click('取消')
    assert.deepEqual(await paid(),[0,40,3,0])
    assert.deepEqual((await read()).events,[])
    let hit
    for(const [result,n,remaining] of [['命中',7,1],['未命中',0,0]]){
      await cast()
      await page.getByLabel('判定',{exact:true}).first().selectOption({label:result})
      if(n)await page.getByLabel('最终伤害').first().fill(String(n))
      if(n && shield){
        const skip=page.locator('.manual-attack').getByLabel(/本次跳过/)
        await skip.check()
        assert.match(await page.locator('.manual-payment').innerText(),/临时 3 → 0/)
        await skip.uncheck()
        assert.ok((await page.locator('.manual-payment').innerText()).includes('临时 3 → '+shield))
      }
      assert.match(await page.locator('.manual-payment').innerText({timeout:2000}),new RegExp('剩余 '+remaining+'/2'))
      assert.equal(await page.evaluate(()=>window.__FIGHTFLOW_HOT__.save()),false)
      await page.locator('.manual-attack').evaluate(el=>{el.requestSubmit();el.requestSubmit()})
      await page.locator('.manual-attack').waitFor({state:'hidden'})
      assert.deepEqual(await paid(),[2-remaining,36,shield,2-remaining])
      const {facts,events}=await read()
      const last=facts.at(-1)
      assert.equal(last.triggers?.[0].rule.effect.amount,n && shield ? shield : undefined)
      if(n){
        hit=events[0]
        assert.equal(hit.operationId,last.operation.id)
        assert.deepEqual([hit.cid,hit.source,hit.damageType,hit.amount,hit.absorbed,hit.hpLoss],
          ['test1','test0',undefined,7,3,4])
      }
      assert.deepEqual(events,[hit])
      assert.equal(last.declaration.verdict,result)
      assert.equal(last.paid.length,1)
      assert.equal(last.source,'test0')
    }
    await page.reload()
    await token(1).waitFor({timeout:30000})
    assert.deepEqual(await paid(),[2,36,shield,2])
    assert.deepEqual((await read()).events,[hit])
    await page.keyboard.press('Control+z')
    assert.deepEqual(await paid(),[1,36,shield,1])
    assert.deepEqual((await read()).events,[hit])
    await page.keyboard.press('Control+z')
    assert.deepEqual(await paid(),[0,40,3,0])
    assert.deepEqual((await read()).events,[])
    console.log('paid manual power and undo ok')
    await page.locator('.es-init-next').click()
    let previous
    for(const [kind,n,type,temp,i,hp,skip] of [
      ['raw',12,'cold',shield,1,36],['finalDamage',7,'',shield,1,36],['hpLoss',4,'',3,1,36],
      ...(shield ? [['finalDamage',7,'',0,1,36,true]] : []),
      ['raw',12,'fire',0,2,40],['finalDamage',7,'fire',0,0,33]
    ]){
      await token(i).click({button:'right'})
      await form.getByLabel('伤害口径').selectOption(kind)
      if(type)await form.getByLabel('伤害类型').selectOption(type)
      await form.getByLabel('快速记账数值').fill(String(n))
      if(skip)await form.getByLabel(/本次跳过/).check()
      assert.ok((await form.innerText()).includes(hp===40?'修正后 0':'40 → '+hp))
      assert.equal((await read()).facts.length,0)
      assert.deepEqual(await paid(),[0,40,3,0])
      await form.evaluate(el=>{el.requestSubmit();el.requestSubmit()})
      await form.waitFor({state:'hidden'})
      const {events,facts,logs,fire,hurt}=await read()
      assert.deepEqual(events.map(e=>[e.cid,e.source,e.damageType,e.amount,e.absorbed,e.hpLoss]),
        kind==='hpLoss'||hp===40 ? [] : [['test'+i,undefined,type||undefined,7,i===1?3:0,40-hp]])
      assert.equal(facts.length,1)
      assert.equal(logs,1)
      assert.equal(facts[0].after.hp,hp)
      assert.equal(facts[0].after.tempHp,temp)
      assert.equal(facts[0].triggers?.[0].skipped,shield && i===1 && kind!=='hpLoss' ? !!skip : undefined)
      if(i===1)assert.deepEqual(await paid(),[0,hp,temp,1])
      if(skip){
        await page.reload()
        await token(1).waitFor({timeout:30000})
        assert.deepEqual(await paid(),[0,hp,0,1])
      }
      assert.equal(fire,i===0?'yes':'unknown')
      assert.equal(hurt,i===1 && kind!=='hpLoss'?'yes':'unknown')
      assert.notEqual(facts[0].moment.branch,previous)
      previous=facts[0].moment.branch
      if(i===0){
        await page.reload()
        await token(1).waitFor({timeout:30000})
        assert.equal((await read()).fire,'yes')
      }
      await page.keyboard.press('Control+z')
      if(hp!==40)await page.getByText(hp+'/40',{exact:true}).first().waitFor({state:'hidden'})
      assert.deepEqual(await read(),{events:[],facts:[],logs:0,fire:'unknown',hurt:'unknown'})
      assert.deepEqual(await paid(),[0,40,3,0])
    }
    console.log('quick damage, history, restore and undo ok')
  }else{
  const power=async(target=1,slot=0)=>{
    await token(0).click()
    await page.locator('.estk-attack').nth(slot).click()
    await token(target).click()
  }
  await page.getByLabel('玩家展示',{exact:true}).first().click()
  await page.locator('.player-picks label').filter({hasText:'石靶'}).click()
  const win=desktop?app.waitForEvent('window'):page.context().waitForEvent('page')
  await page.locator('.player-primary').click()
  const players=await win
  players.setDefaultTimeout(5000)
  await players.getByText('木靶',{exact:false}).first().waitFor()
  assert.doesNotMatch(await players.locator('body').innerText(),/石靶|40\/40/)
  await click('自动')
  await power()
  const hp=async value=>page.getByText(value+'/40',{exact:true}).first().waitFor()
  await page.getByLabel('判定',{exact:true}).first().selectOption({label:'命中'})
  await click('使用')
  await page.locator('.manual-attack header').filter({hasText:'回声'}).waitFor()
  await click('确认并记录')
  await page.getByLabel('最终伤害').first().fill('7')
  await click('确认并记录')
  await hp(36)
  await players.getByText(/-4/).first().waitFor()
  console.log('manual, response and player view ok')
  await token(1).click()
  await click('回复 ¼')
  const life=page.locator('.estk-hp-edit input')
  assert.equal(await life.first().inputValue(),'40')
  await life.nth(1).fill('3')
  await life.first().fill('36')
  assert.equal(await life.nth(1).inputValue(),'3')
  await life.first().fill('40')
  console.log('heal and adjust ok')
  await click('手动')
  const apply=page.locator('button').filter({hasText:'应用（'}).first()
  // Natural 1 misses. Cancel misses only, never retry an incorrect damage value.
  async function hit(target,slot=0){
    for(let i=0;i<8;i++){
      await power(target,slot)
      if((await apply.innerText()).includes('1/1 命中')) return
      await page.keyboard.press('Escape')
    }
    assert.fail('连续未命中，未取得对照样本')
  }
  await hit(1)
  assert.match(await apply.innerText(),/4 伤害/)
  await apply.click()
  await hp(36)
  console.log('auto ok')
  await page.keyboard.press('Control+z')
  await page.getByText('36/40',{exact:true}).first().waitFor({state:'hidden'})
  await power()
  await apply.waitFor()
  await page.keyboard.press('Escape')
  await page.locator('[title="保存当前遭遇并返回管理阶段"]').click()
  const download=desktop?null:page.waitForEvent('download')
  await page.locator('.es-card-export').first().click()
  const exported=download?await (await download).path():join(dir,'sample.enc.json')
  for(let i=0;i<50 && !existsSync(exported);i++) await page.waitForTimeout(100)
  const saved=JSON.parse(await readFile(exported,'utf8'))
  assert.equal(saved.combatants[1].hp,40)
  assert.equal(saved.combatants[1].tempHp,3)
  assert.ok(saved.branches.length)
  await upload(saved)
  await token(1).click()
  await page.locator('.es-side-namebar-name').filter({hasText:'木靶'}).first().waitFor()
  assert.equal(await life.nth(1).inputValue(),'3')
  console.log('undo, export and restore ok')

  // 在真实页面内运行隔离预览。只给导出副本，无 App 写入函数或正式骰源。
  const beforePreview=await page.locator('.es-float-win--roster').innerText()
  const observed=await page.evaluate(async snapshot=>{
    const {previewLife}=await import('/src/core/preview/life.ts')
    const {battleBus}=await import('/src/battle/events.ts')
    const rule={id:'ice',revision:'1',binding:'test0/ice'}
    const view={encounter:'sample',branch:'main',version:1,rule,units:snapshot.combatants,unresolved:[]}
    const input={id:'p',actor:'test0',target:'test1',rule,kind:'attack',independentEffects:[],
      packets:[{id:'one',amount:12,types:['cold'],outcome:'hit',evidence:{kind:'fixed'}}]}
    const before=JSON.stringify(snapshot)
    let events=0
    const off=battleBus.on(()=>events++)
    try {
      for(let i=0;i<20;i++){
        const p=previewLife(view,input)
        if(p.status!=='ready'||p.result.hpLoss!==4) throw Error('对照失败')
      }
      return {events,unchanged:JSON.stringify(snapshot)===before}
    } finally { off() }
  },saved)
  assert.deepEqual(observed,{events:0,unchanged:true})
  assert.equal(await page.locator('.es-float-win--roster').innerText(),beforePreview)
  assert.equal(await page.locator('dialog[open]').count(),0)
  console.log('isolated preview x20 ok')
  await hit(2)
  assert.match(await apply.innerText(),/18 伤害/)
  await apply.click()
  await hp(22)
  await page.keyboard.press('Control+z')
  await page.getByText('22/40',{exact:true}).first().waitFor({state:'hidden'})
  await hit(2,1)
  assert.match(await apply.innerText(),/应用（1\/1 命中/)
  await apply.click()
  await token(2).click()
  await page.locator('.es-side-namebar-name').filter({hasText:'石靶'}).first().waitFor()
  assert.equal(await life.first().inputValue(),'40')
  console.log('vulnerability, immunity ok')
  await click('自动')
  await power()
  await page.getByLabel('判定',{exact:true}).first().selectOption({label:'命中'})
  await click('再攻一次')
  assert.equal(await page.getByText('确认并记录',{exact:true}).isDisabled(),true)
  for(const i of [0,1]){
    await page.getByLabel('判定',{exact:true}).nth(i).selectOption({label:'命中'})
    await page.getByLabel('最终伤害').nth(i).fill('7')
  }
  await click('确认并记录')
  await hp(29)
  console.log('two manual hits ok')
  if(desktop) {
    await page.bringToFront()
    await page.locator('.es-float-win--roster [title*="拖出到独立窗口"]').press('Enter')
    const findPanel=()=>app.windows().find(w=>w.url().includes('panel=roster'))
    for(let n=0;n<80 && !findPanel();n++) await page.waitForTimeout(100)
    const panel=findPanel()
    assert.ok(panel)
    panel.setDefaultTimeout(8000)
    await panel.getByText('29/40',{exact:true}).first().waitFor()
    await page.keyboard.press('Control+z')
    await panel.getByText('29/40',{exact:true}).first().waitFor({state:'hidden'})
    await panel.getByText('+3',{exact:true}).first().waitFor()
    console.log('detached roster sync ok')
  }
  }
  assert.deepEqual(errors,[])
} finally {
  await app?.close()
  await server.close()
  await rm(dir,{recursive:true,force:true,maxRetries:3})
}
