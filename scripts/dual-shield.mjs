// Run with node scripts/battle-baseline.mjs (--dual | --threshold [--five]) [--desktop]
import assert from 'node:assert/strict'

function shieldFixture(page,sample){
  const [caster,guard]=sample.combatants.map(c=>page.locator('.es-token').filter({hasText:c.name}))
  const quick=page.locator('.quick-health')
  const manual=page.locator('.manual-attack')
  const read=()=>page.evaluate(async()=>{
    if(!await window.__FIGHTFLOW_HOT__.save())throw Error('hot save blocked')
    const {loadHotSession}=await import('/src/storage/hotSession.ts')
    const {undo,snapshot,log}=await loadHotSession()
    const [a,b]=snapshot.combatants
    const records=undo.filter(u=>u.damage).map(u=>u.damage)
    return {
      state:[a.hp,a.tempHp,b.hp,b.tempHp,a.powerUses?.ice??0],
      count:records.length,
      steps:records.flatMap(r=>(r.triggers??[]).map(s=>
        [s.rule.id,s.skipped,s.before,s.after,s.packetId===r.result.parts[0]?.packetId])),
      exposed:log.some(l=>/应激护盾|守护屏障|鲜血屏障|向下取整/.test(l.text))
    }
  })
  const start={state:[40,0,40,3,0],count:0,steps:[],exposed:false}
  const undo=async()=>{
    await page.keyboard.press('Control+z')
    assert.deepEqual(await read(),start)
  }
  const submit=async form=>{
    await form.evaluate(el=>{el.requestSubmit();el.requestSubmit()})
    await form.waitFor({state:'hidden'})
  }
  return {caster,guard,quick,manual,read,start,undo,submit}
}

// --barrier [--third | --invalid] [--desktop]
export async function verifyBarrier(page,sample,click){
  const {caster,guard,quick,manual,read,start,undo,submit}=shieldFixture(page,sample)
  const {denominator,cap}=sample.combatants[1].damageTriggers[0].effect.amount
  const cases=denominator===0?[[7,36,0]]:denominator===3?[[17,26,4],[30,13,8]]:
    [[3,40,0],[7,36,2],[10,33,3],[17,26,5],[17,26,5,true],[1,40,2]]
  await click('自动')
  for(const [n,hp,temp,skip=false] of cases){
    await guard.click({button:'right'})
    await quick.getByLabel('快速记账数值').fill(String(n))
    const before=Math.max(0,3-n), after=skip?before:temp
    const basis=denominator===0?'比例须用非负整数分子和正整数分母':
      `实际扣血 ${40-hp} × 1/${denominator}，向下取整 ${Math.floor((40-hp)/denominator)}，上限 ${cap}，取 ${temp-before}`
    const box=quick.getByLabel('鲜血屏障 本次跳过')
    assert.equal(await box.count(),Number(temp>before))
    if(skip)await box.check()
    assert.ok((await quick.innerText()).includes(basis),basis)
    assert.deepEqual(await read(),start)
    await submit(quick)
    assert.deepEqual(await read(),{state:[40,0,hp,after,0],count:1,exposed:false,
      steps:[['鲜血屏障',skip,before,after,true]]})
    await guard.click({button:'right'})
    const detail=await quick.getByLabel('上笔受伤规则').innerText()
    const status=!denominator?'无法判断，未执行':temp===before?'数值为零，不授予':skip?'主动跳过':'已执行'
    assert.ok(detail.includes(basis) && detail.includes(`${status} ${before} → ${after}`),detail)
    await quick.getByLabel('快速记账数值').press('Escape')
    await quick.waitFor({state:'hidden'})
    await undo()
  }
  if(denominator){
    await caster.click()
    await page.locator('.estk-attack').first().click()
    await guard.click()
    await manual.getByLabel('判定',{exact:true}).first().selectOption({label:'命中'})
    await manual.getByLabel('最终伤害').first().fill('17')
    const value=denominator===3?4:5
    assert.ok((await manual.innerText()).includes(`实际扣血 14 × 1/${denominator}`))
    await submit(manual)
    assert.deepEqual(await read(),{state:[40,0,26,value,1],count:1,exposed:false,
      steps:[['鲜血屏障',false,0,value,true]]})
    await undo()
  }
  console.log('blood barrier',denominator,cap,'ok')
}

