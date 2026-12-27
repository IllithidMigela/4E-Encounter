import { buildPath, isDead, sameTeam, terrainCostFor, tokenDistance, type Point } from "../engine";
import type { AttackOption, Combatant, FogLevel } from "../types";
import { canAct, canMove } from "./conditionRules";
import { insideEdge } from "./edgeWall";
import { visionBetween } from "./vision";
import { powerAction } from "./powerEntry";

type Field = {
  cols:number; rows:number; combatants:Combatant[];
  obstacles:Set<string>; chasm:Set<string>; traps:Set<string>;
  difficult:Set<string>; water:Set<string>; fog:Record<string,FogLevel>;
};

/** 选格时按现状复算。快步按移动力寻路，瞬移只检查视线和落点。 */
export function planSelfMove(actor:Combatant, attack:AttackOption, dest:Point, field:Field) {
  const move = attack.selfMove;
  const from = actor.pos;
  if (!move || !from || actor.hp <= 0 || !canAct(actor).ok ||
      !Number.isSafeInteger(move.distance) || move.distance < 1) return "当前不能使用此移动威能。";
  const payment = powerAction(actor,attack,true);
  if (!payment?.budget) return "没有可用动作。";
  const {cols,rows,combatants,obstacles,chasm,traps,difficult,water,fog} = field;
  const {x,y} = dest, size = actor.size;
  const distance = tokenDistance(from,1,dest,1);
  if (!distance || distance > move.distance || x<0 || y<0 || x+size>cols || y+size>rows ||
      insideEdge(obstacles,x,y,size)) return "请选择范围内足够容纳棋子的其他空格。";
  const others = combatants.filter(c=>c.cid!==actor.cid && c.pos && !isDead(c));
  if (others.some(c=>tokenDistance(c.pos!,c.size,dest,size)===0)) return "落点已被占据。";
  const budget = payment.budget;
  if (move.kind==="teleport") {
    for (let i=x;i<x+size;i++) for (let j=y;j<y+size;j++) {
      const key = i+","+j;
      if (obstacles.has(key)) return "瞬移落点被阻挡。";
      if (chasm.has(key) || traps.has(key)) return "危险落点请交 DM 裁决。";
    }
    if (actor.conditions.includes("blinded") ||
        !visionBetween({pos:from,size,unit:actor},{pos:dest,size},obstacles,fog).line)
      return "必须能看见瞬移落点。";
    return {kind:"teleport",budget,distance} as const;
  }
  if (!canMove(actor).ok || actor.conditions.includes("prone")) return "当前状态不能快步。";
  const blocked = new Set(obstacles);
  if (!actor.movementModes?.fly) for (const key of chasm) blocked.add(key);
  const teams = new Map(combatants.map(c=>[c.cid,c]));
  for (const c of others) {
    if (!c.pos || sameTeam(c,actor,teams)) continue;
    for (let i=0;i<c.size;i++) for (let j=0;j<c.size;j++) blocked.add((c.pos.x+i)+","+(c.pos.y+j));
  }
  const path = buildPath(from,dest,move.distance,cols,rows,blocked,obstacles,terrainCostFor(actor,difficult,water),size);
  if (path.limited || !path.path.length) return "路径受阻或超出快步距离。";
  return {kind:"shift",budget,...path} as const;
}
