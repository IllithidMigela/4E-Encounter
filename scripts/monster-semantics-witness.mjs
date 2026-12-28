// 在仅含 MM1–3 的隔离副本运行，参数为 playwright-core 模块路径。
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {parseCreature} from '../src/monsterParse.ts'
const {chromium}=createRequire(import.meta.url)(process.argv[2]||'playwright')
const library=JSON.parse(readFileSync('public/data/creature.json','utf8'))
assert(library.length && library.every(c=>['MM','MM2','MM3'].includes(c.source) && (!c.ddiId || c.books.includes(c.source))))
const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}})
await server.listen()
let browser
try {
  browser=await chromium.launch({channel:'msedge'})
  async function run(book,name,power,face,verify,setup=()=>{}) {
    const entry=library.find(c=>c.source===book && c.name===name && !c.ddiId)
    const attacks=parseCreature(entry).attacks
    const attack=attacks.find(a=>a.name===power)
    assert.equal(attack.coverage,'fully')
    const page=await browser.newPage({viewport:{width:1600,height:960}})
    page.setDefaultTimeout(7000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('dialog',d=>{errors.push(d.message());return d.accept()})
    if(attack.movingAttack)await page.addInitScript(()=>localStorage.setItem("es.settings",JSON.stringify({auto:{trigger:{oppResolve:false}}})))
    await page.goto(server.resolvedUrls.local[0])
    const combatants=[name,'木靶','石靶','铜靶','铁靶'].map((label,i)=>({
      name:label,cid:'test'+i,kind:'monster',team:i?'B':'A',hp:100,maxHp:100,tempHp:0,
      bloodied:50,size:1,ac:30,fort:30,ref:30,will:30,init:5,initResult:20-i,speed:6,
      conditions:[],pos:{x:2+(i+1>>1),y:3+i%2},attacks:i?[]:attacks
    }))
    setup(...combatants)
    const data={version:1,combatants,map:{cols:12,rows:10},turnOrder:combatants.map(c=>c.cid),round:1,turnIndex:0,phase:'action'}
    const token=i=>page.locator('.es-token').filter({hasText:combatants[i].name})
    const click=text=>page.getByText(text,{exact:true}).filter({visible:true}).first().click()
    async function snapshot(){
      const toggle=page.locator('[title^="调试指令窗口"]')
      await toggle.click()
      const input=page.locator('input[placeholder^="add "]')
      await input.fill('save segments')
      await input.press('Enter')
      await toggle.click()
      const state=await page.evaluate(()=>JSON.parse(localStorage.getItem('es.debug.snap.segments')))
      return state.combatants.map(({hp,effects,conditions,ongoingDamage,condUntil,pos,actionBudget,powerUses})=>
        ({hp,effects,conditions,ongoingDamage,condUntil,pos,move:actionBudget?.move??true,standard:actionBudget?.standard??true,uses:powerUses??{}}))
    }
    try {
      await page.locator('input[accept=".json,application/json"]').first().setInputFiles({
        name:'怪物语义.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
      await token(0).waitFor({timeout:30000})
      const before=await snapshot()
      let first, pair, chosen
      for(const replay of [false,true]){
        await token(0).click()
        await page.locator('.estk-phead').filter({has:page.getByText(power,{exact:true})}).locator('.estk-attack').click()
        let rolls=''
        if(attack.movingAttack){
          const step=page.locator('.es-tn [style*="crosshair"]')
          await step.click({position:{x:50,y:90}})
          await click("移动到此")
          await page.getByLabel("停点攻击次数").selectOption(String(face))
          await click("在此停下攻击")
          const panel=page.getByRole("dialog",{name:"移动裁决 · 停点攻击"})
          for(let i=0;i<face;i++){
            await panel.waitFor()
            if(i)assert.equal(await panel.getByRole("radio",{name:"木靶"}).count(),0)
            await panel.getByRole("radio",{name:i?"石靶":"木靶"}).check()
            const inputs=panel.locator("input[inputmode=numeric]")
            await inputs.first().fill("18")
            await inputs.last().fill(String(12+i))
            await click("结算停点攻击")
          }
          await step.click({position:{x:50,y:70}})
          await click("继续移动")
          await click("结束移动")
        }else if(attack.selfMove){
          await page.locator('.es-cell').nth(3*12+5).click()
          await page.waitForFunction(()=>!document.querySelector('.es-settle-apply'))
        }else{
          await token(1).click()
          const apply=page.locator('.es-settle-apply')
          await apply.waitFor()
          if(replay)await click('沿用撤回骰值')
          else if(attack.attackRoll){
            assert(await apply.isDisabled())
            const group=page.getByRole('group',{name:'木靶攻击骰择一'})
            const buttons=group.getByRole('button')
            pair=(await buttons.allTextContents()).map(s=>Number(s.split('·')[1]))
            assert.equal(pair.length,2)
            chosen=face==='low'?Math.min(...pair):Math.max(...pair)
            await buttons.nth(pair.indexOf(chosen)).click()
          } else {
            await click('调整')
            const field=page.locator('input[placeholder="1–20"]').first()
            await field.fill(String(face))
            await field.press('Enter')
          }
          rolls=await page.locator('.es-settle-row').allInnerTexts()
          if(attack.attackRoll){
            const group=page.getByRole('group',{name:'木靶攻击骰择一'})
            assert.deepEqual((await group.getByRole('button').allTextContents()).map(s=>Number(s.split('·')[1])),pair)
            assert.equal(Number((await group.locator('[aria-pressed=true]').innerText()).split('·')[1]),chosen)
            assert.equal(rolls.length,1)
            console.log(power,pair,chosen,rolls)
          }
          await apply.click()
          if(power==='镰爪')await click('取消此条') // 不发动独立的弹跳步反应
          await apply.waitFor({state:'hidden'})
        }
        const after=await snapshot()
        if(attack.attackRoll){
          const hit=chosen!==1 && chosen+attack.attack>=30
          assert.equal(after[1].hp<100,hit)
          assert.equal(after[1].conditions.includes('marked'),hit && !!attack.effectSpecs?.length)
        }else verify(...after)
        if(replay)assert.deepEqual(after,first)
        else {
          console.log(name,power,face,rolls,JSON.stringify(after.slice(0,attack.movingAttack?3:2)))
          first=after
          await page.keyboard.press('Control+z')
          assert.deepEqual(await snapshot(),before)
        }
      }
      assert.deepEqual(errors,[])
      console.log(power,'撤回、同骰重放通过')
    } catch(e) {
      console.error(errors,(await page.locator('body').innerText()).slice(-600))
      throw e
    } finally {await page.close()}
  }
  for(const [card,n] of [['位移兽',1],['位移兽首领',2]]){
    await run('MM',card,'狡猾突袭',n,(a,b,c)=>{
      assert.equal(a.standard,false)
      assert.deepEqual([b.hp,c.hp],[88,n===1?100:87])
    })
  }
  await run('MM','罗刹妖弓箭手','基本远程：长弓（武器）','low',null,(_,t)=>{t.pos={x:2,y:8}})
  await run('MM','罗刹妖战士','长剑（武器）','high',null)
  const prone=(_,t)=>{t.conditions=['prone']}
  await run('MM2','镰爪龙兽','镰爪',16,(_,t)=>{
    assert(t.hp>=87 && t.hp<=94 && t.conditions.includes('prone') && !t.ongoingDamage?.length)
  })
  await run('MM2','镰爪龙兽','镰爪',16,(_,t)=>{
    assert(t.hp>=79 && t.hp<=93 && t.ongoingDamage[0].value===5)
  },prone)
  await run('MM','鲨蜥兽','啮咬',20,(_,t)=>assert.equal(t.hp,63),prone)
  await run('MM3','暗王蛙','啮咬',20,(_,t)=>assert.equal(t.hp,83),a=>{a.hp=50})
  const large=(_,t)=>{t.hp=t.maxHp=200}
  await run('MM','巴洛炎魔','闪电剑（闪电，武器）',20,(_,t)=>assert(t.hp>=99 && t.hp<=126),large)
  await run('MM','霜巨人','冰巨斧（寒冷，武器）',20,(_,t)=>assert(t.hp>=121 && t.hp<=161),large)
  await run('MM','蛛化精灵织影者','暗炎',18,(_,t)=>{
    assert(t.effects.some(e=>e.prohibit==='concealment'))
    assert(t.effects.some(e=>e.grantCA))
    assert.equal(t.hp,100)
  })
  await run('MM3','高等地元素','击打',13,(_,t)=>{
    assert(t.hp<=84 && t.hp>=56)
    assert(t.effects.some(e=>e.prohibit==='shift'))
  })
  await run('MM3','亚巨人粗暴者','跳跃机动',null,a=>{
    assert.deepEqual(a.conditions,[])
    assert(!a.condUntil?.marked && !a.move)
    assert.equal(a.pos.x,5)
  },a=>{a.conditions=['marked'];a.condUntil={marked:{at:'end',source:'木靶'}}})
} finally {
  await browser?.close()
  await server.close()
}
