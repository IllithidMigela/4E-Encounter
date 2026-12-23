import {sameTeam} from "../engine";
import {canAct} from "./conditionRules";
import {powerPayment} from "./declaration";
import {spendAction,freshActionBudget} from "./resolve";
import type {OAProvoker,TriggerCtx} from "./triggers";

export type ProtectionChoice = {owner:string; power:string; x:number; y:number; reason:string};

/** DM 确认触发、距离与瞬移规则。这里只执行已裁决的单次位移。 */
export function planProtection(ctx:TriggerCtx, actorId:string, activeId:string|undefined,
  choice:ProtectionChoice, enforceBudget:boolean){
  if(!choice.reason.trim()) return "请记录允许本次保护位移的依据";
  const result=inspectDestination(ctx,actorId,activeId,choice,enforceBudget);
  return typeof result==="string"?result:{...result,reason:choice.reason.trim()};
}

/** Review the landing before the DM supplies the ruling. Does not pay or move. */
export function inspectDestination(ctx:TriggerCtx,actorId:string,activeId:string|undefined,
  choice:Omit<ProtectionChoice,"reason">,enforceBudget:boolean){
  const byId=new Map(ctx.combatants.map(c=>[c.cid,c]));
  if(ctx.combatants.filter(c=>c.cid===actorId).length!==1 ||
    ctx.combatants.filter(c=>c.cid===choice.owner).length!==1)return "行动者或保护者缺失或重复";
  const target=byId.get(actorId), owner=byId.get(choice.owner);
  if(!target?.pos || target.hp<=0 || !canAct(target).ok) return "原行动者已失效";
  if(!owner?.pos || owner===target || !sameTeam(owner,target,byId)) return "必须由在场的另一名盟友发动";
  if(owner.cid===activeId || owner.hp<=0 || !canAct(owner).ok ||
    owner.conditions.some(k=>k==="dazed" || k==="surprised" || k==="helpless")) return "保护者当前无法使用即时动作";
  const powers=owner.attacks.filter(p=>p.key===choice.power);
  if(powers.length!==1 || powers[0].kind!=="immediate" || !choice.power.trim()) return "即时威能缺失或编号重复";
  const power=powers[0];
  const payment=powerPayment(power,owner.powerUses);
  if(payment.status==="exhausted") return "保护威能次数不足";
  const budget=enforceBudget ? spendAction(owner.actionBudget??freshActionBudget(),"immediate") : undefined;
  if(budget===null) return "即时动作已用完";
  const {x,y}=choice, size=target.size;
  if(![x,y,size].every(Number.isSafeInteger) || size<1 || x<0 || y<0 ||
      x+size>ctx.cols || y+size>ctx.rows) return "落点越界";
  if(x===target.pos.x && y===target.pos.y) return "落点与原位相同";
  for(let dx=0;dx<size;dx++)for(let dy=0;dy<size;dy++)
    if(ctx.obstacles.has((x+dx)+","+(y+dy)))return "落点有障碍";
  if(ctx.combatants.some(c=>c!==target && c.pos && x<c.pos.x+c.size && x+size>c.pos.x &&
    y<c.pos.y+c.size && y+size>c.pos.y))return "落点已被占用";
  return {target,owner,power,payment,budget,from:target.pos,to:{x,y}};
}

/** Retain original order, with the current origin and power, never a newly adjacent enemy. */
export function retainedOpportunities(original:OAProvoker[],eligible:OAProvoker[]){
  return original.flatMap(p=>{
    const match=eligible.find(e=>e.enemyCid===p.enemyCid && e.power.key===p.power.key);
    return match?[match]:[];
  });
}
