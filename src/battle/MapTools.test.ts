import { firstWallHit } from "./effectLine";
import {it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {parseMonsterLibrary} from "../monsterParse";
import {buildPath,losBlocked,validatePath} from "../engine";
import {eraseEdgeAt,edgeAt,edgesAlong,edgesOfCell,rotateEdge,rotateEdgeCCW,stepCrossesEdge,validEdge} from "./edgeWall";
import {footprint,gridSize,sizeLabel} from "./MapTools";
it("同一条格边双向阻挡，允许沿边移动，旋转四次恢复",()=>{
  const k=edgeAt(1.9,2.4,4,4);
  expect(k).toBe(edgeAt(2.1,2.4,4,4));
  expect(edgeAt(2.5,2.5,4,4)).toBe("");
  expect(validEdge("H2,4",4,4)).toBe(true);
  expect([1,2,3,4].reduce(s=>rotateEdge(s,4),k)).toBe(k);
  const a={x:1,y:2},b={x:2,y:2},walls=new Set([k]);
  expect(losBlocked(a,b,walls)).toBe(true);
  expect(validatePath([b,a],walls,4,4).ok).toBe(false);
  expect(buildPath(a,b,1,4,4,walls).limited).toBe(true);
  expect(buildPath(a,{x:1,y:3},1,4,4,walls).limited).toBe(false);
});
it("格边逆时针旋转 90°：与顺时针互为逆运算，连转四次恢复，非方形板仍落在范围内",()=>{
  // 4x4 往返
  for(const k of ["V2,1","V0,0","H3,2","H0,3","V4,3"]){
    expect(rotateEdgeCCW(rotateEdge(k,4),4)).toBe(k);
    expect(rotateEdge(rotateEdgeCCW(k,4),4)).toBe(k);
  }
  // 非方形 5 列 x 3 行 → 逆时针后 3 列 x 5 行（宽度=旧行数 3，高度=旧列数 5）
  for(const k of ["V0,0","V5,2","H4,0","H0,3","V2,1"]){
    const r=rotateEdgeCCW(k,5);
    expect(validEdge(r,3,5)).toBe(true);
    expect(rotateEdge(r,5)).toBe(k);
  }
  let cur="V2,1";
  for(let i=0;i<4;i++){cur=rotateEdgeCCW(cur,4);}
  expect(cur).toBe("V2,1");
});
it("核对本地怪物库的标准体型边长与旧档迁移",()=>{
  const monsters=parseMonsterLibrary(JSON.parse(readFileSync("public/data/creature.json","utf8")));
  const expected:Record<string,number>={"超小型":1,"微型":1,"小型":1,"中型":1,"大型":2,"巨型":3,"超大型":3,"超巨型":4};
  const counts:Record<string,number>={};
  for(const m of monsters){
    const label=m.sizeClass??"缺失";
    counts[label]=(counts[label]??0)+1;
    if(label==="大型或巨型")expect([2,3],m.name).toContain(m.size);
    else expect(m.size,m.name).toBe(expected[label]);
  }
  console.log("体型审计",monsters.length,JSON.stringify(counts));
  expect(monsters.length).toBeGreaterThan(0);
  expect(gridSize({size:4,sizeClass:"巨型"})).toBe(3);
  expect(gridSize({size:9,sizeClass:"超巨型"})).toBe(4);
});
it("体型标签与占格：超大型按巨型 3×3，大型或巨型按当前占格，超小型 ½×½",()=>{
  expect(footprint("超小型")).toBe(1);
  expect(footprint("中型")).toBe(1);
  expect(footprint("大型")).toBe(2);
  expect(footprint("超大型")).toBe(3);
  expect(footprint("巨型")).toBe(3);
  expect(footprint("超巨型")).toBe(4);
  const tk=(size:number,sizeClass?:string)=>({size,sizeClass} as never);
  expect(sizeLabel(tk(2,"大型或巨型"))).toBe("大型");
  expect(sizeLabel(tk(3,"大型或巨型"))).toBe("巨型");
  expect(sizeLabel(tk(3,"超大型"))).toBe("巨型");
  expect(sizeLabel(tk(1,"微型"))).toBe("超小型");
  expect(sizeLabel(tk(1,"超小型"))).toBe("超小型");
});
it("边框墙体拖动：沿格线快速拖动可连续补全跳过的格边，且去重保序",()=>{
  // 沿竖格线 x=2 从上到下拖：依次命中 V2,0..V2,3
  expect(edgesAlong(2,0.4,2,3.6,4,4)).toEqual(["V2,0","V2,1","V2,2","V2,3"]);
  // 沿横格线 y=2 从左到右拖：依次命中 H0,2..H3,2
  expect(edgesAlong(0.4,2,3.6,2,4,4)).toEqual(["H0,2","H1,2","H2,2","H3,2"]);
  // 跨过多个格子的单步大跳（模拟高速拖动）也能补齐；格心区域、边角不命中
  expect(edgesAlong(1,0.1,1,3.9,4,4,0.2)).toEqual(["V1,0","V1,1","V1,2","V1,3"]);
  expect(edgesAlong(0.3,0.3,0.7,0.7,4,4)).toEqual([]);
  // 超出地图范围的采样点不产生格边键
  expect(edgesAlong(4,0.2,4,5,4,4)).toEqual(["V4,0","V4,1","V4,2","V4,3"]);
  expect(edgesAlong(-0.4,0.5,-0.4,3.5,4,4)).toEqual([]);
});
it("格边命中区：仅格边中段 1/3 且贴近格线才生效，碰边角/交点不误触相邻边",()=>{
  // 竖格线 x=2：中段 1/3 命中 V2,2；靠近上/下边角（两端各 1/3）不命中
  expect(edgeAt(2,2.5,4,4)).toBe("V2,2");
  expect(edgeAt(2.12,2.4,4,4)).toBe("V2,2");
  expect(edgeAt(2,2.2,4,4)).toBe("");
  expect(edgeAt(2,2.8,4,4)).toBe("");
  expect(edgeAt(2,3.0,4,4)).toBe("");
  // 横格线 y=2：中段 1/3 命中 H2,2；端点/交点不命中
  expect(edgeAt(2.5,2,4,4)).toBe("H2,2");
  expect(edgeAt(2.2,2,4,4)).toBe("");
  expect(edgeAt(2.8,2,4,4)).toBe("");
  expect(edgeAt(2,2,4,4)).toBe("");
  // 交点附近即使同时贴近横竖两条格线，两边都不命中
  expect(edgeAt(1.95,2.05,4,4)).toBe("");
  // 离格线超过 0.24 格：中段也不命中
  expect(edgeAt(2.3,2.5,4,4)).toBe("");
  // 地图外框格边中段仍可命中
  expect(edgeAt(0,1.5,4,4)).toBe("V0,1");
  expect(edgeAt(1.5,0,4,4)).toBe("H1,0");
  expect(edgeAt(4,3.5,4,4)).toBe("V4,3");
  expect(edgeAt(3.5,4,4,4)).toBe("H3,4");
});
it("格边墙：贴格四边键与逐占格跨墙",()=>{
  expect(edgesOfCell(2,3)).toEqual(["V2,3","V3,3","H2,3","H2,4"]);
  const w=new Set(["V4,3"]);
  expect(stepCrossesEdge(w,{x:2,y:3},{x:3,y:3},2)).toBe(true); // (3,3) 跨 V4,3
  expect(stepCrossesEdge(w,{x:2,y:3},{x:3,y:3},1)).toBe(false); // 1×1 不经过 V4,3
});

it("单段边框墙的四种端点均不能斜穿，绕到墙端外再平移合法", () => {
  const a = { x: 2, y: 3 }, b = { x: 3, y: 2 };
  for (const key of ["V3,2", "V3,3", "H2,3", "H3,3"]) {
    const walls = new Set([key]);
    expect(validatePath([a,b], walls, 6, 6).ok).toBe(false);
    expect(validatePath([b,a], walls, 6, 6).ok).toBe(false);
    expect(buildPath(a,b,1,6,6,walls).limited).toBe(true);
    expect(buildPath(a,b,2,6,6,walls).dist).toBe(2);
  }
  const walls = new Set(["V3,2"]);
  expect(validatePath([a,{x:3,y:3},b], walls, 6, 6).ok).toBe(true);
  expect(validatePath([a,b], new Set(["2,2","3,3"]), 6, 6, 1, new Set()).ok).toBe(true);
});
it("效果线标记最先触碰的墙体，包含擦角、贴边和反向测量", () => {
  const walls = new Set(["3,2", "V2,1"]);
  const a = {x:1,y:1}, b = {x:4,y:4};
  expect(firstWallHit(a,b,walls)).toEqual({x:2,y:2});
  expect(firstWallHit(b,a,walls)).toEqual({x:3,y:3});
  expect(firstWallHit({x:2,y:0},{x:2,y:4},walls)).toEqual({x:2,y:1});
  expect(firstWallHit({x:0,y:3.1},{x:5,y:3.1},walls)).toBeNull();
  expect(firstWallHit(a,b,new Set(["H1,2"]))).toEqual({x:2,y:2});
});

it("单格石墙不可斜穿，大型棋子按外角检查", () => {
  const a = {x:1,y:1}, b = {x:2,y:2};
  const wall = new Set(["2,1"]);
  expect(buildPath(a,b,2,5,5,wall,wall).dist).toBe(2);
  expect(validatePath([a,b],wall,5,5,1,wall).ok).toBe(false);
  const outer = new Set(["3,1"]);
  expect(validatePath([a,b],outer,5,5,2,outer).ok).toBe(false);
});

it("擦除只选中已有墙的中段，格心、墙角和空边不命中",()=>{
  const walls=new Set(["V2,1","H1,2"]);
  for(const [x,y] of [[1.82,1.5],[2.18,1.5],[1.5,1.85],[1.5,2.15]]){
    expect(eraseEdgeAt(walls,x,y,4,4)).toBe(edgeAt(x,y,4,4));
  }
  for(const [x,y] of [[1.5,1.5],[2,2],[2,1.2],[1,1.5],[1.5,1]]){
    expect(eraseEdgeAt(walls,x,y,4,4)).toBe("");
  }
});
