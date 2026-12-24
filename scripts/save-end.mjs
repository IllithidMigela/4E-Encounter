import assert from 'node:assert/strict'

// SAV-01/02、DUR-05。仅在点击下一回合时固定随机输入，掷骰、判定和战场更新走正式路径。
export async function verifySave(page,aim,mode,key){
  const overlap=mode==='overlap'
  const label=key==='dazed'?'晕眩':'定身'
  const next=async(face=9)=>page.getByRole('button',{name:/下一回合/}).first().evaluate((button,face)=>{
    const rng=Math.random
    Math.random=()=>(face-0.5)/20
    try{button.click()}finally{Math.random=rng}
  },face)
  const state=()=>page.evaluate(async key=>{
    await window.__FIGHTFLOW_HOT__.save()
    const {loadHotSession}=await import('/src/storage/hotSession.ts')
    const {snapshot:s,log}=await loadHotSession()
    const b=s.combatants.find(c=>c.cid==='test1')
    const saves=log.filter(e=>e.text.startsWith('木靶 豁免 · ')).map(e=>[e.round,e.text])
    return {round:s.round,index:s.turnIndex,conditions:b.conditions,meta:b.condUntil?.[key]??null,saves}
  },key)
  const confirm=async()=>{
    await page.locator('.es-settle-apply').click()
    await page.getByText(/结算效果（1 个目标）/).click()
  }
  const check=async(round,index,save,fixed,rolls)=>{
    const s=await state()
    assert.deepEqual([s.round,s.index],[round,index])
    assert.deepEqual(s.conditions,save || fixed?[key]:[])
    assert.equal(s.meta?.saveOn,save?'end':undefined)
    const timed=save?s.meta.parallel?.[0]:s.meta
    if(fixed)assert.deepEqual([timed.source,timed.phase,timed.at],['test2',fixed,'end'])
    else assert.ok(!timed)
    assert.deepEqual(s.saves.sort(),rolls)
    return s
  }
  if(mode==='miss'){
    await page.locator('.es-settle-apply').click()
    await next()
    await next()
    await check(2,0,false,0,[])
    return
  }
  await confirm()
  await check(1,0,true,0,[])
  await next()
  await check(1,1,true,0,[])
  await next(9)
  const failed=[[1,'木靶 豁免 · '+label+'：d20 9 +0 = 9，失败']]
  if(overlap){
    await check(1,2,true,0,failed)
    await aim(2)
    await confirm()
    await check(1,2,true,2,failed)
    await next()
  }
  const phase=overlap?1:0
  await check(2,0,true,phase,failed)
  await next()
  const before=await check(2,1,true,phase,failed)
  await next(10)
  const success=[...failed,[2,'木靶 豁免 · '+label+'：d20 10 +0 = 10，成功']]
  const after=await check(overlap?2:3,overlap?2:0,false,phase,success)
  await page.keyboard.press('Control+z')
  assert.deepEqual(await state(),before)
  await next(10)
  await check(after.round,after.index,false,phase,success)
  if(overlap){
    await next()
    await check(3,0,false,0,success)
  }
}
