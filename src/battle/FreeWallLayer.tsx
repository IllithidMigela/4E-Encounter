import { useContext, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import type { Point } from "../engine";
import { MapTools } from "./MapTools";
import { segment, snap, wallKey, type Material } from "./freeWall";

const materials = { S:"实体墙", T:"透明墙", L:"矮墙" };
// 与边框墙体同一套配色：实体墙黑色墙芯 + 白边阴影；透明墙蓝色+亮芯；矮墙棕色虚线
const colors = { S:"var(--wall-S,#000)", T:"var(--wall-T,#1784a6)", L:"var(--wall-L,#99661f)" };

export default function FreeWallLayer({walls,cols,rows,cell,draw,erase}:{
  walls:ReadonlySet<string>;cols:number;rows:number;cell:number;draw:boolean;erase:boolean;
}) {
  const tools=useContext(MapTools);
  const [host,setHost]=useState<SVGSVGElement|null>(null);
  const [material,setMaterial]=useState<Material>("S");
  const [start,setStart]=useState<Point|null>(null);
  const [cursor,setCursor]=useState<Point|null>(null);
  const [hover,setHover]=useState("");
  const area=host?.closest(".es-map-area");
  function point(e:PointerEvent<SVGSVGElement>) {
    const box=e.currentTarget.getBoundingClientRect();
    return snap({x:(e.clientX-box.left)*cols/box.width,y:(e.clientY-box.top)*rows/box.height},
      start,e.shiftKey,e.altKey,cols,rows);
  }
  const line=(a:Point,b:Point)=>({x1:a.x*cell,y1:a.y*cell,x2:b.x*cell,y2:b.y*cell});
  return <>
    <svg ref={setHost} width={cols*cell} height={rows*cell}
      style={{position:"absolute",inset:0,zIndex:draw||erase?14:3,pointerEvents:draw?"all":"none",
        touchAction:draw||erase?"none":undefined,cursor:draw?"crosshair":undefined}}
      onPointerMove={e=>{if(draw)setCursor(point(e));}}
      onPointerLeave={()=>setCursor(null)}
      onPointerDown={e=>{
        if(!draw || e.button!==0)return;
        e.stopPropagation();
        e.preventDefault();
        const end=point(e);
        if(start){
          const key=wallKey(start,end,material);
          if(key && tools?.edge(key,true)===false)return;
        }
        setStart(end);
        setCursor(end);
      }}
      onClick={draw||erase ? e=>e.stopPropagation() : undefined}>
      {[...walls].map(key=>{
        const f=segment(key);
        if(!f)return null;
        const coords=line(f.a,f.b);
        const low=f.material==="L";
        return <g key={key} style={{opacity:hover===key?1:"var(--es-terrain-opacity,1)",filter:"drop-shadow(0 1px 2px rgba(0,0,0,.55))"}}>
          {/* 与边框墙体（.edge-wall）一致：白色外沿 + 6px 墙芯 */}
          <line {...coords} stroke="#fff" strokeWidth={8}/>
          <line {...coords} stroke={hover===key?"#db302d":colors[f.material]}
            strokeWidth={6} strokeDasharray={low?"7 4":undefined}/>
          {f.material==="T" && <line {...coords} stroke="#b4f5ff" strokeWidth={2}/>}
          {erase && <line {...coords} stroke="transparent" strokeWidth={14} pointerEvents="stroke"
            onPointerEnter={()=>setHover(key)} onPointerLeave={()=>setHover("")}
            onPointerDown={e=>{
              if(e.button!==0)return;
              e.preventDefault();e.stopPropagation();
              tools?.edge(key,false);
              setHover("");
            }}/>}
        </g>;
      })}
      {draw && start && cursor && <g style={{filter:"drop-shadow(0 1px 2px rgba(0,0,0,.55))"}}>
        <line {...line(start,cursor)} stroke="#fff" strokeWidth={8} strokeDasharray="8 4"/>
        <line {...line(start,cursor)} stroke={colors[material]} strokeWidth={6} strokeDasharray="8 4"/>
      </g>}
      {draw && [start,cursor].map((p,i)=>p && <circle key={i} cx={p.x*cell} cy={p.y*cell}
        r={5} fill={colors[material]} stroke="white" strokeWidth={2}/>)}
    </svg>
    {draw && area && createPortal(<div className="es-line-tools es-free-wall-tools">
      <div>{(Object.keys(materials) as Material[]).map(m=>
        <button key={m} aria-pressed={material===m} onClick={()=>setMaterial(m)}>{materials[m]}</button>)}</div>
      <strong>{start?"点击下一点 · 右键结束":"点击起点 · 吸附半格"}</strong>
      <small>Shift 水平、垂直或 45° · Alt 取消吸附</small>
    </div>,area)}
  </>;
}
