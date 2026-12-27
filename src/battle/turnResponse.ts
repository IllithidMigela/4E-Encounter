import { isDead, sameTeam, tokenDistance } from "../engine";
import { CONDITION_LABEL, DEFENSE_LABEL, isObjectCid, type ActiveEffect, type AttackOption, type Combatant,
  type ConditionKey, type EffectApplyTarget, type TurnResponse } from "../types";
import { matchesCreature } from "./auraSpec";
import { claimResponse } from "./damageResponse";
import { effectText } from "./effectiveStats";
import type { BattleEvent } from "./events";
import { applyEffectToCombatant, removeConditions } from "./resolve";

type EndEvent = Extract<BattleEvent,{type:"turnEnd"}> & { occurrence?:number };
const only = (o:object, keys:string[]) => !!o && typeof o==="object" && !Array.isArray(o) &&
  Object.keys(o).every(k=>keys.includes(k));
const simpleStatus = (k:ConditionKey) => typeof k==="string" && Object.hasOwn(CONDITION_LABEL,k) &&
  !["bloodied","dying","marked","grabbed","unconscious","helpless"].includes(k);
const stats = {...DEFENSE_LABEL, attack:"攻击骰", damage:"伤害骰", speed:"速度"};

/** 存档也要校验整条。只为确切的旧四字段补齐即时解除，不推测缺失的期限。 */
function readRule(r:AttackOption["turnResponse"]): TurnResponse | undefined {
  if (!r || !only(r,["event","target","when","effect","duration"]) ||
      !["holder","ally","enemy"].includes(r.target)) return;
  const e = r.effect;
  if (!e) return;
  if (!("duration" in r)) {
    if (r.event!=="turnEnd" || r.target!=="holder" || !only(r.when,["actor"]) || r.when.actor!=="holder" ||
        e.op!=="removeCondition" || !Array.isArray(e.conditions) ||
        !e.conditions.every(k=>["dazed","stunned","dominated"].includes(k))) return;
    return readRule({...r,when:{},duration:"keep"});
  }
  if (!["turnEnd","targetTurnEnd","encounter","keep"].includes(r.duration)) return;
  switch (e.op) {
    case "removeCondition":
      if (r.duration==="keep" && only(e,["op","conditions"]) && Array.isArray(e.conditions) &&
          e.conditions.length && e.conditions.every(simpleStatus) && new Set(e.conditions).size===e.conditions.length) return r;
      break;
    case "heal":
      if (r.duration==="keep" && only(e,["op","amount"]) && Number.isSafeInteger(e.amount) && e.amount>0) return r;
      break;
    case "condition":
      if (only(e,["op","condition"]) && simpleStatus(e.condition)) return r;
      break;
    case "modifier":
      if (only(e,["op","stat","value"]) && typeof e.stat==="string" && Object.hasOwn(stats,e.stat) &&
          Number.isSafeInteger(e.value) && e.value!==0) return r;
  }
}

function eligible(rule:TurnResponse, holder:Combatant, actor:Combatant, field:Map<string,Combatant>) {
  if (isObjectCid(actor.cid) || isDead(holder) || isDead(actor)) return false;
  const relation = holder.cid===actor.cid ? "holder" : sameTeam(holder,actor,field) ? "ally" : "enemy";
  if (relation!==rule.target) return false;
  const {when={}} = rule;
  if (!only(when,["bloodied","creature","range"])) return false;
  if ("bloodied" in when && (!Number.isFinite(actor.bloodied) || !Number.isFinite(actor.hp) ||
      when.bloodied!==(actor.hp>0 && actor.hp<=actor.bloodied))) return false;
  if ("creature" in when && (!when.creature || !["活体","不死","构装","植物"].includes(when.creature) ||
      !matchesCreature({creature:when.creature},actor))) return false;
  if ("range" in when && (when.range==null || !Number.isSafeInteger(when.range) || when.range<0 ||
      !actor.pos || !holder.pos || !(tokenDistance(holder.pos,holder.size,actor.pos,actor.size)<=when.range))) return false;
  return rule.effect.op!=="removeCondition" || rule.effect.conditions.some(k=>actor.conditions.includes(k));
}

