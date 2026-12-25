// node scripts/library-battle.mjs --pw=../.workbuddy/tools/ui-test/node_modules/playwright-core
import {verifySave} from './save-end.mjs'
import {createServer} from 'vite'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {mm1Source} from './mm1-source.mjs'
const {chromium}=createRequire(import.meta.url)(process.argv.find(x=>x.startsWith('--pw='))?.slice(5) || 'playwright')
const read=name=>JSON.parse(readFileSync('public/data/'+name+'.json','utf8'))
// 预期值只用于断言。进入页面的数据只有一条已核来源的完整原卡、对应分类和空白木靶。
const first=process.argv.includes('--mm1')
const triggered=process.argv.includes('--triggered')
assert.ok(!(first && triggered))
const cases=first ? [
  {source:'MM',id:'毒眼蜥怪 Venom-Eye Basilisk',stats:[87,24,23,20,22,6,6],bloodied:43,count:2,
    power:'啮咬',bonus:15,defense:'ac',dice:2,mod:8},
  {source:'MM',id:'兽人弓箭手 Orc Archer',stats:[42,16,16,18,14,6,6],bloodied:21,count:4,
    power:'手斧',bonus:9,defense:'ac',dice:1,mod:6}
] : triggered ? [
  {source:'MM3',id:'地妖地精石盾兵 Norker Stone Shield',stats:[124,28,25,23,23,12,6],count:4}
] : [
  {source:'MM3',id:'春仙女 Spring Nymph',stats:[63,19,16,17,18,6,6],count:5,power:'热情之吻',
    bonus:8,defense:'will',mod:3,type:'psychic',key:'dazed',label:'晕眩'},
  {source:'MM3',id:'食尸鬼猎肉者 Ghoul Flesh Seeker',stats:[45,18,14,16,15,10,8],count:4,power:'爪击',
    bonus:9,defense:'ac',mod:4,type:undefined,key:'immobilized',label:'定身',trait:'暗影潜伏',body:'该食尸鬼猎肉者在拥有掩蔽或隐蔽时便可进行隐秘检定来进入躲藏，而不需要超级掩蔽或全隐蔽。'},
  {source:'MM2',id:'恶鬼吞噬者 Oni Devourer',stats:[78,23,19,19,18,8,6],count:4,power:'爪击',
    bonus:14,defense:'ac',mod:3,type:undefined,key:'slowed',label:'迟缓'}
]
const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}})
const browser=await chromium.launch({channel:'msedge'})
try {
  await server.listen()
  const cards=first ? mm1Source(read('creature'),read('monsters')).cards
    : read('creature').filter(x=>['MM2','MM3'].includes(x.source) && cases.some(c=>c.source===x.source && c.id===x.id))
  for(const test of cases) await verify(cards.find(x=>x.source===test.source && x.id===test.id),test)
} finally {
  await browser.close()
  await server.close()
}

