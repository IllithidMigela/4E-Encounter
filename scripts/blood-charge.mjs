// node scripts/battle-baseline.mjs --charge [--cap | --shield | --missing] [--desktop]
// node scripts/battle-baseline.mjs --reset [--seven] [--desktop]
import assert from 'node:assert/strict'

export async function verifyCharge(page,sample,click){
  const [caster,first,second]=sample.combatants.map(c=>page.locator('.es-token').filter({hasText:c.name}))
  const quick=page.locator('.quick-health')
  const manual=page.locator('.manual-attack')
  const initial=sample.combatants[1].customResources?.鲜血.current
  const read=()=>page.evaluate(async()=>{
    if(!await window.__FIGHTFLOW_HOT__.save())throw Error('hot save blocked')
    const {loadHotSession}=await import('/src/storage/hotSession.ts')
    const {undo,snapshot,log}=await loadHotSession()
    const [caster,a,b]=snapshot.combatants
    const records=undo.filter(u=>u.damage)
    return [a.hp,a.tempHp,a.customResources?.鲜血.current,b.hp,b.tempHp,b.customResources.鲜血.current,
      records.length,caster.powerUses?.ice??0,log.some(l=>/受伤充能|鲜血|应激护盾|清零/.test(l.text))]
  })
  const check=async(hp,temp,current,count,uses=0)=>
    assert.deepEqual(await read(),[hp,temp,current,40,3,0,count,uses,false])
  const undo=async(...state)=>{
    await page.keyboard.press('Control+z')
    await check(...state)
  }
  const submit=async form=>{
    await form.evaluate(el=>{el.requestSubmit();el.requestSubmit()})
    await form.waitFor({state:'hidden'})
  }
  const close=async()=>{
    await quick.getByLabel('快速记账数值').press('Escape')
    await quick.waitFor({state:'hidden'})
  }
  const hit=async(n,expected,skip,kind='finalDamage')=>{
    await first.click({button:'right'})
    await quick.getByLabel('伤害口径').selectOption(kind)
    if(kind==='raw')await quick.getByLabel('伤害类型').selectOption('fire')
    await quick.getByLabel('快速记账数值').fill(String(n))
    if(skip)await quick.getByLabel(skip==='清零'?'鲜血 本次跳过清零':skip+' 本次跳过').check()
    if(expected)assert.ok((await quick.innerText()).includes(expected),await quick.innerText())
    else assert.equal(await quick.locator('.damage-steps').count(),0)
    await submit(quick)
  }
  const review=async(current,expected)=>{
    await first.click({button:'right'})
    assert.ok((await quick.innerText()).includes('当前资源 · 鲜血 '+current+'/5'))
    const detail=await quick.getByLabel('上笔受伤规则').innerText()
    assert.ok(detail.includes(expected),detail)
    await close()
  }
  await click('自动')
  const start=[40,3,initial,0]
  await check(...start)
  const blood=sample.combatants[1].customResources?.鲜血
  if(blood?.onFull==='reset' && blood.max===7){
    await hit(7,'4/7 → 6/7')
    await check(36,0,6,1)
    await hit(7,'达到上限 7 · 清零将执行 7 → 0')
    await check(29,0,0,2)
    await undo(36,0,6,1)
    await undo(...start)
  }else if(blood?.onFull==='reset'){
    for(let i=0;i<2;i++){
      await hit(7,'4/5 → 5/5（实际 +1，封顶）')
      await check(36,0,0,1)
      await review(0,'达到上限 5 · 清零已执行 5 → 0')
      await undo(...start)
    }
    await hit(7,'主动跳过','受伤充能')
    await check(36,0,4,1)
    await undo(...start)
    await hit(7,'清零已跳过 5 → 5','清零')
    await check(36,0,5,1)
    await review(5,'达到上限 5 · 清零已跳过 5 → 5')
    await hit(7,'5/5 → 5/5（实际 +0，封顶）')
    await check(29,0,5,2)
    await undo(36,0,5,1)
    await undo(...start)
    await hit(7,null,null,'raw')
    await check(40,3,4,1)
    await undo(...start)
    for(const skip of [false,true]){
      await caster.click()
      await page.locator('.estk-attack').first().click()
      await first.click()
      await manual.getByLabel('判定',{exact:true}).first().selectOption({label:'命中'})
      await manual.getByLabel('最终伤害').first().fill('7')
      assert.match(await manual.innerText(),/清零将执行 5 → 0/)
      if(skip)await manual.getByLabel('鲜血 本次跳过清零').check()
      await submit(manual)
      await check(36,0,skip?5:0,1,1)
      await undo(...start)
    }
  }else if(initial===undefined){
    await hit(7,'此棋子未配置该资源，未执行')
    await check(36,0,undefined,1)
    await undo(...start)
  }else if(initial===4){
    await hit(3,'4/5 → 5/5（实际 +1，封顶）')
    await check(40,0,5,1)
    await review(5,'4/5 → 5/5（实际 +1，封顶）')
    await hit(7,'5/5 → 5/5（实际 +0，封顶）')
    await check(33,0,5,2)
    await undo(40,0,5,1)
    await undo(...start)
  }else if(sample.combatants[1].damageTriggers.length===2){
    for(const [skip,temp,current] of [[null,2,1],['受伤充能',2,0],['应激护盾',0,1]]){
      await hit(7,skip?'主动跳过':'实际 +1',skip)
      await check(36,temp,current,1)
      await undo(...start)
    }
  }else{
    await hit(3,'0/5 → 1/5（实际 +1）')
    await check(40,0,1,1)
    await second.click({button:'right'})
    assert.match(await quick.innerText(),/当前资源 · 鲜血 0\/5/)
    await close()
    await hit(7,'1/5 → 2/5')
    await check(33,0,2,2)
    await page.reload()
    await first.waitFor({timeout:30000})
    await check(33,0,2,2)
    await review(2,'1/5 → 2/5（实际 +1）')
    await undo(40,0,1,1)
    await hit(7,'1/5 → 2/5')
    await check(33,0,2,2)
    await undo(40,0,1,1)
    await undo(...start)
    await hit(7,null,null,'raw')
    await check(40,3,0,1)
    await undo(...start)
    await hit(7,null,null,'hpLoss')
    await check(33,3,0,1)
    await undo(...start)
    await caster.click()
    await page.locator('.estk-attack').first().click()
    await first.click()
    await manual.getByLabel('判定',{exact:true}).first().selectOption({label:'命中'})
    await manual.getByLabel('最终伤害').first().fill('7')
    assert.match(await manual.innerText(),/0\/5 → 1\/5/)
    await submit(manual)
    await check(36,0,1,1,1)
    await undo(...start)
  }
  console.log('charge ok',process.argv.slice(2).filter(a=>!a.startsWith('--pw')))
}
