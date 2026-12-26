import type { ActiveEffect, AttackOption, Combatant, DefenseKey } from '../types'
import { grantTempHp } from '../core/rules/hp'
import { fmtMod, heal, isDead, losBlocked, sameTeam, tokenDistance } from '../engine'
import { DEFENSE_LABEL } from '../types'

type Amount = { base: 'fixed' | 'modifier' | 'bloodied' | 'surgeValue'; factor:number; add:number; modifier?:number; text:string }
type StatKey = DefenseKey | 'attack' | 'damage'
type Modifier = {
  op:'modifier'; stats:StatKey[]; bonus:number; bonusType?:ActiveEffect['bonusType']
  at:'start'|'end'|'encounter'|'keep'
}
type Step =
  | Modifier
  | { op:'tempHp'|'heal'; value:Amount }
  | { op:'teleport'; distance:number }
  | { op:'defense'; defenses:DefenseKey[]; bonus:number; at:'start'|'end' }
export type PowerEffects = {
  recipient:'self'|'ally'|'creature'
  steps: Step[]
}
const defenses:Record<string,DefenseKey> = {AC:'ac',强韧:'fort',反射:'ref',意志:'will'}
const small = (n:number) => Number.isSafeInteger(n) && n>0 && n<=9999
const statNames = {...DEFENSE_LABEL,attack:'攻击骰',damage:'伤害骰'}
const bonusNames = {power:'威能',item:'物品',untyped:'无名'}

// 一句并列修正共用句首或句尾的期限。多句必须各自明确且期限相同，不跨句借用。
function selfModifiers(text:string):PowerEffects|undefined {
  const steps:Modifier[]=[]
  const until = /直到(?:(?:本次?|此)?遭遇结束|你的?下一?回合(?:开始|结束))/
  for (let sentence of text.normalize('NFKC').replace(/\s/g,'').replace(/。$/,'').split('。')) {
    const timer=sentence.match(until)
    if (timer) {
      if (timer.index===0) sentence=sentence.slice(timer[0].length).replace(/^,/,'')
      else if (sentence.endsWith(timer[0])) sentence=sentence.slice(0,-timer[0].length).replace(/,$/,'')
      else return
    }
    const at=!timer?'keep':timer[0].includes('遭遇')?'encounter':timer[0].endsWith('开始')?'start':'end'
    if (steps.length && steps[0].at!==at) return
    if (!sentence.startsWith('你')) return
    for (const part of sentence.split(/(?<=[加减]值)[,;]?(?:同时|并且|且|并|但|但是|然后)?(?=你?在)/)) {
      const m=part.match(/^你?在(.+?)上(获得|受到)([+\-−]?)(\d+)(威能|物品|无名|无类型)?(加值|减值)$/)
      if (!m) return
      const [,list,verb,sign,value,type,kind]=m
      const penalty=kind==='减值'
      if (!small(+value) || penalty !== (verb==='受到')) return
      if (penalty ? sign==='+' || type : /[-−]/.test(sign)) return
      const stats:StatKey[]=[]
      for (const key of list.split(/[、,和与及]/)) {
        if (key==='所有防御' || key==='全部防御') stats.push(...Object.values(defenses))
        else if (key==='攻击骰' || key==='伤害骰') stats.push(key==='攻击骰'?'attack':'damage')
        else {
          const name=key.replace(/防御$/,'')
          if (!Object.hasOwn(defenses,name)) return
          stats.push(defenses[name])
        }
      }
      if (new Set(stats).size!==stats.length) return
      const bonusType=penalty?undefined:type==='威能'?'power':type==='物品'?'item':'untyped'
      steps.push({op:'modifier',stats,bonus:penalty?-Number(value):Number(value),bonusType,at})
    }
  }
  return {recipient:'self',steps}
}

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
  if (recipient==='self' && /[加减]值/.test(text) && !/传送|生命/.test(text)) return selfModifiers(text)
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
    } else if (step.op==='defense' || step.op==='modifier') {
      const stats = step.op==='defense'?step.defenses:step.stats
      const bonusType = step.op==='defense'?'power':step.bonusType
      const duration = {start:'施放者下回合开始',end:'施放者下回合结束',encounter:'直到遭遇结束',keep:'手动移除'}[step.at]
      const at=step.at==='encounter'?'keep':step.at
      const label=stats.map(k=>statNames[k]).join('、')+' '+fmtMod(step.bonus)+' '+(bonusType?bonusNames[bonusType]+'加值':'减值')
      const effect:ActiveEffect={kind:'buff',source:attack.name,raw:attack.effectText,
        label,duration,bonusType,manualTimer:{owner:actor.cid,source:actor.cid,at,skip:at==='end'}}
      for (const k of stats) {
        if (k==='attack') effect.atkMods=step.bonus
        else if (k==='damage') effect.dmgMods=step.bonus
        else (effect.defMods??={})[k]=step.bonus
      }
      next.effects=[...next.effects??[],effect]
      lines.push(label+'，'+duration+(bonusType==='power'||bonusType==='item'?'（同类型取高）':''))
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
