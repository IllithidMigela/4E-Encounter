// node scripts/battle-baseline.mjs --burst [--chain] [--desktop]
import assert from 'node:assert/strict'

export async function verifyBurst(page,sample,click){
  const token=name=>page.locator('.es-token').filter({hasText:name})
  const quick=page.locator('.quick-health')
  const read=()=>page.evaluate(async()=>{
    if(!await window.__FIGHTFLOW_HOT__.save())throw Error('hot save blocked')
    const {loadHotSession}=await import('/src/storage/hotSession.ts')
    const {undo,snapshot,log}=await loadHotSession()
    const {damageEvents}=await import('/src/battle/events.ts')
    return [snapshot.combatants.map(c=>[c.hp,c.tempHp,c.customResources?.鲜血.current??null]),
      undo.filter(u=>u.damage).length,[...damageEvents(undo)].map(e=>[e.cid,e.amount]),
      snapshot.combatants[0].powerUses?.ice??0,log.some(l=>/受伤充能|鲜血|爆炸|清零|魔像乙/.test(l.text))]
  })
  const chain=sample.combatants[2].customResources.鲜血.current===4
  const check=async(hp=40,temp=3,blood=4,amount=0,hit=false,uses=0)=>{
    const events=amount?[['guard',amount]]:[]
    if(hit)events.push(['caster',6],['second',8])
    assert.deepEqual(await read(),[[[hit?34:40,0,null],[hp,temp,blood],[hit?32:40,0,hit?1:chain?4:0],
      [40,0,null],[40,0,null],[40,0,null]],Number(!!amount),events,uses,false])
  }
  const open=async(n)=>{
    await token('魔像甲').click({button:'right'})
    if(n)await quick.getByLabel('快速记账数值').fill(String(n))
  }
  const submit=async()=>{
    await quick.evaluate(el=>{el.requestSubmit();el.requestSubmit()})
    await quick.waitFor({state:'hidden'})
  }
  const undo=async()=>{
    await page.keyboard.press('Control+z')
    await check()
  }
  await click('自动')
  await check()
  await open(3)
  assert.match(await quick.innerText(),/实际扣血 0/)
  await submit()
  await check(40,0,4,3)
  await undo()
  await open(7)
  const confirm=quick.getByText('确认',{exact:true})
  assert.equal(await confirm.isDisabled(),true)
  const dice=quick.locator('input[aria-label$="骰值"]')
  assert.equal(await dice.count(),2,await quick.innerText())
  await dice.first().fill('6')
  assert.equal(await confirm.isDisabled(),true)
  await dice.last().fill('8')
  await check()
  if(chain){
    assert.match(await quick.innerText(),/不支持的连锁/)
    assert.equal(await confirm.isDisabled(),true)
    await quick.evaluate(el=>el.requestSubmit())
    await check()
  }else{
    assert.match(await quick.innerText(),/HP 40 → 34/)
    assert.match(await quick.innerText(),/HP 40 → 32/)
    await submit()
    await check(36,0,0,7,true)
    await open()
    assert.match(await quick.innerText(),/骰值 8/)
    await quick.getByText('撤回上笔').click()
    await check()
    await open(7)
    await quick.getByText('纠正用原骰').click()
    await confirm.click()
    await quick.waitFor({state:'hidden'})
    await check(36,0,0,7,true)
    await undo()
    await open(7)
    await quick.getByText('逐目标掷骰').click()
    assert.equal(await confirm.isEnabled(),true)
  }
  await quick.getByLabel('鲜血 本次跳过满层响应').check()
  await submit()
  await check(36,0,5,7)
  await undo()
  if(!chain){
    await token('施法者').click()
    await page.locator('.estk-attack').first().click()
    await token('魔像甲').click()
    const manual=page.locator('.manual-attack')
    await manual.getByLabel('判定',{exact:true}).first().selectOption({label:'命中'})
    await manual.getByLabel('最终伤害').first().fill('7')
    assert.match(await manual.innerText(),/满层爆炸请改用快速记账/)
    const record=manual.getByText('确认并记录',{exact:true})
    assert.equal(await record.isDisabled(),true)
    await manual.evaluate(el=>el.requestSubmit())
    // 待裁决时不允许热保存，确认面板保持打开，结算后再核对支付和快照。
    assert.equal(await manual.isVisible(),true)
    await manual.getByLabel('鲜血 本次跳过满层响应').check()
    await record.click()
    await manual.waitFor({state:"hidden"})
    await check(36,0,5,7,false,1)
    await undo()
  }
  console.log('burst ok',{chain})
}
