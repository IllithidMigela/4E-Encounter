import type { Combatant, TextPointer, TextCorner } from "../types";
import { segment } from "./freeWall";
import { rotateEdge, rotateEdgeCCW } from "./edgeWall";

type Point = {x:number;y:number};
export type Targets = {
  combatants: Combatant[];
  obstacles: Set<string>;
  ground: Set<string>[];
  fog: Record<string,string>;
  cellColors: Record<string,string>;
};

function terrain(t:Targets,k:string) {
  return t.ground.some(group=>group.has(k)) || t.obstacles.has(k) || t.obstacles.has("LV"+k) ||
    t.obstacles.has("L"+k) || t.obstacles.has("T"+k) || !!t.fog[k] || !!t.cellColors[k];
}

function ends(key:string) {
  const free=segment(key);
  if(free) return free;
  if(!/^[HV]\d+,\d+$/.test(key)) return;
  const [x,y]=key.slice(1).split(",").map(Number);
  return {a:{x,y},b:{x:x+Number(key[0]==="H"),y:y+Number(key[0]==="V")}};
}

export function pickPointer(t:Targets,p:Point,corner:TextCorner):TextPointer|undefined {
  let best=.15, hit:TextPointer|undefined;
  for(const key of t.obstacles) {
    const line=ends(key);
    if(!line) continue;
    const {a,b}=line, dx=b.x-a.x,dy=b.y-a.y;
    const u=Math.min(1,Math.max(0,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy)));
    const x=a.x+dx*u,y=a.y+dy*u,d=Math.hypot(x-p.x,y-p.y);
    if(d<best) {best=d;hit={x,y,corner,target:"wall:"+key};}
  }
  if(hit) return hit;
  const token=t.combatants.find(c=>c.pos && p.x>=c.pos.x && p.y>=c.pos.y && p.x<c.pos.x+c.size && p.y<c.pos.y+c.size);
  if(token) return {corner,target:"token:"+token.cid,x:0,y:0};
  const x=Math.floor(p.x),y=Math.floor(p.y),key=x+","+y;
  if(terrain(t,key)) return {corner,target:"cell:"+key,x:x+.5,y:y+.5};
}

export function endpoint(t:Targets,link:TextPointer,from:Point):Point|undefined {
  const key=link.target.slice(link.target.indexOf(":")+1);
  if(link.target.startsWith("wall:")) return t.obstacles.has(key)?link:undefined;
  if(link.target.startsWith("cell:")) return terrain(t,key)?link:undefined;
  const c=t.combatants.find(c=>c.cid===key);
  if(!c?.pos) return;
  const x=c.pos.x+c.size/2,y=c.pos.y+c.size/2;
  // 箭尖落在棋子外缘，避免遮住头像与编号。
  const d=Math.max(Math.abs(from.x-x),Math.abs(from.y-y));
  const k=Math.min(.95,c.size*.46/(d||1));
  return {x:x+(from.x-x)*k,y:y+(from.y-y)*k};
}

export function rotatePointer(link:TextPointer,cols:number,rows:number,dir:number) {
  if(link.target.startsWith("token:")) return link;
  const key=link.target.slice(5);
  const x=dir===1?rows-link.y:link.y,y=dir===1?link.x:cols-link.x;
  const target=link.target.startsWith("wall:") ? "wall:"+(dir===1?rotateEdge(key,rows):rotateEdgeCCW(key,cols))
    : "cell:"+Math.floor(x)+","+Math.floor(y);
  return {...link,x,y,target};
}

export function arrowPath(a:Point,b:Point) {
  const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);
  if(d<1) return "";
  const k=Math.min(.4,11/d),x=b.x-k*dx,y=b.y-k*dy;
  return `M${a.x} ${a.y} L${b.x} ${b.y} M${x-k*dy*.46} ${y+k*dx*.46} L${b.x} ${b.y} L${x+k*dy*.46} ${y-k*dx*.46}`;
}
