import {expect,it} from "vitest";
import type {Combatant} from "../types";
import {tasks,settleTask} from "./ManualTurn";
const pc={kind:"pc",hp:25,maxHp:30,bloodied:15,tempHp:2,conditions:[],ongoingDamage:[{type:"fire",value:5,saveOn:"end"}]} as unknown as Combatant;
it("持续伤害只执行一次，失败后下轮再提醒",()=>{
  const [damage,save]=tasks(pc,1);
  const next=settleTask(pc,1,damage,"5");
  expect([next.hp,next.tempHp,pc.hp]).toEqual([22,0,25]);
  expect(settleTask(next,1,damage,"5")).toBe(next);
  const failed=settleTask(next,1,save,"失败");
  expect(tasks(failed,1)).toHaveLength(0);
  expect(tasks(failed,2)).toHaveLength(2);
  expect(settleTask(failed,2,save,"成功").ongoingDamage).toEqual([]);
});
it("本回合新增的持续伤害只提示结束豁免",()=>{
  expect(tasks({...pc,manualTurn:{round:1,done:[],opening:[]}},1).map(t=>t.kind)).toEqual(["save"]);
});
it("再生不溢出，充能仅恢复指定威能",()=>{
  const actor:Combatant={...pc,ongoingDamage:[],regeneration:10,powerUses:{a:1,b:1},attacks:[{freq:"充能",key:"a",name:"充能威能",kind:"minor",range:"",target:"",attack:null,defense:"ac",damageExpr:"",effectText:""}]};
  const [regen,charge]=tasks(actor,1);
  expect(settleTask(actor,1,regen,"10").hp).toBe(30);
  expect(settleTask(actor,1,charge,"充能成功").powerUses).toEqual({a:0,b:1});
});
