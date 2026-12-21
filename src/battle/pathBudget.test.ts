import {expect,it} from "vitest";
import {buildPath,cellCostOf} from "../engine";

it("同样步数时绕开困难地形，不把能抵达的终点判为超支",()=>{
  const result=buildPath({x:0,y:1},{x:2,y:1},2,3,3,new Set(),new Set(),cellCostOf(new Set(["1,1"])));
  expect(result.cost).toBe(2);
  expect(result.path.at(-1)).toEqual({x:2,y:1});
  expect(result.path[0].y).not.toBe(1);
});

it("大型棋子按完整占地付费，超出预算时不返回残缺路线",()=>{
  const result=buildPath({x:0,y:0},{x:1,y:0},1,3,2,new Set(),new Set(),cellCostOf(new Set(["2,1"])),2);
  expect(result).toMatchObject({limited:true,path:[]});
});
