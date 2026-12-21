import { rotatePointer } from "./textPointers";
import type { MapText } from "../types";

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
    for(const k of ["width","height"]) if(!Number.isFinite(n[k]) || n[k]<=0) delete clean[k];
    if(Array.isArray(n.pointers)) clean.pointers=n.pointers.filter((p: import("../types").TextPointer)=>
      p && ["nw","ne","sw","se"].includes(p.corner) && typeof p.target==="string" &&
      /^(cell|wall|token):.+/.test(p.target) && Number.isFinite(p.x) && Number.isFinite(p.y));
    else delete clean.pointers;
    return clean;
  });
}

// Text stays upright. Its centre is in continuous grid coordinates.
export function rotateMapTexts(notes: MapText[], cols: number, rows: number, dir: number) {
  return notes.map(n => ({
    ...n, x:dir===1?rows-n.y:n.y, y:dir===1?n.x:cols-n.x,
    ...(n.pointers ? {pointers:n.pointers.map(p=>rotatePointer(p,cols,rows,dir))} : {})
  }));
}
