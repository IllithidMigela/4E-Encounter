import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Combatant } from "../types";
import { getPanelBridge } from "./panelBridge";
import { columns, initialSelection, keys, playerData, type DisplayData, type Selection } from "./playerRoster";
import { tokenNumbers } from "./tokenNumbers";
import "./playerDisplay.css";

export function usePlayerDisplay(running:boolean, list:Combatant[], order:string[], index:number, round:number) {
  const [choice,setChoice]=useState<Selection|null>(null);
  const [id]=useState(()=>Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"));
  const channel=useRef<BroadcastChannel|null>(null);
  const latest=useRef<DisplayData|null>(null);
  useEffect(()=>{
    const bus=new BroadcastChannel(id);
    channel.current=bus;
    const publish=()=>bus.postMessage(latest.current);
    const clear=()=>bus.postMessage(null);
    window.addEventListener("pagehide",clear);
    bus.onmessage=e=>{if(e.data==="ready") publish();};
    const heartbeat=setInterval(()=>{if(latest.current) publish();},3000);
    return ()=>{window.removeEventListener("pagehide",clear);clearInterval(heartbeat);bus.postMessage(null);bus.close();};
  },[id]);
  useEffect(()=>{
    if(!running) setChoice(null);
    latest.current=running && choice ? playerData(list,order,index,round,choice) : null;
    channel.current?.postMessage(latest.current);
  },[running,choice,list,order,index,round]);
  function present(next:Selection|null) {
    if (!next || !running) {setChoice(null);return;}
    const bridge=getPanelBridge();
    if(bridge) {
      if(!bridge.openPlayers) return window.alert("请更新桌面端并重新启动后使用玩家展示。");
      void bridge.openPlayers(id).catch(()=>{setChoice(null);window.alert("无法打开玩家窗口。");});
    } else {
      const url=new URL(location.pathname,location.href);
      url.searchParams.set("players",id);
      if(!window.open(url,"players-"+id,"popup,width=1040,height=560")) return window.alert("请允许此页面打开弹窗。");
    }
    setChoice(next);
  }
  return {choice,present};
}

function toggle<T>(items:T[], value:T) {
  return items.includes(value) ? items.filter(x=>x!==value) : [...items,value];
}

export function PlayerControls({list,choice,present}:{list:Combatant[];choice:Selection|null;present:(s:Selection|null)=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  const [draft,setDraft]=useState<Selection>(()=>initialSelection(list));
  const numbers=tokenNumbers(list);
  return <>
    <button type="button" className="es-float-btn" title={choice?"玩家展示 · 调整或停止":"玩家展示"} aria-label="玩家展示"
      style={choice?{color:"#087c60"}:undefined} onPointerDown={e=>e.stopPropagation()}
      onClick={()=>{setDraft(choice??initialSelection(list));ref.current?.showModal();}}>
      <span className="material-symbols-outlined">present_to_all</span>
    </button>
    {createPortal(<dialog className="player-options" ref={ref} onKeyDown={e=>e.stopPropagation()}
      onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}>
      <h2>玩家展示</h2>
      <p>勾选要公开的棋子和数据。轮次和行动顺序始终显示。战斗数据中已隐藏的棋子不会展示。</p>
      {(["pc","monster"] as const).map(kind=>{
        const group=list.filter(c=>c.kind===kind && c.pos && !c.rosterHidden);
        const all=group.every(c=>draft.ids.includes(c.cid));
        return <section key={kind}>
          <strong>{kind==="pc"?"玩家角色":"怪物"}</strong>
          {!!group.length && <button onClick={()=>setDraft({...draft,ids:[...draft.ids.filter(id=>!group.some(c=>c.cid===id)),...(all?[]:group.map(c=>c.cid))]})}>{all?"取消全选":"全选棋子"}</button>}
          <div className="player-picks">{group.length ? group.map(c=>
            <label key={c.cid}><input type="checkbox" checked={draft.ids.includes(c.cid)}
              onChange={()=>setDraft({...draft,ids:toggle(draft.ids,c.cid)})}/>{c.name}{numbers.has(c.cid)?" #"+numbers.get(c.cid):""}</label>) : "暂无可展示的棋子"}</div>
          <div className="player-fields">{keys.map(k=><label key={k}>
            <input type="checkbox" checked={draft[kind].includes(k)}
              onChange={()=>setDraft({...draft,[kind]:toggle(draft[kind],k)})}/>{columns[k]}</label>)}</div>
        </section>;
      })}
      <footer>
        {choice && <button style={{marginRight:"auto"}} onClick={()=>{present(null);ref.current?.close();}}>停止展示</button>}
        <button onClick={()=>ref.current?.close()}>取消</button>
        <button className="player-primary" onClick={()=>{present(draft);ref.current?.close();}}>
          {choice?"更新并显示":"打开玩家窗口"}</button>
      </footer>
    </dialog>,document.body)}
  </>;
}

export function PlayerDisplay({id}:{id:string}) {
  const [data,setData]=useState<DisplayData|null>(null);
  useEffect(()=>{
    document.title="战斗数据 · 玩家展示";
    const bus=new BroadcastChannel(id);
    let timer:number;
    bus.onmessage=e=>{
      setData(e.data);
      clearTimeout(timer);
      timer=window.setTimeout(()=>setData(null),10000);
    };
    bus.postMessage("ready");
    return ()=>{clearTimeout(timer);bus.close();};
  },[id]);
  return <main className="player-screen">
    <header>战斗数据 {data && <strong>第 {data.round} 轮</strong>}</header>
    {!data?.rows.length ? <p>{data?"暂无公开棋子":"等待 DM 展示"}</p> :
      <table><thead><tr><th>角色</th>{data.headings.map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{data.rows.map((row,i)=><tr key={i} className={row.active?"acting":""}>
          <th>{row.active?"▶ ":""}{row.name}</th>{row.cells.map((v,j)=><td key={j}>{v}</td>)}
        </tr>)}</tbody></table>}
  </main>;
}
