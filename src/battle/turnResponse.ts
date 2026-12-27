import { isBloodied } from "../core/rules/hp";
import { fmtMod, isDead, sameTeam, tokenDistance } from "../engine";
import { CONDITION_LABEL, DEFENSE_LABEL, isObjectCid, type ActiveEffect, type AttackOption, type Combatant,
  type ConditionKey, type EffectApplyTarget, type LogEntry, type TurnResponse, type TurnEffect } from "../types";
import { matchesCreature } from "./auraSpec";
import { claimResponse } from "./damageResponse";
import { effectText } from "./effectiveStats";
import type { PhaseItem } from "./phaseOrder";
import type { BattleEvent } from "./events";
import { applyEffectToCombatant, removeConditions } from "./resolve";

export type ResponseEvent = Extract<BattleEvent,{type:TurnResponse["event"]}> & {round:number};
const timings = {turnStart:"回合开始",turnEnd:"回合结束",targetStart:"目标回合开始",targetEnd:"目标回合结束",
  enterAura:"进入灵气",takeDamage:"实际受伤",hit:"攻击命中",hpZero:"生命归零"};
const only = (o:object, keys:string[]) => !!o && typeof o==="object" && !Array.isArray(o) &&
  Object.keys(o).every(k=>keys.includes(k));
const simpleStatus = (k:ConditionKey) => typeof k==="string" && Object.hasOwn(CONDITION_LABEL,k) &&
  !["bloodied","dying","marked","grabbed","unconscious","helpless"].includes(k);
const stats = {...DEFENSE_LABEL, attack:"攻击骰", damage:"伤害骰", speed:"速度"};

function validEffect(e:TurnEffect) {
  if (!e) return false;
  switch (e.op) {
    case "removeCondition":
      return only(e,["op","conditions"]) && Array.isArray(e.conditions) && e.conditions.length>0 &&
        Array.from(e.conditions).every(simpleStatus) && new Set(e.conditions).size===e.conditions.length;
    case "heal":
      return only(e,["op","amount"]) && Number.isSafeInteger(e.amount) && e.amount>0;
    case "condition":
      return only(e,["op","condition"]) && simpleStatus(e.condition);
    case "modifier":
      return only(e,["op","stat","value"]) && typeof e.stat==="string" && Object.hasOwn(stats,e.stat) &&
        Number.isSafeInteger(e.value) && e.value!==0;
    default: return false;
  }
}

/** 存档和新卡共用白名单。旧五字段的非自身回合指的是作用目标的回合。 */
export function readRule(r:AttackOption["turnResponse"]):TurnResponse|undefined {
  if (!r || !only(r,["event","target","when","effect","effects","duration"]) ||
      typeof r.event!=="string" || !Object.hasOwn(timings,r.event) ||
      !["holder","ally","enemy"].includes(r.target) || ("effect" in r)===("effects" in r)) return;
  if (!("duration" in r)) {
    if (r.event!=="turnEnd" || r.target!=="holder" || !only(r.when,["actor"]) || r.when.actor!=="holder" ||
        r.effect?.op!=="removeCondition" || !validEffect(r.effect) ||
        !r.effect.conditions.every(k=>["dazed","stunned","dominated"].includes(k))) return;
    return {event:r.event,target:r.target,when:{},effects:[r.effect],duration:"keep"};
  }
  const {target,when={},duration} = r;
  if (!only(when,["bloodied","creature","range"]) ||
      ("bloodied" in when && typeof when.bloodied!=="boolean") ||
      ("creature" in when && (!when.creature || !["活体","不死","构装","植物"].includes(when.creature))) ||
      ("range" in when && (when.range==null || !Number.isSafeInteger(when.range) || when.range<0)) ||
      !["turnEnd","targetTurnEnd","encounter","keep"].includes(duration)) return;
  const effects = "effect" in r ? [r.effect] : r.effects;
  if (!Array.isArray(effects) || effects.length<1 || effects.length>3 || !Array.from(effects).every(validEffect) ||
      (duration!=="keep" && effects.every(e=>e.op==="removeCondition" || e.op==="heal"))) return;
  let event = r.event;
  if ("effect" in r && target!=="holder") {
    if (event==="turnEnd") event="targetEnd";
    if (event==="turnStart") event="targetStart";
  }
  return {event,target,when,effects,duration};
}

