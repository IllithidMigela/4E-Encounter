import { RollHistory } from "../rollHistory";

/** 一个来源的一次豁免；重算仅替换修正值。 */
export function saveRoll(key: string, modifier = 0, book = new RollHistory()) {
  const event = book.read(key, "1d20")!;
  return { expr:event.expr, value:event.total, manual:false, event, modifier, total:event.total+modifier };
}

import type { RollBranch } from "../rollBranches";
import type { RollEvent } from "../rollHistory";

export interface SaveSource {
  id:string;
  round:number;
  event:RollEvent;
}

export function priorSaves(branches:RollBranch[],key:string,resolved:ReadonlySet<string>){
  const sources:SaveSource[]=[];
  for(const branch of branches.slice().reverse()){
    branch.nodes.forEach((node,i)=>node.steps.forEach((step,j)=>{
      const id=branch.id+"/"+i+"/"+j;
      if(resolved.has(id)||!Array.isArray(step.dice)||step.dice.length!==1)return;
      const event=step.dice[0];
      if(event?.key!==key || event.expr!=="1d20" || event.operation!=="roll")return;
      sources.push({id,round:node.round,event});
    }));
  }
  return sources;
}

export function replaySave(key:string,modifier:number,source:SaveSource,choice:"correct"|"new",rng=Math.random){
  if(source.event.key!==key || !source.id || !["correct","new"].includes(choice))
    throw Error("豁免来源不匹配");
  if(choice==="correct" && (source.event.expr!=="1d20" || source.event.operation!=="roll"))
    throw Error("原豁免不是单次 d20");
  const book=choice==="correct"?RollHistory.restore([source.event],rng):new RollHistory(rng);
  const check=saveRoll(key,modifier,book);
  return {...check,event:{...check.event,branch:source.id,choice}};
}
