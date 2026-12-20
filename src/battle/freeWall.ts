import type { Point } from "../engine";

export type Material = "S" | "T" | "L";
export type Segment = {a:Point;b:Point;material:Material};
const round=(v:number)=>Math.round(v*1000)/1000;

// 采用千分之一格精度，端点排序使反向重画仍是同一段。
export function wallKey(a:Point,b:Point,material:Material) {
  const ends=[a,b].map(p=>round(p.x)+","+round(p.y)).sort();
  return ends[0]===ends[1] ? "" : "F"+material+ends.join(":");
}
export function segment(k:string):Segment|null {
  if(k[0]!=="F" || !/^F[STL]\d+(?:\.\d+)?,\d+(?:\.\d+)?:\d+(?:\.\d+)?,\d+(?:\.\d+)?$/.test(k))return null;
  const [x,y,u,v]=k.slice(2).split(/[,:]/).map(Number);
  if(x===u && y===v)return null;
  return {a:{x,y},b:{x:u,y:v},material:k[1] as Material};
}
/** 整格边（边框墙体）形态的墙段返回等价格边键（H x,y / V x,y），其余返回空串。 */
export function edgeKeyOfSegment(k:string) {
  const f=segment(k);
  if(!f)return "";
  const {a,b}=f;
  if(a.y===b.y && Number.isInteger(a.y) && Number.isInteger(a.x) && Number.isInteger(b.x) && Math.abs(b.x-a.x)===1)
    return "H"+Math.min(a.x,b.x)+","+a.y;
  if(a.x===b.x && Number.isInteger(a.x) && Number.isInteger(a.y) && Number.isInteger(b.y) && Math.abs(b.y-a.y)===1)
    return "V"+a.x+","+Math.min(a.y,b.y);
  return "";
}
/** 整格边键（H/V）按材质转成统一存储的墙段键；已是墙段键则原样返回。 */
export function borderKey(key:string,material:Material="S") {
  if(key[0]==="F")return key;
  const [x,y]=key.slice(1).split(",").map(Number);
  return key[0]==="H"
    ? wallKey({x,y},{x:x+1,y},material)
    : wallKey({x,y},{x,y:y+1},material);
}
/** 与 key 同一几何的所有存储键（旧 H/V 边框键 + 三种材质墙段键）；用于去重、换材质与擦除。 */
export function sameWallKeys(key:string):string[] {
  const edge=key[0]==="F" ? edgeKeyOfSegment(key) : key;
  if(edge && /^[HV]\d+,\d+$/.test(edge))
    return [edge,borderKey(edge,"S"),borderKey(edge,"T"),borderKey(edge,"L")];
  if(key[0]==="F")return ["FS","FT","FL"].map(m=>m+key.slice(2));
  return [key];
}
export function snap(p:Point,start:Point|null,shift:boolean,alt:boolean,w:number,h:number) {
  const grid=(v:number,max:number)=>Math.max(0,Math.min(max,alt?round(v):Math.round(v*2)/2));
  let x=grid(p.x,w),y=grid(p.y,h);
  if(shift && start){
    const dx=x-start.x,dy=y-start.y;
    if(Math.abs(dx)<Math.abs(dy)*Math.tan(Math.PI/8))x=start.x;
    else if(Math.abs(dy)<Math.abs(dx)*Math.tan(Math.PI/8))y=start.y;
    else {
      const d=Math.min(Math.max(Math.abs(dx),Math.abs(dy)),dx>0?w-start.x:start.x,dy>0?h-start.y:start.y);
      x=start.x+Math.sign(dx)*d;
      y=start.y+Math.sign(dy)*d;
    }
  }
  return {x:round(x),y:round(y)};
}

// 返回沿射线段的首个交点参数。掩护不计共线和射线自身端点。
export function contactWall(p:Point,q:Point,{a,b}:Segment,cover=false) {
  const dx=q.x-p.x,dy=q.y-p.y,u=b.x-a.x,v=b.y-a.y;
  const x=a.x-p.x,y=a.y-p.y,det=dx*v-dy*u,eps=1e-9;
  if(Math.abs(det)<eps){
    if(cover || Math.abs(x*dy-y*dx)>eps)return Infinity;
    const len=dx*dx+dy*dy;
    if(!len)return Math.abs(x*v-y*u)<eps && x*(x+u)+y*(y+v)<=eps ? 0 : Infinity;
    const t=(x*dx+y*dy)/len,s=t+(u*dx+v*dy)/len;
    return Math.max(t,s)<0 || Math.min(t,s)>1 ? Infinity : Math.max(0,Math.min(t,s));
  }
  const t=(x*v-y*u)/det,s=(x*dy-y*dx)/det;
  if(s< -eps || s>1+eps || t< -eps || t>1+eps || (cover && (t<=eps || t>=1-eps)))return Infinity;
  return Math.max(0,t);
}

// 单格按格心移动，大型棋子还需检查占地内部，贴着外边界允许通行。
export function insideFootprint(wall:Segment,x:number,y:number,size:number) {
  const {a,b}=wall;
  if(size===1)return isFinite(contactWall({x:x+.5,y:y+.5},{x:x+.5,y:y+.5},wall));
  let lo=0,hi=1;
  for(const [s,d,min] of [[a.x,b.x-a.x,x],[a.y,b.y-a.y,y]]){
    if(!d){if(s<=min || s>=min+size)return false;continue;}
    const t=(min-s)/d,u=(min+size-s)/d;
    lo=Math.max(lo,Math.min(t,u));
    hi=Math.min(hi,Math.max(t,u));
  }
  return hi>lo+1e-9;
}