function eligible(rule:TurnResponse, holder:Combatant, actor:Combatant, field:Map<string,Combatant>) {
  if (isObjectCid(actor.cid) || isObjectCid(holder.cid) ||
      (rule.event!=="hpZero" && (isDead(holder) || isDead(actor)))) return false;
  const relation = holder.cid===actor.cid ? "holder" : sameTeam(holder,actor,field) ? "ally" : "enemy";
  if (relation!==rule.target) return false;
  const {when={}} = rule;
  if ("bloodied" in when && (!Number.isFinite(actor.bloodied) || !Number.isFinite(actor.hp) ||
      when.bloodied!==(actor.hp>0 && isBloodied(actor)))) return false;
  if (when.creature && !matchesCreature({creature:when.creature},actor)) return false;
  if (when.range!=null && (
      !actor.pos || !holder.pos || !(tokenDistance(holder.pos,holder.size,actor.pos,actor.size)<=when.range))) return false;
  return true;
}

function matches(event:ResponseEvent,holder:Combatant,power:AttackOption) {
  switch (event.type) {
    case "turnStart": case "turnEnd": return holder.cid===event.cid;
    case "targetStart": case "targetEnd": return true;
    case "enterAura": return holder.cid===event.auraOwner && power.key===event.power.key;
    case "hit": return holder.cid===event.source;
    case "hpZero": return holder.cid===event.cid && event.hp<=0 && holder.hp<=0;
    case "takeDamage": return holder.cid===event.cid && Number.isSafeInteger(event.hpLoss) && (event.hpLoss??0)>0;
  }
}

function automaticPower(power:AttackOption) {
  return (power.kind==="trait" || power.kind==="aura") &&
    (!power.freq || (power.kind==="aura" && /^灵气\s*\d+$/.test(power.freq))) &&
    !power.trigger && !power.triggerAction && !power.usageReview && !power.roundLimit &&
    power.attack==null && !power.attackVar && !power.multiRefs;
}

export function turnResponses(event:ResponseEvent, holder:Combatant, field=new Map([[holder.cid,holder]])) {
  if (!field.has(event.cid) || isObjectCid(event.cid)) return [];
  const seen = new Set<string>();
  return (holder.attacks ?? []).flatMap(power=>{
    if (!power.turnResponse || !automaticPower(power) || !matches(event,holder,power)) return [];
    const rule = readRule(power.turnResponse);
    if (!rule || rule.event!==event.type) return [];
    if ((event.type==="targetStart" || event.type==="targetEnd") && rule.target==="holder" && event.cid!==holder.cid) return [];
    if (event.type==="turnStart" && holder.hp<=0) return [];
    if (event.type==="enterAura" && event.cid===holder.cid) return [];
    const target = rule.target==="holder" ? holder.cid : event.cid;
    const actor = field.get(target);
    if (!actor || !eligible(rule,holder,actor,field)) return [];
    if (rule.effects[0].op==="removeCondition" && !rule.effects[0].conditions.some(k=>actor.conditions.includes(k))) return [];
    const previous = holder.turnResponseHistory?.[power.key];
    if (event.type==="takeDamage" && rule.when?.bloodied &&
        (previous?.count || event.beforeHp==null || !(event.beforeHp>holder.bloodied))) return [];
    // 按规则和实际目标记录本轮资格，防止 A → B → A 再入。保留旧回合末 ID。
    const suffix = target===holder.cid ? "" : JSON.stringify([target,0]);
    const timing = "effect" in power.turnResponse ? power.turnResponse.event : event.type;
    const id = claimResponse(seen,timing+":"+event.round+suffix,holder.cid,power.key);
    if (!id || previous?.last===id || (previous?.round===event.round && previous.seen?.includes(id))) return [];
    return [{id,power,rule,target,holderId:holder.cid,round:event.round}];
  });
}

