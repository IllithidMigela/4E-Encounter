import {difficultWithAuras,effectiveMoveLimit,isDead,pathMoveCost,sameTeam,terrainCostFor,tokenDistance,validatePath,type Point} from "../engine";
import {isObjectCid,type AttackOption,type Combatant} from "../types";
import type {PowerRecord} from "./declaration";
import {detectMoveOA,type OAResult} from "./triggers";

export type Travel=NonNullable<AttackOption["movingAttack"]>;
export const modeName={walk:"移动",shift:"快步",fly:"飞行",teleport:"瞬移"};
export type Journey={
  limit:number; spent:number; attempts:string[]; target?:string; attacked:boolean;
  preferred?:string;
  segments?:number;
  entries?:{step:number;cid:string}[];
};
/** 分段选路时已预付整段移动力。只有进入空间的裁决会留有待走路径。 */
export type MoveStop={
  journey:Journey; start:Point; path:Point[]; zones:string[]; auras:string[]; key:string;
  remaining?:Point[];
};

export function onEntry(move:Travel) {
  return move.timing==="firstEntry" || move.timing==="eachEntry";
}

/** 从不重叠变为重叠才算进入。同一步可进入多个空间，按战场顺序逐一裁决，放弃也消费该机会。 */
export function nextEntry(move:Travel,j:Journey,mover:Combatant,from:Point,step:number,units:Combatant[]) {
  if (!onEntry(move) || !mover.pos) return;
  const field=new Map(units.map(c=>[c.cid,c]));
  const ally=move.attacks[0].target==="ally";
  const target=units.find(c=>c.cid!==mover.cid && !isObjectCid(c.cid) && c.pos && !isDead(c) && c.hp>0 &&
    sameTeam(mover,c,field)===ally && tokenDistance(from,mover.size,c.pos,c.size)>0 &&
    tokenDistance(mover.pos!,mover.size,c.pos,c.size)===0 &&
    !j.entries?.some(e=>e.cid===c.cid && (move.timing==="firstEntry" || e.step===step)));
  if (target) return {...j,entries:[...(j.entries??[]),{step,cid:target.cid}]};
}

/** 导入的规则也须能唯一回到原威能和一个检定，不能凭任意输入触发多击。 */
export function validMovingAttack(power:AttackOption,powers:AttackOption[]) {
  const move=power.movingAttack;
  if (!move || !Object.hasOwn(modeName,move.mode) || (!onEntry(move) && !["during","after"].includes(move.timing)) ||
      (move.distance!=="speed" && move.distance!=="halfSpeed" && (!Number.isSafeInteger(move.distance) || move.distance<1)) ||
      (move.avoidOA!==undefined && !["all","target"].includes(move.avoidOA)) ||
      (move.damage!==undefined && (!Number.isSafeInteger(move.damage?.value) ||
        !["opportunity","flat","square"].includes(move.damage.per))) ||
      !Array.isArray(move.attacks) || !move.attacks.length || powers.filter(p=>p.key===power.key).length!==1) return false;
  if (move.segmentCounts && (!Array.isArray(move.segmentCounts) || !move.segmentCounts.length ||
      move.segmentCounts.some(n=>!Number.isSafeInteger(n) || n<1 || n>2) ||
      move.timing!=="during" || !power.segmentRule?.distinct || move.attacks.length!==1 ||
      !powers.some(p=>p.key===move.attacks[0]?.key && p.range.startsWith("近战")))) return false;
  if (move.review!==undefined && typeof move.review!=="string") return false;
  if (onEntry(move) && (move.mode==="teleport" || move.avoidOA==="target" || move.attacks.length!==1 ||
      !["enemy","ally"].includes(move.attacks[0]?.target) ||
      (move.attacks[0].target==="enemy" && move.throughEnemies!==true))) return false;
  return move.attacks.every(a=>a?.op==="attack" && !a.maxAttacks && a.key!==power.key &&
    (a.effectSpecs===undefined || (Array.isArray(a.effectSpecs) && a.effectSpecs.every(e=>
      e?.when==="hit" && ["condition","prone","mark","ongoing"].includes(e.kind)))) &&
    ["enemy","ally","holder"].includes(a.target) && powers.filter(p=>p.key===a.key).length===1) &&
    new Set(move.attacks.map(a=>a.key)).size===move.attacks.length;
}

