import { useEffect, useRef, useState } from "react";
import { applyCard, cardFields } from "../monsterCardEdit";
import type { Combatant } from "../types";
import "./monsterCard.css";

export function MonsterCardEditor({c,close,save}:{c:Combatant;close:()=>void;save:(p:Partial<Combatant>)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [source]=useState(c.rawText);
  const [fields]=useState(()=>cardFields(c));
  const [values,setValues]=useState(()=>fields.map(f=>f.value));
  const [error,setError]=useState("");
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  function commit(){
    if (source!==c.rawText) return setError("怪物卡已在其他窗口更改，请取消后重新编辑。");
    try {
      save(applyCard(c,fields,values));
      close();
    } catch(e) {setError(String(e instanceof Error ? e.message : e));}
  }
  return <dialog className="monster-card-editor" aria-label="编辑怪物卡" ref={dialog}
    onCancel={close} onKeyDown={e=>{
      e.stopPropagation();
      if (!e.nativeEvent.isComposing && e.ctrlKey && e.key==="Enter") commit();
    }}>
    <header><strong>编辑怪物卡</strong><small>仅修改当前棋子</small></header>
    <section>
      {fields.map((f,i)=>{
        const props={value:values[i],onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
          const next=values.slice();
          next[i]=e.target.value;
          if (f.label==="生命值" && Number(next[i])>0) {
            const j=fields.findIndex(x=>x.label==="重伤");
            if (j>=0 && Number(values[j])===Math.floor(Number(values[i])/2))
              next[j]=String(Math.floor(Number(next[i])/2));
          }
          setValues(next);
          setError("");
        }};
        const wide=f.label==="效果" || f.label==="动作分区" || f.label==="体型与类别" || f.value.length>14;
        return <div key={i} style={{display:"contents"}}>
          {f.group!==fields[i-1]?.group && <h4>{f.group}</h4>}
          <label style={{gridColumn:wide?"1/-1":undefined}}>{f.label==="生命值"?"生命上限":f.label}
            {f.label==="效果" ? <textarea rows={Math.min(10,Math.max(3,Math.ceil(f.value.length/24)+1))} {...props}/> : <input {...props}/>}
          </label>
        </div>;
      })}
    </section>
    <footer>
      {error && <div role="alert" style={{color:"#ad342b",width:"100%"}}>{error}</div>}
      <button onClick={close}>取消</button>
      <button disabled={values.every((v,i)=>v===fields[i].value)} onClick={commit}>保存修改</button>
    </footer>
  </dialog>;
}
