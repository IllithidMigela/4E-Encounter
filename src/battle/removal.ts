import { isDead, tokenDistance, type Point } from "../engine";
import type { Combatant, RemovalRule, RemovalState } from "../types";
import { insideEdge } from "./edgeWall";
import { effectLine } from "./effectLine";
import { adjacentOrigins } from "./selfMove";

export function removeFromPlay(source:Combatant,target:Combatant,powerKey:string,rule:RemovalRule):Combatant|undefined {
  const unit=rule.subject==="target"?target:source;
  if (!source.pos || !target.pos || source.removal || target.removal || source.cid===target.cid ||
      isDead(unit)) return;
  return {...unit,pos:null,removal:{rule,sourceId:source.cid,targetId:target.cid,powerKey,origin:{...unit.pos!}}};
}

export function anchorId(r:RemovalState) {
  return r.rule.subject==="source"?r.targetId:r.sourceId;
}

export type RemovalEnd = "effect" | "release" | {escape:number} | {save:number} | "turnEnd";

/** 结束和落地分开。等待选格时不再受期间伤害，也不再触发豁免。 */
export function endRemoval(unit:Combatant,anchor:Combatant|undefined,event:RemovalEnd):Combatant {
  const r=unit.removal;
  if (!r || r.ended || (anchor && anchor.cid!==anchorId(r))) return unit;
  const {rule}=r;
  if (event==="release" && !rule.freeRelease) return unit;
  if (typeof event==="object" && ("escape" in event
      ? !rule.escapeDC || !(event.escape>=rule.escapeDC)
      : !rule.saveOn || !(event.save>=10))) return unit;
  if (event==="turnEnd") {
    if (!rule.turns) return unit;
    if (rule.turns>1) return {...unit,removal:{...r,rule:{...rule,turns:rule.turns-1}}};
  }
  const ended=anchor?.pos ? {anchor:{...anchor.pos,size:anchor.size}} : {};
  return {...unit,removal:{...r,ended}};
}

/** 同一来源的共同豁免解除或锚点生命归零。手动解除、自动结算共享检查。 */
export function checkRemoval(unit:Combatant,anchor:Combatant|undefined):Combatant {
  const r=unit.removal;
  if (!r || r.ended || !anchor) return unit;
  const link=r.rule.linkedSave;
  if ((r.rule.death && isDead(anchor)) || (r.rule.zeroHp && anchor.hp<=0) || (link && !anchor.ongoingDamage?.some(od=>
      od.sourceId===r.sourceId && od.type===link.type && od.linkedCondition===link.condition)))
    return endRemoval(unit,anchor,"effect");
  return unit;
}

type Field = {cols:number;rows:number;obstacles:Set<string>;combatants:Combatant[]};
export function returnSquares(c:Combatant,field:Field):Point[] {
  const r=c.removal;
  if (!r?.ended) return [];
  const {cols,rows,obstacles,combatants}=field;
  const {anchor}=r.ended;
  const dest=r.rule.returnTo;
  const choices:Point[]=[];
  if (dest==="adjacent") {
    if (!anchor) return [];
    for (const cell of adjacentOrigins({pos:anchor,size:anchor.size},c.size,cols,rows)) {
      const [x,y]=cell.split(",").map(Number);
      if (effectLine(anchor,{x,y},obstacles,anchor.size,c.size)) choices.push({x,y});
    }
  } else choices.push(dest==="original"?r.origin:dest);
  return choices.filter(p=>{
    const {x,y}=p;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x<0 || y<0 || x+c.size>cols || y+c.size>rows ||
        insideEdge(obstacles,x,y,c.size)) return false;
    for (let i=x;i<x+c.size;i++) for (let j=y;j<y+c.size;j++) if (obstacles.has(i+","+j)) return false;
    return !combatants.some(other=>other.cid!==c.cid && other.pos && !isDead(other) &&
      tokenDistance(p,c.size,other.pos,other.size)===0);
  });
}

export function returnToPlay(c:Combatant,field:Field,choice?:Point):Combatant {
  if (!c.removal?.ended || (!choice && c.removal.rule.returnTo==="adjacent")) return c;
  const pos=returnSquares(c,field).find(p=>!choice || p.x===choice.x && p.y===choice.y);
  if (!pos) return c;
  const next={...c,pos:{...pos}};
  delete next.removal;
  return next;
}
