import {expect,it} from "vitest";
import {recheckAttack} from "./recheckAttack";
const at=(x:number)=>({pos:{x,y:1},size:1});
it("中断位移后重查触及、射程和地图障碍",()=>{
  expect(recheckAttack("近战1",at(1),at(2),new Set())).toBeUndefined();
  expect(recheckAttack("近战1",at(1),at(3),new Set())).toContain("触及");
  expect(recheckAttack("远程10",at(1),at(5),new Set(["3,1"]))).toContain("效果线");
  expect(recheckAttack("远程10",at(1),at(12),new Set())).toContain("射程");
});
it("区域按原中心分别检查施法距离和目标覆盖",()=>{
  const check=(x:number,y:number)=>recheckAttack("区域10爆发2",at(x),at(y),new Set(),at(11).pos);
  expect(check(1,13)).toBeUndefined();
  expect(check(0,13)).toContain("施法距离");
  expect(check(1,14)).toContain("离开区域");
});

it("相同距离的目标需仍在原近程冲击格内，大型目标任一占格命中即可",()=>{
  const cells=new Set(["3,1","4,1","5,1"]);
  const check=(size:number)=>recheckAttack("近程冲击3",at(1),{...at(2),size},new Set(),at(1).pos,cells);
  expect(check(1)).toContain("冲击");
  expect(check(2)).toBeUndefined();
});
