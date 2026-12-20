import {contactWall,segment,type Segment} from "./freeWall";
import type { Point } from "../engine";

type Walls = ReadonlySet<string>;
type Box = { free?:Segment; x: number; y: number; X: number; Y: number };
const eps = 1e-9;
const corners = (p: Point) => [p, {x:p.x+1,y:p.y}, {x:p.x+1,y:p.y+1}, {x:p.x,y:p.y+1}];
const middle = (p: Point) => ({x:p.x+.5,y:p.y+.5});
function cells(p: Point, size: number) {
  return Array.from({length:size*size}, (_,i) => ({x:p.x+i%size,y:p.y+Math.floor(i/size)}));
}

function bounds(free:Segment):Box {
  const {a,b}=free;
  return {free,x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),X:Math.max(a.x,b.x),Y:Math.max(a.y,b.y)};
}
function boxes(walls: Walls): Box[] {
  const out: Box[] = [];
  for (const key of walls) {
    const free=segment(key);
    if(free && free.material!=="L")out.push(bounds(free));
    const match = /^([VH]?)(\d+),(\d+)$/.exec(key);
    if (!match) continue;
    const x = +match[2], y = +match[3];
    out.push({x,y,X:x+Number(match[1]!=="V"),Y:y+Number(match[1]!=="H")});
  }
  return out;
}

// 闭区间裁剪，保留擦角和贴边。掩护计算单独排除沿边走的线。
function contact(a: Point, b: Point, box: Box, cover = false) {
  if(box.free)return contactWall(a,b,box.free,cover);
  const dx=b.x-a.x, dy=b.y-a.y;
  if (cover && ((!dx && (a.x===box.x || a.x===box.X)) ||
                (!dy && (a.y===box.y || a.y===box.Y)))) return Infinity;
  let enter=0, exit=1;
  function clip(start:number, delta:number, low:number, high:number) {
    if (!delta) return start>=low && start<=high;
    const t0=(low-start)/delta, t1=(high-start)/delta;
    enter=Math.max(enter,Math.min(t0,t1));
    exit=Math.min(exit,Math.max(t0,t1));
    return enter<=exit+eps;
  }
  if (!clip(a.x,dx,box.x,box.X) || !clip(a.y,dy,box.y,box.Y)) return Infinity;
  return cover && (exit<=eps || enter>=1-eps) ? Infinity : enter;
}

export function firstWallHit(a:Point,b:Point,walls:Walls): Point|null {
  let first=Infinity;
  for (const box of boxes(walls)) first=Math.min(first,contact(a,b,box));
  return isFinite(first) ? {x:a.x+first*(b.x-a.x),y:a.y+first*(b.y-a.y)} : null;
}

// 在直线参数平面 (t,c) 中裁剪凸多边形，保留 f >= 0 的半平面。
function cut(poly:Point[], f:(p:Point)=>number) {
  const result:Point[]=[];
  let prev=poly[poly.length-1];
  for (const p of poly) {
    const u=f(prev), v=f(p);
    if ((u<0)!==(v<0)) {
      const k=u/(u-v);
      result.push({x:prev.x+k*(p.x-prev.x), y:prev.y+k*(p.y-prev.y)});
    }
    if (v>=0) result.push(p);
    prev=p;
  }
  return result;
}

