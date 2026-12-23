// 一次模拟只改工作副本。这里没有 App、存储、真实骰源或可调用的提交入口。
import type { Combatant, DamageType } from "../../../types"
import { canAct } from "../../../battle/conditionRules"
import { applyEffectToCombatant, freshActionBudget, spendAction } from "../../../battle/resolve"
import { syncBloodied, syncDying } from "../../../engine"
import { rollExpr } from "../../../flow/runtime"
import { gridDistance, hasLineOfEffect, type Point } from "../../map"
import { resolveAttack } from "../../rules/attack"
import { previewLife, type Packet } from "../../preview/life"
import { Halt, movement, square, type Board } from "./movement"
import { validRule, type Rule, type Step } from "./schema"

type Binding = { owner:string; candidate:unknown; reviewed?:string }
type Fact = { at:"end"; owner:string } | { at:"hurt"; owner:string; source:string; type:DamageType; loss:number }
export interface Scene extends Board {
  version:number
  active:string
  history:Fact[]
  resources:Map<string,number>
  used:Set<string>
}
export type Input =
  | { kind:"start" | "end"; actor:string }
  | { kind:"use"; actor:string; target:string; rule:string }
  | { kind:"damage"; actor:string; target:string; amount:number; type:DamageType }
  | { kind:"attack"; actor:string; target:string; bonus:number }
interface Answers {
  path?:Point[]
  shift?:Point | false
  redirect?:boolean
  faces?:number[]
}
type Link = {owner:string; rule:Rule; key:string}
type Row = {op:string; owner:string; rule:string; value:unknown}
type Hook = {step:Extract<Step,{op:"onHit"}>; link:Link}
type Context = {target:Combatant; bonus:number; hooks:Hook[]; remaining:number; type?:DamageType; source?:string}

