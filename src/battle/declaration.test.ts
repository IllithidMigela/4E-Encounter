import { expect, it } from "vitest";
import { paidUses, paymentIntact, type PowerRecord, PowerDeclarations, powerPayment, planTriggeredUses } from "./declaration";

it.each(["每日","遭遇","充能 5–6"])("%s 宣告时扣次，中断无需等待伤害结算",freq=>{
  const ledger=new PowerDeclarations(), power={key:"a",freq}, intent={};
  expect(ledger.declare(intent,power)).toMatchObject({status:"accepted",count:1});
  expect(ledger.declare(intent,power).status).toBe("duplicate");
  expect(ledger.declare({},power,{a:1}).status).toBe("exhausted");
});
it("复核须属于原宣告，不能借用响应者的次数或重放已结束的攻击",()=>{
  const actor={cid:"a",powerUses:{ice:1}}
  const record:PowerRecord={id:"declaration",actor:"a",key:"ice",targets:["t"],outcome:"declared",
    moment:{round:1,phase:"action",version:2,branch:"b",encounter:"e"},
    charges:[{role:"original",actor:"a",key:"ice",before:0,after:1,limit:2},
      {role:"opportunity",actor:"t",key:"bite",before:1,after:2,limit:2}]}
  expect(paymentIntact(record,actor,"ice")).toBe(true)
  expect(paymentIntact(record,{...actor,cid:"t"},"ice")).toBe(false)
  expect(paymentIntact(record,actor,"bite")).toBe(false)
  expect(paymentIntact(record,{cid:"a",powerUses:{ice:2}},"ice")).toBe(false)
  expect(paymentIntact({...record,outcome:"resolved"},actor,"ice")).toBe(false)
})

it("每遭遇多次独立计数，随意无次数",()=>{
  const ledger=new PowerDeclarations(), power={key:"p",freq:"每遭遇2次"};
  expect(ledger.declare({},power,{p:1})).toMatchObject({count:2});
  expect(ledger.declare({},power,{p:2}).status).toBe("exhausted");
  expect(ledger.declare({},{key:"w",freq:"随意"})).toMatchObject({status:"accepted",count:undefined});
});

const trigger=(enemyCid:string,freq="遭遇")=>({
  provoker:{enemyCid,power:{key:"p",freq}},hit:false,damage:0
});

it("命中与否不影响扣次，按发动顺序剔除离场、重复、已耗尽的结果",()=>{
  const a=trigger("a"), b=trigger("b","随意");
  const actors=[{cid:"a"},{cid:"b"},{cid:"c",powerUses:{p:1}}];
  const plan=planTriggeredUses([b,a,trigger("a","随意"),trigger("c"),trigger("gone")],actors);
  expect(plan.accepted).toEqual([b,a]);
  expect(plan.charges).toEqual([{cid:"a",key:"p",count:1,limit:1}]);
  expect(plan.rejected.map(r=>r.reason)).toEqual(["重复发动","威能次数不足或无效","发动者已离场"]);
  expect(actors[0].powerUses).toBeUndefined();
});

it("关闭动作预算仍须按批次累计有限次数，重复提交同一触发不再计次",()=>{
  const next=()=>trigger("a","每遭遇3次"), first=next();
  const uses={p:1};
  const result=planTriggeredUses([first,{...first},next(),next()],[{cid:"a",powerUses:uses}],false);
  expect(result.accepted).toHaveLength(2);
  expect(result.charges.map(c=>c.count)).toEqual([2,3]);
  expect(result.rejected.map(r=>r.reason)).toEqual(["重复发动","威能次数不足或无效"]);
  expect(uses.p).toBe(1);
});

it("缺失键或计数异常不得消耗或放行有限威能",()=>{
  for(const count of [-1,NaN,1.5,Infinity])
    expect(powerPayment({key:"p",freq:"每日"},{p:count}).status).toBe("exhausted");
  expect(powerPayment({key:" ",freq:"遭遇"}).status).toBe("exhausted");
  expect(powerPayment({key:"constructor",freq:"遭遇"})).toMatchObject({count:1});
});

it.each(["opportunity","immediate"] as const)("提交时再次核对 %s，不扣失效者次数",slot=>{
  const actors=[{cid:"a",actionBudget:{standard:true,move:true,minor:true,[slot]:false}},{cid:"b"}];
  const items=[trigger("a","每日"),trigger("b","每日")];
  const plan=planTriggeredUses(items,actors,true,slot);
  expect(plan.accepted).toEqual([items[1]]);
  expect(plan.rejected[0].reason).toContain("已用完");
  expect(plan.charges.map(c=>c.cid)).toEqual(["b"]);
  expect(planTriggeredUses(items,actors,false,slot).charges).toHaveLength(2);
  expect(planTriggeredUses(items,actors,true,slot==="immediate"?"opportunity":"immediate").charges).toHaveLength(2);
});

it("轮限与充能同时检查，孤立重置任一项不能重复发动",()=>{
  const power={key:"p",freq:"充能 5,6",roundLimit:1};
  const ledger=new PowerDeclarations();
  const payment=ledger.declare({},power,{},2);
  if(payment.status!=="accepted")throw Error(payment.status);
  const used=paidUses({},payment);
  expect(used.p).toBe(1);
  expect(powerPayment(power,used,3)).toMatchObject({status:"exhausted",scope:"frequency"});
  expect(powerPayment(power,{...used,p:0},2)).toMatchObject({status:"exhausted",scope:"round"});
  expect(powerPayment(power,{...used,p:0},3).status).toBe("accepted");
  expect(powerPayment(power,{},2).status).toBe("accepted");
  expect(powerPayment(power).status).toBe("exhausted");
});
