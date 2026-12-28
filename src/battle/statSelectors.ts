import { isBloodied } from "../core/rules/hp";
import { currentAuraRadius, losBlocked, sameTeam, tokenDistance } from "../engine";
import { CONDITION_LABEL, isObjectCid, type ActiveEffect, type Combatant } from "../types";
import type { CreatureFilter, Selector, StatCheck, StatRule } from "./statRules";

export type FieldFacts = {
  environment?: Readonly<Record<string,boolean>>;
  terrain?: Readonly<Record<string,ReadonlySet<string>>>;
  auras?: boolean;
};
export type CheckFacts = {opponent?:Combatant; sourceType?:string; damageType?:string};
type Field = FieldFacts & {byId:Map<string,Combatant>; blocked:Set<string>};
type Match = true | false | string; // 字符串是仍需 DM 确认的事实

function all(...tests:Match[]):Match {
  if (tests.includes(false)) return false;
  return [...new Set(tests.filter(t=>typeof t==="string"))].join("、") || true;
}

function status(c:Combatant, filter:NonNullable<CreatureFilter["status"]>, owner:string):Match {
  const k=filter.condition;
  if (k==="bloodied" ? !isBloodied(c) : !c.conditions.includes(k)) return false;
  if (!filter.byOwner) return true;
  const meta=c.condUntil?.[k];
  const sources=[...(meta ? [meta,...meta.parallel??[]].map(d=>d.appliedBy ?? d.markerId ?? (d.untilSourceEnd ? d.source : undefined)) : []),
    ...(c.effects??[]).filter(e=>e.aura?.status===k).map(e=>e.aura!.ownerCid)];
  if (sources.includes(owner)) return true;
  return sources.length && sources.every(Boolean) ? false : c.name+"的"+CONDITION_LABEL[k]+"来源";
}

function creature(c:Combatant, filter:CreatureFilter, owner:string):Match {
  const {family,exclude}=filter;
  if (!family && !exclude) return filter.status ? status(c,filter.status,owner) : true;
  const normalize=(word:string)=>word.replace(/^构[造装](?:生物|体)?$/,"构装");
  const tags=[...c.creatureKeywords??[],c.species,c.category,c.origin].join(" ").split(/[，,、（）()\s]+/).map(normalize);
  const unknown=c.name+"的种族或关键词";
  return all(
    !family || c.name.startsWith(family) || tags.includes(normalize(family)) ? true :
      c.species || c.creatureKeywords ? false : unknown,
    !exclude ? true : tags.includes(normalize(exclude)) ? false : c.creatureKeywords ? true : unknown,
    filter.status ? status(c,filter.status,owner) : true,
  );
}

function matches(field:Field, owner:Combatant, c:Combatant, select:Selector):Match {
  if (c.hp<=0 || !c.pos || !owner.pos || isObjectCid(c.cid)) return false;
  const self=c.cid===owner.cid;
  const {relation,distance,terrain}=select;
  if (relation!=="any" && self!==(relation==="self")) return false;
  if ((relation==="ally" || relation==="enemy") && sameTeam(owner,c,field.byId)!==(relation==="ally")) return false;
  if (select.sameName && c.name!==owner.name) return false;
  if (distance!=null) {
    const d=tokenDistance(owner.pos,owner.size,c.pos,c.size);
    if (distance==="adjacent" ? d!==1 : d>distance) return false;
    if (field.blocked.size && losBlocked(owner.pos,c.pos,field.blocked,owner.size,c.size)) return false;
  }
  const cells=terrain && field.terrain?.[terrain];
  if (cells) {
    let inside=false;
    for (let x=0;x<c.size;x++) for (let y=0;y<c.size;y++)
      if (cells.has((c.pos.x+x)+","+(c.pos.y+y))) inside=true;
    if (!inside) return false;
  }
  return all(creature(c,select,owner.cid),distance===null ? "灵气半径" : true,
    terrain && !cells ? terrain+"地形" : true);
}

