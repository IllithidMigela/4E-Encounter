import { useState, type PointerEvent } from "react";
import type { Point } from "../engine";
import { firstWallHit } from "./effectLine";

interface Props {
  walls: ReadonlySet<string>;
  cols: number;
  rows: number;
  cell: number;
}

export default function EffectLineLayer({ walls, cols, rows, cell }: Props) {
  const [start, setStart] = useState<Point | null>(null);
  const [end, setEnd] = useState<Point | null>(null);
  const [locked, setLocked] = useState(false);
  const hit = start && end && firstWallHit(start, end, walls);
  const color = hit ? "#c63035" : "#007960";
  function point(e: PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - box.left) * cols / box.width;
    const y = (e.clientY - box.top) * rows / box.height;
    return e.shiftKey ? { x: Math.floor(x) + .5, y: Math.floor(y) + .5 } : { x, y };
  }
  const hint = !start ? "点击起点 · Shift 吸附格心 · 右键退出"
    : !end ? "移动鼠标预览，点击终点固定"
    : (hit ? "此线受阻" : "此线畅通") + (locked ? " · 点击重新测量" : " · 点击固定") + " · 右键退出";
  return <>
    <svg style={{ position: "absolute", inset: 0, zIndex: 30, cursor: "crosshair", touchAction: "none" }}
      width={cols * cell} height={rows * cell}
      onPointerDown={e => {
        if (e.button !== 0) return;
        e.stopPropagation();
        if (!start || locked) { setStart(point(e)); setEnd(null); setLocked(false); }
        else { setEnd(point(e)); setLocked(true); }
      }}
      onPointerMove={e => { if (start && !locked) setEnd(point(e)); }}
      onClick={e => e.stopPropagation()}>
      {start && end && <>
        <line x1={start.x*cell} y1={start.y*cell} x2={end.x*cell} y2={end.y*cell} stroke="white" strokeWidth={5}/>
        <line x1={start.x*cell} y1={start.y*cell} x2={end.x*cell} y2={end.y*cell} stroke={color} strokeWidth={3} strokeDasharray={hit ? "7 4" : undefined}/>
      </>}
      {[start, end, hit].map((p, i) => p && <circle key={i} cx={p.x*cell} cy={p.y*cell} r={i === 2 ? 8 : 5} fill={i === 2 ? "#ffcf52" : "white"} stroke={color} strokeWidth={3}/>)}
    </svg>
    <div className="es-obstacle-hint" style={{ zIndex: 31, background: end ? color : "var(--md-sys-color-primary)" }}>{hint}</div>
  </>;
}
