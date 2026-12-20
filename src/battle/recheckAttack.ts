import {centerOf,coverOf,losBlocked,parseRange,rangeStatus,tokenDistance} from "../engine";
import type {Combatant} from "../types";

type Token=Pick<Combatant,"pos"|"size">;
type Cell=NonNullable<Token["pos"]>;

/** 《万律书》即时中断、障碍地形。沿用瞄准时的距离和效果线算法。 */
export function recheckAttack(range:string,actor:Token,target:Token,blocked:Set<string>,anchor?:Cell,footprint?:ReadonlySet<string>){
  const pr=parseRange(range);
  if(pr.type==="none")return;
  if(!actor.pos || !target.pos)return "棋子已离开地图";
  const a=actor.pos,t=target.pos;
  if(pr.type==="melee" || pr.type==="ranged"){
    const check=rangeStatus(range,a,t,blocked,actor.size,target.size);
    if(!check?.ok)return "超出射程或触及范围";
    if(check.losBlocked || coverOf(a,actor.size,t,target.size,blocked).cover==="total")
      return "攻击者与目标间效果线被阻断";
    return;
  }
  if(pr.type==="area"){
    if(!anchor)return "缺少区域中心";
    if(tokenDistance(a,actor.size,anchor,1)>pr.dist)return "区域中心超出施法距离";
    if(losBlocked(centerOf(a,actor.size),anchor,blocked))return "到区域中心的效果线被阻断";
    if(tokenDistance(anchor,1,t,target.size)>(pr.areaSize??pr.dist))return "已离开区域";
  }else if(pr.type==="close" && tokenDistance(a,actor.size,t,target.size)>pr.dist)
    return "已离开近程范围";
  if(pr.type==="close" && pr.areaKind==="blast" && footprint){
    let inside=false;
    for(let dx=0;dx<target.size;dx++)for(let dy=0;dy<target.size;dy++){
      if(footprint.has((t.x+dx)+","+(t.y+dy)))inside=true;
    }
    if(!inside)return "已离开冲击区域";
  }
  const origin=anchor??a;
  if(losBlocked(origin,centerOf(t,target.size),blocked)||coverOf(origin,1,t,target.size,blocked).cover==="total")
    return "起点与目标间效果线被阻断";
}

/** 只比较影响攻击计算的状态，普通扣血与扣次不应强制重复打开面板。 */
export function attackBasis(c:Combatant){
  return JSON.stringify([c.pos,c.size,c.ac,c.fort,c.ref,c.will,c.conditions,c.condUntil,
    c.effects,c.resistances,c.vulnerabilities,c.immunities,c.insubstantial]);
}
