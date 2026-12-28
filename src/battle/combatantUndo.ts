import type { Combatant, UndoUnit } from "../types";
import { anchorId } from "./removal";

/** 同一操作若使来源死亡或离场，其定时灵气也须由同一个撤回单元恢复。 */
export function snapshotBefore(unit: UndoUnit, combatants: Combatant[], cid: string) {
  for (const c of combatants) {
    if (unit.before[c.cid]) continue;
    if (c.cid === cid || (c.removal && anchorId(c.removal)===cid) || c.effects?.some(e => e.aura?.ownerCid === cid)) {
      unit.before[c.cid] = {...c, conditions:[...c.conditions]};
    }
  }
}

/** 按操作前快照恢复受影响的棋子，离场的灵气来源插回原位。 */
export function restoreCombatants(current: Combatant[], restore: ReadonlyMap<string,Combatant>,
  returning: ReadonlyMap<string,{row:number}>) {
  const next = current.map(c => restore.get(c.cid) ?? c);
  for (const [id,slot] of [...returning].sort((a,b)=>a[1].row-b[1].row)) {
    const owner = restore.get(id);
    if (owner && !next.some(c=>c.cid===id)) next.splice(slot.row,0,owner);
  }
  return next;
}