export type ResponseNote = Pick<LogEntry,"actorId"|"power"|"targetIds"> & {
  text:string;
  review?:PhaseItem;
};

export const responseName = (c:Combatant)=>c.rosterHidden ? "隐藏单位" : c.name;

function attribution(holder:Combatant,actor:Combatant,power:AttackOption) {
  return holder.rosterHidden || actor.rosterHidden ? {} :
    {actorId:holder.cid,power:power.name,targetIds:[actor.cid]};
}

export function reviewResponse(holder:Combatant,actor:Combatant,power:AttackOption,reason:string):ResponseNote {
  const hidden=holder.rosterHidden || actor.rosterHidden;
  const label=(hidden ? "【隐藏特性】" : holder.name+"【"+power.name+"】"+
    (holder.cid===actor.cid ? "" : " → "+actor.name))+" · "+reason;
  const raw=power.trigger && !power.effectText?.includes(power.trigger)
    ? [power.trigger,power.effectText].filter(Boolean).join(" ") : power.effectText;
  const source=hidden ? "请 DM 核对隐藏条目" : "原文「"+(raw || "条目不明确")+"」";
  const review:PhaseItem={id:hidden?"hidden":JSON.stringify([holder.cid,power.key,actor.cid,reason]),label,source,
    manual:true,optional:true,response:"review"};
  return {...attribution(holder,actor,power),review,text:label+" · 待 DM 裁决。"+source};
}

// 只定位未绑定条目的候选时点。条件、动作、对象和效果一律留给 DM，不从片段推断写入。
function reviewTiming(event:ResponseEvent,holder:Combatant,actor:Combatant,p:AttackOption,field:Map<string,Combatant>) {
  if (!matches(event,holder,p) || isObjectCid(holder.cid) || isObjectCid(actor.cid)) return;
  if (p.turnResponse) {
    const rule=readRule(p.turnResponse);
    if ((rule?.event??p.turnResponse.event)!==event.type) return;
    if (!rule || !automaticPower(p)) return timings[event.type];
    return;
  }
  if (p.kind!=="trait" && !p.trigger) return;
  const text=(p.trigger || p.effectText || "").replace(/\s/g,"").replace(/^(?:效果|触发)[:：]/,"");
  const clause=text.split(/[，,。；]/,1)[0];
  if (event.type==="takeDamage" && /首次(?:陷入)?重伤/.test(clause)) {
    if (event.beforeHp!=null && event.beforeHp>holder.bloodied && holder.hp>0 && isBloodied(holder)) return "首次重伤";
    return;
  }
  if (event.type!=="hpZero" && isDead(holder)) return;
  if (event.type==="targetStart" || event.type==="targetEnd") {
    if (p.kind!=="trait" || holder.cid===actor.cid || !/^(?:每当|当|在)?(?:一个|任何)?(?:敌人|盟友|友方)/.test(clause)) return;
    const ally=sameTeam(holder,actor,field);
    if (ally!==/盟友|友方/.test(clause)) return;
  } else if (/^(?:每当|当|在)?(?:一个|任何)?(?:敌人|盟友|友方|目标)/.test(clause)) return;
  switch(event.type) {
    case "turnStart": case "targetStart":
      if (/(?:开始(?:其|它的)?回合|回合开始)(?:时|后|$)/.test(clause) && (p.kind==="trait" || p.triggerAction)) return timings[event.type];
      break;
    case "turnEnd": case "targetEnd":
      if (/(?:结束(?:其|它的)?回合|回合结束)(?:时|后|$)/.test(clause) && (p.kind==="trait" || p.triggerAction)) return timings[event.type];
      break;
    case "takeDamage":
      if (/受到(?:了|一次|任何)?伤害(?:时|后|$)/.test(clause)) return timings.takeDamage;
      break;
    case "hit":
      if (!/被|盟友.*命中/.test(clause) && /命中(?:一[个名])?(?:目标|敌人|盟友)?(?:时|后|$)/.test(clause))
        return timings.hit;
      break;
    case "hpZero":
      if (/(?:生命值|HP)(?:降至|降到|归|变为)(?:0|零)/.test(clause)) return timings.hpZero;
  }
}

