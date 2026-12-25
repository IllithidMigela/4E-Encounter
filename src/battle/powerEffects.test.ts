import {describe, expect, it} from "vitest"
import {parsePowerEffectsText, previewEffects, readPowerEffects} from "./powerEffects"
import {tickNotes} from "./ManualAttack"
import {defModOf} from "../engine"
import type {AttackOption,Combatant} from "../types"

const person=(cid:string,x:number,team='A')=>({
  cid, team,kind:'pc',pos:{x,y:1},size:1,hp:23,maxHp:40,bloodied:20,
  tempHp:12,surgeValue:10,conditions:[],effects:[]
} as unknown as Combatant)
const actor=person('a',1), ally=person('b',2)
const preview=(text:string,target=actor)=>{
  const powerEffects=parsePowerEffectsText(text,target===actor?'self':'ally',a=>a==='体质'?4:undefined)
  return previewEffects({powerEffects,name:'验证'} as AttackOption,actor,target,[actor,ally],new Set())
}
describe('非攻击效果的独立语义与落账预览',()=>{
  it('取高、引用来源属性和回复力值、封顶，原数据不变',()=>{
    expect(preview('你获得5 + 你体质调整值的临时生命值。')?.next.tempHp).toBe(12)
    expect(preview('你获得等同于你重伤值的临时生命值。')?.next.tempHp).toBe(20)
    expect(preview('你获得等同于你回复力值 + 10的临时生命值')?.next.tempHp).toBe(20)
    expect(preview('你恢复等同于2倍你回复力值的生命值')?.next.hp).toBe(40)
    expect(actor.hp).toBe(23)
    expect(actor.tempHp).toBe(12)
  })
  it('同一执行函数用目标和操作数据区分盟友、敌人及距离',()=>{
    expect(preview('目标恢复5点生命值。',ally)?.next.hp).toBe(28)
    expect(preview('目标获得20点临时生命值。',ally)?.next.tempHp).toBe(20)
    for(const target of [person('c',2,'B'),person('d',4)])expect(preview('目标恢复5点生命值。',target)).toBeUndefined()
  })
  it('传送后防御加值同类取高，先过本次回合末，到来源下回合末才解除',()=>{
    const plan=preview('你传送最多5格，然后在所有防御上获得+5威能加值直到你下一回合结束')!
    expect(plan.distance).toBe(5)
    const current=tickNotes(plan.next,'a','end')
    expect(defModOf(current,'ac')).toBe(5)
    expect(defModOf({...current,effects:[...current.effects!,{kind:'buff',label:'旧',bonusType:'power',defMods:{ac:3}}]},'ac')).toBe(5)
    expect(defModOf(tickNotes(current,'b','end'),'will')).toBe(5)
    expect(defModOf(tickNotes(current,'a','end'),'ac')).toBe(0)
    expect(actor.effects).toEqual([])
  })
  it('限制或附句没读全时避免提前执行，缺少数值时同样保留人工处理',()=>{
    for(const clause of ['你获得5点临时生命值，且目标倒地。','你获得5点临时生命值。除非你重伤。','如果你重伤，你传送3格。','你花费一个回复力，然后你获得10点临时生命值。','你获得等于你敏捷调整值的临时生命值。','你可以传送5格。'])
      expect(preview(clause)).toBeUndefined()
    const html='<table class=details><tbody><tr><th>效果：</th><td>你传送1格。</td></tr></tbody></table>'
    const compile=(src:string)=>readPowerEffects(src,'自身','移动动作',()=>0)
    expect(compile(html)?.steps).toEqual([{op:'teleport',distance:1}])
    expect(compile(html+html)).toBeUndefined()
    expect(compile(html.replace('<tbody>','<tbody><tr><th>触发：</th><td>重伤</td></tr>'))).toBeUndefined()
  })
})
