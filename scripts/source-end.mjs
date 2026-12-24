import assert from 'node:assert/strict'

// 由 miss-half.mjs --source-end 载入。A → B → 可选 C，B 为受术者。
export async function verifySourceEnd(page,aim,key,overlap){
  const next=()=>page.getByRole('button',{name:/下一回合/}).first().click()
  const confirm=async()=>{
    await page.locator('.es-settle-apply').click()
    await page.getByText(/结算效果（1 个目标）/).click()
  }
  const state=()=>page.evaluate(async key=>{
    await window.__FIGHTFLOW_HOT__.save()
    const {loadHotSession}=await import('/src/storage/hotSession.ts')
    const {snapshot:s}=await loadHotSession()
    const b=s.combatants.find(c=>c.cid==='test1')
    return [s.round,s.turnIndex,b.conditions,b.condUntil?.[key]??null]
  },key)
  const check=async(round,index,...expected)=>{
    const snapshot=await state()
    const [r,i,conditions,meta]=snapshot
    assert.deepEqual([r,i,conditions],[round,index,expected.length?[key]:[]])
    const entries=meta?[meta,...meta.parallel??[]]:[]
    assert.deepEqual(entries.map(d=>[d.source,d.at,d.phase]),expected.map(([id,n])=>['test'+id,'end',n]))
    return snapshot
  }
  await confirm()
  await check(1,0,[0,2])
  await next()
  await check(1,1,[0,1])
  await next()
  if(overlap){
    await check(1,2,[0,1])
    await aim(2)
    await confirm()
    await check(1,2,[0,1],[2,2])
    await next()
  }
  const remaining=overlap?[[2,1]]:[]
  const before=await check(2,0,[0,1],...remaining)
  await next()
  const after=await check(2,1,...remaining)
  await page.keyboard.press('Control+z')
  assert.deepEqual(await state(),before)
  await next()
  assert.deepEqual(await state(),after)
  if(overlap){
    await next()
    await check(2,2,[2,1])
    await next()
    await check(3,0)
  }
}