export function simulate(initial: Scene, bindings: Binding[], input: Input, answers: Answers={}) {
  const scene = structuredClone(initial)
  const trace:Row[] = []
  let budget=96, cursor=0, packet=0
  const chain=new Set<string>()
  const choices=new Set<string>()
  // 测试输入每种选择仅有一个答案。第二次询问必须暂停，不能沿用上次同意。
  function ask(kind:string) {
    if(choices.has(kind)) throw new Halt("需要新的独立选择")
    choices.add(kind)
  }
  function tick(){
    if (--budget<0) throw new Halt("超出本次行动预算")
  }
  function unit(cid:string) {
    const found=scene.units.filter(c=>c.cid===cid)
    if(found.length!==1) throw new Halt("实例缺失或重复")
    return found[0]
  }
  function roll(expr:string) {
    const faces:number[]=[]
    const sides=Number(expr.split("d")[1])
    const {value}=rollExpr(expr,()=>{
      tick()
      const n=answers.faces?.[cursor++]
      if (!n || !Number.isInteger(n) || n<1 || n>sides) throw new Halt("需要有效的隔离骰面")
      faces.push(n)
      return (n-0.5)/sides
    })
    return {value,evidence:{kind:"rolled" as const,rollId:"sample-"+cursor,faces}}
  }
  const links:Link[]=[]
  function record(link:Link,op:string,value:unknown) {
    trace.push({owner:link.owner,rule:link.key,op,value})
  }
  function near(a:Combatant,b:Combatant,r:number) {
    return gridDistance(square(a),square(b))<=r && hasLineOfEffect(scene.map,square(a),square(b))
  }
  function eligible(link:Link, owner:Combatant, target:Combatant) {
    if (owner.hp<=0 || (link.rule.oncePerTurn && scene.used.has(link.key))) return false
    for(const g of link.rule.guards) {
      switch(g.test) {
        case "myMark":
          if (!target.conditions.includes("marked")) return false
          if (!target.condUntil?.marked?.markerId) throw new Halt("缺少标记者身份")
          if (target.condUntil.marked.markerId!==owner.cid) return false
          break
        case "bloodied":
          if (!Number.isFinite(owner.bloodied)) throw new Halt("缺少重伤线")
          if (owner.hp>owner.bloodied) return false
          break
        case "allyWithin":
          if (owner.cid===target.cid || owner.cid===scene.active || owner.team!==target.team ||
              !near(owner,target,g.range) || !canAct(owner).ok) return false
          if (owner.actionBudget?.immediate===undefined) throw new Halt("即时额度不明")
          if (!owner.actionBudget.immediate) return false
          break
        case "noLossSinceEnd": {
          let i=scene.history.length-1
          while(i>=0 && !(scene.history[i].at==="end" && scene.history[i].owner===owner.cid)) i--
          if (i<0) throw new Halt("缺少上次回合结束边界")
          for (const fact of scene.history.slice(i+1)) {
            if (fact.at!=="hurt" || fact.owner!==owner.cid) continue
            if (!fact.type) throw new Halt("历史伤害类型未知")
            if (fact.type===g.type && fact.loss>0) return false
          }
        }
      }
    }
    return true
  }

  const context=(target:Combatant,remaining=0):Context=>({target,remaining,bonus:0,hooks:[]})
  function dispatch(at:Rule["at"], actor:string, ctx:Context, selected?:string) {
    tick()
    const eligibleLinks=links.filter(l=>l.rule.at===at && (at==="incoming" || l.owner===actor) &&
      (selected===undefined || l.rule.id===selected) && eligible(l,unit(l.owner),ctx.target))
    if(eligibleLinks.length>1) throw new Halt("同一时机存在多个候选，需要裁决顺序")
    if(selected!==undefined && !eligibleLinks.length) throw new Halt("未绑定或发动条件不满足")
    for(const link of eligibleLinks) {
      // 只在当前嵌套链防重入，不吞掉后续独立的受伤事件。
      if(chain.has(link.key)) throw new Halt("触发链重入，需裁决")
      chain.add(link.key)
      run(link,ctx)
      chain.delete(link.key)
    }
  }

  // raw 可以来自已给定的外部伤害或规则步骤。转移产生的子包不再开放同一替代窗口。
  function damage(source:string,target:Combatant,raw:number,type:DamageType,
                  evidence:Packet["evidence"],link?:Link,transferred=false) {
    tick()
    if(!Number.isSafeInteger(raw) || raw<0) throw new Halt("原始伤害无效")
    if(unit(source).conditions.includes("weakened")) throw new Halt("需区分攻击伤害与特性伤害")
    const ctx=context(target,raw)
    if(raw && !transferred) dispatch("incoming",source,Object.assign(ctx,{type,source}))
    const rule=link ? {id:link.rule.id,revision:String(link.rule.revision),binding:link.key} :
      {id:"external",revision:"1",binding:source}
    const id=scene.version+"/packet-"+(++packet)
    const preview=previewLife({units:scene.units,version:scene.version,branch:"probe",encounter:"fixture",rule,unresolved:[]},
      {id,actor:source,target:target.cid,rule,kind:"attack",independentEffects:[],
        packets:[{id,amount:ctx.remaining,types:[type],outcome:"hit",evidence}]})
    if(preview.status!=="ready") throw new Halt(preview.reason)
    const {changes,hpLoss}=preview.result
    for(const c of changes) target[c.field]=c.after
    syncBloodied(target)
    syncDying(target)
    trace.push({op:"damage",owner:source,rule:rule.binding,value:{id,target:target.cid,type,raw,transferred,
      evidence,...preview.result}})
    if(hpLoss>0) {
      scene.history.push({at:"hurt",owner:target.cid,source,type,loss:hpLoss})
      dispatch("hurt",target.cid,context(target))
    }
  }
  function rolledDamage(link:Link,target:Combatant,step:{dice:string;type:DamageType}){
    const {value,evidence}=roll(step.dice)
    damage(link.owner,target,value,step.type,evidence,link)
  }

  function run(link:Link,ctx:Context) {
    const owner=unit(link.owner), target=ctx.target
    const refs=new Map<string,{stop:string}|{value:number}>()
    const resource=(key:string)=>JSON.stringify([link.owner,key])
    if (link.rule.oncePerTurn) scene.used.add(link.key)
    for (const s of link.rule.steps) {
      tick()
      if(s.when) {
        const r=refs.get(s.when.from)
        if(!r) throw new Halt("引用结果不存在")
        const actual="stop" in r?r.stop:r.value
        if((actual===s.when.equals)===!!s.when.not) {
          record(link,"skip",{op:s.op,when:s.when,actual})
          continue
        }
      }
      switch(s.op) {
        case "manual": throw new Halt(s.reason)
        case "pull": {
          ask("path")
          const move=movement(scene,target,owner).pull(s.distance,answers.path)
          target.pos=move.position
          refs.set(s.as,move)
          record(link,s.op,move)
          break
        }
        case "shift": {
          const choices=movement(scene,owner,target).shifts()
          if(choices.length) ask("shift")
          const pick=answers.shift
          if(!choices.length || pick===false) {
            record(link,s.op,choices.length?"declined":"no-options")
            break
          }
          if (!pick) throw new Halt("等待快步选择或放弃")
          const dest=choices.find(p=>p.x===pick.x && p.y===pick.y)
          if(!dest) throw new Halt("非法快步落点")
          owner.pos=dest
          record(link,s.op,dest)
          break
        }
        case "state": {
          if(target.hp<=0 || target.conditions.includes(s.state)) throw new Halt("需裁决死亡或同名状态的叠加")
          const next=applyEffectToCombatant(target,{cid:target.cid,conditions:[s.state],
            condUntil:{[s.state]:{source:owner.cid,at:"end",manualRemoval:true}}})
          Object.assign(target,next)
          record(link,s.op,{target:target.cid,state:s.state,until:s.until})
          break
        }
        case "charge": {
          const key=resource(s.key), before=scene.resources.get(key)??0
          if(!Number.isSafeInteger(before) || before<0 || before>s.cap) throw new Halt("资源超出范围")
          const value=Math.min(s.cap,before+1)
          scene.resources.set(key,value)
          refs.set(s.as,{value})
          record(link,s.op,{key,before,value})
          break
        }
        case "reset":
          scene.resources.set(resource(s.key),0)
          record(link,s.op,s.key)
          break
        case "damage": {
          const targets=s.to==="target"?[target]:scene.units.filter(t=>
            t.hp>0 && t.team!==owner.team && near(owner,t,s.radius!))
          for(const t of targets) rolledDamage(link,t,s)
          break
        }
        case "heal": {
          const before=owner.hp
          Object.assign(owner,applyEffectToCombatant(owner,{cid:owner.cid,conditions:[],heal:s.amount}))
          record(link,s.op,{before,after:owner.hp})
          break
        }
        case "bonus":
          ctx.bonus+=s.amount
          record(link,s.op,s.amount)
          break
        case "onHit": ctx.hooks.push({step:s,link}); break
        case "redirect": {
          ask("redirect")
          if(typeof answers.redirect!=="boolean") throw new Halt("等待即时中断选择")
          if(answers.redirect===false) {
            scene.used.delete(link.key)
            record(link,s.op,"declined")
            break
          }
          const amount=Math.floor(ctx.remaining/s.divisor)
          const paid=owner.actionBudget && spendAction(owner.actionBudget,s.cost)
          if(!paid || !amount) throw new Halt("转移数额或即时动作需复核")
          owner.actionBudget=paid
          ctx.remaining-=amount
          record(link,s.op,{amount,remaining:ctx.remaining,from:target.cid,to:owner.cid})
          if(!ctx.source || !ctx.type) throw new Halt("缺少待转移伤害来源")
          damage(ctx.source,owner,amount,ctx.type,{kind:"fixed"},link,true)
          break
        }
      }
    }
  }

  try {
    if(scene.units.length>64 || bindings.length>32) throw new Halt("超过样例容量")
    if(scene.map.chasm.size || scene.map.transparent.size || scene.map.traps.size)
      throw new Halt("地图包含未支持的特殊地形")
    for(const c of scene.units) {
      unit(c.cid)
      square(c)
      if(!c.team) throw new Halt("阵营资料不足")
    }
    for(const b of bindings) {
      unit(b.owner)
      if(!validRule(b.candidate)) throw new Halt("规则格式、时机或结果引用无效")
      if(JSON.stringify(b.candidate)!==b.reviewed) throw new Halt("原文和指令尚未核准")
      const rule=b.candidate
      const key=JSON.stringify([b.owner,rule.id,rule.revision])
      if(links.some(l=>l.owner===b.owner && l.rule.id===rule.id)) throw new Halt("重复绑定")
      links.push({owner:b.owner,rule,key})
    }
    const actor=unit(input.actor)
    switch(input.kind) {
      case "use": dispatch("use",actor.cid,context(unit(input.target)),input.rule); break
      case "damage": damage(actor.cid,unit(input.target),input.amount,input.type,{kind:"fixed"}); break
      case "end":
        if(scene.active!==actor.cid) throw new Halt("回合结束者不匹配")
        scene.history.push({at:"end",owner:actor.cid})
        scene.active=""
        break
      case "start":
        if(scene.active) throw new Halt("上一回合未结束")
        scene.active=actor.cid
        scene.used.clear()
        actor.actionBudget=freshActionBudget()
        dispatch("start",actor.cid,context(actor))
        break
      case "attack": {
        const target=unit(input.target), ctx=context(target)
        dispatch("attack",actor.cid,ctx)
        if(!Number.isSafeInteger(input.bonus) || !Number.isSafeInteger(target.ac)) throw new Halt("缺少攻击依据")
        const d20=roll("1d20").value
        const attackBonus=input.bonus+ctx.bonus
        const outcome=resolveAttack({d20,attackBonus,defense:target.ac})
        trace.push({op:"attack",owner:actor.cid,rule:"external",value:{d20,attackBonus,outcome}})
        if(outcome==="crit") throw new Halt("重击追加骰需裁决")
        if(outcome==="hit") for(const h of ctx.hooks) rolledDamage(h.link,target,h.step)
        break
      }
      default: throw new Halt("未知操作")
    }
    scene.version++
    return structuredClone({status:"ready" as const,scene,trace,consumed:cursor})
  } catch(e) {
    if(!(e instanceof Halt)) throw e
    // 不暴露半成品场景或下游可用结果。补齐输入后从原快照重演。
    return {status:"dm" as const,reason:e.message}
  }
}
