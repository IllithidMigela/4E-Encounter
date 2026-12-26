// node scripts/monster-ability-witness.mjs。分册核准后每页只供应一张原卡。
import { books } from './mm-source.mjs'
import { createServer } from 'vite'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)('../.workbuddy/tools/ui-test/node_modules/playwright-core')
const classes=JSON.parse(readFileSync('public/data/creature-class.json','utf8'))
const cases=[
  ['MM2','战弩手',0,0,{title:'双重射击',damage:10,split:true,distinct:true,distance:5,recharge:true}],
  ['MM1','大地泰坦',0,0,{title:'双重攻击',damage:32,split:false}],
  ['MM1','大地泰坦',0,0,{title:'双重攻击',damage:32,split:true}],
  ['MM3','火巨人炎舞者',0,0,{title:'双重攻击',damage:18,split:true,distinct:true}], ['MM3','暗影弩手'], ['MM1','巴布魔'], ['MM3','铁石石像鬼'],
  ['MM2','星羽蛇',7,5], ['MM2','食魔者',4,2], ['MM2','战弩手',4,3], ['MM2','神佣兵刽子手',4,4],
  ['MM1','变形怪潜伏者'], ['MM2','霸天使'], ['MM1','地精兽骑兵'], ['MM1','深狱炼魔'], ['MM1','深渊剔骨魔'],
]
// 人工核对的独立项（动作、频率、轮限）。被动和触发说明保留原文。
const fields = {
  星羽蛇: [
    ['啮咬','standard','随意'],['羽蛇光耀','standard','遭遇'],
    ['正义盘鞭','minor','随意',1],['捆紧','minor','随意',1],['净化尖哮','standard','遭遇'],
    ['光耀吸收·光耀','trait'],['扭曲自如','trait'],
  ],
  食魔者: [
    ['啮咬','standard','随意'],['溶解物品','standard','充能 6'],['魔法消化','trait','随意'],['魔尘回收','trait'],
  ],
  战弩手: [
    ['击打','standard','随意'],['基本远程：矢','standard','随意'],['双重射击','standard','充能 4,5,6'],['守护区域','trait'],
  ],
  神佣兵刽子手: [
    ['双头斧','standard','随意'],['获准行刑','standard','当首次重伤时充能'],
    ['死刑传唤','standard','遭遇'],['杀手之怒','standard','遭遇'],
  ],
}
const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}})
const browser=await chromium.launch({channel:'msedge'})
try {
  await server.listen()
  for (const [book,name,count,actions,reference] of cases) {
    if(process.argv.length>2 && !process.argv.slice(2).includes(name))continue
    const found=books[book].filter(c=>c.name===name)
    assert.equal(found.length,1,name)
    await verify(found[0],count,actions,reference)
  }
} finally {
  await browser.close()
  await server.close()
}

