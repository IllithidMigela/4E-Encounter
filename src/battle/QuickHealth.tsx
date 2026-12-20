import { createContext, useContext, useState } from "react";
import type { Combatant } from "../types";
import { dealDamage, heal } from "../engine";

const modes = ["伤害","治疗","临时生命"] as const;
export type HealthMode = typeof modes[number];
export function previewHealth(c:Combatant,mode:HealthMode,n:number){
  const next={...c,conditions:[...c.conditions]};
  if(!Number.isSafeInteger(n)||n<1||n>999999)return next;
  if(mode==="伤害")dealDamage(next,n,{noMod:true});
  else if(mode==="治疗")heal(next,n);
  else next.tempHp=Math.max(c.tempHp,n);
  return next;
}
export const QuickContext=createContext<null|{
  record:(cid:string,mode:HealthMode,n:number)=>void;
  desk:(cid:string)=>void;
  undo?:{cid:string;label:string;run:()=>void};
}>(null);

export default function QuickHealth({actor,close}:{actor:Combatant;close:()=>void}){
  const tools=useContext(QuickContext);
  const [mode,setMode]=useState<HealthMode>("伤害");
  const [amount,setAmount]=useState("");
  if(!tools)return null;
  const n=Number(amount);
  const next=previewHealth(actor,mode,n);
  const changed=next.hp!==actor.hp||next.tempHp!==actor.tempHp;
  return <form className="quick-health" onKeyDown={e=>{
    e.stopPropagation();
    if(e.key==="Escape")close();
  }} onSubmit={e=>{
    e.preventDefault();
    if(!changed)return;
    tools.record(actor.cid,mode,n);
    close();
  }}>
    <div>{modes.map(m=><button type="button" key={m} aria-pressed={m===mode} onClick={e=>{
      setMode(m);e.currentTarget.form?.querySelector("input")?.select();
    }}>{m}</button>)}</div>
    <div><input autoFocus type="number" aria-label="快速记账数值" min="1" max="999999" required
      placeholder={mode==="伤害"?"最终伤害":mode==="治疗"?"治疗量":"临时生命取高"}
      value={amount} onChange={e=>setAmount(e.target.value)}/>
      <button disabled={!changed}>确认</button></div>
    <small>HP {actor.hp}{actor.hp!==next.hp?" → "+next.hp:""}/{actor.maxHp}　临时 {actor.tempHp}{actor.tempHp!==next.tempHp?" → "+next.tempHp:""}</small>
    <div><button type="button" onClick={()=>{close();tools.desk(actor.cid)}}>使用威能</button>
      {tools.undo?.cid===actor.cid && <button type="button" title={tools.undo.label} onClick={()=>{close();tools.undo?.run()}}>撤回上笔</button>}</div>
  </form>;
}
