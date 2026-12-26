import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { Entry } from '../4ebuild/data/types'
import type { GlanceData } from '../4ebuild/overview/derive'
import type { Combatant, UndoUnit } from '../types'
import { loadAllEncounters, putEncounter } from '../storage/encounterDb'
import { restoreCombatants, snapshotBefore } from './combatantUndo'
import { PowerDeclarations, paidUses } from './declaration'
import { effectiveStatsOf, effectText, type Stat } from './effectiveStats'
import { tickNotes } from './ManualAttack'
import { encounterPower } from './pcPower'
import CombatantDetail from './CombatantDetail'
import { closeStance, currentStance, previewEffects, withoutEffectAt } from './powerEffects'
import { actionSlotOf, freshActionBudget, spendAction } from './resolve'
import { StatValue } from './StatValue'

const powers:Entry[]=JSON.parse(readFileSync(new URL('../../public/data/categories/power.json',import.meta.url),'utf8'))
const profile={mods:{str:1,con:2,int:3,cha:4,wis:5,dex:6},halfLevel:10,attacks:[],
  damages:[{ability:'str',dice:'1d8',total:1}],enhanceOf:()=>0} as unknown as GlanceData
const actor:Combatant={cid:'a',name:'甲',kind:'pc',size:1,pos:{x:1,y:1},conditions:[],attacks:[],
  hp:40,maxHp:40,bloodied:20,tempHp:0,surgeValue:10,init:2,initResult:2,ac:18,fort:16,ref:15,will:14,
  speed:6,actionBudget:freshActionBudget(),effects:[]}
const compile=(text:string,name='检定',keywords='')=>encounterPower({
  id:name,name,keywords,range:'自身',usageZh:'遭遇',actionType:'次要动作',
  details:'<table class=details><tbody><tr><th>效果：</th><td>'+text+'</td></tr></tbody></table>'
} as Entry,profile,[])
const add=(c:Combatant,text:string,name:string)=>previewEffects(compile(text,name),c,c,[c],new Set())!.next
const render=(stat:Stat)=>renderToStaticMarkup(<StatValue stat={stat}/>)

// 独立抽验。完整原卡另有要求、触发或攻击，不能据效果栏通过就放行整张卡。
function clause(id:string) {
  const card=powers.find(p=>p.id===id)!
  expect(encounterPower(card,profile,[]).powerEffects).toBeUndefined()
  return card.details!.match(/<th>效果：<\/th><td>([^<]+)<\/td>/)![1]
}

it('保留原卡限制，独立读取效果原文时分别按下回合起止和遭遇末处理',()=>{
  const start=add(actor,clause('捕网护盾 Net Shield'),'甲盾')
  const end=add(start,clause('真诚奉献 Pure Devotion'),'乙盾')
  const both=add(end,clause('无情回收 Brutal Payback'),'反击')
  const all=add(both,clause('钢铁雷音 Adamantine Echo'),'雷音')
  expect(all.effects?.map(effectText)).toContain('雷音 · AC+2 · 直到遭遇结束')
  expect(all.effects?.[3].manualTimer).toEqual({source:'a',owner:'a',at:'keep',skip:false})
  const stats=(c:Combatant)=>{
    const s=effectiveStatsOf(c)
    return [s.ac.delta,s.ref.delta,s.fort.delta,s.will.delta,s.attack.delta]
  }
  expect(stats(all)).toEqual([2,2,4,4,4])
  const now=tickNotes(all,'a','end')
  expect(stats(tickNotes(tickNotes(now,'b','start'),'b','end'))).toEqual([2,2,4,4,4])
  const next=tickNotes(now,'a','start')
  expect(stats(next)).toEqual([2,0,4,4,4])
  expect(stats(tickNotes(next,'a','end'))).toEqual([2,0,0,0,0])
  expect(actor.effects).toEqual([])
})

