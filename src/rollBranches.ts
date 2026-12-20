import type { FlowNode } from "./core/nodes";
import { RollHistory, type RollEvent } from "./rollHistory";

export interface RollBranch { id:string; nodes: FlowNode[] }

export function forkTimeline(nodes:FlowNode[], ids:Set<number>):RollBranch | undefined {
  const cut=nodes.findIndex(n=>n.undoUnitId!==undefined && ids.has(n.undoUnitId));
  if(cut<0)return;
  return {id:crypto.randomUUID(),nodes:nodes.slice(cut)};
}

/** 重复编号无法唯一指向来源。保留文本供核查，但不允许继承。 */
export function readBranches(value:unknown):RollBranch[] {
  if(!Array.isArray(value))return [];
  const seen=new Set<string>(),ambiguous=new Set<string>();
  for(const b of value){
    if(typeof b?.id!=="string")continue;
    if(seen.has(b.id))ambiguous.add(b.id);
    seen.add(b.id);
  }
  return value.flatMap(b=>{
    if(!b || !Array.isArray(b.nodes) || !b.nodes.length)return [];
    const unsafe=typeof b.id!=="string" || !b.id || /[/:]/.test(b.id) || ambiguous.has(b.id);
    const nodes=b.nodes.map((n:FlowNode,i:number)=>{
      const valid=Number.isSafeInteger(n?.round) && n.round>=0 && typeof n.label==="string";
      if(!valid || !Array.isArray(n.steps))return {
        id:"invalid-"+i,round:0,kind:"system" as const,label:"旧节点格式异常，无法恢复",steps:[]};
      return {...n,steps:n.steps.map(step=>{
        if(typeof step?.label!=="string")return {label:"旧步骤格式异常，无法恢复"};
        if(unsafe || (step.dice!==undefined && !Array.isArray(step.dice)))
          return {label:"[仅供查看] "+step.label};
        return step;
      })};
    });
    return [{id:unsafe?crypto.randomUUID():b.id,nodes}];
  });
}

export function priorAttacks(branches:RollBranch[],actor:string,power:string){
  return branches.slice().reverse().flatMap(b=>b.nodes.flatMap((n,i)=>n.steps.flatMap((step,j)=>{
    const dice=step.dice;
    if(!Array.isArray(dice)||!dice.length||dice[0]?.actor!==actor||dice[0]?.power!==power)return [];
    return [{id:b.id+"/"+i+"/"+j,round:n.round,label:step.label,dice}];
  })));
}

export function recoverAttack(events:RollEvent[]){
  if(!events.length)throw Error("无攻击骰记录");
  for(const e of events){
    const key=JSON.parse(e.key);
    if(e.actor!==events[0].actor || e.power!==events[0].power || e.reactionKey ||
      !Array.isArray(key) || !(key.length===1 && key[0]==="共享伤害" ||
      key.length===3 && ["攻击","伤害"].includes(key[0]) && typeof key[1]==="string" &&
      key[1].length>0 && Number.isSafeInteger(key[2]) && key[2]>0))
      throw Error("攻击骰标识无效");
  }
  return RollHistory.restore(events);
}
