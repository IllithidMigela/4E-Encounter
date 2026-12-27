import { useState } from "react";
import { arrange, type PhaseChoice, type PhasePrompt } from "./phaseOrder";

export default function TurnStartOrderDialog({prompt,onChoose}:{
  prompt: PhasePrompt; onChoose: (choice:PhaseChoice)=>void;
}) {
  const [items,setItems] = useState(prompt.items);
  const [declined,setDeclined] = useState<string[]>([]);
  const reviews=items.filter(x=>x.response==="review");
  const [index,setIndex]=useState(reviews.length && !items.some(x=>!x.response) ? 0 : -1);
  const choice={order:items.map(x=>x.id),declined};
  const current=reviews[index];
  const visible=current?[current]:items;
  function decide(cancel:boolean) {
    const next=cancel?[...declined,current.id]:declined;
    if (index+1===reviews.length) onChoose({...choice,declined:next});
    else { setDeclined(next); setIndex(index+1); }
  }
  function move(i:number, by:number) {
    const copy = [...items];
    [copy[i],copy[i+by]] = [copy[i+by],copy[i]];
    setItems(copy);
  }
  return <div className="es-overlay" style={{zIndex:400}}>
    <div className="es-dialog" role="dialog" aria-modal="true" aria-labelledby="phase-title"
      style={{width:560,maxWidth:"96vw",maxHeight:"90vh",display:"flex",flexDirection:"column"}}>
      <div className="es-dialog-head"><span id="phase-title" className="es-dialog-title">
        {current ? "触发裁决 · "+(index+1)+" / "+reviews.length : prompt.name+" · 回合"+(prompt.at==="start"?"开始":"结束")}</span></div>
      <div className="es-dialog-sub">{current ? "请核对触发条件。交由 DM 处理只记录待办，取消将跳过此条。" : "按从上到下的顺序结算，触发项保留卡面顺序。标注“人工”的效果由 DM 执行。"}</div>
      <div style={{overflowY:"auto",padding:"0 18px"}}>
        {visible.map((x,i)=><div key={x.id} style={{display:"flex",gap:8,alignItems:"center",borderBottom:"1px solid #8884",padding:"12px 0"}}>
          {!current && <b>{i+1}</b>}
          <div style={{flex:1,overflowWrap:"anywhere"}}>
            <strong style={{textDecoration:declined.includes(x.id)?"line-through":"none"}}>{x.label}</strong>
            <div style={{opacity:.8,fontSize:13}}>{x.source}{x.manual?" · 人工":""}</div>
          </div>
          {x.optional && !x.response && <label><input type="checkbox" checked={!declined.includes(x.id)}
            onChange={e=>setDeclined(e.target.checked?declined.filter(k=>k!==x.id):[...declined,x.id])}/>发动</label>}
          {!current && [-1,1].map(by=><button className="es-btn-cancel" key={by} type="button"
            aria-label={(by<0?"上移":"下移")+x.label} disabled={!items[i+by] || !!(x.response && items[i+by].response)}
            onClick={()=>move(i,by)}>{by<0?"↑":"↓"}</button>)}
        </div>)}
      </div>
      <div className="es-dialog-actions">
        {current ? <>
          <button className="es-btn-cancel" onClick={()=>decide(true)}>取消此条</button>
          <button className="es-btn-apply" onClick={()=>decide(false)}>交由 DM 处理</button>
        </> : <>
          <button className="es-btn-cancel" onClick={()=>{setItems(prompt.items);setDeclined([])}}>恢复默认</button>
          <button className="es-btn-apply" disabled={!arrange(items,choice)}
            onClick={()=>reviews.length ? setIndex(0) : onChoose(choice)}>{reviews.length?"逐条裁决":"确认结算"}</button>
        </>}
      </div>
    </div>
  </div>;
}
