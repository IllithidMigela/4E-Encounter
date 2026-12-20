import { expect, it, vi } from "vitest";
import { RollHistory } from "./rollHistory";

it("重算加值、移除再恢复骰子都不会静默重掷",()=>{
  const rng=vi.fn(()=>0.5), b=new RollHistory(rng);
  expect(b.read("火焰","2d6+1")?.total).toBe(9);
  expect(b.read("火焰","2d6+3")?.total).toBe(11);
  b.read("火焰","1d6");
  expect(b.read("火焰","2d6")?.parts).toEqual([4,4]);
  expect(rng).toHaveBeenCalledTimes(2);
});
it.each([["higher",16],["lower",8],["new",8]] as const)("采用规则 %s",(policy,value)=>{
  const b=new RollHistory(()=>0.36);
  const first=b.input("目标甲",16);
  const event=b.reroll("目标甲",policy,"角色威能");
  expect(event.total).toBe(value);
  expect(event.drawn).toEqual([8]);
  expect(event.parent).toEqual(first.id);
  expect(b.read("目标甲","1d20")?.total).toBe(value);
});
it("局部重掷保留其他骰面；快照可序列化且独立",()=>{
  const pool=[0,.5,.99,.3], b=new RollHistory(()=>pool.shift()!);
  b.read("伤害","3d6");
  const saved=b.history();
  expect(b.reroll("伤害","new","仅重掷 1",[0]).parts).toEqual([2,4,6]);
  expect(JSON.parse(JSON.stringify(saved))[0].parts).toEqual([1,4,6]);
  expect(pool).toHaveLength(0);
});
it("纠错保留手填记录，拒绝越界与无依据重掷",()=>{
  const rng=vi.fn(), b=new RollHistory(rng);
  b.input("甲",8); b.input("甲",18);
  expect(b.history().map(e=>e.total)).toEqual([8,18]);
  expect(()=>b.reroll("甲","new","")).toThrow();
  expect(()=>b.input("甲",21)).toThrow();
  expect(rng).not.toHaveBeenCalled();
});

import { describeRoll } from "./rollHistory";
import { maxDamage, parseDiceExpr } from "./dice";

it("外部修改返回值不能篡改历史与取高结果",()=>{
  const b=new RollHistory(()=>0);
  b.input("A",17).parts[0]=2;
  b.current("A")!.total=1;
  const e=b.reroll("A","higher","测试");
  expect(e.total).toBe(17);
  expect(describeRoll(e)).toContain("采用 [17]");
  expect(b.history()[0].parts).toEqual([17]);
});
it("同总值改录单骰仍保留其余骰面",()=>{
  const rng=vi.fn(()=>0.2), b=new RollHistory(rng);
  b.read("A","2d20");
  expect(b.input("A",10).parts).toEqual([10]);
  expect(b.read("A","2d20")?.parts).toEqual([10,5]);
  expect(rng).toHaveBeenCalledTimes(2);
});
it("扩骰途中失败不能留下未记录的骰面",()=>{
  const values=[0,.25,1,.5], b=new RollHistory(()=>values.shift()!);
  b.read("A","1d6");
  expect(()=>b.read("A","3d6")).toThrow();
  expect(b.read("A","2d6")?.drawn).toEqual([4]);
  expect(()=>b.reroll("A","bad" as never,"测试")).toThrow();
  expect(b.history()).toHaveLength(2);
});
it("重击与普通投骰共同拒绝异常数值",()=>{
  for(const expr of ["9007199254740992","1001d6","1d0+3"]){
    expect(parseDiceExpr(expr)).toBeNull();
    expect(maxDamage(expr)).toBe(0);
  }
  expect(maxDamage("2d6+4 火焰")).toBe(16);
});

it("替换与选择保留来源，跨检定或缺少依据时拒绝，不消耗随机数",()=>{
  const rng=vi.fn(()=>0.5), b=new RollHistory(rng);
  const original=b.input("a",9);
  const other=b.input("b",17);
  expect(()=>b.replaceFace("a",11,"")).toThrow();
  expect(()=>b.selectFace("a",other.id,"DM")).toThrow();
  b.replaceFace("a",14,"替换效果");
  b.selectFace("a",original.id,"选择第一次结果");
  const data=JSON.parse(JSON.stringify(b.history()));
  expect(RollHistory.restore(data,rng).current("a")).toMatchObject({operation:"select",selectedFrom:original.id,total:9});
  data[3].selectedFrom=other.id;
  expect(()=>RollHistory.restore(data,rng)).toThrow();
  expect(rng).not.toHaveBeenCalled();
});

it("手填伤害保留为总值，切回自动时沿用原始骰面",()=>{
  const b=new RollHistory(()=>0.5);
  b.read("d","2d6");
  b.amount("d",0,"手填");
  expect(()=>b.amount("d",-1,"手填")).toThrow();
  expect(()=>b.amount("d",Number.MAX_VALUE,"手填")).toThrow();
  const rng=vi.fn();
  const copy=RollHistory.restore(JSON.parse(JSON.stringify(b.history())),rng);
  expect(copy.current("d")).toMatchObject({operation:"amount",total:0,parts:[]});
  expect(copy.read("d","2d6")?.parts).toEqual([4,4]);
  expect(rng).not.toHaveBeenCalled();
});
