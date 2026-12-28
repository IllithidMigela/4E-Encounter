import {isDead,losBlocked,parseRange,rangeStatus,tokenDistance} from "../engine";
import {isObjectCid,type Combatant,type ObjectTarget} from "../types";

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
    if(check.losBlocked)
      return "攻击者与目标间效果线被阻断";
    return;
  }
  if(pr.type==="area"){
    if(!anchor)return "缺少区域中心";
    if(tokenDistance(a,actor.size,anchor,1)>pr.dist)return "区域中心超出施法距离";
    if(losBlocked(a,anchor,blocked,actor.size))return "到区域中心的效果线被阻断";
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
  const origin=pr.type==="area" ? anchor! : a;
  if(losBlocked(origin,t,blocked,pr.type==="area"?1:actor.size,target.size))
    return "起点与目标间效果线被阻断";
}

/** Use the same geometry before and after the landing. A targeted wall does not block itself. */
export function invalidTarget(cid:string,actor:Combatant,range:string,units:Combatant[],
  objects:Record<string,ObjectTarget>,blocked:Set<string>,anchor?:Cell,footprint?:ReadonlySet<string>){
  if(isObjectCid(cid)){
    const obj=objects[cid];
    if(!obj || obj.hp<=0)return "物体已失效";
    const line=new Set(blocked);
    line.delete(obj.x+","+obj.y);
    return recheckAttack(range,actor,{pos:{x:obj.x,y:obj.y},size:1},line);
  }
  const target=cid===actor.cid?actor:units.find(c=>c.cid===cid);
  if(!target || target.removal || isDead(target))return "目标已失效";
  return recheckAttack(range,actor,target,blocked,anchor,footprint);
}

/** 只比较影响攻击计算的状态，普通扣血与扣次不应强制重复打开面板。 */
export function attackBasis(c:Combatant){
  return JSON.stringify([c.pos,c.size,c.ac,c.fort,c.ref,c.will,c.conditions,c.condUntil,
    c.effects,c.resistances,c.vulnerabilities,c.immunities,c.insubstantial]);
}
