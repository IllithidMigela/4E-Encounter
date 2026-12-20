import { it, expect } from "vitest";
import { arrange, needsChoice, type PhaseItem } from "./phaseOrder";
const a: PhaseItem = {id:"a",label:"再生",source:"角色",scope:"pc"};
const b: PhaseItem = {id:"b",label:"伤害",source:"持续",scope:"pc"};
it("允许放弃可选反应，同时保留原事件供工作流标记",()=>{
  const reaction = {...b,optional:true};
  expect(arrange([a,reaction],{order:["b","a"],declined:["b"]})).toEqual([reaction,a]);
});
it("单项及互不影响的效果自动执行，手动开关只影响同时事件",()=>{
  expect(needsChoice([a],true)).toBe(false);
  const other = {...b,scope:"ally"};
  expect(needsChoice([a,other],false)).toBe(false);
  expect(needsChoice([a,other],true)).toBe(true);
});
it("同对象、未知依赖、可选动作和人工裁决必须确认",()=>{
  for(const items of [[a,b],[a,{...b,scope:undefined}],[{...b,optional:true}],[{...a,manual:true}]])
    expect(needsChoice(items,false)).toBe(true);
});
it("拒绝重复、过期、漏项和放弃必选事件",()=>{
  for(const order of [["a","a"],["a","x"],["b"]])
    expect(arrange([a,b],{order,declined:[]})).toBeNull();
  expect(arrange([a,b],{order:["b","a"],declined:["a"]})).toBeNull();
  expect(arrange([a,b],{order:["b","a"],declined:[]})).toEqual([b,a]);
});

it("回合豁免撤回后必须先决定继承，拒绝失效来源与重复继承",()=>{
  const x={...a,saveSources:[{id:"old",valid:true,face:8}]};
  const choice={order:["a"],declined:[],saves:{a:{id:"old",mode:"correct" as const}}};
  expect(needsChoice([x],false)).toBe(true);
  expect(arrange([x],{...choice,saves:{}})).toBeNull();
  expect(arrange([x],choice)).toEqual([x]);
  const invalid={...a,saveSources:[{id:"old",valid:false,face:0}]};
  expect(arrange([invalid],choice)).toBeNull();
  expect(arrange([invalid],{...choice,saves:{a:{id:"old",mode:"new"}}})).toEqual([invalid]);
  expect(arrange([x,{...x,id:"b"}],{...choice,order:["a","b"],saves:{...choice.saves,b:choice.saves.a}})).toBeNull();
});
