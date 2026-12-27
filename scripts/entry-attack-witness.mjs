// node scripts/entry-attack-witness.mjs。浏览器只加载核源的单张 MM1 卡，靶子为无攻击的玩家棋子。
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {createRequire} from "node:module"
import {createServer} from "vite"
const {chromium}=createRequire(import.meta.url)("../.workbuddy/tools/ui-test/node_modules/playwright-core")
const originals=JSON.parse(readFileSync("public/data/creature.json","utf8")).filter(c=>
  c.source==="MM" && !c.ddiId && c.id==="幼年白龙 Young White Dragon")
assert.equal(originals.length,1)
const original=originals[0]
const server=await createServer({server:{host:"127.0.0.1",port:0,open:false}})
const browser=await chromium.launch({channel:"msedge"})
try {
  await server.listen()
  const {parseCreature}=await server.ssrLoadModule("/src/monsterParse.ts")
  for (const mode of ["原卡","每次","首次放弃","盟友"]) {
    const ally=mode==="盟友"
    const variant=mode==="每次" || ally
    const straight=mode==="原卡"
    const entry=variant?{...original,sourceText:original.sourceText.replace("首次进入","每次进入")
      .replace("使用爪击。如果该攻击命中，则目标倒地","使用翼击。如果该攻击命中，则目标迟缓")
      .replace("爪击✦随意","翼击✦每遭遇2次").replace("2d8 + 4伤害。","1d8 + 4伤害。")}:original
    const card=parseCreature(entry)
    assert.equal(card.rawText,entry.sourceText)
    const actor={...card,cid:"a",pos:{x:1,y:3},conditions:[],initResult:null,hp:95,team:"A"}
    const power=actor.attacks.find(p=>p.name==="本能狂暴")
    const move=power.movingAttack
    assert.equal(move.timing,variant?"eachEntry":"firstEntry")
    const ref=actor.attacks.find(p=>p.key===move.attacks[0].key)
    if(variant) {
      assert.equal(ref.name,"翼击")
      assert.equal(ref.damageExpr,"1d8+4")
      power.freq="遭遇"
    }
    if(ally) {
      // 纯数据重组，不声称解析器已能读取盟友或持续伤害条款。
      power.effectText="移动中每次进入盟友空间时，可对该盟友使用翼击。命中附加持续火焰伤害 3（豁免终止）。"
      ref.freq="每遭遇4次"
      move.attacks[0].target="ally"
      move.attacks[0].effectSpecs=[{kind:"ongoing",value:3,type:"fire",when:"hit",saveOn:"end",raw:"持续火焰伤害 3"}]
      move.throughEnemies=false
    }
    const dummy=(cid,x,team="B")=>({name:"木靶"+cid,cid,kind:"pc",hp:60,maxHp:60,tempHp:0,bloodied:30,size:1,
      ac:16,ref:20,fort:20,will:20,init:-50,initResult:null,speed:6,conditions:[],pos:{x,y:3},attacks:[],team})
    const units=[actor,dummy("b",3,ally?"A":"B"),dummy("c",straight?5:10)]
    if(ally) units.push({...dummy("d",3,"A"),pos:{x:3,y:4}})
    const obstacles=Array.from({length:12},(_,i)=>[i+",2",i+",5"]).flat()
    const data={version:1,combatants:units,map:{cols:12,rows:10},obstacles,turnOrder:[],round:1,turnIndex:0,phase:"setup"}
    const page=await browser.newPage({viewport:{width:1600,height:960}})
    page.setDefaultTimeout(8000)
    const errors=[]
    page.on("pageerror",e=>errors.push(e.message))
    page.on("dialog",async d=>{errors.push(d.message());await d.dismiss()})
    await page.route(/\/(creature|creature-class|monsters|powers|mm1)\.json/,route=>
      route.fulfill({json:route.request().url().endsWith("/creature.json")?[entry]:[]}))
    await page.addInitScript(()=>localStorage.setItem("es.settings",JSON.stringify({auto:{trigger:{oppDetect:false,oppResolve:false}}})))
    const token=page.locator(".es-token").filter({hasText:actor.name})
    const click=name=>page.getByRole("button",{name,exact:true}).click()
    const panel=page.getByRole("dialog",{name:"移动裁决 · 进入空间攻击"})
    const state=()=>page.evaluate(async()=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
      if(!await window.__FIGHTFLOW_HOT__.save()) throw Error("未完成移动")
      const {loadHotSession}=await import("/src/storage/hotSession.ts")
      const {snapshot,undo,log,pause}=await loadHotSession()
      if(pause) throw Error("仍有待决攻击")
      return {depth:undo.length,units:snapshot.combatants.map(c=>({cid:c.cid,pos:c.pos,hp:c.hp,
        conditions:c.conditions,ongoing:c.ongoingDamage??[],budget:c.actionBudget,uses:c.powerUses??{}})),
        logs:log.map(l=>l.text.split("。原文")[0]).filter(t=>t.includes("本能狂暴")||t.includes("放弃进入空间"))}
    })
    const segment=async x=>{
      const pick=page.locator('.es-tn [style*="crosshair"]')
      await pick.click({position:{x:x*20+10,y:70}})
      await click("移动到此")
    }
    const decide=async (id,damage,refresh)=>{
      await panel.waitFor()
      assert.equal(await panel.getByRole("radio").count(),1)
      assert.ok((await panel.innerText()).includes("木靶"+id))
      if(!damage) return click("放弃这次进入空间攻击")
      const inputs=panel.locator("input[inputmode=numeric]")
      await inputs.first().fill("15")
      await inputs.last().fill(String(damage))
      if(refresh) {
        await click("保存并暂停")
        await page.getByText(/已保存，可以关闭窗口/).waitFor()
        await page.reload()
        await panel.waitFor()
        assert.equal(await inputs.first().inputValue(),"15")
        assert.equal(await inputs.last().inputValue(),String(damage))
      }
      await click("结算进入空间攻击")
    }
    try {
      await page.goto(server.resolvedUrls.local[0])
      await page.locator('input[accept=".json,application/json"]').first().setInputFiles({name:"验证.enc.json",
        mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))})
      await token.waitFor({timeout:20000})
      await page.getByRole("button",{name:/投掷先攻/}).first().click()
      const before=await state()
      const play=async refresh=>{
        await token.click()
        await page.locator('.wst-power[data-ability="'+power.monsterSource.ordinal+'"]').click()
        await segment(straight?7:4)
        await decide("b",mode==="首次放弃"?0:10,refresh)
        if(ally) await decide("d",8,refresh)
        if(!straight) await segment(1)
        if(straight || variant) await decide(straight?"c":"b",9,refresh)
        if(ally) await decide("d",0,false)
        await page.getByRole("dialog",{name:/移动裁决|分段移动/}).waitFor({state:"hidden"})
        const after=await state()
        assert.equal(after.depth,before.depth+1)
        const [a,b,c,d]=after.units
        assert.deepEqual(a.pos,{x:straight?7:1,y:3})
        assert.deepEqual([b.hp,c.hp],straight?[50,51]:variant?[41,60]:[60,60])
        assert.deepEqual(b.conditions,straight?["prone"]:mode==="每次"?["slowed"]:[])
        if(ally) {
          assert.equal(d.hp,52)
          for(const t of [b,d]) assert.deepEqual(t.ongoing,[{value:3,saveOn:"end",type:"fire"}])
        }
        if(straight)assert.deepEqual(c.conditions,["prone"])
        if(variant)assert.deepEqual([a.uses[power.key],a.uses[ref.key]],[1,ally?3:2])
        await page.keyboard.press("Control+z")
        const back=await state()
        assert.deepEqual(back.units,before.units)
        assert.equal(back.depth,before.depth)
        assert.deepEqual(back.logs,before.logs)
        return after
      }
      const first=await play(true)
      assert.deepEqual(await play(false),first)
      assert.deepEqual(errors,[])
      console.log(mode,JSON.stringify(first),"撤回及同骰重放一致")
    } catch(e) {
      console.error(mode,errors,(await page.locator("body").innerText()).slice(-850))
      throw e
    } finally {await page.close()}
  }
} finally {await browser.close();await server.close()}
