import type { ActiveEffect, AttackOption, Combatant, DefenseKey } from '../types'
import { grantTempHp } from '../core/rules/hp'
import { fmtMod, heal, isDead, losBlocked, sameTeam, tokenDistance } from '../engine'
import { DEFENSE_LABEL } from '../types'
import { withAuraEffects } from './auraStatus'

type Amount = { base: 'fixed' | 'modifier' | 'bloodied' | 'surgeValue'; factor:number; add:number; modifier?:number; text:string }
type StatKey = DefenseKey | 'attack' | 'damage' | 'speed'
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
  stance?:true
  steps: Step[]
}
const defenses:Record<string,DefenseKey> = {AC:'ac',强韧:'fort',反射:'ref',意志:'will'}
const small = (n:number) => Number.isSafeInteger(n) && n>0 && n<=9999
const statNames = {...DEFENSE_LABEL,attack:'攻击骰',damage:'伤害骰',speed:'速度'}
const bonusNames = {power:'威能',item:'物品',untyped:'无名'}
const encounterDuration='直到遭遇结束'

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
    // 自身表的简写也必须整句匹配，不能从公式或条件中提取数字。
    const speed=sentence.match(/^(?:你的?)?速度([+\-−])(\d+)$/)
    if (speed) sentence=speed[1]==='+'?'你在速度上获得+'+speed[2]+'加值':'你在速度上受到-'+speed[2]+'减值'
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
        else if (key==='速度') stats.push('speed')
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
  // 本批只接独立速度修正，其他并列修正仍沿用既有规则。
  if (steps.some(s=>s.stats.includes('speed')) && (steps.length!==1 || steps[0].stats.length!==1)) return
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
  if (recipient==='self' && /[加减]值|速度/.test(text) && !/传送|生命/.test(text)) return selfModifiers(text)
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

// 关键词确定互斥期限。只剥掉声明和共同期限，其他条件或操作整卡交 DM。
function readStance(text:string):PowerEffects|undefined {
  const body=text.normalize('NFKC').replace(/\s/g,'')
    .replace(/^你(?:进入|采取)[\p{Script=Han}]{0,12}架势。/u,'')
    .replace(/。$/,'')
  if (body.includes('速度') && body.includes('。')) return
  const steps:Step[]=[]
  for (const sentence of body.split('。')) {
    if ((sentence.match(/直到/g)?.length??0)>1) return
    const clause=sentence.replace(/^直到(?:此|该)?(?:架势|遭遇)结束,?/,'')
      .replace(/,?直到(?:此|该)?(?:架势|遭遇)结束$/,'')
    const temp=clause.match(/^你获得(\d+)点临时生命值?$/)
    if (temp && small(+temp[1])) {
      steps.push({op:'tempHp',value:{base:'fixed',add:+temp[1],factor:0,text:temp[1]}})
      continue
    }
    const mods=selfModifiers(clause)
    if (!mods || mods.steps.some(s=>s.op!=='modifier' || s.at!=='keep')) return
    steps.push(...mods.steps)
  }
  return {recipient:'self',stance:true,steps}
}

// 只对单表、完整目标和明确动作作自动映射。角色的攻击、主次段和强化档位仍由各自入口负责。
export function readPowerEffects(html:string,range:string,action:string,mod:(ability:string)=>number|undefined,stance=false) {
  if (!/^(标准|移动|次要)动作$/.test(action)) return
  const table = html.trim().match(/^<table(?: class=["']?details["']?)?>\s*(?:<tbody>)?\s*([\s\S]+?)\s*(?:<\/tbody>)?\s*<\/table>$/i)
  const rows = table?.[1].match(/^(?:<tr>\s*<th>目标[：:]<\/th>\s*<td>([^<]+)<\/td>\s*<\/tr>\s*)?<tr>\s*<th>效果[：:]<\/th>\s*<td>([^<]+)<\/td>\s*<\/tr>$/)
  if (!rows) return
  const target=rows[1]?.trim()
  const recipient = range==='自身' && (!target || target==='你')?'self':
    range==='近战1' && target==='一个盟友'?'ally':
    range==='近战1' && target==='一个生物'?'creature':undefined
  if (stance) return recipient==='self' && action==='次要动作' ? readStance(rows[2]) : undefined
  return recipient ? parsePowerEffectsText(rows[2],recipient,mod) : undefined
}

// 持有者的架势条目共同决定当前架势。不按来源名删除普通效果。
export function currentStance(c:Combatant) {
  return c.effects?.find(e=>e.kind==='stance')
}

export function closeStance(c:Combatant):Combatant {
  if (!c.effects?.some(e=>e.kind==='stance')) return c
  return {...c,effects:c.effects.filter(e=>e.kind!=='stance')}
}

// 仅封存调用。普通存档和单独关闭架势都要保留遭遇期加减值，手动项也可能使用 keep。
export function endEncounterEffects(c:Combatant):Combatant {
  const next=closeStance(c)
  if (!next.effects) return next
  const effects=next.effects.filter(e=>!e.response?.encounter && !e.form?.ends.includes('encounter') &&
    !(e.kind==='buff' && e.speedMod!=null && e.duration===encounterDuration))
  return effects.length===next.effects.length ? next : withAuraEffects(next,effects)
}

export function withoutEffectAt(c:Combatant,index:number) {
  const effects=c.effects??[]
  return effects[index]?.kind==='stance' ? closeStance(c).effects??[] : effects.filter((_,i)=>i!==index)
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
  const next={...(program.stance?closeStance(target):target),conditions:[...target.conditions]}
  const lines:string[]=[]
  if (program.stance) {
    if (program.recipient!=='self' || actor.conditions.includes('unconscious')) return
    const previous=currentStance(target)
    lines.push(previous?'关闭架势「'+previous.source+'」，进入「'+attack.name+'」':'进入架势「'+attack.name+'」')
  }
  let distance:number|undefined
  for (const step of program.steps) {
    if (step.op==='teleport') {
      distance=step.distance
      lines.push('传送至 '+distance+' 格内的合法空格')
    } else if (step.op==='defense' || step.op==='modifier') {
      const stats = step.op==='defense'?step.defenses:step.stats
      const bonusType = step.op==='defense'?'power':step.bonusType
      const duration = program.stance?'直到架势结束':
        {start:'施放者下回合开始',end:'施放者下回合结束',encounter:encounterDuration,keep:'手动移除'}[step.at]
      const at=step.at==='encounter'?'keep':step.at
      const label=stats.map(k=>statNames[k]).join('、')+' '+fmtMod(step.bonus)+' '+(bonusType?bonusNames[bonusType]+'加值':'减值')
      const effect:ActiveEffect={kind:program.stance?'stance':'buff',source:attack.name,raw:attack.effectText,
        label,duration,bonusType,manualTimer:{owner:actor.cid,source:actor.cid,at,skip:at==='end'}}
      for (const k of stats) {
        if (k==='attack') effect.atkMods=step.bonus
        else if (k==='damage') effect.dmgMods=step.bonus
        else if (k==='speed') effect.speedMod=step.bonus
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
        // HP-05：授予一次，关闭仅撤去来源条目，不回收或重新发放已结算的点数。
        if (program.stance) next.effects=[...next.effects??[],{kind:'stance',source:attack.name,
          raw:attack.effectText,label:'开启时获得 '+n+' 点临时生命（取高）'}]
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
