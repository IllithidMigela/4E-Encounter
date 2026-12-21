import { visionBetween } from "./vision";
import { useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { interveningEnemies, tokenDistance, type Point } from "../engine";
import type { Combatant, FogLevel, LineTool } from "../types";
import { coverLines, effectLine, firstWallHit } from "./effectLine";

interface Props {
  fog: Record<string,FogLevel>;
  mode: LineTool;
  walls: ReadonlySet<string>;
  cols: number;
  rows: number;
  cell: number;
  combatants: Combatant[];
}

const labels = {none:"无掩护", partial:"部分掩护 −2", superior:"超级掩护 −5", total:"无效果线"};

export default function EffectLineLayer({ mode, fog, walls, cols, rows, cell, combatants }: Props) {
  const [start,setStart] = useState<Point|null>(null);
  const [end,setEnd] = useState<Point|null>(null);
  const [locked,setLocked] = useState(false);
  const [corner,setCorner] = useState<number>();
  const [showEffect,setShowEffect] = useState(false);
  const [ranged,setRanged] = useState(true);
  const [host,setHost] = useState<SVGSVGElement|null>(null);
  const area=host?.closest(".es-map-area");
  const free=mode==="freeLine";

  function point(e: PointerEvent<SVGSVGElement>) {
    const box=e.currentTarget.getBoundingClientRect();
    const x=(e.clientX-box.left)*cols/box.width, y=(e.clientY-box.top)*rows/box.height;
    if (free && e.altKey) return {x:Math.round(x),y:Math.round(y)};
    if (free && !e.shiftKey) return {x,y};
    return {x:Math.floor(x)+.5,y:Math.floor(y)+.5};
  }
  function pick(p:Point) {
    const unit=free ? undefined : combatants.find(c=>c.pos && p.x>=c.pos.x && p.x<c.pos.x+c.size &&
      p.y>=c.pos.y && p.y<c.pos.y+c.size);
    const pos=unit?.pos ?? {x:Math.floor(p.x),y:Math.floor(p.y)};
    const size=unit?.size ?? 1;
    return {pos,size,unit,center:free?p:{x:pos.x+size/2,y:pos.y+size/2}};
  }
  const a=start && pick(start), b=end && pick(end);
  const clear="#087c60", bad="#bd303d";
  let hint=!start ? "点击起点" : "移动预览，点击终点固定";
  let drawing=null;
  if (a && b) {
    const enemies=mode==="coverLine" && ranged && a.unit && b.unit ?
      interveningEnemies(a.unit,b.unit,combatants) : undefined;
    const cover=mode==="coverLine" ? coverLines(a.pos,a.size,b.pos,b.size,walls,enemies,corner) : null;
    const sight=mode==="sightLine" ? visionBetween(a,b,walls,fog) : null;
    const effect=free ? null : effectLine(a.pos,b.pos,walls,a.size,b.size);
    const line=sight && !showEffect ? sight.line : effect;
    const from=line?.start ?? a.center, to=line?.end ?? b.center;
    const hit=line ? null : firstWallHit(from,to,sight && !showEffect ? sight.opaque : walls) ?? (sight ? to : null);
    const dist=free ? Math.hypot(to.x-from.x,to.y-from.y).toFixed(1) : tokenDistance(a.pos,a.size,b.pos,b.size);
    hint=dist+" 格 · "+(cover ? labels[cover.cover]+" · "+cover.blocked+"/4 受阻"
      : free ? (hit?"此线受阻":"此线畅通") : line?"有效果线":"无效果线");
    if (sight) {
      const terrain=coverLines(a.pos,a.size,b.pos,b.size,walls);
      const penalty=sight.conceal==="total"?"全隐蔽 −5":sight.conceal?"部分隐蔽 −2":"无隐蔽";
      hint=[dist+" 格",sight.vision,sight.line?"有视线":"无视线",effect?"有效果线":"无效果线",
        effect && "地形"+labels[terrain.cover], ...sight.reasons, penalty].filter(Boolean).join(" · ");
    }
    if (mode==="coverLine" && ranged && !enemies) hint+=" · 仅地形";
    drawing=<>
      {!free && [a,b].map(({pos,size},i)=><rect key={i} x={pos.x*cell} y={pos.y*cell}
        width={size*cell} height={size*cell} stroke="#4978cf" strokeWidth={2} fill="#4978cf20"/>)}
      {cover ? cover.rays.map(({end,blocked,enemy,partial},i)=>
        <line key={i} x1={cover.start.x*cell} y1={cover.start.y*cell} x2={end.x*cell} y2={end.y*cell}
          stroke={blocked||!line?bad:enemy||partial?"#ce7912":clear} strokeWidth={3} strokeDasharray={blocked||enemy||partial||!line?"7 4":undefined}/>)
        : <>
          <line x1={from.x*cell} y1={from.y*cell} x2={to.x*cell} y2={to.y*cell} stroke="white" strokeWidth={5}/>
          <line x1={from.x*cell} y1={from.y*cell} x2={to.x*cell} y2={to.y*cell} stroke={hit?bad:clear} strokeWidth={3} strokeDasharray={hit?"7 4":undefined}/>
        </>}
      {(cover?[cover.start]:[from,to,hit]).map((p,i)=>p && <circle key={i} cx={p.x*cell} cy={p.y*cell}
        r={i===2?8:5} fill={i===2?"#ffcf52":"white"} stroke={hit?bad:clear} strokeWidth={3}/>)}
    </>;
  }
  return <>
    <svg ref={setHost} style={{position:"absolute",inset:0,zIndex:30,cursor:"crosshair",touchAction:"none",pointerEvents:"all"}}
      width={cols*cell} height={rows*cell}
      onPointerDown={e=>{
        if(e.button!==0)return;
        e.stopPropagation();
        if(!start||locked){setStart(point(e));setEnd(null);setLocked(false);setCorner(undefined);}
        else {setEnd(point(e));setLocked(true);}
      }}
      onPointerMove={e=>{if(start&&!locked)setEnd(point(e));}}
      onClick={e=>e.stopPropagation()}>
      {drawing ?? (start && <circle cx={start.x*cell} cy={start.y*cell} r={5} fill="white" stroke={clear} strokeWidth={3}/>)}
    </svg>
    {area && createPortal(<div className="es-line-tools">
      {mode==="sightLine" && <label>绘制 <select value={showEffect?"effect":"vision"} onChange={e=>setShowEffect(e.target.value==="effect")}><option value="vision">视线</option><option value="effect">效果线</option></select></label>}
      {mode==="coverLine" && <div>
        <select aria-label="攻击类型" value={ranged?"r":"m"} onChange={e=>setRanged(e.target.value==="r")}>
          <option value="r">远程（计入敌人）</option><option value="m">近战 / 近程 / 区域</option>
        </select>
        <select aria-label="起始角" value={corner??""} onChange={e=>setCorner(e.target.value===""?undefined:+e.target.value)}>
          <option value="">最佳角</option>
          {a && Array.from({length:a.size*a.size*4},(_,i)=><option key={i} value={i}>
            {a.size>1?"格"+(Math.floor(i/4)+1)+" · ":""}{["左上","右上","右下","左下"][i%4]}
          </option>)}
        </select>
      </div>}
      <strong>{hint}</strong>
      <small>{mode==="sightLine"?"隐蔽减值仅限近战、远程 · ":""}{free?"Shift 格心 · Alt 格角 · ":""}{locked?"点击重测 · ":""}右键退出</small>
    </div>,area)}
  </>;
}