/** 与自动匹配共用持有者、事件和原卡顺序，不将待裁决项算作一次发动。 */
export function responseSteps(event:ResponseEvent,holder:Combatant,field:Map<string,Combatant>) {
  const actor=field.get(event.cid);
  if (!actor) return [];
  const auto=new Map(turnResponses(event,holder,field).map(hit=>[hit.power,hit]));
  const steps: (Match | ResponseNote)[]=[];
  for (const p of holder.attacks??[]) {
    const hit=auto.get(p);
    if (hit) { steps.push(hit); auto.delete(p); continue; }
    const reason=reviewTiming(event,holder,actor,p,field);
    if (reason) steps.push(reviewResponse(holder,actor,p,reason));
  }
  return steps;
}

const durations = {turnEnd:"直到持有者下回合结束",targetTurnEnd:"直到目标下回合结束",
  encounter:"直到遭遇结束",keep:"手动移除"};

// 来源可能在挂载后才被隐藏。没有计时器的遭遇/常驻效果沿用 response.id 中的持有者 ID。
export function responseEffectText(e:ActiveEffect,all:Combatant[]) {
  if (!e.response && !e.aura) return effectText(e);
  const owner=e.manualTimer?.source ?? e.aura?.ownerCid;
  const hidden=all.some(c=>c.rosterHidden && (owner!=null ? c.cid===owner :
    e.response?.id.startsWith("["+JSON.stringify(c.cid)+",")));
  if (!hidden) return effectText(e);
  const status=e.response?.status ?? e.aura?.status;
  const label=status==="grantCA" ? "提供战斗优势" : status ? CONDITION_LABEL[status] : "隐藏特性";
  return effectText({...e,source:"隐藏特性",label});
}

function applyOne(e:TurnEffect,index:number,duration:TurnResponse["duration"], holder:Combatant, actor:Combatant, source:string, key:string) {
  if (e.op==="removeCondition") {
    const {next,removed} = removeConditions(actor,e.conditions);
    if (!removed.length) return;
    return {next,detail:"终止"+removed.map(k=>CONDITION_LABEL[k]).join("、")+"（即时）"};
  }
  const spec:EffectApplyTarget = {cid:actor.cid,conditions:[]};
  if (e.op==="heal") {
    const next = applyEffectToCombatant(actor,{...spec,heal:e.amount});
    return {next,detail:"治疗 HP "+actor.hp+" → "+next.hp+"（即时）"};
  }
  const status = e.op==="condition" ? e.condition : undefined;
  const effect:ActiveEffect = {
    kind:status?"condition":"buff",source,label:status?CONDITION_LABEL[status]:source,
    response:{id:JSON.stringify(index ? [holder.cid,key,index] : [holder.cid,key]),status,encounter:duration==="encounter"},
    duration:durations[duration],
  };
  if (duration==="turnEnd" || duration==="targetTurnEnd") {
    effect.manualTimer={source:holder.cid,owner:duration==="turnEnd"?holder.cid:actor.cid,at:"end",skip:false};
  }
  if (e.op==="modifier") {
    // 玩家战斗数据直接读取 label，来源只留在能按当前可见性过滤的 source 中。
    effect.label=stats[e.stat]+fmtMod(e.value);
    effect.bonusType="untyped";
    if (e.stat==="attack") effect.atkMods=e.value;
    else if (e.stat==="damage") effect.dmgMods=e.value;
    else if (e.stat==="speed") effect.speedMod=e.value;
    else effect.defMods={[e.stat]:e.value};
  }
  spec.effects=[effect];
  const detail=effectText(effect).replace(source+" · ","").replace(" · "+source,"");
  return {next:applyEffectToCombatant(actor,spec),detail,refreshed:spec};
}

