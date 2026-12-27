import {canSpendAction} from "./resolve";
import { freqKindOf, freqLimitOf } from "../engine";
import type { AttackOption, Combatant } from "../types";

export type PowerCharge = {
  role:"original"|"opportunity"|"reaction"|"protection"|"extra"
  actor:string
  key:string
  before:number
  after:number
  limit:number
}

/** Stored only with the owning undo unit. A suspended action is never a fresh declaration. */
export type PowerRecord = {
  id:string
  moment:import("../core/preview/commit").Moment
  actor:string
  key:string
  targets:string[]
  charges:PowerCharge[]
  outcome:"declared"|"resolved"|"interrupted"|"abandoned"
  reviewed?:boolean
  protection?:{
    owner:string; key:string; reason:string
    from:{x:number;y:number}; to:{x:number;y:number}
    zones:string[]; auras:string[]
    before:{hp:number;tempHp:number}
    landed?:{hp:number;tempHp:number}
    retained?:string[]
  }
  invalidTargets?:string[]
  results?:Array<{
    target:string; hit:boolean; roll:number; damageTotal:number
    hp:number; tempHp:number; hpLoss:number; absorbed:number
  }>
}

export function paymentIntact(record:PowerRecord, actor:Pick<Combatant,"cid"|"powerUses">,key:string){
  if(record.outcome!=="declared" || record.actor!==actor.cid || record.key!==key)return false
  return record.charges.every(c=>c.role!=="original" || actor.powerUses?.[c.key]===c.after)
}

type Power = Pick<AttackOption, "freq" | "key" | "roundLimit">;
type Charge = {key:string;count:number;limit:number};

/** 每轮次数按实际轮号另记。充能、切换行动者都不能抹掉本轮记录，撤回复用原棋子快照。 */
export function powerPayment(power:Power, uses:Record<string,number> = {}, round?:number) {
  const kind = freqKindOf(power.freq);
  const limit = kind === "encounter" ? freqLimitOf(power.freq)
    : kind === "daily" || kind === "recharge" ? 1 : undefined;
  const charges:Charge[] = [];
  const reserve = (key:string, cap:number) => {
    const used = Object.prototype.hasOwnProperty.call(uses,key) ? uses[key] : 0;
    if (!power.key?.trim() || !Number.isSafeInteger(cap) || !Number.isSafeInteger(used) || used < 0 || used >= cap)
      return false;
    charges.push({key,count:used+1,limit:cap});
    return true;
  };
  if (limit !== undefined && !reserve(power.key,limit))
    return {status:"exhausted",scope:"frequency"} as const;
  if (power.roundLimit !== undefined && (!Number.isSafeInteger(round) ||
      !reserve(JSON.stringify(["round",round,power.key]),power.roundLimit)))
    return {status:"exhausted",scope:"round"} as const;
  return {status:"accepted",charges,count:charges[0]?.count,limit:charges[0]?.limit} as const;
}

export function paidUses(uses:Combatant["powerUses"], payment:{charges:Charge[]}) {
  const next = {...uses};
  for (const {key,count} of payment.charges) next[key]=count;
  return next;
}

export class PowerDeclarations {
  private submitted = new WeakSet<object>();

  declare(intent:object, power:Power, uses?:Record<string,number>, round?:number) {
    if (this.submitted.has(intent)) return {status:"duplicate"} as const;
    const payment=powerPayment(power,uses,round);
    if(payment.status==="accepted") this.submitted.add(intent);
    return payment;
  }
}

type Triggered = {provoker:{enemyCid:string;power:Power}};

// 动作预算可以关闭，威能次数仍须逐项累计。失手和零伤害同样消耗。
export function planTriggeredUses<T extends Triggered>(
  results:readonly T[], combatants:readonly Pick<Combatant,"cid"|"powerUses"|"actionBudget">[],
  enforceBudget=true, slot:"opportunity"|"immediate"="opportunity", round?:number
) {
  const budgets=new Map(combatants.map(c=>[c.cid,c.actionBudget]));
  const remaining=new Map(combatants.map(c=>[c.cid,c.powerUses ?? {}]));
  const seen=new Set<Triggered["provoker"]>();
  const actors=new Set<string>();
  const accepted:T[]=[];
  const rejected:{result:T;reason:string}[]=[];
  const charges:{cid:string;key:string;count:number;limit:number}[]=[];
  for(const result of results){
    const {enemyCid:cid,power}=result.provoker;
    const uses=remaining.get(cid);
    if(!uses){ rejected.push({result,reason:"发动者已离场"}); continue; }
    if (enforceBudget && !canSpendAction(budgets.get(cid),slot)) {
      rejected.push({result,reason:slot==="immediate"?"反应动作已用完":"借机动作已用完"});
      continue;
    }
    if(seen.has(result.provoker) || (enforceBudget && actors.has(cid))){
      rejected.push({result,reason:"重复发动"}); continue;
    }
    const payment=powerPayment(power,uses,round);
    if(payment.status==="exhausted"){
      rejected.push({result,reason:"威能次数不足或无效"}); continue;
    }
    seen.add(result.provoker);
    actors.add(cid);
    accepted.push(result);
    for (const charge of payment.charges) charges.push({cid,...charge});
    remaining.set(cid,paidUses(uses,payment));
  }
  return {accepted,rejected,charges};
}
