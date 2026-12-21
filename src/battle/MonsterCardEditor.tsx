import { ICON_MAP } from "../WikiStatBlock";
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
  const ability = /^(力量|敏捷|感知|体质|智力|魅力)$/;
  const rows = new Map<number,number[]>();
  fields.forEach((f,i)=>{
    const row=f.start<0 || f.label==="等级与职能" ? -1 : (source??"").lastIndexOf("<div",f.start);
    if (!rows.has(row)) rows.set(row,[]);
    rows.get(row)!.push(i);
  });
  return <dialog className="monster-card-editor" aria-label="编辑怪物卡" ref={dialog}
    onCancel={close} onKeyDown={e=>{
      e.stopPropagation();
      if (!e.nativeEvent.isComposing && e.ctrlKey && e.key==="Enter") commit();
    }}>
    <header><strong>编辑怪物卡</strong><small>仅修改当前棋子</small></header>
    <section>
      <div className="estk-wiki">
      {Array.from(rows,([row,indices])=>{
        const label=fields[indices[0]].label;
        const cls=row===-1?"wst-title":label==="体型与类别"?"wst-subtitle":
          label==="动作分区"?"wst-cat":label==="威能名称"?"wst-power":label==="效果"?"wst-desc":"wst-stat";
        const icon=cls==="wst-power" && source?.slice(row,fields[indices[0]].start).match(/images\/(\w+)/)?.[1];
        return <div key={row} className={cls + (ability.test(label) ? " ability-row" : "")}>
          {icon && <span className="material-symbols-outlined wst-ico">{ICON_MAP[icon]??"bolt"}</span>}
          {indices.map(i=>{
            const f=fields[i];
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
            const title=f.label==="生命值"?"生命上限":f.label;
            const compact=f.numeric || ability.test(f.label) || f.label==="侦查";
            const showLabel=cls==="wst-stat" && !["资料","移动方式"].includes(f.label);
            return <label key={i} title={title} className={compact?"compact":""}>
              {showLabel && <strong>{title}</strong>}
              {f.label==="频率" && "✦"}
              {f.label==="效果" || (f.label==="频率" && f.value.length>12) ?
                <textarea rows={1} aria-label={title} {...props}/> :
                <input aria-label={title} placeholder={title} size={1}
                  {...props}/>}
            </label>;
          })}
        </div>;
      })}
      </div>
    </section>
    <footer>
      {error && <div role="alert" style={{color:"#ad342b",width:"100%"}}>{error}</div>}
      <button onClick={close}>取消</button>
      <button disabled={values.every((v,i)=>v===fields[i].value)} onClick={commit}>保存修改</button>
    </footer>
  </dialog>;
}
