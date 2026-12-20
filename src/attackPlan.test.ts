import {describe, expect, it} from "vitest";
import {planAttack,splitSlots} from "./attackPlan";
import type {AttackOption} from "./types";

const claw={name:"爪击",attack:5,defense:"ac",damageExpr:"1d6+3"} as AttackOption;
const multi={...claw,attack:null,name:"双击",multiRefs:[{name:"爪击",count:2}]};
describe("多段攻击预检",()=>{
  it.each([Infinity,NaN,-1,0,1.5,1001,"2",null])("拒绝非法次数 %s",value=>{
    expect(typeof planAttack({...claw,multiHits:value as number},[],1)).toBe("string");
    expect(typeof planAttack({...multi,multiRefs:[{name:"爪击",count:value as number}]},[claw],1)).toBe("string");
  });
  it("拒绝越界合计、超大目标组合和注入内部数据",()=>{
    expect(typeof planAttack({...multi,multiRefs:[{name:"爪击",count:999},...multi.multiRefs]},[claw],1)).toBe("string");
    expect(typeof planAttack({...claw,multiHits:1000},[],11)).toBe("string");
    expect(typeof planAttack({...claw,segRefs:[null]} as AttackOption,[],1)).toBe("string");
  });
  it("找不到引用、歧义或损坏引用时不可作为纯效果执行",()=>{
    for(const attacks of [[],[claw,claw],[{...claw,damageExpr:"?"}],[{...claw,attack:NaN}]])
      expect(typeof planAttack(multi,attacks,1)).toBe("string");
  });
  it("引用攻击沿用原威能身份并展开有效攻加和伤害",()=>{
    expect(planAttack(multi,[claw],1)).toMatchObject({name:"双击",attack:5,multiHits:2,
      segRefs:[{attackBonus:5},{damageExpr:"1d6+3"}]});
    expect(planAttack(claw,[],1)).toBe(claw);
  });
});

describe("中断后的分目标段号",()=>{
  const row=(cid:string,n:number)=>({cid,segments:[{n}]});
  it("初次按选择顺序，首目标离场后第二段仍用第二段骰",()=>{
    expect(splitSlots(undefined,2)?.("b",1)).toBe(1);
    const restored=splitSlots(JSON.parse(JSON.stringify([row("b",2)])),2);
    expect(restored?.("b",0)).toBe(1);
    expect(restored?.("c",0)).toBe(2);
  });
  it("重排和多次过滤不转让中间段",()=>{
    const slot=splitSlots([row("c",3),row("a",1)],3);
    expect(slot?.("c",0)).toBe(2);
    expect(slot?.("a",1)).toBe(0);
  });
  it("损坏或冲突的段号不能重新指派",()=>{
    for(const rows of [[row("a",1),row("b",1)],[row("a",2),row("a",1)],[row("x",3)],[row("x",0)],[{cid:"x"}]])
      expect(splitSlots(rows,2)).toBeNull();
  });
});