async function verify(monster,count,actions,reference){
  const {name,source}=monster
  const page=await browser.newPage({viewport:{width:1600,height:960}})
  const errors=[], dialogs=[]
  let confirmTarget=false
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',async d=>{dialogs.push(d.message());if(confirmTarget)await d.accept();else await d.dismiss()})
  page.setDefaultTimeout(5000)
  await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json/,route=>{
    const file=new URL(route.request().url()).pathname.split('/').pop()
    return route.fulfill({json:file==='creature.json'?[monster]:file==='creature-class.json'?{[name]:classes[name]}:[]})
  })
  await page.goto(server.resolvedUrls.local[0])
  const target={name:'木靶',cid:'test1',kind:'pc',hp:100,maxHp:100,tempHp:0,bloodied:50,size:1,
    ac:16,ref:20,fort:20,will:20,init:-20,initResult:null,speed:6,conditions:[],pos:{x:name==='深狱炼魔'?10:4,y:3},attacks:[]}
  if(name==='巴布魔')target.pos.x=10
  const targets=[target]
  // 泰坦的木靶每包抗力 3，只有逐段扣减才会累计减免 6 点。
  if(reference && !reference.split)target.resistances={all:3}
  if(reference?.split){
    if(reference.distance)target.pos.x=6
    targets.push({...target,cid:'test2',name:'副靶',pos:{x:target.pos.x,y:target.pos.y+(reference.distance??1)}})
    if(reference.distance)targets.push({...target,cid:'test3',name:'远靶',pos:{x:6,y:9}})
  }
  const data={version:1,combatants:targets,map:{cols:12,rows:10},turnOrder:[],round:1,turnIndex:0,phase:'setup'}
  await page.locator('input[accept=".json,application/json"]').first().setInputFiles({name:'木靶.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  const token=n=>page.locator('.es-token').filter({hasText:n})
  await token(target.name).waitFor({timeout:20000})
  await page.locator('.es-setup-tab').filter({hasText:'怪物'}).first().click()
  await page.locator('.es-mon .es-search').fill(name)
  const item=page.locator('.es-mon .es-library-item').filter({hasText:name})
  assert.equal(await item.locator('.es-library-item-book').innerText(),source)
  await item.click()
  const x=4-({大型:2,超大型:3,巨型:4}[monster.size]??1)
  await page.locator('.es-cell').nth(3*12+x).click()
  await token(name).waitFor()
  await page.getByRole('button',{name:/投掷先攻/}).first().click()
  await token(name).click()
  const state=()=>page.evaluate(async()=>{
    if(!await window.__FIGHTFLOW_HOT__.save())throw Error("结算未完成，保存被拒绝")
    const {loadHotSession}=await import('/src/storage/hotSession.ts')
    const {snapshot:{combatants,round,turnOrder},undo,log}=await loadHotSession()
    const a=combatants.find(c=>c.kind==='monster')
    return {a,turnOrder,round,combatants,record:undo.at(-1)?.powerRecord,
      dice:log.filter(e=>e.dice).at(-1)?.dice?.map(e=>JSON.parse(e.key)),
      depth:undo.length,hp:combatants.find(c=>c.cid==='test1').hp,
      budget:a.actionBudget,uses:a.powerUses??{}}
  })
  const before=await state()
  const {a}=before
  assert.deepEqual([a.id,a.source,a.pos,before.turnOrder[0]],[monster.id,source,{x,y:3},a.cid])
  assert.deepEqual(before.turnOrder.slice(1).sort(),targets.map(t=>t.cid))
  assert.equal(a.rawText,monster.sourceText)
  const ability=n=>a.attacks.find(p=>p.name===n)
  const row=p=>page.locator('.wst-power[data-ability="'+p.monsterSource.ordinal+'"]')
  if (count) {
    assert.equal(a.attacks.length,count)
    assert.deepEqual(a.attacks.map(p=>[p.name,p.kind,p.freq,p.roundLimit].filter(Boolean)),fields[name])
    let prev=0
    for (const p of a.attacks) {
      const {start,end}=p.monsterSource
      assert.ok(start>=prev && start<end && end<=monster.sourceText.length)
      const original=monster.sourceText.slice(start,end)
      assert.ok(original.includes(p.name))
      const body=original.slice(original.indexOf('</div>')+6).replace(/<[^>]*>|\s|''/g,'')
      assert.equal(body,p.effectText.replace(/\s/g,''),p.name)
      prev=end
    }
    assert.equal(await page.locator('.wst-attack').count(),actions)
  }
  for (const p of a.attacks) {
    await row(p).waitFor({state:'attached'})
    assert.equal(await row(p).locator('.wst-attack').count(),['trait','aura'].includes(p.kind)?0:1,p.name)
  }
  const report=async()=>{const {hp,depth,budget,uses,round}=await state();return {hp,depth,budget,uses,round}}
  const undisturbed=await report()
  const reload=async expected=>{
    await page.reload()
    await token(name).waitFor({timeout:30000})
    assert.deepEqual(await state(),expected)
    await token(name).click()
  }
  const review={暗影弩手:'暗遁',变形怪潜伏者:'改变形态（变形）',巴布魔:'可变抗性'}[name]
  if(review){
    const p=ability(review)
    await row(p).click()
    const message=dialogs.shift()
    assert.ok(p.effectText && message?.includes(p.effectText))
    assert.match(message,/DM.*裁决/)
    assert.equal(await page.locator('.es-fmovebar-actions,.es-aim-bar,.es-settle-apply').count(),0)
    assert.deepEqual(await state(),before)
  }
  if(reference){
    const {title,damage,split,distinct,distance,recharge}=reference
    const p=ability(title)
    assert.equal(p.attack,null)
    assert.equal(p.multiRefs.reduce((n,r)=>n+r.count,0),2)
    const aim=async()=>{
      await row(p).click()
      await page.locator('.es-aim-bar').waitFor()
      await page.evaluate(()=>{window.rng=Math.random; Math.random=()=>.55})
      await token(target.name).click()
      const bar=page.locator('.es-aim-bar')
      assert.match(await bar.innerText(),/第 2\/2 段/)
      if(split){
        const reject=async(label,reason)=>{
          await token(label).click()
          assert.match(dialogs.shift(),reason)
          assert.equal(await page.locator('.es-settle-apply').count(),0)
          assert.equal(await bar.locator('.es-aim-confirm').count(),0)
          assert.equal(await bar.locator('.es-aim-chip').count(),1)
          assert.match(await bar.locator('.es-aim-chip').innerText(),/木靶/)
        }
        if(distinct)await reject(target.name,/原文要求不同目标/)
        if(distance)await reject('远靶',/相距 6 格，超过 5 格/)
        await token('副靶').click()
      }else await token(target.name).click()
      await page.locator('.es-settle-apply').waitFor()
      await page.evaluate(()=>{Math.random=window.rng;delete window.rng})
      const seg=page.locator('.es-settle-seg')
      assert.equal(await seg.count(),2)
      assert.deepEqual(await seg.locator('b:first-child').allTextContents(),['1','2'])
      await page.locator('.es-settle-drawer-btn').click()
      const audit=page.locator('.es-settle-drawer details').filter({has:page.getByText('骰值记录',{exact:true})})
      assert.equal(await audit.locator('div').filter({hasText:/攻击 ·/}).count(),2)
      await page.locator('.es-settle-drawer-btn').click()
      assert.deepEqual(await seg.locator('i:first-of-type').allTextContents(),['d20 12','d20 12'])
    }
    await aim()
    await page.locator('.es-settle-cancel').click()
    assert.deepEqual(await state(),before)
    await aim()
    await page.locator('.es-settle-apply').evaluate(el=>{el.click();el.click()})
    await page.locator('.es-settle-apply').waitFor({state:'hidden'})
    const after=await state()
    assert.equal(after.depth,before.depth+1)
    assert.deepEqual(after.budget,{...before.budget,standard:false})
    assert.deepEqual(after.uses,recharge?{[p.key]:1}:{})
    assert.equal(after.record.key,p.key)
    assert.equal(after.record.outcome,'resolved')
    const order=split?['test1','test2']:['test1','test1']
    assert.deepEqual(after.record.targets,[...new Set(order)])
    for(const t of targets){
      const hits=order.filter(cid=>cid===t.cid).length
      assert.equal(after.combatants.find(c=>c.cid===t.cid).hp,t.hp-(damage-(t.resistances?.all??0))*hits)
    }
    const dice=after.dice.filter(([kind])=>kind==='攻击')
    assert.deepEqual(dice,order.map((cid,i)=>['攻击',cid,i+1]))
    assert.deepEqual(after.dice.filter(([kind])=>kind==='伤害'),order.map((cid,i)=>['伤害',cid,i+1]))
    console.log(name,title,'结算两段，攻击骰履历',dice)
    await reload(after)
    await page.keyboard.press('Control+z')
    assert.deepEqual(await state(),before)
    await reload(before)
  }
  if(name==='铁石石像鬼'){
    // 仅核对已识别的滑移、附效与费用，不验证原文中的快步、爪击或命中条件。
    const p=ability('粉碎打击')
    const finish=page.getByRole('button',{name:'完成移动并结算效果'})
    const move=async()=>{
      await row(p).click()
      await token(target.name).click()
      await page.locator('.es-forced-arrow[title="向右移动 1 格"]').click()
    }
    await row(p).click()
    await finish.click()
    assert.deepEqual(await state(),before)
    await move()
    await page.locator('.es-fmovebar-actions .es-btn-inline').click()
    assert.deepEqual(await state(),before)
    await move()
    await page.locator('.es-forced-arrow[title="向左移动 1 格"]').click()
    await finish.click()
    assert.deepEqual(await state(),before)
    await move()
    await finish.click()
    await page.locator('.es-dialog-actions .es-btn-apply').click()
    const after=await state()
    assert.equal(after.depth,before.depth+1)
    assert.deepEqual(after.budget,{...before.budget,standard:false})
    assert.deepEqual(after.uses,{[p.key]:1})
    const moved=after.combatants.find(c=>c.cid===target.cid)
    assert.deepEqual(moved.pos,{x:5,y:3})
    assert.ok(moved.conditions.includes('prone'))
    await page.keyboard.press('Control+z')
    assert.deepEqual(await state(),before)
  }
  if(['食魔者','神佣兵刽子手','星羽蛇'].includes(name)){
    const p=ability(name==='神佣兵刽子手'?'双头斧':'啮咬')
    await row(p).click()
    await page.evaluate(()=>{window.rng=Math.random; Math.random=()=>.01})
    await token(target.name).click()
    await page.locator('.es-settle-apply').waitFor()
    await page.evaluate(()=>{Math.random=window.rng;delete window.rng})
    await page.locator('.es-settle-apply').click()
    assert.deepEqual(await report(),{...undisturbed,depth:before.depth+1,budget:{...before.budget,standard:false}})
    await page.keyboard.press('Control+z')
    assert.deepEqual(await state(),before)
  }
  if(name==='食魔者'){
    for(const [title,start,end] of [['魔法消化','用于触发','减完。'],['魔尘回收','食魔者会消化','五分之一）。']]){
      const p=ability(title)
      assert.ok(p.effectText.startsWith(start)&&p.effectText.endsWith(end))
      const desc=page.locator('.wst-desc').filter({hasText:start})
      assert.equal(await desc.innerText(),p.effectText)
      assert.equal(await page.locator('.wst-power').filter({hasText:start}).count(),0)
    }
    assert.match(ability('魔法消化').trigger,/被一次使用魔法法器或武器的攻击命中时/)
  }
  if(name==='战弩手' && !reference){
    const p=ability('击打')
    assert.deepEqual([p.kind,p.freq,p.attack,p.defense,p.damageExpr],['standard','随意',11,'ac','1d6+4'])
    await row(p).click()
    await page.evaluate(()=>{window.rng=Math.random; Math.random=()=>.55})
    await token(target.name).click()
    await page.locator('.es-settle-apply').waitFor()
    await page.evaluate(()=>{Math.random=window.rng;delete window.rng})
    await page.locator('.es-settle-apply').click()
    assert.deepEqual(await report(),{...undisturbed,hp:92,depth:before.depth+1,budget:{...before.budget,standard:false}})
    await page.keyboard.press('Control+z')
    assert.deepEqual(await report(),undisturbed)
  }
  if(name==='深狱炼魔'){
    const p=ability('恐惧灵气（恐惧）')
    assert.match(p.effectText,/^任何在该深狱炼魔回合开始时.*下回合结束。$/)
    assert.equal(await page.locator('.wst-desc').filter({hasText:p.effectText}).count(),1)
    await row(p).click()
    assert.deepEqual(await report(),undisturbed)
  }
  if(name==='深渊剔骨魔'){
    await row(ability('剔骨爪')).click()
    assert.match(dialogs.shift(),/一轮三次.*\n.*手动模式/)
    assert.deepEqual(await report(),undisturbed)
  }
  if(name==='霸天使'){
    const p=ability('正义传唤')
    assert.deepEqual([p.kind,p.freq,p.roundLimit],['minor','随意',1])
  }
  if(name==='地精兽骑兵'){
    const pair=a.attacks.filter(p=>p.name==='标枪（武器）')
    assert.deepEqual(pair.map(p=>p.range),['近战 1','射程 10'])
    assert.notEqual(pair[0].key,pair[1].key)
    for(const [i,p] of pair.entries()){
      await row(p).click()
      await page.evaluate(()=>{window.rng=Math.random; Math.random=()=>.55})
      await token(target.name).click()
      const dmg=page.locator('.es-settle-row-dmg').first()
      await dmg.waitFor()
      await page.evaluate(()=>{Math.random=window.rng;delete window.rng})
      assert.equal(parseInt(await dmg.innerText()),10-i)
      await page.locator('.es-settle-cancel').click()
    }
    assert.deepEqual(await report(),undisturbed)
  }
  if(name==='星羽蛇'||name==='变形怪潜伏者'){
    const powers=name==='星羽蛇'?['正义盘鞭','捆紧']:['变形佯攻']
    for(const label of powers){
      const p=ability(label)
      assert.deepEqual([p.kind,p.freq,p.roundLimit],['minor','随意',1])
    }
    const p=ability(powers[0])
    const use=async(power=p)=>{
      await row(power).click()
      await page.evaluate(()=>{window.rng=Math.random; Math.random=()=>.01})
      await token(target.name).click()
      await page.locator('.es-settle-apply').waitFor()
      await page.evaluate(()=>{Math.random=window.rng;delete window.rng})
    }
    await use()
    await page.locator('.es-settle-cancel').click()
    assert.deepEqual(await report(),undisturbed)
    if (powers.length>1) {
      const other=ability(powers[1])
      await row(other).click()
      assert.match(dialogs.shift(),/被该星羽蛇擒抱的生物/)
      assert.deepEqual(await report(),undisturbed)
      // 木靶仅模拟 DM 确认后的支付路径，不证明程序能判断擒抱关系。
      confirmTarget=true
      await use(other)
      confirmTarget=false
      assert.match(dialogs.shift(),/确认擒抱关系/)
      await page.locator('.es-settle-apply').click()
      assert.deepEqual(await report(),{...undisturbed,depth:before.depth+1,budget:{...before.budget,minor:false},
        uses:{[JSON.stringify(['round',1,other.key])]:1}})
      await token(name).click()
      assert.equal(await row(other).locator('.wst-attack').count(),0)
      await page.keyboard.press('Control+z')
      assert.deepEqual(await report(),undisturbed)
    }
    for(const rollback of [true,false]){
      await use()
      await page.locator('.es-settle-apply').evaluate(el=>{el.click();el.click()})
      await page.locator('.es-settle-apply').waitFor({state:'hidden'})
      const after=await report()
      assert.deepEqual(after,{...undisturbed,depth:before.depth+1,budget:{...before.budget,minor:false},
        uses:{[JSON.stringify(['round',1,p.key])]:1}})
      await token(name).click()
      await row(p).click()
      assert.equal(await row(p).locator('.wst-attack').count(),0)
      assert.equal(await page.getByText(/取消瞄准/).count(),0)
      if(powers.length>1)assert.equal(await row(ability(powers[1])).locator('.wst-attack').count(),1)
      assert.deepEqual(await report(),after)
      if(rollback){
        await page.keyboard.press('Control+z')
        assert.deepEqual(await report(),undisturbed)
      }
    }
    const next=()=>page.getByRole('button',{name:/下一回合/}).first().click()
    await next()
    await token(name).click()
    assert.equal(await row(p).locator('.wst-attack').count(),0)
    await next()
    await token(name).click()
    assert.equal((await report()).round,2)
    await use()
    await page.locator('.es-settle-apply').click()
    const again=await report()
    assert.equal(again.uses[JSON.stringify(['round',2,p.key])],1)
    assert.equal(again.budget.minor,false)
  }
  assert.deepEqual(errors,[])
  assert.deepEqual(dialogs,[])
  console.log(source,name,'通过',a.attacks.length)
  await page.close()
}
