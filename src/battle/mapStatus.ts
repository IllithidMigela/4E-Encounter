import type {Combatant} from "../types";
import {markerOf} from "./manualResponses";

export function mapLinks(all:Combatant[],focus?:string){
  const sources=new Set<string>(),targets=new Map<string,string[]>();
  if(focus)for(const c of all){
    if(!c.pos)continue;
    function link(id:string|undefined,label:string){
      if(!id || id===c.cid)return;
      if(c.cid===focus)sources.add(id);
      if(id===focus)targets.set(c.cid,[...targets.get(c.cid)??[],label]);
    }
    link(markerOf(c,all)?.cid,"标记");
    if(c.summoned)link(c.summonerCid,"召唤");
    for(const e of c.effects??[])link(e.manualTimer?.source,e.label);
    for(const k of c.conditions){
      if(k!=="marked")link(c.condUntil?.[k]?.appliedBy,k);
    }
  }
  return {sources,targets};
}

export function mapBadges(c:Combatant){
  const badges:{text:string;tone:string}[]=[];
  const add=(text:string,tone="harm")=>badges.push({text,tone});
  if(c.conditions.includes("dying"))add("濒");
  if(c.conditions.includes("marked"))add("标","mark");
  const held=c.effects?.filter(e=>e.label==="擒抱").length??0;
  if(held)add("擒","hold");
  for(const od of c.ongoingDamage??[])add("伤"+od.value,"damage");
  for(const k of c.conditions)if(k!=="bloodied" && k!=="marked" && k!=="dying")add(k);
  for(const e of c.effects??[])if(e.label!=="擒抱")add(e.label.slice(0,2),e.kind==="note"?"note":"buff");
  if(c.regeneration && c.regeneration>0)add("再"+c.regeneration,"buff");
  const limit=Math.min(6,Math.max(3,c.size*3));
  return badges.length<=limit?badges:[...badges.slice(0,limit-1),{text:"+"+(badges.length-limit+1),tone:"more"}];
}