async function verify(monster,test){
  const {power,bonus,defense,mod,type,key,label}=test
  assert.ok(monster)
  const page=await browser.newPage({viewport:{width:1600,height:960}})
  page.setDefaultTimeout(4000)
  if(!triggered)page.on('dialog',d=>d.accept())
  page.on('pageerror',e=>console.error(e.message))
  const classes={[monster.name]:read('creature-class')[monster.name]}
  await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json/,route=>{
    const name=new URL(route.request().url()).pathname.split('/').pop()
    return route.fulfill({json:name==='creature.json'?[monster]:name==='creature-class.json'?classes:[]})
  })
  await page.goto(server.resolvedUrls.local[0])
  const target={name:'木靶',cid:'test1',kind:'pc',hp:100,maxHp:100,tempHp:0,bloodied:50,size:1,
    ac:20,ref:20,fort:20,will:20,init:-20,initResult:null,speed:6,conditions:[],pos:{x:3,y:3},attacks:[]}
  if(first)target.ac=bonus+10
  if(triggered){
    target.ac=25
    target.attacks.push({key:'test',name:'近战测试',kind:'standard',range:'近战1',target:'一个生物',
      attack:20,defense:'ac',damageExpr:'3',effectText:''})
  }
  const data={version:1,combatants:[target],map:{cols:12,rows:10},turnOrder:[],round:1,turnIndex:0,phase:'setup'}
  await page.locator('input[accept=".json,application/json"]').first().setInputFiles({name:'木靶.enc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  const token=name=>page.locator('.es-token').filter({hasText:name})
  await token(target.name).waitFor({timeout:15000})
  await page.locator('.es-setup-tab').filter({hasText:'怪物'}).first().click()
  await page.locator('.es-mon .es-search').fill(monster.name)
  const item=page.locator('.es-mon .es-library-item').filter({hasText:monster.name})
  assert.equal(await item.locator('.es-library-item-book').innerText(),test.source)
  await item.click()
  const x=first && monster.size==='大型'?1:2
  await page.locator('.es-cell').nth(3*12+x).click()
  await token(monster.name).waitFor()
  await page.getByRole('button',{name:/投掷先攻/}).first().click()
  await token(monster.name).click()
  const state=()=>page.evaluate(async()=>{
    await window.__FIGHTFLOW_HOT__.save()
    const {loadHotSession}=await import('/src/storage/hotSession.ts')
    return (await loadHotSession()).snapshot
  })
  const snapshot=await state()
  const a=snapshot.combatants.find(c=>c.cid!==target.cid)
  assert.deepEqual([a.id,a.source,a.pos,snapshot.turnOrder],[monster.id,test.source,{x,y:3},[a.cid,target.cid]])
  assert.deepEqual([a.hp,a.ac,a.fort,a.ref,a.will,a.init,a.speed],test.stats)
  assert.equal(a.attacks.length,test.count)
  if(triggered){
    const {verifyTriggered}=await import('./triggered-attack.mjs')
    await verifyTriggered(page,a,target,state,token)
    await page.close()
    return
  }
  if(test.trait)assert.equal(a.attacks.find(x=>x.name===test.trait)?.effectText,test.body)
  const attack=a.attacks.find(p=>p.name.startsWith(power))
  const dice=test.dice??1
  const hit=dice+'d6 + '+mod+(type?'心灵':'')+'伤害'+(first?'。':'，且目标'+label+'（豁免终止）。')
  if(first)assert.deepEqual([a.maxHp,a.bloodied,attack.kind,attack.target],[test.stats[0],test.bloodied,'standard','一个生物'])
  assert.ok(monster.sourceText.includes('命中：'+hit))
  assert.deepEqual([attack.attack,attack.defense,attack.damageExpr,attack.damageType,attack.hit,attack.range],
    [bonus,defense,dice+'d6+'+mod,type,hit,'近战 1'])
  const checkTarget=async(hp,conditions)=>{
    const b=(await state()).combatants.find(c=>c.cid===target.cid)
    assert.deepEqual([b.hp,b.conditions,b.condUntil?.[key]?.saveOn],[hp,conditions,conditions.length?'end':undefined])
  }
  const aim=async sample=>{
    await page.locator('.wst-power--live').filter({hasText:power}).click()
    // 只固定本次检定的随机输入。0.55 对应 d20=12、d6=4，0.15 对应 d20=4。
    await page.evaluate(n=>{window.rng=Math.random; Math.random=()=>n},sample)
    await token(target.name).click()
    const row=page.locator('.es-settle-row-line')
    await row.waitFor()
    await page.evaluate(()=>{Math.random=window.rng;delete window.rng})
    const face=sample===.55?12:4
    assert.equal(await row.locator('.es-settle-row-dice b').innerText(),String(face))
    assert.equal(await row.locator('.es-settle-row-total').innerText(),String(face+bonus))
    if(face===12)assert.equal(parseInt(await row.locator('.es-settle-row-dmg').innerText()),4*dice+mod)
  }
  const submit=()=>page.locator('.es-settle-apply').click()
  const undo=()=>page.keyboard.press('Control+z')
  await aim(.55)
  await submit()
  if(first){
    await checkTarget(100-4*dice-mod,[])
    await undo()
    await checkTarget(100,[])
    await token(monster.name).click()
    await aim(.15)
    await submit()
    await checkTarget(100,[])
    await undo()
    await checkTarget(100,[])
    console.log(monster.id,power,hit,'整卡、重伤值、命中、失手及撤回通过')
    await page.close()
    return
  }
  await page.getByText(/结算效果（1 个目标）/).click()
  await checkTarget(100-4-mod,[key])
  await undo()
  await checkTarget(100-4-mod,[])
  await undo()
  await checkTarget(100,[])
  await token(monster.name).click()
  await aim(.15)
  await submit()
  await checkTarget(100,[])
  await undo()
  await token(monster.name).click()
  await aim(.55)
  await verifySave(page,aim,'hit',key,label)
  await checkTarget(100-4-mod,[])
  console.log(monster.id,power,hit,'整卡放置、命中、撤回、失手、回合末豁免与重做通过')
  await page.close()
}
