import type {Combatant,GrantedAction} from "../types";
import {clearLinkedCondition,ongoingGroup} from "../engine";

/** 一次豁免只推进一阶。共同终止的状态没有自己的豁免骰。 */
export function ongoingSave(c:Combatant,index:number,ok:boolean):{next:Combatant;grant?:GrantedAction;review?:string} {
  const list=[...c.ongoingDamage??[]];
  const od=list[index];
  if (!od) return {next:c};
  const next={...c,ongoingDamage:list};
  if (ok) {
    list.splice(index,1);
    clearLinkedCondition(next,od);
    return {next};
  }
  const step=od.failures?.[od.failed??0];
  if (!step) return {next:c};
  const updated=list[index]={...od,failed:(od.failed??0)+1};
  if ("grant" in step) return {next,grant:step.grant};
  const condition=step.linkedCondition;
  if (c.conditions.includes(condition)) return {next,review:"同名状态已有来源，请 DM 核对共同豁免。"};
  next.conditions=[...c.conditions,condition];
  updated.linkedCondition=condition;
  next.condUntil={...c.condUntil,[condition]:{at:od.saveOn,manualRemoval:true,appliedBy:od.sourceId,
    saveGroup:ongoingGroup(od),dur:"与持续伤害共同豁免终止"}};
  return {next};
}
