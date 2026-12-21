import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { arrowPath, endpoint, pickPointer, type Targets } from "./textPointers";
import { eraseTextPointer, resizeNoteFromCorner } from "./mapTexts";
import "./mapText.css";
import type { MapText, TextPointer, TextCorner } from "../types";

/** 角点指向模式的操作提示文案。由地图统一提示层渲染，保证不被浮窗遮挡。 */
export const NOTE_LINK_GUIDE = "点选棋子或地形 · 再点移除 · 右键结束";

interface Props {
  notes: MapText[];
  change: (notes: MapText[]) => void;
  active: boolean;
  erase: boolean;
  selectable:boolean;
  copying:boolean;
  targets:Targets;
  cols: number;
  rows: number;
  cell: number;
  /** 上报指向模式状态：提示须渲染在 .es-map 之外（.es-map 的 transform 会形成层叠上下文） */
  onLinkingChange?: (linking: boolean) => void;
}

export function MapTextLayer({ notes, change, active, erase, selectable, copying, targets, cols, rows, cell, onLinkingChange }: Props) {
  const layer = useRef<HTMLDivElement>(null);
  const [draft, edit] = useState<MapText>();
  const [preview, move] = useState<MapText>();
  const [selected,select]=useState<string>();
  const [corner,point]=useState<TextCorner>();
  const [hover,setHover]=useState<TextPointer>();
  const [eraseHover,setEraseHover]=useState<string>();
  const [sizes,setSizes]=useState<Record<string,number[]>>({});
  const drag=useRef<{note:MapText;x:number;y:number;w:number;h:number;corner?:TextCorner;wasCorner?:TextCorner;wasSelected:boolean}|undefined>(undefined);
  const interactive=(active||selectable) && !copying;
  const linking=interactive && !!corner && !!selected;
  const clear=()=>{select(undefined);point(undefined);setHover(undefined);};
  // 提示条放在地图统一提示层（.es-map-notices），不能留在本层：
  // .es-map 带 transform:scale 会形成层叠上下文，内部的 z-index 再高也会被浮窗遮住。
  useEffect(()=>{
    onLinkingChange?.(linking);
    return ()=>onLinkingChange?.(false);
  },[linking,onLinkingChange]);
  useLayoutEffect(()=>{
    const next:Record<string,number[]>=Object.create(null);
    layer.current?.querySelectorAll<HTMLElement>("[data-note]").forEach(el=>{
      next[el.dataset.note!]=[el.offsetWidth,el.offsetHeight];
    });
    setSizes(next);
  },[notes,cols,rows,preview]);
  useEffect(()=>{
    if (!selected) return;
    if (!notes.some(n=>n.id===selected) || !(active||selectable)) {clear();return;}
    const outside=(e:PointerEvent)=>{
      if(e.button===0 && !layer.current?.contains(e.target as Node)) clear();
    };
    const escape=(e:KeyboardEvent)=>{
      if(e.key==="Escape" && !draft) {e.stopPropagation();clear();}
    };
    document.addEventListener("pointerdown",outside,true);
    document.addEventListener("keydown",escape,true);
    return ()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",escape,true);};
  },[selected,notes,active,selectable,draft]);
  const width = cols * cell, height = rows * cell;
  const replace = (note: MapText) => change(notes.map(n => n.id === note.id ? note : n));
  const remove = (note: MapText) => change(notes.filter(n => n.id !== note.id));
  const save = () => {
    if (!draft?.text.trim()) return;
    const old = notes.find(n => n.id === draft.id);
    if (!old) change([...notes, draft]);
    else if (old.text !== draft.text) replace(draft);
    select(draft.id);edit(undefined);
  };
  // Keep the entire box inside the board even at the outermost corners.
  const anchor = ({x,y}: MapText) => ({
    left: x * cell, top: y * cell,
    transform: "translate(clamp(" + (-x*cell) + "px,-50%,calc(" + (width-x*cell) +
      "px - 100%)),clamp(" + (-y*cell) + "px,-50%,calc(" + (height-y*cell) + "px - 100%)))"
  });
  const pick=(e:React.PointerEvent)=>{
    const r=layer.current!.getBoundingClientRect();
    return pickPointer(targets,{x:(e.clientX-r.left)*cols/r.width,y:(e.clientY-r.top)*rows/r.height},corner!);
  };
  const shown=notes.map(n=>preview?.id===n.id && !copying?preview:n);
  return <div ref={layer} style={{position:"absolute",inset:0,width,height,zIndex:45,
      pointerEvents:linking||active?"auto":"none",cursor:linking?(hover?"crosshair":"not-allowed"):active?"text":undefined}}
    onClick={e=>e.stopPropagation()}
    onContextMenu={e=>{
      if(!linking && !draft && !selected)return;
      e.stopPropagation();e.preventDefault();clear();edit(undefined);
    }}
    onPointerMove={e=>{if(linking && e.target===e.currentTarget)setHover(pick(e));}}
    onPointerLeave={()=>setHover(undefined)}
    onPointerDown={e=>{
      e.stopPropagation();
      if(e.button!==0 || draft || e.target!==e.currentTarget)return;
      if(linking) {
        const hit=pick(e), note=notes.find(n=>n.id===selected);
        if(!hit || !note)return;
        const prev=note.pointers??[];
        const pointers=prev.filter(p=>p.target!==hit.target);
        if(!prev.some(p=>p.target===hit.target && p.corner===hit.corner))pointers.push(hit);
        replace({...note,pointers});
        setHover(undefined);
        return;
      }
      if(!active)return;
      clear();
      const r=e.currentTarget.getBoundingClientRect();
      edit({id:crypto.randomUUID?.() ?? Date.now().toString(36),x:(e.clientX-r.left)*cols/r.width,
        y:(e.clientY-r.top)*rows/r.height,text:""});
    }}>
    <svg width={width} height={height} style={{position:"absolute",pointerEvents:"none"}} aria-hidden="true">
      {shown.map(n=>{
        const size=sizes[n.id];
        if(!size)return null;
        const [w,h]=size;
        const left=Math.max(0,Math.min(width-w,n.x*cell-w/2)),top=Math.max(0,Math.min(height-h,n.y*cell-h/2));
        const links=n.pointers??[];
        const ghost=linking && selected===n.id && hover && !links.some(p=>p.target===hover.target) ? hover : undefined;
        return (ghost?[...links,ghost]:links).map(p=>{
          const a={x:left+(p.corner.endsWith("e")?w:0),y:top+(p.corner.startsWith("s")?h:0)};
          const end=endpoint(targets,p,{x:a.x/cell,y:a.y/cell});
          if(!end)return null;
          const d=arrowPath(a,{x:end.x*cell,y:end.y*cell});
          const hitKey=n.id+"|"+p.corner+"|"+p.target;
          const hot=erase && eraseHover===hitKey;
          return <g key={hitKey} fill="none" strokeLinecap="round" strokeLinejoin="round">
            <path d={d} stroke={hot?"#ffd9d4":"#fffef8"} strokeWidth={4.5}/>
            <path d={d} stroke={hot?"#b3261e":ghost===p?"#168569":"#263b60"} strokeWidth={2.2} strokeDasharray={ghost===p?"5 3":undefined}/>
            {/* 擦除模式：透明加粗命中带，点击只移除这一条指向，不删文本框；阻止冒泡以免触发格内擦除 */}
            {erase && ghost!==p && <path d={d} stroke="transparent" strokeWidth={14}
              style={{cursor:"pointer",pointerEvents:"stroke"}}
              onPointerEnter={()=>setEraseHover(hitKey)} onPointerLeave={()=>setEraseHover(undefined)}
              onPointerDown={e=>{
                if(e.button!==0)return;
                e.stopPropagation();
                setEraseHover(undefined);
                change(eraseTextPointer(notes,n.id,p.corner,p.target));
              }}/>}
          </g>;
        });
      })}
    </svg>
    {shown.map(note=>{
      if(note.image && !active && !erase)return null;
      const chosen=interactive && !draft && selected===note.id;
      return <div key={note.id} data-note={note.id} className={"map-note"+(note.image?" map-illustration":"")+(chosen?" chosen":"")}
        style={{...anchor(note),pointerEvents:erase || (note.image?active:interactive)?"auto":"none",height:note.image?note.height:undefined,cursor:erase?"pointer":"move",
          width:note.width??"max-content",maxWidth:note.width?width:Math.min(width,300),
          minHeight:note.height?Math.min(height,note.height):undefined,maxHeight:height}}
        title={interactive?"拖动移动，双击编辑。点击角点指向目标，按住四角拖动调整大小。":undefined}
        onDoubleClick={e=>{if(interactive && !corner && !(e.target as Element).closest("button"))edit(note);}}
        onPointerDown={e=>{
          e.stopPropagation();
          if(e.button!==0||draft)return;
          if(erase)return remove(note);
          if(!interactive)return;
          const box=e.currentTarget;
          const cornerKey=(e.target as HTMLElement).dataset.corner as TextCorner|undefined;
          const r=layer.current!.getBoundingClientRect(),b=box.getBoundingClientRect();
          select(note.id);point(undefined);setHover(undefined);
          box.setPointerCapture(e.pointerId);
          drag.current={note:{...note,x:(b.left+b.width/2-r.left)*cols/r.width,y:(b.top+b.height/2-r.top)*rows/r.height},
            x:e.clientX,y:e.clientY,w:box.offsetWidth,h:box.offsetHeight,corner:cornerKey,wasCorner:corner,wasSelected:selected===note.id && !corner};
        }}
        onPointerMove={e=>{
          const d=drag.current;
          if(!d||d.note.id!==note.id||!layer.current)return;
          const r=layer.current.getBoundingClientRect();
          const dx=(e.clientX-d.x)*width/r.width,dy=(e.clientY-d.y)*height/r.height;
          if(!preview && Math.hypot(dx,dy)<2)return;
          const x=d.note.x*cell,y=d.note.y*cell;
          if(d.corner) return move(resizeNoteFromCorner(d.note,d.corner,dx,dy,width,height,cell,d.w,d.h));
          return move({...d.note,
            x:Math.max(d.w/2,Math.min(width-d.w/2,x+dx))/cell,
            y:Math.max(d.h/2,Math.min(height-d.h/2,y+dy))/cell});
        }}
        onPointerCancel={()=>{drag.current=undefined;move(undefined);}}
        onPointerUp={e=>{
          if(e.button!==0||drag.current?.note.id!==note.id)return;
          const d=drag.current;drag.current=undefined;
          if(preview)replace(preview);
          else if(d.corner){ // 未拖动 = 短按角点，仍切换指向模式
            point(d.wasCorner===d.corner?undefined:d.corner);setHover(undefined);
          }
          else if(active && d.wasSelected) edit(note);
          move(undefined);
        }}>
        {note.image?<img src={note.image} alt={note.text} draggable={false} style={{width:"100%",height:"100%",objectFit:"fill",pointerEvents:"none",minHeight:0}}/>:<div style={{maxHeight:height-8,overflow:"auto"}}>{note.text}</div>}
        {chosen && <>
          {(["nw","ne","sw","se"] as const).map(k=><button key={k} type="button"
            className={"note-point "+k+(corner===k?" on":"")} data-corner={k}
            aria-label={({nw:"左上",ne:"右上",sw:"左下",se:"右下"}[k])+"角：点击指向，按住拖动缩放"}
            title="点击指向棋子或地形，按住拖动调整文本框大小，右键结束"
            onClick={e=>e.stopPropagation()}/>)}
        </>}
      </div>;
    })}
    {interactive && draft && <div style={{position:"absolute",...anchor(draft),zIndex:1,
        background:"white",padding:8,borderRadius:8,boxShadow:"0 3px 15px #14254055",
        width:Math.min(width,235),boxSizing:"border-box",cursor:"default"}}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key==="Escape") edit(undefined);
        if (e.key==="Enter" && !e.shiftKey && e.target instanceof HTMLTextAreaElement) {
          e.preventDefault();
          save();
        }
      }}>
      <textarea autoFocus aria-label="地图文字" placeholder="输入文字，Shift + Enter 换行"
        rows={3} style={{width:"100%",boxSizing:"border-box",resize:"vertical",userSelect:"text"}}
        value={draft.text} onChange={e=>edit({...draft,text:e.target.value})}/>
      <div style={{display:"flex",gap:6,justifyContent:"flex-end"}}>
        {notes.some(n=>n.id===draft.id) && <button style={{marginRight:"auto",color:"#ab3434"}}
          onClick={()=>{remove(draft);edit(undefined);}}>删除</button>}
        <button onClick={()=>edit(undefined)}>取消</button>
        <button disabled={!draft.text.trim()} onClick={save}>保存</button>
      </div>
    </div>}
  </div>;
}
