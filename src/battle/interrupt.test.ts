import {expect,it,vi} from "vitest";
import {BattleBus} from "./events";
import {createWorld,executeWorkflow} from "../flow/runtime";
import type {Workflow} from "../flow/types";
import {applyOaDamage, settleOABatch} from "./triggers";
import type {Combatant,AttackOption} from "../types";

it("互相反伤仅报告一次，下一条独立事件不受影响",()=>{
  const bus=new BattleBus(), report=vi.fn();
  bus.onLimit(report);
  const off=bus.on(e=>{
    if(e.type==="takeDamage") bus.emit({...e,source:e.cid,cid:e.source!});
  });
  bus.emit({type:"takeDamage",cid:"a",source:"b",amount:1});
  expect(report).toHaveBeenCalledTimes(1);
  expect(report.mock.calls[0][0].length).toBe(25);
  off();
  const listener=vi.fn();
  bus.on(listener);
  bus.emit({type:"turnEnd",cid:"a",round:1});
  expect(listener).toHaveBeenCalledOnce();
});

function run(steps:Workflow["steps"]){
  const rng=vi.fn(()=>0.5);
  const wf:Workflow={name:"验收",id:"qa",trigger:"manual",steps};
  return {...executeWorkflow(createWorld(),wf,{source:"pc1",target:"m1",rng}),rng};
}
it("双层遍历超限不提交前置伤害，也不掷骰",()=>{
  const over=Array(80).fill("m1");
  const result=run([{op:"dealDamage",expr:"1d6",target:"m1"},
    {op:"forEach",over,do:[{op:"forEach",over,do:[{op:"roll",expr:"1d20"}]}]}]);
  expect(result.rng).not.toHaveBeenCalled();
  expect(result.world).toEqual(createWorld());
  expect(result.trace[0].status).toBe("manual");
});
it("失效目标不掷骰，合法目标正常继续",()=>{
  const result=run([{op:"forEach",over:["gone","m1"],do:[{op:"dealDamage",expr:"1d6",target:"$target"}]},
    {op:"dealDamage",expr:"1d6",target:"gone"}]);
  expect(result.rng).toHaveBeenCalledOnce();
  expect(result.trace[0].children[0].status).toBe("manual");
  expect(result.trace[1].status).toBe("manual");
});
it("借机与反应连续扣血，临时生命只吸收一次",()=>{
  const actor={cid:"a",kind:"monster",name:"甲",conditions:[],ac:10,hp:20,tempHp:2,bloodied:10,maxHp:20} as unknown as Combatant;
  const power={name:"反击",defense:"ac",attack:2,damageExpr:"1d8"} as AttackOption;
  const ctx={combatants:[actor,{...actor,cid:"b"}],cols:8,rows:8,obstacles:new Set<string>()};
  const rolls=settleOABatch([{enemyCid:"b",power,atIndex:0,fromCell:{x:1,y:1}}],actor,ctx,{d20:()=>15,damage:()=>6}).results;
  const first=applyOaDamage(actor,rolls,"oa").next;
  expect(first.hp).toBe(16);
  expect(applyOaDamage(first,rolls,"reaction").next.hp).toBe(10);
});