it('威能、物品各取高，无名加值及罚值按来源分别取最强，颜色跟随净值',()=>{
  const first=add(actor,'你在所有防御、攻击骰和伤害骰上获得+2威能加值。','甲')
  const second=add(first,'你在攻击骰与伤害骰上获得+3威能加值。','乙')
  const item=add(add(second,'你在攻击骰和伤害骰上获得+1物品加值。','丙'),'你在攻击骰上获得+2物品加值。','丁')
  const plus=add(add(item,'你在攻击骰上获得+1无名加值。','戊'),'你在攻击骰上获得+2加值。','戊')
  const minus=add(add(plus,'你在攻击骰和伤害骰上受到-3减值。','己'),'你在攻击骰和伤害骰上受到-5减值。','己')
  const c=add(minus,'你在AC上受到-2减值，同时在意志和伤害骰上受到-1减值。','庚')
  expect(c.effects?.map(e=>e.bonusType).slice(0,6)).toEqual(['power','power','item','item','untyped','untyped'])
  const stats=effectiveStatsOf(c,7)
  expect(render(stats.attack)).toContain('class="es-stat-up">9↑')
  expect(render(stats.damage)).toContain('class="es-stat-down">-2↓')
  expect(render(stats.ac)).toBe('18')
  expect(stats.will.delta).toBe(1)
  expect(stats.ac.parts.map(p=>p.value)).toEqual([2,-2])
  expect(c.effects?.map(effectText).at(-1)).toContain('手动移除')
  expect(tickNotes(tickNotes(c,'a','start'),'a','end').effects).toEqual(c.effects)
})

it('并列修正一次扣费、一步恢复，版本 1 存档库重载后仍只跳过当回合末',async()=>{
  const text='直到你下回合结束，你在所有防御上受到-2减值，同时在攻击骰和伤害骰上获得+2物品加值。'
  const power=compile(text)
  const undo:UndoUnit={id:1,round:1,label:power.name,before:{}}
  snapshotBefore(undo,[actor],'a')
  const plan=previewEffects(power,actor,actor,[actor],new Set())!
  const payment=new PowerDeclarations().declare({},power,actor.powerUses,1)
  if (payment.status!=='accepted') throw new Error(payment.status)
  const next={...plan.next,powerUses:paidUses(actor.powerUses,payment),
    actionBudget:spendAction(actor.actionBudget!,actionSlotOf(power.kind)!)!}
  expect(next.actionBudget.minor).toBe(false)
  expect(next.powerUses[power.key]).toBe(1)
  expect(next.effects).toHaveLength(2)
  expect(next.effects![0].raw).toContain(text)
  expect(restoreCombatants([next],new Map(Object.entries(undo.before)),new Map())).toEqual([actor])
  const saved=tickNotes(next,'a','end')
  expect(await putEncounter({id:'test',savedAt:'2026-12-26',name:'测试',snapshot:{
    version:1,map:{cols:5,rows:5},obstacles:[],difficult:[],fog:{},water:[],chasm:[],trap:[],
    parties:[],combatants:[saved],turnOrder:['a'],turnIndex:0,round:1
  }})).toBe(true)
  const loaded=(await loadAllEncounters()).find(e=>e.id==='test')!.snapshot.combatants[0]
  expect(loaded).toEqual(saved)
  expect(effectiveStatsOf(loaded)).toMatchObject({ac:{delta:-2},attack:{delta:2},damage:{delta:2}})
  expect(tickNotes(loaded,'a','end').effects).toEqual([])
})

const originalPower=(id:string)=>encounterPower(powers.find(p=>p.id===id)!,profile,[])
const undoFor=(before:Combatant)=>{
  const unit:UndoUnit={id:1,round:1,label:'架势',before:{}}
  snapshotBefore(unit,[before],before.cid)
  return (after:Combatant)=>restoreCombatants([after],new Map(Object.entries(unit.before)),new Map())[0]
}

