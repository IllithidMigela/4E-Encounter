import type { Combatant, ActiveEffect } from "../types";
import { tokenName } from "./ManualAttack";

export function StatusSource({target,all,patch}:{
  target:Combatant; all:Combatant[]; patch:(cid:string,p:Partial<Combatant>)=>void;
}){
  return <>{(["marked","grabbed"] as const).map(k=>{
    if(!target.conditions.includes(k))return null;
    const meta=target.condUntil?.[k];
    const value=meta?.markerId??meta?.appliedBy??"";
    return <label key={k} style={{display:"flex",alignItems:"center",gap:8,margin:"6px 0"}}>
      {k==="marked"?"标记者":"擒抱者"}
      <select value={value} style={{maxWidth:180}} onChange={e=>{
        const id=e.target.value||undefined;
        const anchor=meta?.source===value && value ? id : meta?.source;
        patch(target.cid,{condUntil:{...target.condUntil,[k]:{
          ...(!meta?{at:"end" as const,manualRemoval:true,dur:"手动解除"}:meta),
          source:anchor,appliedBy:id,markerId:k==="marked"?id:undefined
        }}});
      }}>
        <option value="">未指定</option>
        {value && !all.some(c=>c.cid===value) && <option value={value}>已离场</option>}
        {all.filter(c=>c.cid!==target.cid).map(c=><option key={c.cid} value={c.cid}>{tokenName(c,all)}</option>)}
      </select>
    </label>;
  })}</>;
}

export function timedBuff(label:string,duration:string,target:string,current:string):ActiveEffect {
  const at=duration==="直到你下回合开始"?"start":
    ["直到你下回合结束","直到目标下回合结束"].includes(duration)?"end":"keep";
  return {kind:"buff",label,duration:duration||undefined,
    manualTimer:{source:target,owner:target,at,skip:at==="end" && current===target}};
}
