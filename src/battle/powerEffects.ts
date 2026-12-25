import type { ActiveEffect, AttackOption, Combatant, DefenseKey } from '../types'
import { grantTempHp } from '../core/rules/hp'
import { heal, isDead, losBlocked, sameTeam, tokenDistance } from '../engine'

type Amount = { base: 'fixed' | 'modifier' | 'bloodied' | 'surgeValue'; factor:number; add:number; modifier?:number; text:string }
type Step =
  | { op:'tempHp'|'heal'; value:Amount }
  | { op:'teleport'; distance:number }
  | { op:'defense'; defenses:DefenseKey[]; bonus:number; at:'start'|'end' }
export type PowerEffects = {
  recipient:'self'|'ally'|'creature'
  steps: Step[]
}
const defenses:Record<string,DefenseKey> = {AC:'ac',强韧:'fort',反射:'ref',意志:'will'}
const small = (n:number) => Number.isSafeInteger(n) && n>0 && n<=9999

function amount(text:string,mod:(ability:string)=>number|undefined):Amount|undefined {
  const value = text.replace(/^等(?:同)?于/,'').replace(/的$/,'').replace(/点$/,'')
  if (/^\d+$/.test(value) && small(+value)) return {base:'fixed',add:+value,factor:0,text}
  const match = value.match(/^(?:(\d+)\+|(\d+)倍)?你(?:的)?(重伤值|回复力值|(?:力量|敏捷|体质|智力|感知|魅力)调整值)(?:\+(\d+))?$/)
  if (!match || (match[1] && match[4])) return
  const add = Number(match[1] ?? match[4] ?? 0), factor = Number(match[2] ?? 1)
  if (!small(factor) || (add!==0 && !small(add))) return
  const base = match[3]==='重伤值'?'bloodied':match[3]==='回复力值'?'surgeValue':'modifier'
  const modifier = base==='modifier' ? mod(match[3].slice(0,2)) : undefined
  if (base==='modifier' && !Number.isSafeInteger(modifier)) return
  return {base,modifier,add,factor,text}
}

// 逐项读取，遇到限制、否定、选择或费用等未建模语义时整段交由 DM。禁止截取能匹配的半句。
export function parsePowerEffectsText(text:string,recipient:PowerEffects['recipient'],
  mod:(ability:string)=>number|undefined):PowerEffects|undefined {
  const subject = recipient==='self'?'你':'目标'
  const clauses = text.replace(/\s/g,'').replace(/。$/,'').split(/。|，然后|，且/)
  const steps:Step[]=[]
  for (let clause of clauses) {
    const until = /直到你(?:的)?下(?:一)?回合(开始|结束)/
    const front = clause.match(/^直到你(?:的)?下(?:一)?回合(开始|结束)，/)
    if (front) clause=clause.slice(front[0].length)
    if (clause.startsWith(subject)) clause=clause.slice(subject.length)
    else if (!steps.length) return
    const tp=clause.match(/^传送(?:最多)?(\d+)格$/)
    if (tp && small(+tp[1]) && recipient==='self' && !steps.length && !front) {
      steps.push({op:'teleport',distance:+tp[1]})
      continue
    }
    const life=clause.match(/^(获得|恢复)(.+?)(临时生命值?|生命值)$/)
    if (life && !front) {
      const temp = life[3].startsWith('临时')
      if (temp!==(life[1]==='获得')) return
      const value=amount(life[2],mod)
      if (!value) return
      steps.push({op:temp?'tempHp':'heal',value})
      continue
    }
    const tail=clause.match(until)
    if (tail && (front || !clause.endsWith(tail[0]))) return
    const when=(front??tail)?.[1]
    if (tail) clause=clause.slice(0,-tail[0].length)
    const bonus=clause.match(/^在(所有防御|AC|强韧|反射|意志)上获得\+(\d+)威能加值$/)
    if (!bonus || !when || !small(+bonus[2])) return
    steps.push({op:'defense',defenses:bonus[1]==='所有防御'?Object.values(defenses):[defenses[bonus[1]]],
      bonus:+bonus[2],at:when==='开始'?'start':'end'})
  }
  return {recipient,steps}
}

// 只对单表、完整目标和明确动作作自动映射。角色的攻击、主次段和强化档位仍由各自入口负责。
export function readPowerEffects(html:string,range:string,action:string,mod:(ability:string)=>number|undefined) {
  if (!/^(标准|移动|次要)动作$/.test(action)) return
  const table = html.trim().match(/^<table(?: class=["']?details["']?)?>\s*(?:<tbody>)?\s*([\s\S]+?)\s*(?:<\/tbody>)?\s*<\/table>$/i)
  const rows = table?.[1].match(/^(?:<tr>\s*<th>目标[：:]<\/th>\s*<td>([^<]+)<\/td>\s*<\/tr>\s*)?<tr>\s*<th>效果[：:]<\/th>\s*<td>([^<]+)<\/td>\s*<\/tr>$/)
  if (!rows) return
  const target=rows[1]?.trim()
  const recipient = range==='自身' && (!target || target==='你')?'self':
    range==='近战1' && target==='一个盟友'?'ally':
    range==='近战1' && target==='一个生物'?'creature':undefined
  return recipient ? parsePowerEffectsText(rows[2],recipient,mod) : undefined
}

export function previewEffects(attack:AttackOption,actor:Combatant,target:Combatant,units:Combatant[],walls:ReadonlySet<string>) {
  const program=attack.powerEffects
  if (!program || !actor.pos || !target.pos || isDead(target) || actor.rosterHidden || target.rosterHidden) return
  if (program.recipient==='self') {
    if (actor.cid!==target.cid) return
  } else {
    if (program.recipient==='ally' && (target.cid===actor.cid ||
        !sameTeam(actor,target,new Map(units.map(c=>[c.cid,c]))))) return
    if (tokenDistance(actor.pos,actor.size,target.pos,target.size)>1 ||
        losBlocked(actor.pos,target.pos,walls,actor.size,target.size)) return
  }
  const next={...target,conditions:[...target.conditions]}
  const lines:string[]=[]
  let distance:number|undefined
  for (const step of program.steps) {
    if (step.op==='teleport') {
      distance=step.distance
      lines.push('传送至 '+distance+' 格内的合法空格')
    } else if (step.op==='defense') {
      const duration='施放者下回合'+(step.at==='end'?'结束':'开始')
      const names=Object.keys(defenses).filter(k=>step.defenses.includes(defenses[k]))
      const label=names.join('、')+' +'+step.bonus+' 威能加值'
      const effect:ActiveEffect={kind:'buff',source:attack.name,raw:attack.effectText,
        label,duration,bonusType:'power',defMods:Object.fromEntries(step.defenses.map(k=>[k,step.bonus])),
        manualTimer:{owner:actor.cid,source:actor.cid,at:step.at,skip:step.at==='end'}}
      next.effects=[...next.effects??[],effect]
      lines.push(label+'，至'+duration+'（同类型取高）')
    } else {
      const v=step.value
      const base=v.base==='fixed'?0:v.base==='modifier'?v.modifier:actor[v.base]
      if (base==null || (v.base==='surgeValue' && base<=0)) return
      const n=base*v.factor+v.add
      if (!small(n)) return
      if (step.op==='tempHp') {
        const before=next.tempHp
        next.tempHp=grantTempHp(before,n)
        lines.push('临时生命 '+before+' → '+next.tempHp+'（获得 '+n+'，取高）')
      } else {
        const before=next.hp
        heal(next,n)
        lines.push('生命 '+before+' → '+next.hp+'（治疗 '+n+'）')
      }
    }
  }
  return {next,lines,distance}
}
