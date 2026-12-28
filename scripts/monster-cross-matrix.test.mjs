import {expect,it} from 'vitest'
import {classify,report,sample,survey} from './monster-cross-matrix.mjs'

it('未支持的复合句照原文入格，同一项同格只计一次，到期不是新事件',()=>{
  const text='敌人攻击骰受到-2减值且迟缓直到其下回合结束。'
  const result=classify('触发特性','触发：该生物首次重伤。 效果：'+text+text)
  expect(result).toEqual({compound:true,cells:[
    'firstBloodied/敌人/改数值/到下回合结束','firstBloodied/敌人/加状态/到下回合结束']})
})

it('多时点与复合效果分别计数，触发条件本身不算效果',()=>{
  const result=classify('灵气','进入该灵气或在其中开始回合的生物受到5点火焰伤害。')
  expect(result).toEqual({compound:false,cells:[
    'turnStart/范围内群体/造成伤害/立即','enterRange/触发者或进入者/造成伤害/立即']})
  expect(classify('防护','触发：受到伤害。效果：自己恢复5点生命值。').cells).toEqual(['takeDamage/自己/治疗/立即'])
  expect(classify('反击','触发：命中时。效果：对敌人造成5点伤害且自己恢复5点生命值。').cells)
    .toEqual(['hit/自己/治疗/立即','hit/敌人/造成伤害/立即'])
})

it('仅用三册，基线按并集扣除。全部新增限最大格，其余均转人工。抽样不重复卡名',()=>{
  const data=survey()
  expect(data.entries.every(c=>['MM','MM2','MM3'].includes(c.source))).toBe(true)
  expect(data.rows.length).toBe(data.total-data.known)
  const [cell,count]=data.rank[0]
  // 不再钉死最大缺口是哪一格：解析能力提升会让排序变化。只校验排名与计数自洽。
  expect(data.rank.every(([,n],i)=>i===0||data.rank[i-1][1]>=n)).toBe(true)
  expect(count).toBe(Math.max(...data.rank.map(([,n])=>n)))
  expect(data.rows.filter(r=>r.cells.includes(cell))).toHaveLength(count)
  const list=sample(data.rows,cell)
  expect(new Set(list.map(r=>r.name)).size).toBe(30)
  expect(list.filter(r=>r.reach)).toHaveLength(15)
  expect(list.filter(r=>!r.reach)).toHaveLength(15)
  expect(report(data)).toContain('需 DM 裁决')
})
