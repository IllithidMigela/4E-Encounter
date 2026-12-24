// node scripts/miss-half.mjs --pw=../.workbuddy/tools/ui-test/node_modules/playwright-core
// 追加 --source-end 核对来源期限，或 --save-end 核对回合末豁免、重叠与撤回。
import {createServer} from 'vite'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.argv.find(x=>x.startsWith('--pw='))?.slice(5) || 'playwright')
const read=name=>JSON.parse(readFileSync('public/data/'+name+'.json','utf8'))
const checkSave=process.argv.includes('--save-end')
const monster=read('creature').find(x=>x.source==='MM3' && x.id===(checkSave?'春仙女 Spring Nymph':'暗影扼杀者 Shadow Strangler'))
const powers=read('categories/power')
const ray=powers.find(x=>x.source==='PH' && x.id==='衰弱射线 Ray of Enfeeblement')
const checkEnd=process.argv.includes('--source-end')
assert.ok(monster && ray)
const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}})
const browser=await chromium.launch({channel:'msedge'})
try {
  await server.listen()
  const cases=checkSave ? [['monster','hit'],['monster','miss'],['monster','overlap'],['pc','hit'],['pc','miss']]
    : checkEnd ? [['pc','hit'],['monster','hit'],['pc','reserve'],['pc','overlap']] : [['pc','miss'],['pc','hit'],['monster','miss'],['monster','hit'],['monster','minion']]
  for(const [side,mode] of cases){
    const reserve=mode==='reserve', overlap=mode==='overlap'
    const playerCard=id=>powers.find(x=>x.source==='PH' && x.id===id)
    const volley=playerCard('飞弹齐射 Force Volley')
    const power=reserve?volley:checkSave?playerCard('晕眩打击 Dizzying Blow'):ray
    const page=await browser.newPage({viewport:{width:1600,height:960}})
    page.setDefaultTimeout(5000)
    page.on('dialog',d=>d.accept())
    page.on('pageerror',e=>console.error(e.message))
    await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json/,route=>{
      const name=new URL(route.request().url()).pathname.split('/').pop()
      return route.fulfill({json:name==='creature.json'?[monster]:name==='creature-class.json'?{}:[]})
    })
    await page.goto(server.resolvedUrls.local[0])
    const mapAttack=(side,power)=>page.evaluate(async ({side,power,monster,checkSave})=>{
      const {parseCreature}=await import('/src/monsterParse.ts')
      const {encounterPower}=await import('/src/battle/pcPower.ts')
      return side==='pc'?encounterPower(power,{halfLevel:3,mods:{int:5,str:4},attacks:[],damages:checkSave?[{ability:'str',dice:'1d8',total:4}]:[],enhanceOf:()=>0},[])
        :parseCreature(monster).attacks.find(a=>a.name.startsWith(checkSave?'热情之吻':'黑暗吞没'))
    },{side,power,monster,checkSave})
    const attack=await mapAttack(side,power)
    if(!checkSave && !reserve)assert.equal(attack.halfDamageOnMiss,true)
    // 真实威能配合匿名测试棋子，用极端防御固定结果，排除自然 1 和 20。
    const combatants=['施法者','木靶'].map((name,i)=>({
      name,cid:'test'+i,kind:i?'monster':side,team:i?'B':'A',hp:40,maxHp:40,tempHp:0,
      bloodied:20,size:1,ac:99,fort:99,ref:99,will:99,init:5,initResult:20-i,speed:6,
      conditions:[],pos:{x:2+i*4,y:3},attacks:i?[]:[attack]
    }))
    const hit=checkEnd || overlap || mode==='hit', minion=mode==='minion'
    const target=combatants[1]
    if(checkSave)target.pos.x=3
    if(checkSave || checkEnd)Object.assign(target,{hp:80,maxHp:80,bloodied:40})
    if(hit)target[attack.defense]=1
    if(minion)Object.assign(target,{tier:'杂兵',hp:1,maxHp:1,bloodied:1})
    else target.resistances={necrotic:3}
    if(overlap)combatants.push({...combatants[0],cid:'test2',name:'法师乙',pos:{x:3,y:6},initResult:18})
    if(checkSave && overlap){
      const fixed=await mapAttack('pc',volley)
      Object.assign(combatants[2],{kind:'pc',attacks:[fixed]})
      target[fixed.defense]=1
    }
    const data={version:1,combatants,map:{cols:12,rows:10},turnOrder:combatants.map(c=>c.cid),round:1,turnIndex:0,phase:'action'}
    await page.locator('input[accept=".json,application/json"]').first().setInputFiles({name:'半伤.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
    const token=i=>page.locator('.es-token').filter({hasText:combatants[i].name})
    const apply=page.locator('.es-settle-apply')
    await token(0).waitFor({timeout:20000})
    const aim=async actor=>{
      for(let i=0;i<8;i++){
        await token(actor).click()
        await page.locator('.estk-attack').first().click()
        await token(1).click()
        await apply.waitFor()
        const face=Number(await page.locator('.es-settle-row-dice b').innerText())
        if(face>1 && face<20)break
        await page.keyboard.press('Escape')
      }
    }
    await aim(0)
    if(checkSave){
      const {verifySave}=await import('./save-end.mjs')
      await verifySave(page,aim,mode,side==='pc'?'immobilized':'dazed')
      console.log(attack.name,attack.hit,mode,'通过')
      await page.close()
      continue
    }
    if(checkEnd){
      const {verifySourceEnd}=await import('./source-end.mjs')
      await verifySourceEnd(page,aim,reserve?'dazed':side==='pc'?'weakened':'blinded',overlap)
      console.log(attack.name,attack.hit,mode,'到期、撤回和再次推进通过')
      await page.close()
      continue
    }
    const cell=await page.locator('.es-settle-row-dmg').innerText()
    const raw=parseInt(cell)
    const loss=minion?0:Math.floor((raw-3)/(hit?1:2))
    console.log(side,mode,cell)
    assert.equal(Number(cell.match(/实扣 (\d+)/)?.[1]),loss)
    const hp=n=>page.getByText(n+'/'+target.maxHp,{exact:true}).first().waitFor()
    await apply.click()
    const effect=page.getByText(/结算效果（1 个目标）/)
    if(hit)await effect.click()
    await hp(target.hp-loss)
    assert.equal(await effect.count(),0)
    const state=async()=>page.evaluate(async()=>{
      await window.__FIGHTFLOW_HOT__.save()
      const {loadHotSession}=await import('/src/storage/hotSession.ts')
      const {snapshot:{combatants:[a,b]}}=await loadHotSession()
      return [b.hp,b.conditions,a.powerUses?.[a.attacks[0].key]??0]
    })
    const after=await state()
    assert.deepEqual(after,[target.hp-loss,hit?[side==='pc'?'weakened':'blinded']:[],1])
    if(hit)await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    await hp(target.hp)
    assert.deepEqual(await state(),[target.hp,[],0])
    console.log(attack.name,'HP、状态、次数及撤回通过')
    await page.close()
  }
} finally {
  await browser.close()
  await server.close()
}
