import { useRef, useState } from "react";
import type { MapText } from "../types";

interface Props {
  notes: MapText[];
  change: (notes: MapText[]) => void;
  active: boolean;
  erase: boolean;
  cols: number;
  rows: number;
  cell: number;
}

export function MapTextLayer({ notes, change, active, erase, cols, rows, cell }: Props) {
  const layer = useRef<HTMLDivElement>(null);
  const [draft, edit] = useState<MapText>();
  const [preview, move] = useState<MapText>();
  const drag = useRef<{note: MapText; x: number; y: number} | undefined>(undefined);
  const width = cols * cell, height = rows * cell;
  const replace = (note: MapText) => change(notes.map(n => n.id === note.id ? note : n));
  const remove = (note: MapText) => change(notes.filter(n => n.id !== note.id));
  const save = () => {
    if (!draft?.text.trim()) return;
    const old = notes.find(n => n.id === draft.id);
    if (!old) change([...notes, draft]);
    else if (old.text !== draft.text) replace(draft);
    edit(undefined);
  };
  // Keep the entire box inside the board even at the outermost corners.
  const anchor = ({x,y}: MapText) => ({
    left: x * cell, top: y * cell,
    transform: "translate(clamp(" + (-x*cell) + "px,-50%,calc(" + (width-x*cell) +
      "px - 100%)),clamp(" + (-y*cell) + "px,-50%,calc(" + (height-y*cell) + "px - 100%)))"
  });
  return <div ref={layer} style={{position:"absolute",inset:0,width,height,zIndex:45,
      pointerEvents:active?"auto":"none",cursor:active?"text":undefined}}
    onClick={e => e.stopPropagation()}
    onPointerDown={e => {
      e.stopPropagation();
      if (!active || draft || e.button !== 0 || e.target !== e.currentTarget) return;
      const r = e.currentTarget.getBoundingClientRect();
      edit({id:crypto.randomUUID?.() ?? Date.now().toString(36), x:(e.clientX-r.left)*cols/r.width,
        y:(e.clientY-r.top)*rows/r.height, text:""});
    }}>
    {notes.map(note => <div key={note.id} style={{position:"absolute",
        ...anchor(preview?.id === note.id ? preview : note),
        pointerEvents:active || erase ? "auto":"none", cursor:erase?"pointer":"move",
        background:"#fffef8", color:"#202939", padding:"3px 8px", borderRadius:5,
        border:"1px solid #7284a6", boxShadow:"0 1px 4px #0003", font:"600 15px/1.45 sans-serif",
        whiteSpace:"pre-wrap",overflowWrap:"anywhere",width:"max-content",maxWidth:Math.min(width,300),
        boxSizing:"border-box",userSelect:"none",touchAction:"none"}}
      onPointerDown={e => {
        e.stopPropagation();
        if (e.button !== 0 || draft) return;
        if (erase) return remove(note);
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {note,x:e.clientX,y:e.clientY};
      }}
      onPointerMove={e => {
        const d = drag.current;
        if (!d || d.note.id !== note.id || !layer.current) return;
        const dx=e.clientX-d.x, dy=e.clientY-d.y;
        if (!preview && Math.hypot(dx,dy)<4) return;
        const r=layer.current.getBoundingClientRect();
        move({...note,x:Math.max(0,Math.min(cols,d.note.x+dx*cols/r.width)),
          y:Math.max(0,Math.min(rows,d.note.y+dy*rows/r.height))});
      }}
      onPointerCancel={() => { drag.current=undefined; move(undefined); }}
      onPointerUp={e => {
        if (e.button !== 0 || drag.current?.note.id !== note.id) return;
        drag.current=undefined;
        if (preview) replace(preview);
        else edit(note);
        move(undefined);
      }}>{note.text}</div>)}
    {active && draft && <div style={{position:"absolute",...anchor(draft),zIndex:1,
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
