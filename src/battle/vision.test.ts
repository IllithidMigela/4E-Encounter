import { expect, it } from "vitest";
import type { Combatant, FogLevel } from "../types";
import { visionBetween } from "./vision";

const subject = (x:number,vision="")=>({pos:{x,y:1},size:1,unit:{vision} as Combatant});
const check = (f:FogLevel,vision="",x=3)=>visionBetween(subject(0,vision),subject(x),new Set(),{[x+",1"]:f});

it("重雾相邻部分隐蔽，远处全隐蔽",()=>{
  expect(check("heavy","",1).conceal).toBe("partial");
  expect(check("heavy").line).toBeNull();
  expect(check("light").conceal).toBe("partial");
});
it("特殊视觉按光照和盲视范围生效",()=>{
  expect(check("dim").conceal).toBe("partial");
  expect(check("dim","昏暗视觉").conceal).toBeUndefined();
  expect(check("dark","昏暗视觉").conceal).toBe("total");
  expect(check("dark","黑暗视觉").line).toBeTruthy();
  expect(check("heavy","黑暗视觉").conceal).toBe("total");
  expect(check("heavy","盲视 3").line).toBeTruthy();
  expect(check("heavy","盲视 2").line).toBeNull();
});
it("透明墙可见，实墙挡住盲视",()=>{
  const wall=new Set(["1,0","1,1","1,2"]);
  expect(visionBetween(subject(0,"盲视 5"),subject(3),wall,{}).line).toBeNull();
  wall.add("T1,1");
  expect(visionBetween(subject(0),subject(3),wall,{}).line).toBeTruthy();
});
