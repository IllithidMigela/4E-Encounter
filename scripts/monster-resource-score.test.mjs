import {expect,it} from 'vitest'
import {scoreResource as score} from './monster-resource-score.mjs'
import {readFileSync} from 'node:fs'
import {parseCreature} from '../src/monsterParse.ts'

const manual = {kind:'manual', raw:'待裁决'}
it('只抵消对应次数，保留其他原文和同文多次效果',()=>{
  const s = score({coverage:'partial', attack:0, effectSpecs:[manual,manual],
    unparsed:['待裁决','待裁决','待裁决','其他']})
  expect(s).toMatchObject({duplicates:2, unmatched:['待裁决','其他'], parts:5, okParts:1})
})
it('人工附效不抹掉攻击或伤害，缺证标签不送分',()=>{
  for(const body of [{attack:0},{damageExpr:'1d6'}])
    expect(score({...body,coverage:'manual',effectSpecs:[manual]}).ratio).toBe(0.5)
  expect(score({coverage:'fully',effectText:'原文'})).toMatchObject({unverified:true,ratio:0})
  expect(score({coverage:'manual',effectSpecs:[manual]}).tier).toBe('人工')
  expect(score({coverage:'manual',attack:2,usageReview:true})).toMatchObject({parts:2,okParts:1})
})
it('十条各完成十分之一合计一条',()=>{
  const s=score({coverage:'partial',attack:5,effectSpecs:Array(9).fill(manual)})
  expect(s.ratio*10).toBe(1)
})
it('灵气标记、默认目标和人工提示都不计本体，任一分句未识别则整项不补分',()=>{
  const aura={kind:'aura',aura:true,coverage:'fully',range:'灵气1',target:'一个生物'}
  for(const effectText of [undefined,'进入该灵气。','在该灵气内的敌人虚弱并受到未知效果。']) {
    expect(score({...aura,effectText})).toMatchObject({ratio:0,unverified:true,
      auraEvidence:{mode:'manual',missing:['触发时点','目标关系','效果']}})
  }
  expect(score({aura:true})).toMatchObject({ratio:0,auraEvidence:{mode:'inactive'}})
  expect(score({...aura,effectText:'在该灵气内的生物虚弱。'})).toMatchObject({
    ratio:0,auraEvidence:{mode:'auto',missing:['目标关系']}})
  const power={...aura,effectText:'在该灵气内的敌人虚弱。'}
  expect(score({...power,coverage:'partial',unparsed:['待裁决']})).toMatchObject({okParts:1,parts:2})
  expect(score({...power,usageReview:true})).toMatchObject({ratio:0,review:'使用限制'})
})
it('MM1 幼年白龙的本能狂暴以 movingAttack 计本体，保留待裁决部分',()=>{
  const cards=JSON.parse(readFileSync(new URL('../public/data/creature.json',import.meta.url),'utf8'))
  const card=cards.find(c=>c.source==='MM' && c.name==='幼年白龙')
  const power=parseCreature(card).attacks.find(p=>p.name==='本能狂暴')
  expect(power.movingAttack).toMatchObject({timing:'firstEntry'})
  expect(score({...power,movingAttack:undefined}).bodyOk).toBe(false)
  expect(score(power)).toMatchObject({bodyOk:true,okParts:1,parts:2,tier:'部分'})
})
it('只核对三册资源，逐条验证计分、分档及真实卡案例',()=>{
  const read=name=>JSON.parse(readFileSync(new URL('../public/data/'+name+'.json',import.meta.url),'utf8'))
  const cards=read('creature').filter(c=>['MM','MM2','MM3'].includes(c.source))
  const powers=read('powers').monsters
  const results=new Map()
  for(const c of cards) for(const p of powers[c.id]?.attacks??[]){
    const s=score(p,c.name)
    if(s.parts<1 || s.okParts<0 || s.okParts>s.parts ||
       (s.ratio===1 && p.coverage!=='fully') ||
       s.tier!==(s.ratio===0?'人工':s.ratio===1?'完整':'部分')) throw Error(p.key)
    results.set(p.key,s)
  }
  expect(results.get('巴布魔 Babau#凶残绑架（瞬移）')).toMatchObject({duplicates:1,parts:3,okParts:2})
  expect(results.get('城卫 Town Guard#斡旋打击（武器）')).toMatchObject({review:'触发动作',ratio:0.5})
})