export function moveLimit(actor:Combatant,move:Travel) {
  if (move.distance==="halfSpeed") return Math.floor(effectiveMoveLimit(actor)/2);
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
  const count=stop.journey.segments??1;
  if (!(move.segmentCounts??[1]).includes(count)) throw Error("停点攻击段数无效");
  const entry=stop.journey.entries?.at(-1);
  if (onEntry(move) ? !entry || entry.step!==stop.path.length : !!entry) throw Error("进入空间事件无效");
  const n=stop.journey.attempts.length;
  const d=move.damage;
  const squares=move.mode==="teleport"?stop.journey.spent:stop.path.length;
  const factor=d?.per==="opportunity"?n:d?.per==="square"?squares:1;
  const bonus=factor*(d?.value??0);
  if (!Number.isSafeInteger(bonus)) throw Error("移动加值无效");
  const basis=(entry?"第 "+entry.step+" 格进入空间 · ":"")+"本次移动已被借机 "+n+" 次"+(d?" → 伤害 "+(d.value>=0?"+":"")+d.value+
    (d.per==="flat"?"":"×"+factor+" = "+bonus)+(d.per==="square"?"（按已走格数）":""):"");
  return {holderId:actor.cid,power,attack,round:record.moment.round,stop,basis,bonus,
    event:{type:"moveStop" as const,cid:entry?.cid??actor.cid}};
}
type SavedField={map:{cols:number;rows:number};difficult?:string[];water?:string[];chasm?:string[];combatants:Combatant[]};

function validEntries(stop:MoveStop,move:Travel,actor:Combatant,units:Combatant[]) {
  const entries=stop.journey.entries;
  if (!Array.isArray(entries) || entries.at(-1)?.step!==stop.path.length) return false;
  const field=new Map(units.map(c=>[c.cid,c]));
  const seen=new Set<string>();
  let previous=0;
  for (const {step,cid} of entries) {
    if (!Number.isInteger(step) || step<1 || step<previous) return false;
    if (step!==previous && move.timing==="eachEntry") seen.clear();
    const c=field.get(cid);
    if (seen.has(cid) || !c?.pos || cid===actor.cid || isObjectCid(cid) ||
        sameTeam(actor,c,field)!==(move.attacks[0].target==="ally") ||
        tokenDistance(stop.path[step-1],actor.size,c.pos,c.size)!==0 ||
        tokenDistance(stop.path[step-2]??stop.start,actor.size,c.pos,c.size)===0) return false;
    seen.add(cid);
    previous=step;
  }
  return true;
}

export function validTravel(stop:MoveStop,move:Travel,actor:Combatant,field:SavedField,walls:Set<string>) {
  const {map,difficult,water,chasm,combatants:units}=field;
  const {journey:j,start}=stop;
  const path=[...stop.path,...(stop.remaining??[])];
  if (onEntry(move)) {
    const end=stop.remaining?.at(-1);
    if (!end || !validEntries(stop,move,actor,units)) return false;
    const blocked=new Set(walls);
    if (move.mode!=="fly") for (const cell of chasm??[]) blocked.add(cell);
    if (!validatePath([start,...path],blocked,map.cols,map.rows,actor.size,walls).ok ||
        units.some(c=>c.cid!==actor.cid && c.pos && !isDead(c) && tokenDistance(end,actor.size,c.pos,c.size)===0)) return false;
  } else if (stop.remaining || j.entries) return false;
  if (j.attacked || !Number.isSafeInteger(j.limit) || j.limit<1 || j.spent>j.limit ||
      !!j.target!==(move.avoidOA==="target") || !Array.isArray(j.attempts) ||
      (!path.length || move.avoidOA==="all" || move.mode==="shift" || move.mode==="teleport") && j.attempts.length ||
      ![stop.zones,stop.auras].every(list=>Array.isArray(list) && list.every(s=>typeof s==="string"))) return false;
  if (path.some((p,i)=>!Number.isInteger(p.x) || !Number.isInteger(p.y) || p.x<0 || p.y<0 ||
      p.x+actor.size>map.cols || p.y+actor.size>map.rows ||
      (move.mode!=="teleport" && tokenDistance(i?path[i-1]:start,1,p,1)!==1))) return false;
  if (move.mode==="teleport") return path.length<=1 && j.spent===tokenDistance(start,1,path[0]??start,1);
  const movementModes={...actor.movementModes,fly:move.mode==="fly" || (move.mode==="shift" && !!actor.movementModes?.fly)};
  const terrain=difficultWithAuras(actor,new Set(difficult),units,map.cols,map.rows,walls);
  return j.spent===pathMoveCost(path,terrainCostFor({movementModes},terrain,new Set(water)),actor.size);
}
export type StopMatch=ReturnType<typeof stopMatch>;
