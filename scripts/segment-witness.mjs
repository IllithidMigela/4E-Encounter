// 在仅含 MM1–3 的隔离副本运行，参数为 playwright-core 模块路径。
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {parseCreature} from '../src/monsterParse.ts'
const {chromium}=createRequire(import.meta.url)(process.argv[2]||'playwright')
const library=JSON.parse(readFileSync('public/data/creature.json','utf8'))
assert(library.length && library.every(c=>['MM','MM2','MM3'].includes(c.source)))
const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}})
await server.listen()
let browser
try {
  browser=await chromium.launch({channel:'msedge'})
  async function run(book,name,power,targets,faces) {
    const entry=library.find(c=>c.source===book && c.name===name)
    const attacks=parseCreature(entry).attacks
    const page=await browser.newPage({viewport:{width:1600,height:960}})
    page.setDefaultTimeout(7000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('dialog',d=>{errors.push(d.message());return d.accept()})
    await page.goto(server.resolvedUrls.local[0])
    const combatants=[name,'木靶','石靶','铜靶','铁靶'].map((label,i)=>({
      name:label,cid:'test'+i,kind:'monster',team:i?'B':'A',hp:100,maxHp:100,tempHp:0,
      bloodied:50,size:1,ac:30,fort:30,ref:30,will:30,init:5,initResult:20-i,speed:6,
      conditions:[],pos:{x:2+(i+1>>1),y:3+i%2},attacks:i?[]:attacks
    }))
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
      return state.combatants.map(({hp,conditions,ongoingDamage,condUntil,pos,actionBudget,powerUses})=>
        ({hp,conditions,ongoingDamage,condUntil,pos,standard:actionBudget?.standard??true,uses:powerUses??{}}))
    }
    try {
      await page.locator('input[accept=".json,application/json"]').first().setInputFiles({
        name:'多段.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
      await token(0).waitFor({timeout:30000})
      const before=await snapshot()
      let first
      for(const replay of [false,true]){
        await token(0).click()
        await page.locator('.estk-phead').filter({has:page.getByText(power,{exact:true})}).locator('.estk-attack').click()
        for(const id of targets)await token(id).click()
        const apply=page.locator('.es-settle-apply')
        await apply.waitFor()
        if(replay)await click('沿用撤回骰值')
        else {
          await click('调整')
          for(const [i,face] of faces.entries()){
            const field=page.locator('input[placeholder="1–20"]').nth(i)
            await field.fill(String(face))
            await field.press('Enter')
          }
        }
        const rolls=await page.locator('.es-settle-seg').allInnerTexts()
        await apply.click()
        await apply.waitFor({state:'hidden'})
        const after=await snapshot()
        assert.equal(after[0].standard,false)
        if(replay)assert.deepEqual({rolls,after},first)
        else {
          console.log(power,JSON.stringify({rolls,after:after.slice(0,3)}))
          first={rolls,after}
          for(const i of targets)assert.equal(after[i].ongoingDamage[0].value,5)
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
  await run('MM2','尼卡魔','邪锋',[1,2],[12,14])
} finally {
  await browser?.close()
  await server.close()
}
