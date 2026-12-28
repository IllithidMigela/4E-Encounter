import { buildPath, difficultWithAuras, isDead, sameTeam, terrainCostFor, tokenDistance, type Point } from "../engine";
import type { AttackOption, Combatant, FogLevel } from "../types";
import { removeConditions } from "./resolve";
import { canAct, canMove, prohibited } from "./conditionRules";
import { insideEdge } from "./edgeWall";
import { effectLine } from "./effectLine";
import { visionBetween } from "./vision";
import { powerAction } from "./powerEntry";

export type MoveField = {
  cols:number; rows:number; combatants:Combatant[];
  obstacles:Set<string>; chasm:Set<string>; traps:Set<string>;
  difficult:Set<string>; water:Set<string>; fog:Record<string,FogLevel>;
};

/** 选格时按现状复算。快步按移动力寻路，瞬移只检查视线和落点。 */
export function planSelfMove(actor:Combatant, attack:AttackOption, dest:Point, field:MoveField) {
  const move:AttackOption["selfMove"]=attack.shiftBefore
    ? {kind:"shift",distance:attack.shiftBefore} : attack.selfMove;
  const from = actor.pos;
  if (!move || !from || actor.hp <= 0 || !canAct(actor).ok ||
      !Number.isSafeInteger(move.distance) || move.distance < 1) return "当前不能使用此移动威能。";
  const payment = powerAction(actor,attack,true);
  if (!payment?.budget) return "没有可用动作。";
  const plan=planSegment(actor,move.kind,move.distance,dest,field,move.throughEnemies);
  return typeof plan==="string"?plan:move.kind==="teleport"?
    {kind:"teleport",budget:payment.budget,distance:plan.cost} as const:
    {kind:"shift",budget:payment.budget,...plan} as const;
}

/** 前置快步已付原威能的动作与次数，后续检定沿用原威能身份。 */
export function attackAfterShift(power:AttackOption):AttackOption {
  return {...power,kind:"none",prepaidShift:true,shiftBefore:undefined,freq:undefined,roundLimit:undefined};
}

/** 已通过落点复核且完成费用提交，第一步之前解除自身状态。 */
export function beforeSelfMove(actor:Combatant,attack:AttackOption) {
  const keys=attack.effectSpecs?.flatMap(e=>e.kind==="removeCondition" && e.condition ? [e.condition] : [])??[];
  return removeConditions(actor,keys);
}

