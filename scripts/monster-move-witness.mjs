// node scripts/monster-move-witness.mjs [卡名...]。只向各页面供应核源过的本场原卡。
import { createServer } from 'vite'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)('../.workbuddy/tools/ui-test/node_modules/playwright-core')
const library=JSON.parse(readFileSync('public/data/creature.json','utf8'))
const classes=JSON.parse(readFileSync('public/data/creature-class.json','utf8'))
const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}})
const browser=await chromium.launch({channel:'msedge'})
const cases=[
  ['MM2','灰泥怪','泥型','minor',2], ['MM2','石拳防御者','翻滚','move',3],
  ['MM2','风巨灵雷鸣者','风遁（瞬移）','minor',8], ['MM2','弥留者骑士','妖精步舞（瞬移）','move',5],
  ['MM2','妖精骑士亡灵','绝望猛冲','move',6],
  ['MM','惧栗缚灵','暗影滑行','move',6], ['MM3','凌弱怪追猎者','次元跃（瞬移）','move',8],
  ['MM','大烈焰颅骨','再生','regen',10], ['MM','戴盔恐怪','再生','regen',5],
  ['MM','疯言憎恶者','不自然的话语','aura',5], ['MM2','灰泥怪','恶臭','aura',2],
]
try {
  await server.listen()
  const {parseMonsterLibrary}=await server.ssrLoadModule('/src/monsterParse.ts')
  function source(book,name){
    assert.ok(['MM','MM2','MM3'].includes(book))
    const found=library.filter(c=>c.source===book && c.name===name)
    assert.equal(found.length,1,name)
    return found[0]
  }
  for (const [book,name,title,slot,n] of cases){
    if (process.argv.length>2 && !process.argv.slice(2).includes(name)) continue
    const aura=slot==='aura', regen=slot==='regen'
    const entries=[source(book,name)]
    if(aura) entries.push(source('MM2','石拳防御者'))
    const units=entries.map((entry,i)=>{
      const [card]=parseMonsterLibrary([entry],classes)
      assert.equal(card.rawText,entry.sourceText)
      return {...card,cid:'m'+i,conditions:[],initResult:null,hp:card.maxHp-(regen?20:0),
        pos:{x:aura&&!i?3+n:1,y:3},team:i?'attack':'defend'}
    })
    const actor=units.at(-1), owner=units[0]
    const target={name:'木靶',cid:'test1',kind:'pc',hp:100,maxHp:100,tempHp:0,bloodied:50,size:1,
      ac:16,ref:20,fort:20,will:20,init:regen?50:-20,initResult:null,speed:6,conditions:[],
      pos:aura?{x:2,y:4}:{x:11,y:8},attacks:[],team:'target'}
    const page=await browser.newPage({viewport:{width:1600,height:960}})
    page.setDefaultTimeout(6000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('dialog',async d=>{errors.push(d.message());await d.dismiss()})
    await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json/,route=>{
      const file=new URL(route.request().url()).pathname.split('/').pop()
      return route.fulfill({json:file==='creature.json'?entries:file==='creature-class.json'?classes:[]})
    })
    const token=label=>page.locator('.es-token').filter({hasText:label})
    const cell=(x,y)=>page.locator('.es-cell').nth(y*12+x)
    const power=p=>page.locator('.wst-power[data-ability="'+p.monsterSource.ordinal+'"]')
    const state=()=>page.evaluate(async cid=>{
      // 逐格移动遇灵气时由下一次渲染继续，等收尾日志和撤回单元一起提交。
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
      if(!await window.__FIGHTFLOW_HOT__.save())throw Error('保存被拒绝')
      const {loadHotSession}=await import('/src/storage/hotSession.ts')
      const {snapshot:s,undo,log}=await loadHotSession()
      const a=s.combatants.find(c=>c.cid===cid)
      return {targetHp:s.combatants.find(c=>c.cid==='test1').hp,pos:a.pos,hp:a.hp,regen:a.regeneration,budget:a.actionBudget,uses:a.powerUses??{},
        depth:undo.length,active:s.turnOrder[s.turnIndex],phase:s.phase,
        init:s.combatants.map(c=>[c.name,c.initResult]),logs:log.map(e=>e.text).filter(t=>t!=='界面已刷新，遭遇状态已从热存档恢复。')}
    },actor.cid)
    const reload=async expected=>{
      await page.reload()
      await token(name).waitFor({timeout:20000})
      assert.deepEqual(await state(),expected)
    }
    try {
      await page.goto(server.resolvedUrls.local[0])
      const data={version:1,combatants:[...units,target],map:{cols:12,rows:10},turnOrder:[],round:1,turnIndex:0,phase:'setup'}
      await page.locator('input[accept=".json,application/json"]').first().setInputFiles({name:'验证.enc.json',
        mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
      await token(name).waitFor({timeout:20000})
      await page.getByRole('button',{name:/投掷先攻/}).first().click()
      const next=()=>page.locator('.es-init-next').first().click()
      if(aura && (await state()).active!==actor.cid)await next()
      const before=await state()
      assert.equal(before.active,regen?target.cid:actor.cid)
      const p=owner.attacks.find(p=>p.name===title)
      const preview=async bonus=>{
        await token(actor.name).click()
        await power(actor.attacks.find(a=>a.name==='刺拳')).click()
        await token(target.name).click()
        const roll=Number(await page.locator('.es-settle-row-dice b').first().innerText())
        const total=Number(await page.locator('.es-settle-row-total').first().innerText())
        console.log(name,'刺拳',roll,total)
        assert.equal(total-roll,bonus)
        if(bonus===5){
          await page.locator('.es-settle-apply').click()
          await page.locator('.es-settle-apply').waitFor({state:'hidden'})
          const hit=await state()
          assert.equal(hit.budget.standard,false)
          console.log(name,'实结',hit.logs.slice(-2))
          await page.keyboard.press('Control+z')
          assert.equal((await state()).budget.standard,true)
        } else await page.locator('.es-settle-cancel').click()
      }
      if(regen){
        assert.equal(before.regen,n)
        await next()
      } else {
        if(aura){
          assert.equal(p.kind,'aura')
          await preview(7)
        }
        const move=aura?actor.attacks.find(a=>a.name==='翻滚'):p
        await token(actor.name).click()
        await power(move).click()
        await cell(11,3).click()
        await page.keyboard.press('Escape')
        const cancelled=await state()
        assert.deepEqual({...cancelled,logs:[]},{...before,logs:[]})
        await power(move).click()
        await cell(1+(aura?2:n),3).click()
      }
      const after=await state()
      console.log(name,title,JSON.stringify(after))
      assert.equal(after.active,actor.cid)
      if(regen){
        assert.equal(after.hp,before.hp+n)
        assert.match(after.logs.at(-1),/再生/)
        assert.deepEqual(after.budget,before.budget)
      } else {
        assert.deepEqual(after.pos,{x:1+(aura?2:n),y:3})
        assert.deepEqual(after.budget,{...before.budget,[aura?'move':slot]:false})
        assert.deepEqual(after.uses,!aura && p.freq!=='随意'?{[p.key]:1}:{})
        assert.ok(after.logs.at(-1).includes(aura?'翻滚':title))
        if (aura) assert.ok(after.logs.some(t=>t.includes(title) && t.includes('攻击骰-2')))
        assert.equal(after.depth,before.depth+1)
      }
      await reload(after)
      if(aura) await preview(5)
      await page.keyboard.press('Control+z')
      const back=await state()
      assert.deepEqual([back.hp,back.pos,back.budget,back.uses],[before.hp,before.pos,before.budget,before.uses])
      assert.equal(back.depth,after.depth-1)
      assert.equal(back.targetHp,before.targetHp)
      assert.equal(back.logs.includes(after.logs.at(-1)),false)
      if(regen)assert.deepEqual([back.active,back.phase],[target.cid,'end'])
      await reload(back)
      if(aura)await preview(7)
      console.log('撤回重载',name,back.hp,back.pos,back.active,back.phase)
      assert.deepEqual(errors,[])
    } catch(e){
      console.error(name,errors,(await page.locator('body').innerText()).slice(-650))
      throw e
    } finally { await page.close() }
  }
} finally {
  await browser.close()
  await server.close()
}
