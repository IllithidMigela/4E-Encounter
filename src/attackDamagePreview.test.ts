import {it,expect} from "vitest";
import {referencedPlan,submittedParts,withSegmentDamage} from "./attackDamagePreview";
import type {AttackSegment} from "./types";
import type {SegStats} from "./attackPlan";
const hit={n:1,hit:true,crit:false,damage:7,damageParts:[3]} as AttackSegment;
const miss={...hit,hit:false};
const base:SegStats={attackBonus:5,defense:"ac",damageExpr:"1d6+4"};
const roll={total:7,parts:[3]};
it("手填半伤只折半一次，不带入旧骰面和自动修正",()=>{
  expect(withSegmentDamage(miss,base,true,false,4,roll,9)).toMatchObject({damage:4,damageParts:[]});
  expect(withSegmentDamage(miss,base,true,true,2,roll)).toMatchObject({damage:4,damageParts:[3]});
  expect(withSegmentDamage(miss,base,false,true,2,roll)).toMatchObject({damage:0,damageParts:[]});
});
it("清空、覆盖、恢复异构引用各段，预览不改写原数据",()=>{
  const refs=[base,{...base,damageExpr:"2d8"}];
  const cleared=referencedPlan(refs,"1d6+4"," ");
  expect(withSegmentDamage(hit,cleared[0],false,true,8,roll)).toMatchObject({damage:0,damageParts:[]});
  expect(referencedPlan(refs,"1d6+4","2d4")[1].damageExpr).toBe("2d4");
  expect(referencedPlan(refs,"1d6+4","1d6+4")[1].damageExpr).toBe("2d8");
  expect(hit.damage).toBe(7);
});
it("共享骰只汇总一次，重击不借用共享骰，失手半伤保留骰面",()=>{
  const rows=[{cid:"X",hit:true,crit:true},{cid:"Y",hit:false,crit:false}];
  const rolls={byTarget:{Y:roll},shared:roll};
  expect(submittedParts(rows,false,false,rolls)).toEqual([]);
  expect(submittedParts(rows,false,true,rolls)).toEqual([3]);
  expect(submittedParts(rows,true,true,rolls)).toEqual([3]);
  expect(submittedParts([...rows,{cid:"Z",hit:true,crit:false}],false,true,rolls)).toEqual([3]);
  expect(submittedParts([{...rows[1],segments:[hit,hit]}],false,true,rolls)).toEqual([3,3]);
});
