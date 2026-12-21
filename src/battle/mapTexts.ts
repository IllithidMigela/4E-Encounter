import { rotatePointer } from "./textPointers";
import type { MapText, TextCorner } from "../types";

export function readMapTexts(raw: unknown): MapText[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  return raw.filter(n => {
    if (!n || typeof n.id !== "string" || !n.id || ids.has(n.id) ||
        typeof n.text !== "string" || !n.text.trim() ||
        !Number.isFinite(n.x) || !Number.isFinite(n.y)) return false;
    ids.add(n.id);
    return true;
  }).map(n=>{
    const clean={...n};
    if(typeof n.image!=="string" || !/^data:image\/(png|webp|jpeg);base64,[a-z0-9+/]+=*$/i.test(n.image))delete clean.image;
    for(const k of ["width","height"]) if(!Number.isFinite(n[k]) || n[k]<=0) delete clean[k];
    if(Array.isArray(n.pointers)) clean.pointers=n.pointers.filter((p: import("../types").TextPointer)=>
      p && ["nw","ne","sw","se"].includes(p.corner) && typeof p.target==="string" &&
      /^(cell|wall|token):.+/.test(p.target) && Number.isFinite(p.x) && Number.isFinite(p.y));
    else delete clean.pointers;
    return clean;
  });
}

/** 按住四角拖动缩放：对角固定，宽高同时变化，并夹在地图边界与最小尺寸内。
 *  dx/dy 为拖动位移（像素），w/h 为拖动开始时的实际宽高，boardW/boardH 为地图像素尺寸。 */
export function resizeNoteFromCorner(note: MapText, corner: TextCorner, dx: number, dy: number,
  boardW: number, boardH: number, cell: number, w: number, h: number): MapText {
  const left=corner.endsWith("w"),up=corner.startsWith("n");
  const x=note.x*cell,y=note.y*cell;
  const fx=x+(left?1:-1)*w/2, fy=y+(up?1:-1)*h/2;
  const nw=Math.min(left?fx:boardW-fx,Math.max(42,w+(left?-dx:dx)));
  const nh=Math.min(up?fy:boardH-fy,Math.max(30,h+(up?-dy:dy)));
  return {...note,width:nw,height:nh,
    x:(fx+(left?-1:1)*nw/2)/cell, y:(fy+(up?-1:1)*nh/2)/cell};
}

/** 擦除工具：移除某个文本框发出的一条指向箭头，其它指向和其它文本框保持不变。 */
export function eraseTextPointer(notes: MapText[], id: string, corner: TextCorner, target: string) {
  return notes.map(n => n.id !== id || !n.pointers ? n :
    {...n, pointers: n.pointers.filter(p => p.corner !== corner || p.target !== target)});
}

// Text stays upright. Its centre is in continuous grid coordinates.
export function rotateMapTexts(notes: MapText[], cols: number, rows: number, dir: number) {
  return notes.map(n => ({
    ...n, x:dir===1?rows-n.y:n.y, y:dir===1?n.x:cols-n.x,
    ...(n.pointers ? {pointers:n.pointers.map(p=>rotatePointer(p,cols,rows,dir))} : {})
  }));
}
