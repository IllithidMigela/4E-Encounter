import {reachableCells} from "./effectLine";
import type {Combatant,Zone} from "../types";
import {affectedIn,burstCells,closeBurstCells} from "../engine";

export type AreaSpec=NonNullable<Zone["manualArea"]>;
export function areaCells(spec:AreaSpec,pos:{x:number;y:number},cols:number,rows:number,walls?:ReadonlySet<string>){
  const cells=spec.mode==="burst"?burstCells(pos,spec.radius,cols,rows):closeBurstCells(pos,spec.size,spec.radius,cols,rows);
  return walls ? reachableCells(pos,spec.mode==="burst"?1:spec.size,cells,walls) : cells;
}
export function liveAreas(zones:Zone[],all:Combatant[],cols:number,rows:number,walls?:ReadonlySet<string>){
  return zones.map(z=>{
    if(z.manualArea?.mode!=="aura")return z;
    const owner=all.find(c=>c.cid===z.ownerCid);
    return {...z,cells:owner?.pos?[...areaCells({...z.manualArea,size:owner.size},owner.pos,cols,rows,walls)]:[]};
  });
}
export function areaReminders(zones:Zone[],actor?:Combatant){
  if(!actor?.pos)return [];
  return zones.flatMap(z=>{
    if(!z.manualArea || z.manualArea.timing==="none" || !affectedIn([actor],new Set(z.cells)).length)return [];
    return ["回合"+(z.manualArea.timing==="start"?"开始":"结束")+" · "+z.source.name+(z.effect.kind==="manual"?" · "+z.effect.raw:"")];
  });
}