/** 本批只派发回合末。由事件指定唯一目标，绝不从队伍里猜一个人。 */
export function turnResponses(event:EndEvent, holder:Combatant, field=new Map([[holder.cid,holder]])) {
  const actor = field.get(event.cid);
  if (!actor || event.type!=="turnEnd") return [];
  const seen = new Set<string>();
  // 保留旧存档的本人首次边界 ID。其他行动者和同轮额外回合各自计次。
  const suffix = actor.cid===holder.cid && !event.occurrence ? "" : JSON.stringify([actor.cid,event.occurrence??0]);
  return (holder.attacks ?? []).flatMap(power=>{
    if (power.kind!=="trait" || power.turnResponse?.event!==event.type || power.freq || power.trigger ||
        power.triggerAction || power.usageReview || power.roundLimit || power.attack!=null || power.attackVar || power.multiRefs) return [];
    const rule = readRule(power.turnResponse);
    if (!rule || !eligible(rule,holder,actor,field)) return [];
    const id = claimResponse(seen,event.type+":"+event.round+suffix,holder.cid,power.key);
    if (!id || holder.turnResponseHistory?.[power.key]?.last===id) return [];
    return [{id,power,rule,target:actor.cid,holderId:holder.cid}];
  });
}

const durations = {turnEnd:"直到持有者下回合结束",targetTurnEnd:"直到目标下回合结束",
  encounter:"直到遭遇结束",keep:"手动移除"};

function applyRule(rule:TurnResponse, holder:Combatant, actor:Combatant, power:AttackOption) {
  const {effect:e,duration} = rule;
  if (e.op==="removeCondition") {
    const {next,removed} = removeConditions(actor,e.conditions);
    return {next,detail:"终止"+removed.map(k=>CONDITION_LABEL[k]).join("、")};
  }
  const spec:EffectApplyTarget = {cid:actor.cid,conditions:[]};
  if (e.op==="heal") {
    const next = applyEffectToCombatant(actor,{...spec,heal:e.amount});
    return {next,detail:"治疗 HP "+actor.hp+" → "+next.hp};
  }
  const source = holder.rosterHidden ? "隐藏特性" : holder.name+"【"+power.name+"】";
  const status = e.op==="condition" ? e.condition : undefined;
  const effect:ActiveEffect = {
    kind:status?"condition":"buff",source,label:status?CONDITION_LABEL[status]:source,
    response:{id:JSON.stringify([holder.cid,power.key]),status,encounter:duration==="encounter"},
    duration:durations[duration],
  };
  if (duration==="turnEnd" || duration==="targetTurnEnd") {
    effect.manualTimer={source:holder.cid,owner:duration==="turnEnd"?holder.cid:actor.cid,at:"end",skip:false};
  }
  if (e.op==="modifier") {
    effect.bonusType="untyped";
    if (e.stat==="attack") effect.atkMods=e.value;
    else if (e.stat==="damage") effect.dmgMods=e.value;
    else if (e.stat==="speed") effect.speedMod=e.value;
    else effect.defMods={[e.stat]:e.value};
  }
  spec.effects=[effect];
  return {next:applyEffectToCombatant(actor,spec),detail:effectText(effect),refreshed:spec};
}

export function resolveTurnResponse(hit:ReturnType<typeof turnResponses>[number], field:Map<string,Combatant>) {
  const {id,holderId,target,power,rule} = hit;
  const holder = field.get(holderId), actor = field.get(target);
  if (!holder || !actor || !eligible(rule,holder,actor,field)) return;
  const previous = holder.turnResponseHistory?.[power.key];
  if (previous?.last===id) return;
  const count = (previous?.count ?? 0)+1;
  const history = {...holder.turnResponseHistory,[power.key]:{last:id,count}};
  return {...applyRule(rule,holder,actor,power),count,history};
}
