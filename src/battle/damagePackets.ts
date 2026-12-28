import type {Combatant, TargetResolution} from "../types";
import type {DamageResult} from "../engine";

/** 分段检定各自适用抗力、易伤和失手半伤。旧存档缺少完整值时沿用旧总值。 */
export function damagePackets(t:TargetResolution, target: Pick<Combatant, "tier">):TargetResolution[]{
  // MON-09：杂兵免除失手段的伤害，保留同次攻击的命中段及非伤害效果。
  const minion = target.tier === "杂兵";
  if (minion && !t.hit) return [];
  if(t.hit && t.additionalDamage && !t.segments) {
    const {additionalDamage:extra,...base}=t;
    return [{...base,damageTotal:t.damageTotal-extra.value},
      ...(extra.parts??[extra]).map(p=>({...base,damageType:p.type,damageTotal:p.value}))].filter(p=>p.damageTotal>0);
  }
  if(!t.segments?.length || !t.segments.every(s=>s.fullDamage!==undefined))return [t];
  return t.segments.flatMap(s=>{
    const value=s.fullDamage!;
    if(value<=0 || (minion && !s.hit))return [];
    return damagePackets({...t,segments:undefined,additionalDamage:s.additionalDamage,damageType:s.damageType,
      hit:s.hit,crit:s.crit,fumble:s.fumble,half:!s.hit,halfAfterMods:!s.hit,damageTotal:value},target);
  });
}

export function sumDamage(parts:DamageResult[]):DamageResult {
  if(!parts.length)throw Error("缺少伤害段");
  if(parts.length===1)return parts[0];
  const sum=(key:"raw"|"actual"|"absorbed"|"resisted"|"vulnBonus")=>
    parts.reduce((n,p)=>n+p[key],0);
  return {raw:sum("raw"),actual:sum("actual"),absorbed:sum("absorbed"),
    resisted:sum("resisted"),vulnBonus:sum("vulnBonus"),immune:parts.every(p=>p.immune),
    weakenedHalf:parts.some(p=>p.weakenedHalf),insubHalf:parts.some(p=>p.insubHalf),
    halfAfterMods:parts.some(p=>p.halfAfterMods)};
}
