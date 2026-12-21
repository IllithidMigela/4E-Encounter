import { useState } from "react";
import type { Combatant } from "./types";
import { descriptionText, editMonsterEffect } from "./monsterEffectEdit";

interface Props {
  c: Combatant;
  start: number;
  source: string;
  html: string;
  onPatch: (patch: Partial<Combatant>) => void;
}

export function MonsterEffectEditor({c,start,source,html,onPatch}: Props) {
  const [draft,setDraft] = useState<string>();
  const [error,setError] = useState(false);
  const original = descriptionText(source);
  const cancel = () => {setDraft(undefined); setError(false);};
  function save() {
    if (!draft?.trim()) return;
    if (draft !== original) {
      const patch = editMonsterEffect(c,start,source,draft);
      if (!patch) return setError(true);
      onPatch(patch);
    }
    cancel();
  }
  if (draft === undefined) return <div className="wst-desc">
    <button type="button" title="编辑效果" style={{float:"right",fontSize:12,color:"#45572c",
      background:"#f5f6ec",border:"1px solid #c6c9ae",borderRadius:4,cursor:"pointer",marginLeft:4}}
      onClick={()=>setDraft(original)}>编辑</button>
    <span dangerouslySetInnerHTML={{__html:html}}/>
  </div>;
  return <div className="wst-desc" onKeyDown={e=>{
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key==="Escape") cancel();
    if (e.ctrlKey && e.key==="Enter") {e.preventDefault();save();}
  }}>
    <textarea autoFocus aria-label="编辑效果" rows={Math.min(12,Math.max(4,draft.split("\n").length+2))}
      style={{width:"100%",boxSizing:"border-box",font:"inherit",lineHeight:1.5,resize:"vertical",
        padding:6,borderRadius:4,userSelect:"text",border:"1px solid #78835a"}}
      value={draft} onChange={e=>{setDraft(e.target.value);setError(false);}}/>
    {error && <div role="alert">无法匹配原威能，修改未保存。</div>}
    <div style={{display:"flex",alignItems:"center",gap:6,fontSize:12}}>
      <span style={{marginRight:"auto"}}>仅当前怪物 · Ctrl+Enter 保存</span>
      <button onClick={cancel}>取消</button>
      <button disabled={!draft.trim()} onClick={save}>保存</button>
    </div>
  </div>;
}
