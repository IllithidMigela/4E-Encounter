import { expect, it } from "vitest";
import { readMapTexts, rotateMapTexts } from "./mapTexts";

const notes = [{ id:"a", x:2.25, y:4.5, text:"定身\n豁免结束" }];
it("兼容旧存档并过滤重复和损坏的文字", () => {
  expect(readMapTexts(undefined)).toEqual([]);
  expect(readMapTexts([null,...notes,...notes,{...notes[0],id:"b",x:NaN}])).toEqual(notes);
});
it("多行标注保留格内位置并可逆旋转", () => {
  const saved = readMapTexts(JSON.parse(JSON.stringify(notes)));
  const right = rotateMapTexts(saved,26,17,1);
  expect(right[0]).toMatchObject({x:12.5,y:2.25});
  expect(rotateMapTexts(right,17,26,-1)).toEqual(notes);
});

import { pickPointer, endpoint, arrowPath, type Targets } from "./textPointers";
import type { Combatant } from "../types";

const board:Targets = {
  combatants:[{cid:"a",size:2,pos:{x:4,y:2}} as Combatant],
  obstacles:new Set(["0,1","H3,3","FS1,2:3,4"]),ground:[new Set(["2,0"])],
  fog:{"1,4":"light"},cellColors:{"0,3":"#abcdee"}
};
it("只有棋子、墙段和实际地形可被指向",()=>{
  const hit=(x:number,y:number)=>pickPointer(board,{x,y},"ne")?.target;
  expect(hit(6.5,6.5)).toBeUndefined();
  expect(hit(5.5,3.5)).toBe("token:a");
  expect(hit(.5,1.5)).toBe("cell:0,1");
  expect(hit(3.5,3.04)).toBe("wall:H3,3");
  expect(hit(1.5,2.5)).toBe("wall:FS1,2:3,4");
  expect(hit(2.5,.5)).toBe("cell:2,0");
  expect(hit(1.5,4.5)).toBe("cell:1,4");
  expect(hit(.5,3.5)).toBe("cell:0,3");
});
it("棋子移动时重新计算箭尖，目标消失时隐藏",()=>{
  const link=pickPointer(board,{x:4.5,y:2.5},"sw")!;
  const from={x:0,y:3};
  const moved={...board,combatants:[{...board.combatants[0],pos:{x:6,y:2}}]};
  expect(endpoint(moved,link,from)!.x-endpoint(board,link,from)!.x).toBeCloseTo(2);
  expect(endpoint({...board,combatants:[]},link,from)).toBeUndefined();
  const path=arrowPath(from,{x:70,y:3});
  expect(path.match(/L/g)).toHaveLength(3);
});
it("保存和旋转保留文本框尺寸、多角指向与墙段落点",()=>{
  const pointers=[pickPointer(board,{x:1.5,y:2.5},"nw")!,pickPointer(board,{x:4,y:2},"se")!,
    pickPointer(board,{x:2.5,y:.5},"ne")!,pickPointer(board,{x:3.5,y:3},"sw")!];
  const source=[{...notes[0],width:120,height:62,pointers}];
  const saved=readMapTexts(JSON.parse(JSON.stringify(source)));
  expect(saved).toEqual(source);
  const right=rotateMapTexts(saved,10,8,1);
  expect(right[0].pointers?.[2].target).toBe("cell:7,2");
  expect(rotateMapTexts(right,8,10,-1)).toEqual(source);
});
