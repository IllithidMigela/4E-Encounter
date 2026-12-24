import assert from 'node:assert/strict'

// node scripts/library-battle.mjs --triggered --pw=../.workbuddy/tools/ui-test/node_modules/playwright-core
export async function verifyTriggered(page,actor,target,state,token){
  const reaction=actor.attacks.find(a=>a.name==='元素斥责')
  const shield=actor.attacks.find(a=>a.name==='盾击')
  assert.deepEqual([reaction.kind,reaction.triggerAction,reaction.attack,reaction.defense,reaction.target,reaction.damageExpr],
    ['immediate','直觉反应',19,'ac','触发的敌人','1d8+4'])
  assert.deepEqual([shield.kind,shield.triggerAction,shield.attack,shield.defense,shield.damageExpr],
    ['opportunity','借机动作',15,'fort','2d6+4'])
  assert.ok(shield.effectSpecs.some(s=>s.kind==='prone' && s.when==='hit'))
  assert.match(shield.trigger,/标记且邻接.*快步/)
  assert.match(reaction.trigger,/一个敌人以一次近战攻击命中/)
  const dialogs=[]
  let accept=false
  page.on('dialog',async d=>{
    dialogs.push(d.message())
    if(accept)await d.accept()
    else await d.dismiss()
  })
  const use=()=>page.locator('.wst-power--live').filter({hasText:reaction.name}).click()
  const report=async()=>{
    const {combatants}=await state()
    const a=combatants.find(c=>c.cid===actor.cid)
    const t=combatants.find(c=>c.cid===target.cid)
    return [a.hp,t.hp,a.actionBudget.immediate,a.actionBudget.opportunity,a.actionBudget.standard]
  }
  const strike=async(name,sample)=>{
    await page.evaluate(n=>{window.rng=Math.random;Math.random=()=>n},sample)
    try{
      await token(name).click()
      await page.locator('.es-settle-row-dice b').waitFor()
      const expected=name===actor.name?32:sample===.55?31:23
      assert.equal(await page.locator('.es-settle-row-total').innerText(),String(expected))
    }finally{
      await page.evaluate(()=>{Math.random=window.rng;delete window.rng})
    }
    await page.locator('.es-settle-apply').click()
  }
  await use()
  assert.equal(dialogs.length,0)
  await page.getByRole('button',{name:/下一回合/}).first().click()
  await token(target.name).click()
  await page.locator('.estk-attack').first().click()
  await strike(actor.name,.55)
  const ready=[121,100,true,true,true]
  assert.deepEqual(await report(),ready)
  assert.equal(dialogs.length,0)
  await token(actor.name).click()
  await use()
  assert.equal(dialogs.length,1)
  assert.match(dialogs[0],/直觉反应 · 触发事件完成后/)
  assert.ok(dialogs[0].includes(reaction.trigger))
  assert.deepEqual(await report(),ready)
  accept=true
  const undo=()=>page.keyboard.press('Control+z')
  for(const [sample,hp] of [[.55,91],[.15,100]]){
    const before=dialogs.length
    await use()
    assert.equal(dialogs.length,before+1)
    await strike(target.name,sample)
    assert.deepEqual(await report(),[121,hp,false,true,true])
    await token(actor.name).click()
    await use()
    assert.equal(dialogs.length,before+1,'即时额度已消耗')
    await undo()
    assert.deepEqual(await report(),ready)
    await token(actor.name).click()
  }
  console.log(actor.name,reaction.effectText,'自身回合受限、未自动反击、DM 取消、命中/失手扣即时额度及撤回通过')
}