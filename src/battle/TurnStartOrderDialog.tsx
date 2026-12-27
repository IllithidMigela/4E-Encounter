import { useState, type ReactNode } from "react";
import { arrange, type PhaseChoice, type PhasePrompt } from "./phaseOrder";
import {extraPrompt,type ExtraAction,type ExtraChoice} from "./extraAttack";
import type {ExtraDraft} from "./powerPause";

function ResponseFrame({title,sub,children}:{title:string;sub:string;children:ReactNode}){
  return <div className="es-overlay" style={{zIndex:400}}>
    <div className="es-dialog" role="dialog" aria-modal="true" aria-labelledby="phase-title"
      style={{width:560,maxWidth:"96vw",maxHeight:"90vh",display:"flex",flexDirection:"column"}}>
      <div className="es-dialog-head"><span id="phase-title" className="es-dialog-title">{title}</span></div>
      <div className="es-dialog-sub">{sub}</div>
      {children}
    </div>
  </div>;
}

/** 触发攻击、移动停点及其嵌套响应共享目标、骰值、暂停与放弃操作。 */
export function AttackDecisionPanel({action,draft,edit,decide,discard,pause,pauseBlocked}:{
  action:ExtraAction; draft:ExtraDraft; edit:(next:ExtraDraft)=>void; decide:(choice:ExtraChoice)=>void;
  discard?:()=>void; pause?:()=>Promise<boolean>; pauseBlocked?:string;
}){
  const [error,setError]=useState("");
  const prompt=extraPrompt(action)!;
  const atStop=action.steps.at(-1)?.kind==="moveAttack";
  const label=atStop?(action.input.stop?.journey.entries?"进入空间攻击":"停点攻击"):"额外攻击";
  const target=draft.target??(prompt.targets.length===1?prompt.targets[0].id:undefined);
  const dice=prompt.inputDice;
  const valid=!dice || (/^([1-9]|1[0-9]|20)$/.test(draft.d20) && (!draft.damage || /^\d{1,6}$/.test(draft.damage)));
  return <ResponseFrame title={atStop?"移动裁决 · "+label:"触发裁决 · 额外攻击"} sub={prompt.title}>
    <div style={{overflowY:"auto",padding:"0 18px",overflowWrap:"anywhere"}}>
      <p>{prompt.source}</p>
      {prompt.basis && <p><strong>{prompt.basis}</strong>（手填基础伤害，自动计入加值）</p>}
      {prompt.reason && <p role="status">待 DM 裁决 · {prompt.reason}</p>}
      {!!prompt.targets.length && <>
        <strong>这次{label}打谁？</strong>
        {prompt.targets.map((t,i)=><label key={t.id} style={{display:"flex",gap:8,padding:"10px 0",alignItems:"center"}}>
          <input type="radio" name="extra-target" checked={t.id===target} onChange={()=>edit({...draft,target:t.id})}/>
          {t.name==="隐藏单位"?"隐藏单位 "+(i+1):t.name}
        </label>)}
        {dice && <p>
          <label>d20 <input style={{width:55}} inputMode="numeric" value={draft.d20}
            onChange={e=>edit({...draft,d20:e.target.value})}/></label>{" "}
          <label>伤害 <input style={{width:125}} inputMode="numeric" value={draft.damage} placeholder="留空按卡掷骰"
            onChange={e=>edit({...draft,damage:e.target.value})}/></label>
        </p>}
      </>}
      {error && <p role="alert">{error}</p>}
      {!pause && pauseBlocked && <p role="note">{pauseBlocked}</p>}
    </div>
    <div className="es-dialog-actions" style={{flexWrap:"wrap"}}>
      {pause && <button className="es-btn-cancel" onClick={async()=>{if (!await pause()) setError("未能保存，请在当前窗口继续。")}}>保存并暂停</button>}
      {discard && <button className="es-btn-cancel" onClick={discard}>整笔放弃</button>}
      <button className="es-btn-cancel" onClick={()=>decide("decline")}>
        {action.steps.at(-1)?.kind==="review"?"放弃此项响应":"放弃这次"+label}</button>
      {prompt.targets.length ? <button className="es-btn-apply" disabled={!target || !valid}
        onClick={()=>decide({target:target!,input:dice?{d20:+draft.d20,damage:draft.damage?+draft.damage:undefined}:undefined})}>
        {prompt.reason?"已裁决，结算攻击":"结算"+label}</button> :
        <button className="es-btn-apply" onClick={()=>decide("review")}>交由 DM 处理</button>}
    </div>
  </ResponseFrame>;
}

export {AttackDecisionPanel as ExtraAttackPanel};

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
  return <ResponseFrame title={current ? "触发裁决 · "+(index+1)+" / "+reviews.length : prompt.name+" · 回合"+(prompt.at==="start"?"开始":"结束")}
      sub={current ? "请核对触发条件。交由 DM 处理只记录待办，取消将跳过此条。" : "按从上到下的顺序结算，触发项保留卡面顺序。标注“人工”的效果由 DM 执行。"}>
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
  </ResponseFrame>;
}
