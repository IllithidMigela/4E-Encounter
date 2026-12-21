import type { Combatant,LogEntry } from "../types";

// 仅生成显示副本，导出、撤回和规则结算仍使用原记录。
export function maskBattleLog(log:LogEntry[],all:Combatant[]){
  const hidden=all.filter(c=>c.rosterHidden);
  if (!hidden.length)return log;
  const ids=new Set(hidden.map(c=>c.cid));
  return log.map(e=>{
    const related=ids.has(e.actorId??"") || ids.has(e.turnCid??"") ||
      e.targetIds?.some(cid=>ids.has(cid)) || hidden.some(c=>c.name && e.text.includes(c.name));
    if(!related)return e;
    return {...e,hp:undefined,text:e.text.replace(/#\d+|\d+(?:\.\d+)?/g,v=>v.startsWith("#")?v:"—")};
  });
}
