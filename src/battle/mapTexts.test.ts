import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { readMapTexts, rotateMapTexts, eraseTextPointer, resizeNoteFromCorner } from "./mapTexts";

const notes = [{ id:"a", x:2.25, y:4.5, text:"定身\n豁免结束" }];
it("兼容旧存档并过滤重复和损坏的文字", () => {
  expect(readMapTexts(undefined)).toEqual([]);
  expect(readMapTexts([null,...notes,...notes,{...notes[0],id:"b",x:NaN}])).toEqual(notes);
});
it("擦除箭头只移除指定指向，文本框与其它箭头保留", () => {
  const source=[
    {...notes[0],pointers:[
      {corner:"nw" as const,target:"cell:1,1",x:1.5,y:1.5},
      {corner:"se" as const,target:"token:a",x:0,y:0},
      {corner:"se" as const,target:"cell:2,2",x:2.5,y:2.5}]},
    {...notes[0],id:"b",pointers:[{corner:"ne" as const,target:"cell:3,3",x:3.5,y:3.5}]}];
  const next=eraseTextPointer(source,"a","se","token:a");
  expect(next[0].pointers?.map(p=>p.target)).toEqual(["cell:1,1","cell:2,2"]);
  expect(next[1]).toBe(source[1]);
  expect(source[0].pointers).toHaveLength(3);
  expect(eraseTextPointer(source,"b","ne","cell:3,3")[1].pointers).toEqual([]);
  expect(eraseTextPointer(source,"a","nw","token:a")).toEqual(source);
});
it("按住四角缩放：对角固定、宽高同时变化且受最小尺寸与地图边界约束", () => {
  const base={id:"a",x:5,y:5,text:"x",width:100,height:60};
  const W=800,H=600,cell=40;
  const se=resizeNoteFromCorner(base,"se",40,20,W,H,cell,100,60);
  expect(se).toMatchObject({width:140,height:80});
  expect(se.x*cell).toBeCloseTo(220);
  expect(se.y*cell).toBeCloseTo(210);
  const nw=resizeNoteFromCorner(base,"nw",-40,-20,W,H,cell,100,60);
  expect(nw).toMatchObject({width:140,height:80});
  expect(nw.x*cell).toBeCloseTo(180);
  expect(nw.y*cell).toBeCloseTo(190);
  expect(resizeNoteFromCorner(base,"se",-500,-500,W,H,cell,100,60)).toMatchObject({width:42,height:30});
  expect(resizeNoteFromCorner(base,"se",5000,5000,W,H,cell,100,60)).toMatchObject({width:W-150,height:H-170});
  expect(base.width).toBe(100);
});
it("边中点拉边的缩放方式已彻底移除", () => {
  const layer=readFileSync(new URL("./MapTextLayer.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("./mapText.css",import.meta.url),"utf8");
  expect(layer).not.toContain("note-resize");
  expect(layer).not.toContain("data-edge");
  expect(layer).toContain("data-corner={k}");
  expect(layer).toContain("resizeNoteFromCorner(");
  expect(css).not.toContain("note-resize");
  expect(css).toContain("cursor:nwse-resize");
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
