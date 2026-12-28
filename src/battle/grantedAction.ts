import type {AttackOption,Combatant,GrantedAction} from "../types";
import {effectiveMoveLimit,isDead,parseRange,rangeStatus,sameTeam,tokenDistance} from "../engine";
import {canAct,canMove,prohibited} from "./conditionRules";

export interface PendingGrant {actor:string;source:string;rule:GrantedAction;allyWithin?:number}

/** 先结算推移，再按最新位置选择一名受令盟友。 */
export function shiftOrder(power:AttackOption,source:string,hit=false):PendingGrant|undefined {
  const move=power.shiftAfter;
  if (!move || (move.hitOnly && !hit)) return;
  return {source,actor:source,allyWithin:move.allyWithin,
    rule:{basic:[],cost:move.allyWithin?"free":"none",target:"normal",shift:move.distance}};
}

export function recipients(source:Combatant,rule:NonNullable<AttackOption["recipients"]>,units:Combatant[],walls:Set<string>) {
  const field=new Map(units.map(c=>[c.cid,c]));
  return units.filter(c=>{
    if (isDead(c) || c.cid===source.cid || (rule.alliesOnly && !sameTeam(source,c,field))) return false;
    const reach=rangeStatus("近战"+rule.distance,source.pos,c.pos,walls,source.size,c.size);
    return reach?.ok && !reach.losBlocked;
  });
}

/** 只列可回查的基本攻击。先确定最近盟友，再判射程和效果线，不能跳到更远的盟友。 */
export function grantedOptions(order:PendingGrant,units:Combatant[],walls:Set<string>,enforce:boolean) {
  const {actor,rule,source}=order;
  if (order.allyWithin!==undefined) return;
  const unit=units.find(c=>c.cid===actor);
  if (!unit?.pos || unit.hp<=0 || !canAct(unit).ok) return;
  const shift=rule.shift && canMove(unit).ok && !unit.conditions.includes("prone") && !prohibited(unit,"shift")
    ? Math.min(effectiveMoveLimit(unit),typeof rule.shift==="number"?rule.shift:Infinity) : 0;
  const field=new Map(units.map(c=>[c.cid,c]));
  const candidates=units.filter(c=>c.cid!==actor && c.pos && !isDead(c) &&
    (rule.target!=="nearestAlly" || sameTeam(unit,c,field)));
  const distance=(c:Combatant)=>tokenDistance(unit.pos!,unit.size,c.pos!,c.size);
  const nearest=rule.target==="nearestAlly"?Math.min(...candidates.map(distance)):undefined;
  const attacks=(unit.attacks??[]).flatMap(ref=>{
    const mode=parseRange(ref.range).type;
    if ((mode!=="melee" && mode!=="ranged") || !rule.basic.includes(mode) ||
        (ref.basicMode!==mode && ref.key!=="basic-"+mode && !(mode==="melee" && ref.key==="basic-offhand") &&
         !/^(?:基本近战|基本远程|近战基本攻击|远程基本攻击)/.test(ref.name)) ||
        (rule.cost==="free" && enforce && unit.actionBudget?.freeAttack===false) ||
        ref.kind!=="standard" || ref.attack===null || ref.trigger || ref.triggerAction || ref.usageReview ||
        ref.grant || ref.multiHits || ref.multiRefs || ref.coverage==="manual" || ref.coverage==="partial" ||
        /所有|每个|两个|多个/.test(ref.target)) return [];
    const attack:AttackOption={...ref,kind:rule.cost,triggerAction:rule.cost==="free"?"自由动作":undefined,
      grantedBy:{source,rule}};
    return candidates.flatMap(target=>{
      if (nearest!==undefined && distance(target)!==nearest) return [];
      const ally=sameTeam(unit,target,field);
      if ((ally && ref.target.includes("敌人")) || (!ally && ref.target.includes("盟友"))) return [];
      const reach=rangeStatus(ref.range,unit.pos,target.pos,walls,unit.size,target.size);
      return reach?.ok && !reach.losBlocked ? [{target,attack,label:reach.label}] : [];
    });
  });
  return {unit,attacks,shift};
}

export function grantedSlide(attack:AttackOption,hit:boolean) {
  const by=attack.grantedBy;
  const distance=by?.rule.onHitSlide;
  if (!hit || !by || !distance) return;
  const slide:AttackOption={...attack,grantedBy:undefined,forcedDist:distance,
    effectSpecs:[{kind:"slide",value:distance,raw:"滑移发动攻击的生物 "+distance+" 格"}]};
  return {attackerId:by.source,attack:slide};
}
