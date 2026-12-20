import type { Combatant } from "../types";
import { arrange } from "./phaseOrder";
import { settleOABatch, type OAProvoker, type TriggerCtx } from "./triggers";
import type {RollBranch} from "../rollBranches";
import { RollHistory, type RollEvent } from "../rollHistory";

export function planReactions(list: OAProvoker[], order: number[], declined: number[]) {
  const items = list.map((p,index)=>({
    id:String(index), label:p.power.name, source:p.enemyCid,
    optional:true, p, index, skipped:declined.includes(index)
  }));
  return arrange(items,{order:order.map(String),declined:declined.map(String)});
}

type Kind="move"|"power"|"reaction";
export type ReactionOrigin={id:string;dice:RollEvent[];valid:boolean};
export type ReactionChoice={origin:ReactionOrigin;mode:"new"|"correct"};
function identity(p:OAProvoker,target:string,kind:Kind){
  return JSON.stringify([kind,p.enemyCid,p.power.key,target,kind==="move"?[p.fromCell.x,p.fromCell.y,p.atIndex]:null]);
}

export function priorReactions(branches:RollBranch[],round:number,resolved:ReadonlySet<string>,p:OAProvoker,target:string,kind:Kind){
  const matches:ReactionOrigin[]=[];
  const key=identity(p,target,kind);
  for(const branch of branches.slice().reverse())branch.nodes.forEach((n,i)=>{
    if(n.round!==round)return;
    n.steps.forEach((step,j)=>{
      const id=branch.id+"/"+i+"/"+j;
      const dice=step.dice;
      if(resolved.has(id)||!Array.isArray(dice)||dice[0]?.reactionKey!==key)return;
      let valid=false;
      try{
        const book=RollHistory.restore(dice);
        valid=book.current("攻击")?.expr==="1d20" && dice.every(e=>e.reactionKey===key && (e.key==="攻击" || e.key==="伤害"));
      }catch{ /* 保留旧记录供 DM 改选新尝试 */ }
      matches.push({id,dice,valid});
    });
  });
  return matches;
}

export function settleReactions(plan: NonNullable<ReturnType<typeof planReactions>>,
  mover: Combatant, ctx: TriggerCtx,
  input?: { manualD20: Record<string,string>; manualDmg: Record<string,string> },
  kind:Kind="power", choices:Record<number,ReactionChoice>={}) {
  return plan.flatMap(({p,index,skipped})=>{
    if (skipped) return [];
    const selected=choices[index];
    const reactionKey=identity(p,mover.cid,kind);
    const inherited=selected?.mode==="correct";
    if(selected && (selected.origin.dice[0]?.reactionKey!==reactionKey || (inherited && !selected.origin.valid)))
      throw Error("借机或反应来源不匹配");
    const book=inherited ? RollHistory.restore(selected.origin.dice) : new RollHistory();
    const results = settleOABatch([p], mover, ctx, {
      d20:()=>input ? book.input("攻击",Number(input.manualD20[index])).total : book.read("攻击","1d20")!.total,
      damage:expr=>{
        const t=(input?.manualDmg[index] ?? expr ?? "").trim();
        return t ? book.read("伤害",t)?.total ?? 0 : 0;
      }
    }).results;
    return results.map(r=>({...r, rolls:book.history().map(e=>({...e,reactionKey,branch:selected?.origin.id,choice:selected?.mode})), manualDamage:input?.manualDmg[index]}));
  });
}
