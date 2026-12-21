import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import EntryCard from "../4ebuild/sheet/EntryCard";
import type { Entry } from "../4ebuild/data/types";
import type { PowerBook, ResponsePick } from "./manualResponses";

export function responseCard(book:PowerBook | undefined, key?:string) {
  if (!key?.startsWith("pcp-")) return;
  // 物品动作的键是 pcp-item:词条 ID:序号，原物品包含完整触发与效果。
  const id=key.slice(4);
  const entry=book?.get(id.startsWith("item:") ? id.replace(/:\d+$/,"") : id) as Entry | undefined;
  return entry?.name && entry.fields ? entry : undefined;
}

export function ResponsePreview({pick,book}:{pick:ResponsePick;book?:PowerBook}) {
  const [open,setOpen]=useState(false);
  const anchor=useRef<HTMLElement>(null);
  const popup=useRef<HTMLDivElement>(null);
  const timer=useRef<number>(undefined);
  const id=useId();
  const show=()=>{window.clearTimeout(timer.current);setOpen(true);};
  const hide=()=>{window.clearTimeout(timer.current);timer.current=window.setTimeout(()=>setOpen(false),140);};
  useLayoutEffect(()=>{
    if (!open) return;
    const el=anchor.current!, card=popup.current!;
    const position=()=>{
      const a=el.getBoundingClientRect(), w=card.offsetWidth, h=card.offsetHeight;
      const left=a.left>=w+16 ? a.left-w-8 : Math.min(a.right+8,innerWidth-w-8);
      const top=a.left>=w+16 || a.right+w+16<=innerWidth ? a.top :
        a.top>innerHeight-a.bottom ? a.top-h-6 : a.bottom+6;
      card.style.left=Math.max(8,left)+"px";
      card.style.top=Math.max(8,Math.min(top,innerHeight-h-8))+"px";
    };
    position();
    const observer=new ResizeObserver(position);
    observer.observe(card);
    const scroll=(e:Event)=>{if (!card.contains(e.target as Node)) setOpen(false);};
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape"){e.stopPropagation();setOpen(false);}};
    document.addEventListener("scroll",scroll,true);
    document.addEventListener("keydown",escape,true);
    window.addEventListener("resize",position);
    return ()=>{
      observer.disconnect();
      window.clearTimeout(timer.current);
      document.removeEventListener("scroll",scroll,true);
      document.removeEventListener("keydown",escape,true);
      window.removeEventListener("resize",position);
    };
  },[open]);
  const power=pick.power;
  const entry=responseCard(book,power?.key);
  return <>
    <b ref={anchor} tabIndex={0} aria-describedby={open?id:undefined}
      style={{cursor:"help",textDecoration:"underline dotted",textUnderlineOffset:3}}
      onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>{pick.name}</b>
    {open && createPortal(<div ref={popup} id={id} role="tooltip" className="gl-pop"
      style={{position:"fixed",pointerEvents:"auto",maxHeight:"calc(100vh - 16px)",overflow:"auto",
        overscrollBehavior:"contain",background:"white",boxShadow:"0 6px 24px #14264742"}}
      onMouseEnter={show} onMouseLeave={hide}>
      {entry ? <EntryCard entry={entry}/> :
        <div className="estk-wiki">
          <div className="wst-title">{pick.name}</div>
          <div className="wst-stat">{[power?.freq,power?.range,power?.target].filter(Boolean).join(" · ")}</div>
          <div className="wst-desc">{pick.trigger}</div>
          {power?.effectText && power.effectText!==pick.trigger &&
            <div className="wst-desc">{power.effectText.replace(pick.trigger,"")}</div>}
          {power?.attack!=null && <div className="wst-stat">攻击 {power.attack>=0?"+":""}{power.attack} vs. {power.defense.toUpperCase()}　{power.damageExpr}</div>}
        </div>}
    </div>,document.body)}
  </>;
}
