import { useState } from "react";
import { arrange, type PhaseChoice, type PhasePrompt } from "./phaseOrder";

export default function TurnStartOrderDialog({prompt,onChoose}:{
  prompt: PhasePrompt; onChoose: (choice:PhaseChoice)=>void;
}) {
  const [items,setItems] = useState(prompt.items);
  const [declined,setDeclined] = useState<string[]>([]);
  const choice={order:items.map(x=>x.id),declined};
  function move(i:number, by:number) {
    const copy = [...items];
    [copy[i],copy[i+by]] = [copy[i+by],copy[i]];
    setItems(copy);
  }
  return <div className="es-overlay">
    <div className="es-dialog" role="dialog" aria-modal="true" aria-labelledby="phase-title"
      style={{width:560,maxWidth:"96vw",maxHeight:"90vh",display:"flex",flexDirection:"column"}}>
      <div className="es-dialog-head"><span id="phase-title" className="es-dialog-title">
        {prompt.name} · 回合{prompt.at==="start"?"开始":"结束"}</span></div>
      <div className="es-dialog-sub">按从上到下的顺序结算。确认后才会掷骰，标注“人工”的效果由 DM 执行。</div>
      <div style={{overflowY:"auto",padding:"0 18px"}}>
        {items.map((x,i)=><div key={x.id} style={{display:"flex",gap:8,alignItems:"center",borderBottom:"1px solid #8884",padding:"12px 0"}}>
          <b>{i+1}</b>
          <div style={{flex:1,overflowWrap:"anywhere"}}>
            <strong style={{textDecoration:declined.includes(x.id)?"line-through":"none"}}>{x.label}</strong>
            <div style={{opacity:.8,fontSize:13}}>{x.source}{x.manual?" · 人工":""}</div>
          </div>
          {x.optional && <label><input type="checkbox" checked={!declined.includes(x.id)}
            onChange={e=>setDeclined(e.target.checked?declined.filter(k=>k!==x.id):[...declined,x.id])}/>发动</label>}
          {[-1,1].map(by=><button className="es-btn-cancel" key={by} type="button"
            aria-label={(by<0?"上移":"下移")+x.label} disabled={!items[i+by]}
            onClick={()=>move(i,by)}>{by<0?"↑":"↓"}</button>)}
        </div>)}
      </div>
      <div className="es-dialog-actions">
        <button className="es-btn-cancel" onClick={()=>{setItems(prompt.items);setDeclined([])}}>恢复默认</button>
        <button className="es-btn-apply" disabled={!arrange(items,choice)} onClick={()=>onChoose(choice)}>确认结算</button>
      </div>
    </div>
  </div>;
}