export async function verifyDual(page,sample,click){
  const {caster,guard,quick,manual,read,start,undo,submit}=shieldFixture(page,sample)
  const minimum=sample.combatants[1].damageTriggers[1].when.hpLossAtLeast
  const hit=minimum===5?8:7
  const expected=(low,high,blocked=false)=>[
    ['应激护盾',low,0,low?0:2,true],
    ['守护屏障',high,low?0:2,high||blocked?(low?0:2):5,true]
  ]
  await click('自动')
  for(const [low,high,temp] of [[false,false,5],[false,true,2],[true,false,5],[true,true,0],[false,false,5]]){
    await guard.click({button:'right'})
    assert.equal(await quick.locator('.damage-steps').count(),0)
    await quick.getByLabel('快速记账数值').fill(String(hit))
    if(minimum)assert.ok((await quick.innerText()).includes(`实际扣血 ${hit-3} ≥ ${minimum}`))
    if(low)await quick.getByLabel('应激护盾 本次跳过').check()
    if(high)await quick.getByLabel('守护屏障 本次跳过').check()
    assert.deepEqual(await read(),start)
    await submit(quick)
    const steps=expected(low,high)
    assert.deepEqual(await read(),{state:[40,0,43-hit,temp,0],count:1,steps,exposed:false})
    await guard.click({button:'right'})
    const detail=await quick.getByLabel('上笔受伤规则').innerText()
    if(minimum && high)assert.ok(detail.includes('主动跳过'),detail)
    for(const [id,skip,before,after] of steps){
      assert.ok(detail.includes(id) && detail.includes((skip?'跳过':'已执行')+' '+before+' → '+after),detail)
    }
    await quick.getByLabel('快速记账数值').press('Escape')
    await quick.waitFor({state:'hidden'})
    await undo()
  }
  for(const [who,kind,n,state,steps] of [
    [guard,'finalDamage',3,[40,0,40,minimum?2:5,0],expected(false,false,!!minimum)],
    ...(minimum===5?[[guard,'finalDamage',7,[40,0,36,2,0],expected(false,false,true)]]:[]),
    [guard,'hpLoss',4,[40,0,36,3,0],[]],
    [guard,'raw',7,[40,0,40,3,0],[]],
    [caster,'finalDamage',7,[33,0,40,3,0],[]]
  ]){
    await who.click({button:'right'})
    await quick.getByLabel('伤害口径').selectOption(kind)
    if(kind==='raw')await quick.getByLabel('伤害类型').selectOption('fire')
    await quick.getByLabel('快速记账数值').fill(String(n))
    const blocked=minimum && steps.length
    if(blocked){
      assert.ok((await quick.innerText()).includes(`实际扣血 ${n-3} < ${minimum}`))
      assert.equal(await quick.getByLabel('守护屏障 本次跳过').count(),0)
    }
    await submit(quick)
    assert.deepEqual(await read(),{state,count:1,steps,exposed:false})
    if(blocked){
      await guard.click({button:'right'})
      assert.match(await quick.getByLabel('上笔受伤规则').innerText(),/条件未满足 2 → 2/)
      await quick.getByLabel('快速记账数值').press('Escape')
      await quick.waitFor({state:'hidden'})
    }
    await undo()
  }
  for(const [n,skip] of [[hit,false],[hit,true],...(minimum?[[3,false]]:[])]){
    await caster.click()
    await page.locator('.estk-attack').first().click()
    await guard.click()
    await manual.getByLabel('判定',{exact:true}).first().selectOption({label:'命中'})
    await manual.getByLabel('最终伤害').first().fill(String(n))
    const blocked=n===3
    if(blocked)assert.match(await manual.innerText(),/条件未满足/)
    if(skip)await manual.getByLabel('守护屏障 本次跳过').check()
    await submit(manual)
    assert.deepEqual(await read(),{state:[40,0,43-n,skip||blocked?2:5,1],count:1,steps:expected(false,skip,blocked),exposed:false})
    await undo()
  }
  console.log('dual shield',minimum??'unconditional','quick, DM review, exceptions, manual power and undo ok')
}
