import {createContext,useContext,useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {hasEdgeWall,edgeAt,edgesAlong,eraseEdgeAt} from "./edgeWall";
import type {Material} from "./freeWall";
import type {Combatant} from "../types";
export const MapTools=createContext<{
  /** apply=true 强制添加（拖动绘制），apply=false 强制移除（拖动擦除），省略=单击切换；material 仅绘制边框墙体时使用 */
  edge:(key:string,apply?:boolean,material?:Material)=>boolean | void;
  resize:(cid:string,label:string)=>boolean;
  /** 一次按下→抬起=一个撤回单元（边框墙体拖动笔画） */
  beginStroke?:()=>void;
  endStroke?:()=>void;
}|null>(null);
const WALL_MATERIALS:Record<Material,string>={S:"实体墙",T:"透明墙",L:"矮墙"};
export const sizes=["超小型","小型","中型","大型","巨型","超巨型"];
export function footprint(label:string){return label==="超大型"?3:[1,1,1,2,3,4][sizes.indexOf(label)]??1}
export function gridSize(c:{size:number;sizeClass?:string}){
  if(c.sizeClass && (sizes.includes(c.sizeClass)||c.sizeClass==="超大型"||c.sizeClass==="微型"))return footprint(c.sizeClass);
  return c.size===9?4:c.size;
}
export function sizeLabel(c:Combatant){
  if(c.sizeClass==="大型或巨型")return c.size===2?"大型":"巨型";
  return c.sizeClass==="微型"?"超小型":c.sizeClass==="超大型"?"巨型":c.sizeClass??(c.size===9?"超巨型":sizes[c.size+1]??"中型");
}
export function SizePicker({c,close}:{c:Combatant;close:()=>void}){
  const tools=useContext(MapTools);
  const [error,setError]=useState(false);
  if(!tools)return null;
  return <label className="es-token-menu-item">改变体型　<select aria-label="改变体型" value={sizeLabel(c)} onChange={e=>{
    if(tools.resize(c.cid,e.target.value))close();else setError(true);
  }}>
    {sizes.map(s=><option key={s} value={s}>{s} · {s==="超小型"?"½×½":footprint(s)+"×"+footprint(s)}</option>)}
  </select>{error&&<div>空间不足，请先移动棋子。</div>}</label>;
}
export function EdgeLayer({walls,cols,rows,cell,active,onEraseCell}:{onEraseCell?:(x:number,y:number)=>void;walls:Set<string>;cols:number;rows:number;cell:number;active:boolean}){
  const tools=useContext(MapTools);
  const toolsRef=useRef(tools);
  toolsRef.current=tools;
  const [hover,setHover]=useState("");
  const [material,setMaterial]=useState<Material>("S");
  const [area,setArea]=useState<Element|null>(null);
  const brushRef=useRef<HTMLDivElement|null>(null);
  useEffect(()=>{
    setArea(active && !onEraseCell ? brushRef.current?.closest(".es-map-area") ?? null : null);
  },[active, onEraseCell]);
  // 拖动笔画：按下时按该格边当前是否存在决定「绘制(添加)」或「擦除(移除)」，
  // 拖动途中沿途经过的格边统一按同一模式强制应用（幂等，不来回切换）。
  const dragRef=useRef<{mode:"add"|"remove"}|null>(null);
  const lastPtRef=useRef<{x:number;y:number}|null>(null);
  const endStroke=()=>{
    if(!dragRef.current)return;
    dragRef.current=null;
    lastPtRef.current=null;
    toolsRef.current?.endStroke?.();
  };
  useEffect(()=>{
    const end=()=>endStroke();
    window.addEventListener("pointerup",end);
    window.addEventListener("pointercancel",end);
    return ()=>{
      window.removeEventListener("pointerup",end);
      window.removeEventListener("pointercancel",end);
    };
  },[]);
  // 工具被切换 / 退出绘制模式时，若仍处于拖动中则立即收尾，避免撤回单元悬挂
  useEffect(()=>{ if(!active) endStroke(); },[active]);
  function bar(key:string,preview=false,willRemove=false){
    const [x,y]=key.slice(1).split(",").map(Number),h=key[0]==="H";
    return <div key={(preview?"p":"")+key} className={"edge-wall"+(preview?" preview":"")} data-edge={key}
      style={{position:"absolute",pointerEvents:"none",zIndex:preview?13:3,left:x*cell-(h?0:3),top:y*cell-(h?3:0),width:h?cell:6,height:h?6:cell,
        background:preview?(willRemove?"#ee514b":"#19c7fc"):"var(--wall-S,#000)",border:"1px solid #fff",boxShadow:"0 1px 3px #0009",borderRadius:2}}/>;
  }
  function point(e:React.PointerEvent<HTMLDivElement>){
    const r=e.currentTarget.getBoundingClientRect();
    return {x:(e.clientX-r.left)*cols/r.width,y:(e.clientY-r.top)*rows/r.height};
  }
  const hit = (p:{x:number;y:number}) => onEraseCell
    ? eraseEdgeAt(walls,p.x,p.y,cols,rows)
    : edgeAt(p.x,p.y,cols,rows);
  const dragging=dragRef.current;
  const previewRemove=dragging?dragging.mode==="remove":hasEdgeWall(walls,hover);
  return <>
    {/* 旧存档的 H/V 格边键由本层渲染；新绘制的边框墙体（含透明/矮墙）统一存为整格墙段键，由 FreeWallLayer 渲染 */}
    {[...walls].filter(k=>/^[HV]/.test(k)).map(k=>bar(k))}
    {active&&<div className="edge-brush" ref={brushRef} style={{position:"absolute",inset:0,zIndex:12,cursor:"crosshair",touchAction:"none"}}
      onPointerMove={e=>{
        const p=point(e);
        setHover(onEraseCell && e.buttons && !dragRef.current ? "" : hit(p));
        const drag=dragRef.current,last=lastPtRef.current;
        if(!drag||!tools)return;
        lastPtRef.current=p;
        if(!last)return;
        const add=drag.mode==="add";
        // 快速拖动补全两点之间跳过的格边；强制应用幂等，重复命中无副作用
        for(const k of edgesAlong(last.x,last.y,p.x,p.y,cols,rows)) tools.edge(k,add,material);
      }}
      onPointerLeave={()=>setHover("")}
      onPointerDown={e=>{
        if(e.button!==0||!tools)return;
        e.stopPropagation();
        e.preventDefault();
        try{e.currentTarget.setPointerCapture(e.pointerId);}catch{/* 忽略指针捕获失败 */}
        const p=point(e);
        const k=hit(p);
        if(!k){
          if(onEraseCell && p.x>=0 && p.y>=0 && p.x<cols && p.y<rows)
            onEraseCell(Math.floor(p.x),Math.floor(p.y));
          return;
        }
        const mode:"add"|"remove"=hasEdgeWall(walls,k)?"remove":"add";
        dragRef.current={mode};
        lastPtRef.current=p;
        tools.beginStroke?.();
        tools.edge(k,mode==="add",material);
        setHover(k);
      }}
      onClick={e=>e.stopPropagation()}>{hover && (!onEraseCell || hasEdgeWall(walls,hover)) && bar(hover,true,previewRemove)}</div>}
    {active && !onEraseCell && area && createPortal(
      <div className="es-line-tools es-free-wall-tools">
        <div>{(Object.keys(WALL_MATERIALS) as Material[]).map(m=>
          <button key={m} aria-pressed={material===m} onClick={()=>setMaterial(m)}>{WALL_MATERIALS[m]}</button>)}</div>
        <strong>靠近格边中段点击或拖动绘制 · 再点同一条格边移除</strong>
        <small>实体墙阻挡视线与效果线；透明墙不挡视线；矮墙只提供掩护</small>
      </div>, area)}
  </>;
}
