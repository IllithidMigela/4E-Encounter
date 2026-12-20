import { expect, it } from "vitest";
import { buildPath, validatePath } from "../engine";
import { borderKey,edgeKeyOfSegment,sameWallKeys,snap,wallKey } from "./freeWall";
import { eraseEdgeAt,hasEdgeWall,insideEdge,rotateEdge,rotateEdgeCCW,validEdge } from "./edgeWall";
import { firstWallHit,effectLine,coverLines } from "./effectLine";
import { visionBetween } from "./vision";

const p=(x:number,y:number)=>({x,y});
const a=p(0,1),b=p(3,1);
const walls=(...keys:string[])=>new Set(keys);
it("半格吸附、精确定位和斜向约束",()=>{
  expect(snap(p(1.31,1.87),null,false,false,4,4)).toEqual(p(1.5,2));
  expect(snap(p(1.31,1.87),null,false,true,4,4)).toEqual(p(1.31,1.87));
  expect(snap(p(2,1.5),p(0,0),true,false,4,4)).toEqual(p(2,2));
  expect(snap(p(3,1.5),a,true,false,4,4)).toEqual(p(3,1));
});
it("端点反向、旋转、边界与零长度",()=>{
  const key=wallKey(p(2.125,4),a,"T");
  expect(key).toBe(wallKey(a,p(2.125,4),"T"));
  expect(rotateEdgeCCW(rotateEdge(key,4),4)).toBe(key);
  expect(validEdge(key,3,4)).toBe(true);
  expect(validEdge(key,2,4)).toBe(false);
  expect(wallKey(a,a,"S")).toBe("");
});
it("半截墙挡住格心射线，效果线仍可穿过剩余空间",()=>{
  const half=walls("FS2,1:2,1.5");
  expect(firstWallHit(p(.5,1.5),p(3.5,1.5),half)).toEqual(p(2,1.5));
  expect(firstWallHit(p(.5,1.8),p(3.5,1.8),half)).toBeNull();
  expect(effectLine(a,b,half)).toBeTruthy();
  half.add("FS2,1.5:2,2");
  expect(effectLine(a,b,half)).toBeNull();
});
it("斜墙按线段而非包围盒判定",()=>{
  const diagonal=walls("FS1,1:2,2");
  expect(firstWallHit(p(1,1.8),p(1.4,1.8),diagonal)).toBeNull();
  expect(firstWallHit(p(1,2),p(2,1),diagonal)).toEqual(p(1.5,1.5));
  expect(effectLine(a,b,diagonal)).toBeNull();
  expect(effectLine(a,b,walls("FS1,1:1.5,1.5"))).toBeTruthy();
});
it("实体与透明墙阻挡移动和效果线，透明墙不挡视线",()=>{
  for(const m of ["S","T"]){
    const wall=walls("F"+m+"1,0:1,4");
    expect(validatePath([a,p(1,1)],new Set(),4,4,1,wall).ok).toBe(false);
    expect(buildPath(a,b,8,4,4,new Set(),wall).path).toHaveLength(0);
    expect(insideEdge(wall,0,0,2)).toBe(true);
    expect(effectLine(a,b,wall)).toBeNull();
    expect(!!visionBetween({pos:a,size:1},{pos:b,size:1},wall,{}).line).toBe(m==="T");
  }
});
it("矮墙只提供部分掩护",()=>{
  const low=walls("FL2,0:2,4");
  expect(coverLines(a,1,b,1,low).cover).toBe("partial");
  expect(effectLine(a,b,low)).toBeTruthy();
  expect(buildPath(a,b,4,4,4,new Set(),low).path).toHaveLength(3);
});
it("边框墙体：整格墙段键与旧 H/V 键同几何，材质可互换且去重/Z 擦除互通",()=>{
  expect(borderKey("H2,1","S")).toBe("FS2,1:3,1");
  expect(borderKey("H2,1","T")).toBe("FT2,1:3,1");
  expect(borderKey("V3,3","L")).toBe("FL3,3:3,4");
  expect(borderKey("H2,1")).toBe(borderKey("H2,1","S"));
  expect(edgeKeyOfSegment("FS2,1:3,1")).toBe("H2,1");
  expect(edgeKeyOfSegment("FL3,3:3,4")).toBe("V3,3");
  // 半格 / 斜向墙段不是边框墙体形态
  expect(edgeKeyOfSegment("FS2,1:2.5,1")).toBe("");
  expect(edgeKeyOfSegment("FS1,1:2,2")).toBe("");
  const all=["H2,1","FS2,1:3,1","FT2,1:3,1","FL2,1:3,1"].sort();
  for(const k of all)expect(sameWallKeys(k).sort()).toEqual(all);
  expect(sameWallKeys("FS2,1:2.5,1")).toHaveLength(3);
  // 新绘制的边框墙（透明材质整格墙段）也能被边框墙体工具命中、擦除
  const fset=new Set(["FL2,1:3,1"]);
  expect(hasEdgeWall(fset,"H2,1")).toBe(true);
  expect(eraseEdgeAt(fset,2.5,1.05,4,4)).toBe("H2,1");
  expect(eraseEdgeAt(fset,2.5,1.5,4,4)).toBe("");
});
it("单格透明/矮墙边框墙体：透明墙不挡视线，矮墙只提供部分掩护且可穿过",()=>{
  const t=new Set(["FT1,1:2,1"]);
  expect(validatePath([p(1,1),p(1,0)],new Set(),4,4,1,t).ok).toBe(false);
  expect(effectLine(p(1,1),p(1,0),t)).toBeNull();
  expect(!!visionBetween({pos:p(1,1),size:1},{pos:p(1,0),size:1},t,{}).line).toBe(true);
  const low=new Set(["FL1,1:2,1"]);
  expect(validatePath([p(1,1),p(1,0)],new Set(),4,4,1,low).ok).toBe(true);
  expect(coverLines(p(1,2),1,p(1,0),1,low).cover).toBe("partial");
});