/** 已支付动作的后续路段只检查战场、当前状态和剩余移动力。 */
export function planSegment(actor:Combatant,mode:NonNullable<AttackOption["movingAttack"]>["mode"],
  limit:number,dest:Point,field:MoveField,throughEnemies=false,teleporter=actor) {
  if (mode==="shift" && prohibited(actor,"shift")) return "当前不能快步。";
  if (mode==="teleport" && prohibited(actor,"teleport")) return "当前不能瞬移。";
  const from=actor.pos;
  if (!from || actor.hp<=0 || !canAct(mode==="teleport"?teleporter:actor).ok || !Number.isSafeInteger(limit) || limit<1) return "无法继续移动。";
  const {cols,rows,combatants,obstacles,chasm,traps,difficult,water,fog} = field;
  const {x,y} = dest, size = actor.size;
  const distance = tokenDistance(from,1,dest,1);
  if (!distance || distance > limit || x<0 || y<0 || x+size>cols || y+size>rows ||
      insideEdge(obstacles,x,y,size)) return "请选择范围内足够容纳棋子的其他空格。";
  const others = combatants.filter(c=>c.cid!==actor.cid && c.pos && !isDead(c));
  if (others.some(c=>tokenDistance(c.pos!,c.size,dest,size)===0)) return "落点已被占据。";
  if (mode==="teleport") {
    for (let i=x;i<x+size;i++) for (let j=y;j<y+size;j++) {
      const key = i+","+j;
      if (obstacles.has(key)) return "瞬移落点被阻挡。";
      if (chasm.has(key) || traps.has(key)) return "危险落点请交 DM 裁决。";
    }
    if (!teleporter.pos || teleporter.hp<=0 || teleporter.conditions.includes("blinded") ||
        !visionBetween({pos:teleporter.pos,size:teleporter.size,unit:teleporter},{pos:dest,size},obstacles,fog).line)
      return "必须能看见瞬移落点。";
    return {path:[dest],cost:distance,dist:distance,limited:false};
  }
  if (!canMove(actor).ok || actor.conditions.includes("prone")) return mode==="shift"?"当前状态不能快步。":"当前状态不能移动。";
  const blocked = new Set(obstacles);
  const movementModes={...actor.movementModes,fly:mode==="fly" || (mode==="shift" && !!actor.movementModes?.fly)};
  if (!movementModes.fly) for (const key of chasm) blocked.add(key);
  const teams = new Map(combatants.map(c=>[c.cid,c]));
  for (const c of others) {
    if (throughEnemies || !c.pos || sameTeam(c,actor,teams)) continue;
    for (let i=0;i<c.size;i++) for (let j=0;j<c.size;j++) blocked.add((c.pos.x+i)+","+(c.pos.y+j));
  }
  const terrain=difficultWithAuras(actor,difficult,combatants,cols,rows,obstacles);
  const path = buildPath(from,dest,limit,cols,rows,blocked,obstacles,terrainCostFor({movementModes},terrain,water),size);
  if (path.limited || !path.path.length) return mode==="shift"?"路径受阻或超出快步距离。":"路径受阻或超出剩余移动力。";
  return path;
}

export type TeleportSequence = {
  source:string; target:string; power:AttackOption; steps:NonNullable<AttackOption["teleports"]>;
};

export function teleportSequence(power:AttackOption,source:string,target:string,hit:boolean):TeleportSequence|undefined {
  const steps=power.teleports?.filter(s=>!s.when || s.when===(hit?"hit":"miss"));
  if (steps?.length) return {power,source,target,steps};
}

/** 地图按棋子左上格选位。大型棋子的合法邻接起点可以离目标左上格超过一格。 */
export function adjacentOrigins(anchor:Pick<Combatant,"pos"|"size">,size:number,cols:number,rows:number) {
  const cells=new Set<string>();
  if (!anchor.pos) return cells;
  const {x,y}=anchor.pos;
  for (let i=Math.max(0,x-size);i<=Math.min(cols-size,x+anchor.size);i++)
    for (let j=Math.max(0,y-size);j<=Math.min(rows-size,y+anchor.size);j++)
      if (tokenDistance(anchor.pos,anchor.size,{x:i,y:j},size)===1) cells.add(i+","+j);
  return cells;
}

/** 距离从被移动者算，视线由使用威能者提供。被动瞬移不要求目标能行动。 */
export function planTeleportStep(order:TeleportSequence,dest:Point,field:MoveField) {
  const [step,...rest]=order.steps;
  const source=field.combatants.find(c=>c.cid===order.source);
  const mover=field.combatants.find(c=>c.cid===order[step.mover]);
  if (!source?.pos || !mover?.pos) return "瞬移对象已离场，请 DM 核对。";
  const rule=step.destination;
  if ("adjacentTo" in rule) {
    const anchor=field.combatants.find(c=>c.cid===order[rule.adjacentTo]);
    if (!anchor?.pos || tokenDistance(anchor.pos,anchor.size,dest,mover.size)!==1 ||
        !effectLine(anchor.pos,dest,field.obstacles,anchor.size,mover.size)) return "请选择邻接指定生物的落点。";
  }
  const limit="distance" in rule ? rule.distance : Math.max(field.cols,field.rows);
  const plan=planSegment(mover,"teleport",limit,dest,field,false,source);
  if (typeof plan==="string") return plan;
  return {mover,from:mover.pos,to:dest,next:rest.length ? {...order,steps:rest} : undefined};
}