// 将两格反射到左上和右下。穿过它们内部的直线满足 (1-t)y - tx = c。
// 每个障碍在参数空间中排除一个闭带。依次保留两侧，避免有限采样漏掉窄缝。
function corridor(a:Point,b:Point,all:Box[]) {
  const start=middle(a), end=middle(b);
  const left=Math.min(a.x,b.x), top=Math.min(a.y,b.y);
  const right=Math.max(a.x,b.x)+1, bottom=Math.max(a.y,b.y)+1;
  const local=all.filter(o=>o.X>left && o.x<right && o.Y>top && o.y<bottom);
  if (!local.some(o=>isFinite(contact(start,end,o)))) return {start,end};
  const axis=a.x===b.x || a.y===b.y;
  if(axis && !local.some(o=>o.free))return null;
  // 同行或同列的半墙可能留下缝隙，分别检查两个斜率方向。
  const search=(sx:number,sy:number)=>{

  const ox=sx>0?left:right, oy=sy>0?top:bottom;
  const dx=right-left-1, dy=bottom-top-1;
  const level=(p:Point,x:number,y:number)=>(1-p.x)*y-p.x*x;
  let domain=[{x:0,y:0},{x:1,y:-1},{x:1,y:0},{x:0,y:1}];
  for (const [x,y] of [[0,0],[dx,dy]]) {
    domain=cut(domain,p=>p.y-level(p,x+1,y)-eps);
    domain=cut(domain,p=>level(p,x,y+1)-p.y-eps);
  }
  let regions=[domain];
  for (const o of local) {
    const x=sx>0?o.x-ox:ox-o.X, y=sy>0?o.y-oy:oy-o.Y;
    const X=x+o.X-o.x, Y=y+o.Y-o.y;
    if(o.free){
      const projection=(p:Point,q:Point)=>level(p,sx*(q.x-ox),sy*(q.y-oy))-p.y;
      const {a,b}=o.free;
      regions=regions.flatMap(poly=>[-1,1].map(sign=>
        cut(cut(poly,p=>sign*projection(p,a)-eps),p=>sign*projection(p,b)-eps)
      )).filter(poly=>poly.length>=3);
      if(!regions.length)return null;
      continue;
    }
    regions=regions.flatMap(poly=>[
      cut(poly,p=>level(p,X,y)-p.y-eps),
      cut(poly,p=>p.y-level(p,x,Y)-eps),
    ]).filter(poly=>poly.length>=3);
    if (!regions.length) return null;
  }
  for (const poly of regions) {
    const t=poly.reduce((s,p)=>s+p.x,0)/poly.length;
    const c=poly.reduce((s,p)=>s+p.y,0)/poly.length;
    function inside(x:number,y:number) {
      const u=(c+t*(x+1)-(1-t)*y);
      return {x:ox+sx*(x+1-u),y:oy+sy*(y+u)};
    }
    const line={start:inside(0,0),end:inside(dx,dy)};
    if (!local.some(o=>isFinite(contact(line.start,line.end,o)))) return line;
  }
  return null;
  };
  const sx=Math.sign(b.x-a.x),sy=Math.sign(b.y-a.y);
  return search(sx||1,sy||1) ?? (axis ? search(sx||-1,sy||-1) : null);
}

export function effectLine(a:Point,b:Point,walls:Walls,sizeA=1,sizeB=1) {
  const all=boxes(walls);
  for (const from of cells(a,sizeA)) for (const to of cells(b,sizeB)) {
    const line=corridor(from,to,all);
    if (line) return line;
  }
  return null;
}

export function reachableCells(origin:Point,size:number,area:Set<string>,walls:Walls) {
  if (!walls.size) return area;
  const all=boxes(walls), sources=cells(origin,size);
  return new Set([...area].filter(key=>{
    const [x,y]=key.split(",").map(Number);
    return sources.some(s=>corridor(s,{x,y},all));
  }));
}

export function coverLines(a:Point,sizeA:number,b:Point,sizeB:number,walls:Walls,
  enemies:Walls=new Set(), corner?:number) {
  const terrain=boxes(walls), creatures=boxes(enemies);
  const low: Box[] = [];
  for (const key of walls) {
    const f=segment(key);
    if(f?.material==="L")low.push(bounds(f));
    const match = /^L(V?)(\d+),(\d+)$/.exec(key);
    if (!match) continue;
    const x = +match[2], y = +match[3];
    low.push(match[1] ? {x:x+.5, X:x+.5, y, Y:y+1} : {x, X:x+1, y:y+.5, Y:y+.5});
  }
  const connected=!!effectLine(a,b,walls,sizeA,sizeB);
  const sources=cells(a,sizeA).flatMap(corners);
  const targets=cells(b,sizeB);
  const choices=sources.flatMap((start,i)=>targets.map(target=>{
    const rays=corners(target).map(end=>{
      const blocked=terrain.some(o=>isFinite(contact(start,end,o,true)));
      const enemy=creatures.some(o=>isFinite(contact(start,end,o,true)));
      const partial=low.some(o=>isFinite(contact(start,end,o,true)));
      return {end,blocked,enemy,partial};
    });
    const count=rays.filter(ray=>ray.blocked).length;
    const blocked=rays.filter(ray=>ray.blocked||ray.enemy||ray.partial).length;
    const rank=!connected?3:count>=3?2:blocked?1:0;
    return {start,rays,blocked,rank,corner:i};
  }));
  const best=choices.filter(x=>corner===undefined || x.corner===corner)
    .sort((x,y)=>x.rank-y.rank || x.blocked-y.blocked)[0] ?? choices[0];
  return {...best,blocked:connected?best.blocked:4,cover:(["none","partial","superior","total"] as const)[best.rank]};
}
