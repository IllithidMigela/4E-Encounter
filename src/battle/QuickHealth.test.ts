import {expect,it} from "vitest";
import type {Combatant} from "../types";
import {previewHealth} from "./QuickHealth";
const c={kind:"pc",hp:20,maxHp:30,bloodied:15,tempHp:5,conditions:[]} as unknown as Combatant;
it("快速扣血使用最终伤害且预览不改原棋子",()=>{
  const n=previewHealth(c,"伤害",12);
  expect([n.hp,n.tempHp,n.conditions]).toEqual([13,0,["bloodied"]]);
  expect([c.hp,c.tempHp,c.conditions]).toEqual([20,5,[]]);
});
it("治疗不超过上限，临时生命取高，拒绝小数和负数",()=>{
  expect(previewHealth(c,"治疗",20).hp).toBe(30);
  expect(previewHealth(c,"临时生命",2).tempHp).toBe(5);
  expect(previewHealth(c,"临时生命",8).tempHp).toBe(8);
  for(const n of [-1,1.2,NaN,Infinity])expect(previewHealth(c,"伤害",n)).toEqual(c);
});