it('从威能条目开启、换势和关闭，各用一次操作前快照恢复费用、条目及有效值',()=>{
  const shield=originalPower('护盾群集 Host of Shields')
  const risk=originalPower('无畏势 Throw Caution to the Wind')
  const base=add(actor,'你在伤害骰上获得+1加值。',shield.name)
  const enter=(c:Combatant,power:typeof shield)=>{
    const undo=undoFor(c)
    const plan=previewEffects(power,c,c,[c],new Set())!
    const payment=new PowerDeclarations().declare({},power,c.powerUses,1)
    if (payment.status!=='accepted') throw new Error(payment.status)
    const next={...plan.next,powerUses:paidUses(c.powerUses,payment),
      actionBudget:spendAction(c.actionBudget!,actionSlotOf(power.kind)!)!}
    expect(next.actionBudget.minor).toBe(false)
    expect(next.powerUses[power.key]).toBe(1)
    expect(undo(next)).toEqual(c)
    return next
  }
  const first=enter(base,shield)
  expect(effectiveStatsOf(first)).toMatchObject({ac:{delta:2},ref:{delta:2},will:{delta:0}})
  const later={...tickNotes(first,'a','end'),actionBudget:freshActionBudget()}
  const switched=enter(later,risk)
  expect(currentStance(later)?.source).toBe(shield.name)
  expect(switched.effects?.map(e=>e.source)).toEqual([shield.name,risk.name,risk.name])
  expect(effectiveStatsOf(switched)).toMatchObject({ac:{delta:-2},ref:{delta:-2},attack:{delta:2},damage:{delta:1}})
  const undo=undoFor(switched)
  const closed={...switched,effects:withoutEffectAt(switched,2)}
  expect(closed.effects).toEqual(base.effects)
  expect(currentStance(closed)).toBeUndefined()
  expect(effectiveStatsOf(closed)).toMatchObject({ac:{delta:0},attack:{delta:0},damage:{delta:1}})
  expect(undo(closed)).toEqual(switched)
  expect(closeStance(switched)).toEqual(closed)
  expect(withoutEffectAt(switched,0)).toHaveLength(2)
})

// 量化后留出的两张原卡，仅在执行代码固定后用于独立核对。
it('留出原卡切换同值异类加值，版本 1 重载保留来源，封存移除架势且旧档不补字段',async()=>{
  const first=originalPower('骇人之姿 Fearsome Presence')
  const second=originalPower('凝息防御 Centered Defense')
  const base=add(actor,'你在所有防御上获得+1威能加值。','防护')
  const entered=previewEffects(first,base,base,[base],new Set())!.next
  expect(effectiveStatsOf(entered).ac.delta).toBe(3)
  const undo=undoFor(entered)
  const next=previewEffects(second,entered,entered,[entered],new Set())!.next
  expect(effectiveStatsOf(next).ac.delta).toBe(2)
  expect(undo(next)).toEqual(entered)
  const legacy={...actor,cid:'b'}
  delete legacy.effects
  const save=async (combatants:Combatant[])=>{
    expect(await putEncounter({id:'stances',savedAt:'2026-12-26',name:'架势',snapshot:{
      version:1,map:{cols:5,rows:5},obstacles:[],difficult:[],fog:{},water:[],chasm:[],trap:[],
      parties:[],combatants,turnOrder:['a','b'],turnIndex:0,round:1
    }})).toBe(true)
    return (await loadAllEncounters()).find(e=>e.id==='stances')!.snapshot.combatants
  }
  const loaded=await save([next,legacy])
  expect(loaded).toEqual([next,legacy])
  expect(currentStance(loaded[0])?.source).toBe(second.name)
  expect(effectiveStatsOf(loaded[0]).will.delta).toBe(2)
  const noop=()=>{}
  const detail=renderToStaticMarkup(<CombatantDetail c={loaded[0]} onClose={noop} onApplyDamageTo={noop}
    onApplyHealTo={noop} onPatchCid={noop} onToggleCondition={noop}/>)
  expect(detail).toContain('当前架势 · '+second.name)
  expect(detail).toContain('关闭架势')
  expect(detail).toContain(second.name+' · AC+2')
  const ended=await save(loaded.map(closeStance))
  expect(ended).toEqual([base,legacy])
  expect(ended[1]).not.toHaveProperty('effects')
  expect(currentStance(ended[0])).toBeUndefined()
  expect(effectiveStatsOf(ended[0]).ac.delta).toBe(1)
})

it('架势只接自身固定值，临时生命开启时取高，关闭不重发，受限原卡整项交 DM',()=>{
  const fixed=compile('直到架势结束，你获得5点临时生命值。你在攻击骰和伤害骰上获得+2威能加值。','练习','架势')
  const temp=compile('你获得3点临时生命值。','练习二','架势')
  const gain=previewEffects(fixed,actor,actor,[actor],new Set())!.next
  expect(gain.tempHp).toBe(5)
  expect(effectiveStatsOf(gain).damage.delta).toBe(2)
  const changed=previewEffects(temp,gain,gain,[gain],new Set())!.next
  expect(changed.tempHp).toBe(5)
  expect(currentStance(changed)?.source).toBe(temp.name)
  expect(effectiveStatsOf(changed).damage.delta).toBe(0)
  expect(closeStance({...changed,tempHp:1}).tempHp).toBe(1)
  expect(undoFor(actor)(gain)).toEqual(actor)
  expect(previewEffects(fixed,actor,{...actor,cid:'b'},[actor],new Set())).toBeUndefined()
  expect(originalPower('咒火之光 Cursefire Light').powerEffects).toBeUndefined()
  expect(originalPower('惊人步幅 Incredible Stride').powerEffects).toBeUndefined()
  for(const text of ['你获得等同于你重伤值的临时生命值。','你获得1d6点临时生命值。','你恢复5点生命值。',
    '你传送2格。','你在AC上获得+2加值直到你下回合开始。','你在AC上获得+2加值。你获得全伤害抗力5。'])
    expect(compile(text,'练习','架势').powerEffects,text).toBeUndefined()
})

