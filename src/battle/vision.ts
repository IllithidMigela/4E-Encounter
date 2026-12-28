import { tokenDistance, type Point } from "../engine";
import type { Combatant, FogLevel } from "../types";
import { prohibited } from "./conditionRules";
import { effectLine } from "./effectLine";

type Subject = { pos: Point; size: number; unit?: Combatant };
const names = { light:"轻雾", heavy:"重雾", dim:"昏暗", dark:"黑暗" };

export function visionBetween(a:Subject,b:Subject,walls:ReadonlySet<string>,fog:Record<string,FogLevel>) {
  const distance = tokenDistance(a.pos,a.size,b.pos,b.size);
  const senses = a.unit?.vision || a.unit?.rawText?.match(/感官[^<\n]*/)?.[0] || "";
  const radius = senses.match(/盲视\s*(\d+)/);
  const blind = !!radius && distance <= Number(radius[1]);
  const dark = senses.includes("黑暗视觉");
  const dim = dark || /昏暗视觉|低光视觉/.test(senses);
  const vision = blind ? "盲视"+radius[1] : dark ? "黑暗视觉" : dim ? "昏暗视觉" : "普通视觉";
  const opaque = new Set([...walls].filter(k=>!k.startsWith("FT") && !walls.has("T"+k)));
  const through = effectLine(a.pos,b.pos,opaque,a.size,b.size);
  let penalty = 0;
  const reasons = new Set<string>();
  function add(reason:string,value:number) {
    reasons.add(reason);
    penalty=Math.max(penalty,value);
  }
  const contains = (s:Subject,x:number,y:number) =>
    x>=s.pos.x && x<s.pos.x+s.size && y>=s.pos.y && y<s.pos.y+s.size;
  const revealed=b.unit && prohibited(b.unit,"concealment");
  const initialSize=opaque.size;
  let invisible=false;
  if (!blind) {
    for (const [key,f] of Object.entries(fog)) {
      const [x,y]=key.split(",").map(Number);
      if (contains(b,x,y)) {
        if (revealed) continue;
        if ((f==="dim" && dim) || (f==="dark" && dark)) continue;
        add(names[f],f==="dark" || (f==="heavy" && distance>1) ? 5 : 2);
      } else if (f==="heavy" && !contains(a,x,y)) opaque.add(key);
    }

  }
  const path=opaque.size===initialSize ? through : effectLine(a.pos,b.pos,opaque,a.size,b.size);
  if (through && !path) add("途中重雾",5);
  for (const e of b.unit?.effects ?? []) {
    if (revealed || e.prohibit || e.grantCA) continue;
    const text=e.label+" "+(e.raw??"");
    if (/全隐蔽|完全隐蔽/.test(text)) add("全隐蔽",5);
    else if (/隐蔽/.test(text)) add("隐蔽",2);
    if (!blind && /隐形/.test(text)) {
      invisible=true;
      add("隐形",5);
    }
  }
  const conceal = revealed ? undefined : penalty===5 ? "total" : penalty===2 ? "partial" : undefined;
  const line = penalty===5 ? null : path;
  if (!through) reasons.add("墙体");
  const needsReview=/震动感知/.test(senses);
  if (needsReview) reasons.add("震动感知需核对接触面");
  return { vision, line, conceal, invisible, blindsight:blind, needsReview, reasons:[...reasons], opaque } as const;
}
