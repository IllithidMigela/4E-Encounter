import {expect, it} from "vitest";
import type {AttackOption} from "../types";
import {assignedSlots, segmentDice} from "../attackPlan";
import {aimTargetSpec, segmentRule, segmentViolation} from "./segmentTargets";

const power = {target:"一个生物",range:"远程 20",multiHits:2} as AttackOption;
const tokens = new Map([
  ["A",{pos:{x:0,y:0},size:1}],
  ["B",{pos:{x:5,y:4},size:1}],
  ["C",{pos:{x:6,y:6},size:1}],
  ["D",{pos:{x:0,y:0},size:2}],
]);
const find = (id:string)=>tokens.get(id);

it("无标注可重复；不同目标及距离各自独立，所有目标两两检查",()=>{
  expect(segmentViolation(segmentRule(power),["A","A"],find)).toBeNull();
  expect(segmentViolation(segmentRule({...power,multiSplit:true}),["A","A"],find)).toContain("不同目标");
  expect(segmentViolation({distinct:true},["A","C"],find)).toBeNull();
  const rule=segmentRule({...power,segmentRule:{maxDistance:5}});
  expect(segmentViolation(rule,["A","A"],find)).toBeNull();
  expect(segmentViolation(rule,["A","B"],find)).toBeNull();
  expect(segmentViolation(rule,["D","C"],find)).toBeNull();
  expect(segmentViolation(rule,["A","B","C"],find)).toContain("相距 6 格，超过 5 格");
  expect(segmentViolation(rule,["A","missing"],find)).toContain("离场");
});

it("只为固定段数的个体攻击逐段选人，单段、条件多重及区域仍沿用目标词条",()=>{
  expect(aimTargetSpec(power).perSegment).toBe(true);
  expect(aimTargetSpec({...power,segmentRule:{distinct:true}})).toMatchObject({min:2,max:2});
  for(const changes of [{multiHits:1},{multiCond:true},{range:"近程爆发 2"},{target:"每个敌人"}])
    expect(aimTargetSpec({...power,...changes}).perSegment).toBeUndefined();
});

it("一段只对应一个预掷位置，重复、分打和交错分配保留原段号",()=>{
  for(const order of [["A","A"],["A","B"],["A","B","A"]]) {
    const slots = assignedSlots([...new Set(order)],order.length,order)!;
    expect(segmentDice(slots)).toEqual(order.map((cid,index)=>({cid,index})));
    order.forEach((cid,i)=>expect(slots.get(cid)).toContain(i));
  }
});

it("借机剔除目标时不补掷、不转让段号，拒绝缺段和错配",()=>{
  const order=["A","B","A"];
  const a={cid:"A",segments:[{n:1},{n:3}]};
  const kept=assignedSlots(["A"],3,order,[a])!;
  expect(segmentDice(kept)).toEqual([{cid:"A",index:0},{cid:"A",index:2}]);
  expect(assignedSlots(["A"],3,order,[{...a,segments:[{n:1},{n:2}]}])).toBeNull();
  expect(assignedSlots(["A"],3,order)).toBeNull();
  expect(assignedSlots(["A","B"],2,order)).toBeNull();
});
