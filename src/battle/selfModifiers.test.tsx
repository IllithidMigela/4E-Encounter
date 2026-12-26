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
import { previewEffects } from './powerEffects'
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

it('架势关键词即使没有出现在正文中也拦截，不能截取条件、选择、未知类型或不同期限的半句',()=>{
  const stance=powers.find(p=>p.id==='无畏势 Throw Caution to the Wind')!
  expect(stance.keywords).toContain('架势')
  expect(encounterPower(stance,profile,[]).powerEffects).toBeUndefined()
  const text='你在AC上获得+2加值'
  expect(compile(text,'例','武术，架势').powerEffects).toBeUndefined()
  for (const sentence of [
    text+'直到遭遇结束，或直到你失去意识','当你重伤时，'+text,'你可以花费一次回复力，且'+text,
    text+'直到你下回合开始。你在意志上获得+2加值直到你下回合结束。',
    text+'，且在速度上获得+1加值。','你在下一次攻击骰上获得+2威能加值。',
    '你在AC上获得+2盾牌加值。','你在伤害骰上获得+1d6加值。','你在强韧上受到+2减值。',
    '你在伤害骰上获得等同于你力量调整值的加值。','你和盟友在所有防御上获得+2加值。'
  ]) expect(compile(sentence).powerEffects,sentence).toBeUndefined()
})