type Match = ReturnType<typeof turnResponses>[number];

export function responseLabel(hit:Match,field:Map<string,Combatant>) {
  const holder=field.get(hit.holderId)!, actor=field.get(hit.target)!;
  const hidden = !!(holder.rosterHidden || actor.rosterHidden);
  const label = hidden ? "【隐藏特性】" : holder.name+"【"+hit.power.name+"】"+(holder===actor ? "" : " → "+actor.name);
  return {hidden,label,evidence:hidden ? "" : "原文「"+hit.power.effectText+"」"};
}

/** 只在局部副本上依次应用。后一步没有合法状态可解除时，前面的变化和计次也全部丢弃。 */
export function resolveTurnResponse(hit:Match, field:Map<string,Combatant>) {
  const {id,holderId,target,power,rule,round} = hit;
  const holder = field.get(holderId), actor = field.get(target);
  if (!holder || !actor || !eligible(rule,holder,actor,field) || (rule.event==="turnStart" && actor.hp<=0)) return;
  const previous = holder.turnResponseHistory?.[power.key];
  const seen = previous?.round===round ? previous.seen??[] : [];
  if (previous?.last===id || seen.includes(id)) return;
  let next = actor;
  const reason=rule.event==="takeDamage" && rule.when?.bloodied ? "首次重伤" : timings[rule.event];
  const immediate=["takeDamage","hit","hpZero","enterAura"].includes(rule.event);
  const source=holder.rosterHidden ? "隐藏特性" : holder.name+"【"+power.name+"】"+(immediate?" · "+reason:"");
  const details:string[]=[], refreshed:EffectApplyTarget[]=[];
  for (const [i,e] of rule.effects.entries()) {
    if (e.op==="heal" && (!Number.isFinite(next.hp) || !Number.isSafeInteger(next.maxHp) || next.maxHp<=0)) return;
    const step = applyOne(e,i,rule.duration,holder,next,source,power.key);
    if (!step) return;
    next = step.next;
    details.push(step.detail);
    if (step.refreshed) refreshed.push(step.refreshed);
  }
  const count = (previous?.count ?? 0)+1;
  const history = {...holder.turnResponseHistory,[power.key]:{last:id,count,round,seen:[...seen,id]}};
  const owner = {...(holderId===target ? next : holder),turnResponseHistory:history};
  const {label,hidden,evidence} = responseLabel(hit,field);
  const text = label+" "+reason+"第 "+count+" 次触发"+(hidden ? "" : "，"+details.join(" → "))+"。"+evidence;
  return {writes:holderId===target ? [owner] : [next,owner],text,refreshed,note:{text,...attribution(holder,actor,power)}};
}

/** 非排序事件在调用方的当前写集上提交，沿用原动作的撤回单元。 */
export function applyResponses(event:ResponseEvent, field:Map<string,Combatant>, log?:(text:string)=>void) {
  const notes:ResponseNote[]=[];
  const holder = field.get(event.type==="hit" ? event.source : event.type==="enterAura" ? event.auraOwner : event.cid);
  if (!holder) return notes;
  for (const hit of responseSteps(event,holder,field)) {
    if ("text" in hit) { notes.push(hit); continue; }
    const result = resolveTurnResponse(hit,field);
    if (!result) continue;
    for (const c of result.writes) field.set(c.cid,c);
    notes.push(result.note);
    log?.(result.text);
  }
  return notes;
}

export function damageResponseEvents(before:Combatant,after:Combatant,round:number,amount:number,source?:string):ResponseEvent[] {
  const cid=before.cid, hpLoss=Math.max(0,before.hp-after.hp);
  const events:ResponseEvent[] = [];
  if (amount>0) events.push({type:"takeDamage",cid,round,amount,hpLoss,beforeHp:before.hp,source});
  if (before.hp>0 && after.hp<=0) events.push({type:"hpZero",cid,round,hp:after.hp});
  return events;
}
