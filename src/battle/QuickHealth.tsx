import { createContext, useContext, useMemo, useState } from "react";
import { DAMAGE_TYPE_LABEL, type Combatant } from "../types";
import type {Moment} from "../core/preview/commit";
import {prepareQuick} from "./quickBurst";
import type {Entry,DamageReceipt} from "./quickDamage";
import {DamageSteps} from "./DamageSteps";
import {resourceSummary} from "./customResource";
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
  moment:Moment;
  units:Combatant[];
  bindings?:import("./damageResponse").Bindings;
  walls:ReadonlySet<string>;
  correction?:DamageReceipt;
  lastDamage?:DamageReceipt;
  record:(cid:string,mode:HealthMode,n:number,entry:Entry,proof?:DamageReceipt)=>boolean;
  desk:(cid:string)=>void;
  undo?:{cid:string;label:string;run:()=>void};
}>(null);

export default function QuickHealth({actor,close}:{actor:Combatant;close:()=>void}){
  const tools=useContext(QuickContext);
  const [mode,setMode]=useState<HealthMode>("伤害");
  const [amount,setAmount]=useState("");
  const [kind,setKind]=useState<Entry["kind"]>("finalDamage");
  const [type,setType]=useState<Entry["type"]>(null);
  const [skippedIds,setSkippedIds]=useState<string[]>([]);
  const [skippedResets,setSkippedResets]=useState<string[]>([]);
  const [skippedResponses,setSkippedResponses]=useState<string[]>([]);
  const [rolls,setRolls]=useState<Record<string,number>>({});
  const scene=useMemo(()=>tools && (tools.bindings?.size || tools.units.some(c=>c.damageResponses?.length) ||
    Object.values(actor.customResources??{}).some(r=>r?.onFull && r.onFull!=="reset"))
    ?JSON.stringify([tools.units,[...tools.walls],Array.from(tools.bindings??[])]):undefined,
    [tools?.units,tools?.walls,tools?.bindings,actor.customResources]);
  const [initialScene]=useState(scene);
  const [id]=useState(()=>crypto.randomUUID());
  const [opening]=useState(()=>JSON.stringify([actor,tools?.moment.branch,tools?.moment.round,tools?.moment.active,tools?.moment.phase]));
  const [failed,setFailed]=useState(false);
  if(!tools)return null;
  const n=Number(amount);
  const entry={kind,amount:n,type,skippedIds,skippedResets,skippedResponses,rolls};
  const damage=mode==="伤害";
  const stale=damage && (initialScene!==scene || opening!==JSON.stringify([actor,tools.moment.branch,tools.moment.round,tools.moment.active,tools.moment.phase]));
  const plan=damage&&!stale?prepareQuick(tools.units,tools.walls,actor.cid,tools.moment,id,entry,tools.bindings):undefined;
  const next=damage?plan?.next??actor:previewHealth(actor,mode,n);
  const changed=next.hp!==actor.hp||next.tempHp!==actor.tempHp;
  const resources=resourceSummary(actor.customResources);
  return <form className="quick-health" onKeyDown={e=>{
    e.stopPropagation();
    if(e.key==="Escape")close();
  }} onSubmit={e=>{
    e.preventDefault();
    if(plan?.receipt.blocked || (!changed && !plan))return;
    if(!tools.record(actor.cid,mode,n,entry,plan?.receipt)){setFailed(true);return}
    close();
  }}>
    <div>{modes.map(m=><button type="button" key={m} aria-pressed={m===mode} onClick={e=>{
      setMode(m);e.currentTarget.form?.querySelector("input")?.select();
    }}>{m}</button>)}</div>
    {damage && <>
      <select aria-label="伤害口径" value={kind} onChange={e=>setKind(e.target.value as Entry["kind"])}>
        <option value="finalDamage">最终伤害（已减免）</option>
        <option value="raw">原伤（已算攻击方）</option>
        <option value="hpLoss">直接减生命</option>
      </select>
      {kind!=="hpLoss" && <select aria-label="伤害类型" value={type??""} onChange={e=>setType((e.target.value||null) as Entry["type"])}>
        <option value="">{kind==="raw"?"请选择伤害类型":"类型未知"}</option>
        <option value="untyped">无类型</option>
        {Object.entries(DAMAGE_TYPE_LABEL).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>}
      {kind==="raw" && <small>仅算目标常驻修正<br/>有响应或额外效果请手填终值</small>}
    </>}
    <div><input autoFocus type="number" aria-label="快速记账数值" min="1" max="999999" required
      placeholder={damage?(kind==="raw"?"原伤":kind==="hpLoss"?"减生命":"最终伤害"):mode==="治疗"?"治疗量":"临时生命取高"}
      value={amount} onChange={e=>setAmount(e.target.value)}/>
      <button disabled={!!plan?.receipt.blocked || (!changed&&!plan)}>确认</button></div>
    {(failed||stale) && <small role="alert">战场或目标已变化，未提交，请重新打开核对</small>}
    {damage && !stale && n>0 && !plan && <small>请核对目标、类型和数值，特殊修正请改填终值</small>}
    {plan && kind==="raw" && <small>修正后 {plan.receipt.result.parts[0].afterMods}</small>}
    {resources && <small style={{overflowWrap:"anywhere"}}>当前资源 · {resources}</small>}
    <DamageSteps receipt={plan?.receipt} onChange={setSkippedIds} onResets={setSkippedResets}
      onResponse={(key,skip)=>setSkippedResponses(prev=>skip?[...prev,key]:prev.filter(k=>k!==key))}
      rolls={rolls} setRolls={setRolls} correction={tools.correction}/>
    {plan?.receipt.blocked && <small role="alert">{plan.receipt.blocked}</small>}
    {!amount && tools.lastDamage?.operation.target===actor.cid && <DamageSteps receipt={tools.lastDamage}/>}
    <small>HP {actor.hp}{actor.hp!==next.hp?" → "+next.hp:""}/{actor.maxHp}　临时 {actor.tempHp}{actor.tempHp!==next.tempHp?" → "+next.tempHp:""}</small>
    <div><button type="button" onClick={()=>{close();tools.desk(actor.cid)}}>使用威能</button>
      {tools.undo?.cid===actor.cid && <button type="button" title={tools.undo.label} onClick={()=>{close();tools.undo?.run()}}>撤回上笔</button>}</div>
  </form>;
}
