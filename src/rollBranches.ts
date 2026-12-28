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

/** 纠正时只沿用同轮、同人、同招、同一组目标的有效原骰。新尝试仍然另掷。 */
export function replayableAttack(branches:RollBranch[],round:number,actor:string,power:string,targets:string[],order?:readonly string[]){
  for(const prior of priorAttacks(branches,actor,power)){
    if(prior.round!==round)continue;
    try {
      const book=recoverAttack(prior.dice);
      const ids=new Set(prior.dice.map(e=>JSON.parse(e.key)).filter(k=>k[0]==="攻击").map(k=>k[1]));
      const slots=order?.length ? order.map((id,i)=>[id,i+1]) : targets.map(id=>[id,1]);
      if(ids.size===targets.length && targets.every(id=>ids.has(id)) &&
          slots.every(([id,n])=>book.current(JSON.stringify(["攻击",id,n]))))return prior;
    } catch { /* 损坏的旧分支只可查看 */ }
  }
}

/** 第一份沿用旧键。后续附伤即使骰式相同，也要能各自重掷和恢复。 */
export function riderKey(cid:string,n:number,index:number){
  return JSON.stringify(index ? ["附加伤害",cid,n,index] : ["附加伤害",cid,n]);
}

export function recoverAttack(events:RollEvent[]){
  if(!events.length)throw Error("无攻击骰记录");
  for(const e of events){
    const key=JSON.parse(e.key);
    if(e.actor!==events[0].actor || e.power!==events[0].power || e.reactionKey ||
      !Array.isArray(key) || !(key.length===1 && ["共享伤害","共享重击伤害"].includes(key[0]) ||
      (key.length===3 && ["攻击","伤害","重击伤害","附加伤害"].includes(key[0]) ||
        key.length===4 && key[0]==="附加伤害" && Number.isSafeInteger(key[3]) && key[3]>0) && typeof key[1]==="string" &&
      key[1].length>0 && Number.isSafeInteger(key[2]) && key[2]>0))
      throw Error("攻击骰标识无效");
  }
  return RollHistory.restore(events);
}