/** 以确定数和可能数夹住真实数量。仅在两端都能确定同一结果时自动应用。 */
function quantity(field:Field, owner:Combatant, rule:StatRule):number|string {
  if (!rule.count) return 1;
  const {select,max=Infinity,min=max===Infinity ? 1 : 0,perMatch,cap=Infinity}=rule.count;
  let known=0;
  const unknown:string[]=[];
  for (const c of field.byId.values()) {
    const result=matches(field,owner,c,select);
    if (result===true) known++;
    else if (result) unknown.push(result);
  }
  const possible=known+unknown.length;
  if (known>max || possible<min) return 0;
  if (known<min || possible>max || (perMatch && known<cap && unknown.length))
    return [...new Set(unknown)].join("、");
  return perMatch ? Math.min(known,cap) : 1;
}

function payload({stats,value,damageValue}:StatCheck):Partial<ActiveEffect> {
  const mods:Partial<ActiveEffect>={};
  for (const key of stats) {
    if (key==="attack") mods.atkMods=value;
    else if (key==="damage") mods.dmgMods=damageValue??value;
    else if (key==="speed") mods.speedMod=value;
    else (mods.defMods??={})[key]=value;
  }
  return mods;
}

/** 对抗条件逐目标复核。已知为假覆盖其他未知，未确认的修正没有任何数值载荷。 */
export function checkModifier(effect:ActiveEffect, facts:CheckFacts) {
  const check=effect.statCheck!;
  const {opponent,sourceType,damageType}=check;
  const result=all(check.missing || true,
    !opponent ? true : facts.opponent ? creature(facts.opponent,opponent,effect.aura!.ownerCid) : "对抗目标",
    !sourceType ? true : facts.sourceType==null ? "攻击来源类型" : facts.sourceType===sourceType,
    !damageType ? true : facts.damageType==null ? "伤害类型" : facts.damageType===damageType);
  if (result===false) return;
  if (result!==true) return {...effect,label:effect.source+" · 待 DM 裁决（"+result+"）"};
  const source=opponent?.status?.condition==="bloodied" ?
    effect.source+"（对手因重伤改判为攻击骰"+(check.value>0?"+":"")+check.value+
      (check.damageValue ? "、伤害骰+"+check.damageValue : "")+"）" : effect.source;
  return {...effect,source,...payload(check),statCheck:undefined};
}

/** 在普通灵气状态投影之后只读同一份战场。所有结果都可丢弃，位置、生命、状态变化后重新生成。 */
export function projectModifiers(combatants:Combatant[], blocked:Set<string>, facts:FieldFacts) {
  const field:Field={...facts,blocked,byId:new Map(combatants.map(c=>[c.cid,c]))};
  const view=new Map<string,Combatant>();
  for (const owner of combatants) {
    if (!owner.pos || owner.hp<=0 || isObjectCid(owner.cid)) continue;
    for (const power of owner.attacks??[]) {
      const rule=power.statRule;
      if (!rule || (rule.aura && facts.auras===false)) continue;
      const {environment,opponent,damageType,sourceType,stats}=rule;
      const env=environment ? facts.environment?.[environment] : true;
      if (env===false) continue;
      const count=quantity(field,owner,rule);
      if (count===0) continue;
      const selector=rule.aura && power.bloodiedAuraRadius!=null && typeof rule.target.distance==="number"
        ? {...rule.target,distance:currentAuraRadius(owner,power) ?? rule.target.distance} : rule.target;
      for (const c of selector.relation==="self" ? [owner] : combatants) {
        const eligible=all(matches(field,owner,c,selector),env ?? environment!,typeof count==="string" ? count : true);
        if (!eligible) continue;
        const source=owner.name+"【"+power.name+"】";
        const effect=checkModifier({
          kind:"buff",source,label:source,raw:power.effectText,bonusType:"untyped",
          duration:rule.aura ? "灵气内" : "条件满足时",
          aura:{ownerCid:owner.cid,powerKey:power.key},
          statCheck:{opponent,damageType,sourceType,stats,value:rule.value*(typeof count==="number" ? count : 1),
            missing:eligible===true ? undefined : eligible},
        },{});
        if (!effect) continue;
        const target=view.get(c.cid)??c;
        view.set(c.cid,{...target,effects:[...target.effects??[],effect]});
      }
    }
  }
  return view.size ? combatants.map(c=>view.get(c.cid)??c) : combatants;
}