it('原卡声明、并列防御和前置期限，不放行其他架势',()=>{
  const cards=powers.filter(p=>p.keywords?.includes('架势')).map(p=>encounterPower(p,profile,[]))
    .filter(p=>p.powerEffects)
  expect(cards.map(c=>c.name).sort()).toEqual(['无畏势','护盾群集','防御训练','大地守卫','图腾乱刺','骇人之姿','凝息防御'].sort())
  for(const card of cards) {
    expect(card.kind).toBe('minor')
    const next=previewEffects(card,actor,actor,[actor],new Set())!.next
    expect(currentStance(next)?.source).toBe(card.name)
    expect(closeStance(next)).toEqual(actor)
    if(card.name==='防御训练')expect(effectiveStatsOf(next)).toMatchObject({
      ac:{delta:0},fort:{delta:2},ref:{delta:2},will:{delta:2}})
    if(card.name==='图腾乱刺')expect(effectiveStatsOf(next)).toMatchObject({attack:{delta:1},ac:{delta:-2}})
    if(card.name==='大地守卫')expect(effectiveStatsOf(next).ac.delta).toBe(1)
  }
})

// 可指定 resource-inventory.mjs 在本批开工时生成的快照，逐项对照玩家程序，不加载怪物库。
const baseline=process.env.STANCE_INVENTORY_BASE
if(baseline) it('同一玩家清单原有程序逐项无变化，新增均来自架势缺口',()=>{
  const {rows}=JSON.parse(readFileSync(baseline,'utf8')) as {rows:{id:string;program?:unknown;gaps:string[]}[]}
  const byId=new Map(rows.map(r=>[r.id,r]))
  const added:string[]=[]
  let kept=0
  for(const p of powers) {
    const old=byId.get(JSON.stringify(['玩家威能',p.source,p.id,'details']))!
    const program=encounterPower(p,{...profile,characterLevel:20},[]).powerEffects
    if(!old.program && program?.stance) {
      expect(old.gaps).toContain('玩家单一效果表未生成结构化附效')
      added.push(p.name)
    } else {
      expect(program,p.id).toEqual(old.program)
      if (old.program) kept++
    }
  }
  expect([powers.length,kept,added.length]).toEqual([8939,10,7])
})

it('不能截取条件、选择、未知类型或不同期限的半句',()=>{
  const stance=powers.find(p=>p.id==='无畏势 Throw Caution to the Wind')!
  expect(stance.keywords).toContain('架势')
  expect(encounterPower(stance,profile,[]).powerEffects?.stance).toBe(true)
  const text='你在AC上获得+2加值'
  expect(compile(text,'例','武术，架势').powerEffects?.stance).toBe(true)
  expect(compile(text,'例','非架势').powerEffects).toBeUndefined()
  expect(compile('直到架势结束，'+text+'直到遭遇结束','例','架势').powerEffects).toBeUndefined()
  for (const sentence of [
    text+'直到遭遇结束，或直到你失去意识','当你重伤时，'+text,'你可以花费一次回复力，且'+text,
    text+'直到你下回合开始。你在意志上获得+2加值直到你下回合结束。',
    text+'，且在速度上获得+1加值。','你在下一次攻击骰上获得+2威能加值。',
    '你在AC上获得+2盾牌加值。','你在伤害骰上获得+1d6加值。','你在强韧上受到+2减值。',
    '你在伤害骰上获得等同于你力量调整值的加值。','你和盟友在所有防御上获得+2加值。'
  ]) expect(compile(sentence).powerEffects,sentence).toBeUndefined()
})
