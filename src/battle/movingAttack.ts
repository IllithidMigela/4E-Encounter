import {effectiveMoveLimit,pathMoveCost,terrainCostFor,tokenDistance,type Point} from "../engine";
import type {AttackOption,Combatant} from "../types";
import type {PowerRecord} from "./declaration";
import {detectMoveOA,type OAResult} from "./triggers";

export type Travel=NonNullable<AttackOption["movingAttack"]>;
export const modeName={walk:"移动",shift:"快步",fly:"飞行",teleport:"瞬移"};
export type Journey={
  limit:number; spent:number; attempts:string[]; target?:string; attacked:boolean;
  preferred?:string;
};
/** 在合法停点没有待走路径。只保存恢复余量、去重和撤回所需的数据。 */
export type MoveStop={
  journey:Journey; start:Point; path:Point[]; zones:string[]; auras:string[]; key:string;
};

/** 导入的规则也须能唯一回到原威能和一个检定，不能凭任意输入触发多击。 */
export function validMovingAttack(power:AttackOption,powers:AttackOption[]) {
  const move=power.movingAttack;
  if (!move || !Object.hasOwn(modeName,move.mode) || !["during","after"].includes(move.timing) ||
      (move.distance!=="speed" && (!Number.isSafeInteger(move.distance) || move.distance<1)) ||
      (move.avoidOA!==undefined && !["all","target"].includes(move.avoidOA)) ||
      (move.damage!==undefined && (!Number.isSafeInteger(move.damage?.value) ||
        !["opportunity","flat","square"].includes(move.damage.per))) ||
      !Array.isArray(move.attacks) || !move.attacks.length || powers.filter(p=>p.key===power.key).length!==1) return false;
  return move.attacks.every(a=>a?.op==="attack" && !a.maxAttacks && a.key!==power.key &&
    ["enemy","ally","holder"].includes(a.target) && powers.filter(p=>p.key===a.key).length===1) &&
    new Set(move.attacks.map(a=>a.key)).size===move.attacks.length;
}

export function moveLimit(actor:Combatant,move:Travel) {
  return move.distance==="speed"?effectiveMoveLimit(actor):move.distance;
}
export function left(move:Travel,j:Journey) {
  if ((move.mode==="teleport" && j.spent>0) || (move.timing==="after" && j.attacked)) return 0;
  return j.limit-j.spent;
}
export function countAttempts(j:Journey,accepted:OAResult[]|null) {
  return {...j,attempts:[...j.attempts,...(accepted??[]).map(r=>r.provoker.enemyCid)]};
}
export function skipReason(move:Travel) {
  return move.avoidOA==="all"?"威能规定本次移动不引发借机攻击":
    move.mode==="shift" || move.mode==="teleport"?modeName[move.mode]+"不引发移动借机":
    move.avoidOA==="target"?"仅离开宣告的攻击目标时免借机":"";
}

export function leavingOA(actor:Combatant,to:Point,ctx:Parameters<typeof detectMoveOA>[2],move?:Travel,target?:string) {
  if (move && (move.avoidOA==="all" || move.mode==="shift" || move.mode==="teleport")) return [];
  return detectMoveOA(actor,[to],ctx).filter(o=>move?.avoidOA!=="target" || o.enemyCid!==target);
}

export function stopMatch(record:PowerRecord,actor:Combatant,stop:MoveStop) {
  const power=actor.attacks.find(p=>p.key===record.key);
  const move=power?.movingAttack;
  const attack=move?.attacks.find(a=>a.key===stop.key);
  if (!power || !move || !attack || !validMovingAttack(power,actor.attacks) || stop.journey.attacked) throw Error("停点攻击无效");
  const n=stop.journey.attempts.length;
  const d=move.damage;
  const squares=move.mode==="teleport"?stop.journey.spent:stop.path.length;
  const factor=d?.per==="opportunity"?n:d?.per==="square"?squares:1;
  const bonus=factor*(d?.value??0);
  if (!Number.isSafeInteger(bonus)) throw Error("移动加值无效");
  const basis="本次移动已被借机 "+n+" 次"+(d?" → 伤害 "+(d.value>=0?"+":"")+d.value+
    (d.per==="flat"?"":"×"+factor+" = "+bonus)+(d.per==="square"?"（按已走格数）":""):"");
  return {holderId:actor.cid,power,attack,round:record.moment.round,stop,basis,bonus,
    event:{type:"moveStop" as const,cid:actor.cid}};
}
export function validTravel(stop:MoveStop,move:Travel,map:{cols:number;rows:number},difficult:string[]|undefined,
  water:string[]|undefined,actor:Combatant) {
  const {journey:j,path,start}=stop;
  if (j.attacked || !Number.isSafeInteger(j.limit) || j.limit<1 || j.spent>j.limit ||
      !!j.target!==(move.avoidOA==="target") || !Array.isArray(j.attempts) ||
      (!path.length || move.avoidOA==="all" || move.mode==="shift" || move.mode==="teleport") && j.attempts.length ||
      ![stop.zones,stop.auras].every(list=>Array.isArray(list) && list.every(s=>typeof s==="string"))) return false;
  if (path.some((p,i)=>!Number.isInteger(p.x) || !Number.isInteger(p.y) || p.x<0 || p.y<0 ||
      p.x+actor.size>map.cols || p.y+actor.size>map.rows ||
      (move.mode!=="teleport" && tokenDistance(i?path[i-1]:start,1,p,1)!==1))) return false;
  if (move.mode==="teleport") return path.length<=1 && j.spent===tokenDistance(start,1,path[0]??start,1);
  const movementModes={...actor.movementModes,fly:move.mode==="fly" || (move.mode==="shift" && !!actor.movementModes?.fly)};
  return j.spent===pathMoveCost(path,terrainCostFor({movementModes},new Set(difficult),new Set(water)),actor.size);
}
export type StopMatch=ReturnType<typeof stopMatch>;
