import type { Combatant } from "../../../types"
import { canMove } from "../../../battle/conditionRules"
import { cellKey, gridDistance, inBounds, type GridMap, type Point } from "../../map"
import { forcedSteps, voluntarySteps } from "../../pipeline/move"

export class Halt extends Error {}
export function square(c: Combatant) {
  if (!c.pos || c.size!==1) throw new Halt("样例仅支持已放置的单格单位")
  return c.pos
}

export interface Board {
  units: Combatant[]
  map: GridMap
  walls: Set<string> // 额外标明哪些障碍是墙体，不能从少走一格推断
}

const key = (p: Point)=>cellKey(p.x,p.y)

/** 拉动路径由玩家给出；允许末格是尝试进入的受阻格。快步仅列出合法候选。 */
export function movement(b: Board, mover: Combatant, toward: Combatant) {
  const start = square(mover), goal = square(toward)
  const others = b.units.filter(u=>u.cid!==mover.cid)
  const ctx = {
    inBounds:(p:Point)=>inBounds(b.map,p),
    blockers:b.map.obstacles, occupied:new Set(others.map(u=>key(square(u)))), difficult:b.map.difficult
  }
  function closer(a: Point,p: Point) {
    return Number.isSafeInteger(p.x) && Number.isSafeInteger(p.y) &&
      gridDistance(a,p)===1 && gridDistance(p,goal)<gridDistance(a,goal)
  }
  function pull(distance: number, path?: Point[]) {
    if (!path || path.length!==distance || !path.every((p,i)=>closer(i?path[i-1]:start,p)))
      throw new Halt("需要逐格接近来源的拉动路径")
    const moved = forcedSteps(start,path,ctx)
    const blocked = path[moved.steps.length]
    const stop = moved.reason==="blocked" && b.walls.has(key(blocked)) ? "wall" : moved.reason ?? "complete"
    const blocker = stop==="occupied" ? others.find(c=>key(square(c))===key(blocked))?.cid :
      blocked ? key(blocked) : undefined
    return {...moved,stop,blocker,distance:moved.steps.length}
  }
  function shifts() {
    if (!canMove(mover).ok) return []
    const choices:Point[] = []
    for (let y=start.y-1;y<=start.y+1;y++) for (let x=start.x-1;x<=start.x+1;x++) {
      const p = {x,y}
      if (closer(start,p) && !voluntarySteps(start,[p],"shift",ctx,1).stopped) choices.push(p)
    }
    return choices
  }
  return {pull,shifts}
}
