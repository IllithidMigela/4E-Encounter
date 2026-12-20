import { useEffect,useState } from "react";
import { loadPowers } from "./manualResponses";
import { markerOf,responseOptions,type ResponsePick,type PowerBook } from "./manualResponses";
import { ALL_CONDITIONS, CONDITION_LABEL, KIND_LABEL, isObjectCid, type AttackOption, type ConditionKey, type Combatant } from "../types";
import { dealDamage } from "../engine";

const durations = {
  sourceEnd:"攻击者下回合结束", targetEnd:"目标下回合结束",
  sourceStart:"攻击者下回合开始", targetStart:"目标下回合开始",
  save:"豁免终止", keep:"手动移除"
};
type Status = {
  condition:ConditionKey|"";
  duration:keyof typeof durations;
};
export type Entry = Status & {
  segment?:string; followup?: "原动作"|"自由动作"|"借机动作"|"即时动作";
  bonus?:{name:string;amount:string};
  cid:string; result:string; damage:string; extra?:Status[]; note?:string; timer?:Exclude<Status["duration"],"save">;
};

export function tickNotes(c:Combatant,owner:string,at:"start"|"end") {
  return {...c,effects:c.effects?.flatMap(e=>{
    const t=e.manualTimer;
    if (!t || t.owner!==owner || t.at!==at) return [e];
    return t.skip?[{...e,manualTimer:{...t,skip:false}}]:[];
  })};
}

export function tokenName(c:Combatant,all:Combatant[]) {
  const peers=all.filter(x=>x.name===c.name);
  return peers.length>1?c.name+" #"+(peers.indexOf(c)+1):c.name;
}

export function shareDamage(rows:Entry[], damage:string) {
  return rows.map(r=>r.segment===undefined && r.result==="命中" && !r.damage ? {...r,damage} : r);
}

export function rowDamage(row:Entry){
  return Number(row.damage)+Number(row.bonus?.amount??0);
}

export function manualResult(c:Combatant, row:Entry, source:string, current:string, origin=source) {
  const next = {...c, conditions:[...c.conditions], condUntil:{...c.condUntil}};
  if (rowDamage(row)) dealDamage(next,rowDamage(row),{noMod:true});
  const label=row.note?.trim();
  if(label){
    const timer=row.timer??"keep";
    const owner=timer.startsWith("source")?source:c.cid;
    const at=timer==="keep"?"keep":timer.endsWith("Start")?"start":"end";
    next.effects=[...(c.effects??[]).filter(e=>e.label!==label || e.manualTimer?.source!==source),
      {kind:"note",label,source:origin,duration:durations[timer],manualTimer:{source,owner,at,skip:at==="end" && current===owner}}];
  }
  for (const {condition:k,duration} of [row,...row.extra??[]]) {
    if (!k) continue;
    if (!next.conditions.includes(k)) next.conditions.push(k);
    const owner = duration.startsWith("source") ? source : c.cid;
    const at = duration.endsWith("Start") ? "start" : "end";
    if (duration==="keep") next.condUntil[k]={at,manualRemoval:true,dur:durations.keep};
    else next.condUntil[k] = duration==="save" ? {at:"end", saveOn:"end"} :
      {at, source:owner, phase:at==="end" && current===owner ? 2 : 1, dur:durations[duration]};
    if(k==="marked")next.condUntil.marked={at,...next.condUntil.marked,markerId:source,manualRemoval:duration==="keep",dur:durations[duration]};
    next.condUntil[k]!.appliedBy=source;
  }
  return next;
}

export function describeManual(row:Entry) {
  return (row.segment!==undefined?(row.followup??"原动作")+" · "+(row.segment.trim()||"追加攻击")+" · ":"")+
    row.result+" · 伤害 "+Number(row.damage)+(row.bonus?" + "+(row.bonus.name.trim()||"追加伤害")+" "+Number(row.bonus.amount)+" = "+rowDamage(row):"")+[row,...row.extra??[]].map(s=>
    s.condition ? " · "+CONDITION_LABEL[s.condition]+"（"+durations[s.duration]+"）" : "").join("")+
    (row.note?.trim()?" · "+row.note.trim()+"（"+durations[row.timer??"keep"]+"）":"");
}

export default function ManualAttack({attack,actor,targets,onClose,onApply,all=targets,preset,source,current,ctx}:{
  source:Combatant; current:string;ctx:Parameters<typeof responseOptions>[6];
  preset?:string;
  all?:Combatant[];
  attack:AttackOption; actor:string; targets:Combatant[]; onClose:()=>void; onApply:(rows:Entry[],picks:ResponsePick[])=>void;
}) {
  const [rows,setRows]=useState<Entry[]>(()=>targets.map(t=>({cid:t.cid,result:preset===undefined?"":"仅效果",damage:preset??"",condition:"",duration:"sourceEnd"})));
  const active=rows.filter(row=>row.result!=="跳过");
  const names=[...new Set([...source.attacks.map(a=>a.name),...(source.char?.powerNames??[]).map(n=>n.split(" ")[0])])];
  const addSegment=(cid:string)=>{
    setRows(old=>[...old,{cid,result:"",damage:"",condition:"",duration:"sourceEnd",segment:"",followup:"原动作"}]);
    requestAnimationFrame(()=>document.getElementById("segment-"+rows.length)?.focus());
  };
  const [book,setBook]=useState<PowerBook>();
  const [picked,setPicked]=useState<ResponsePick[]>([]);
  useEffect(()=>{void loadPowers().then(setBook)},[]);
  const marker=markerOf(source,all);
  const possible=responseOptions(source,attack,active,all,current,book,ctx);
  const selected=possible.filter(p=>picked.some(x=>x.cid===p.cid && x.slot===p.slot && x.name===p.name));
  return <form className="manual-attack" onSubmit={e=>{e.preventDefault();if(active.length)onApply(active,selected)}}>
    <strong>{actor} · {KIND_LABEL[attack.kind]} · {attack.name}</strong>
    <datalist id="manual-power-names">{names.map(n=><option key={n} value={n}/>)}</datalist>
    {source.conditions.includes("marked") && active.some(r=>r.segment===undefined && r.result!=="仅效果") && <div className="manual-mark">
      {marker?"标记者 "+tokenName(marker,all)+(marker.hp<=0 || marker.conditions.includes("unconscious")?" · 请核对标记是否已结束":active.some(t=>t.segment===undefined && t.cid===marker.cid)?" · 已包含在目标中":" · 未列为目标，请核对攻击骰 −2"):"被标记 · 请核对标记者"}
    </div>}
    {!!possible.length && <details className="manual-group">
      <summary>可能响应 · {possible.length} 项　已选 {selected.length}</summary>
      <small>请核对触发、距离与时机。仅登记动作额度，效果及威能次数另行处理。</small>
      {possible.map((p,i)=>{
        const c=all.find(x=>x.cid===p.cid)!;
        const used=c.actionBudget?.[p.slot]===false;
        return <label key={i} style={{display:"block"}}>
          <input type="checkbox" checked={selected.includes(p)} onChange={e=>{
            const other=picked.filter(x=>x.cid!==p.cid || x.slot!==p.slot);
            setPicked(e.target.checked?[...other,p]:other);
          }}/>
          {tokenName(c,all)} · {p.slot==="immediate"?"即时":"借机"}{used?"（已用）":""} · {p.name}　{p.trigger}
        </label>;
      })}
    </details>}
    {attack.effectText && <details><summary>查看威能效果</summary>{attack.effectText}</details>}
    <small>按桌面判定填写最终伤害（临时生命先抵扣）。同名状态更新时限。</small>
    {rows.map((row,i)=>{
      const update=(patch:Partial<Entry>)=>setRows(old=>old.map((r,j)=>j===i?{...r,...patch}:r));
      const statuses=[row,...row.extra??[]];
      const target=targets.find(t=>t.cid===row.cid)??all.find(t=>t.cid===row.cid);
      if(!target)return null;
      return <div key={row.cid+":"+i} className="manual-target">
        <b>{tokenName(target,all)}</b>
        {row.segment!==undefined && <span className="manual-status">
          {marker && marker.cid!==row.cid && row.result!=="仅效果" && <small>追加攻击核对标记 −2</small>}
          <select aria-label="追加动作类型" value={row.followup} onChange={e=>update({followup:e.target.value as Entry["followup"]})}>
            {["原动作","自由动作","借机动作","即时动作"].map(x=><option key={x}>{x}</option>)}
          </select>
          <input id={"segment-"+i} list="manual-power-names" aria-label="追加攻击名称" placeholder="追加攻击" maxLength={60} value={row.segment} onChange={e=>update({segment:e.target.value})}/>
          <button type="button" aria-label="移除追加攻击" onClick={()=>setRows(old=>old.filter((_,j)=>i!==j))}>×</button>
        </span>}
        {["命中","未命中","重击","仅效果","跳过"].map(result=><button type="button" key={result} aria-pressed={row.result===result}
          onClick={()=>{
            if(result===row.result)return;
            const hit=result==="命中" || result==="重击";
            const retain=hit && (row.result==="命中" || row.result==="重击");
            update({result,bonus:retain?row.bonus:undefined,damage:retain?row.damage:result==="未命中"?"0":result==="仅效果"?preset??"0":""});
            if(result==="命中" || result==="重击") requestAnimationFrame(()=>document.getElementById("manual-damage-"+i)?.focus());
          }}>{result}</button>)}
        {row.result && row.result!=="跳过" && <>
          <input id={"manual-damage-"+i} aria-label="最终伤害" type="number" min="0" max="999999" required placeholder="伤害" value={row.damage} onChange={e=>update({damage:e.target.value})}/>
          {row.segment===undefined && row.result==="命中" && /^\d{1,6}$/.test(row.damage) && active.some(r=>r.segment===undefined && r.result==="命中" && !r.damage) &&
            <button type="button" onClick={()=>setRows(old=>shareDamage(old,row.damage))}>填入其余空白命中</button>}
          {!isObjectCid(row.cid) && (row.result==="命中" || row.result==="重击") && (row.bonus?
            <span className="manual-status">
              <input list="manual-power-names" placeholder="伤害来源" maxLength={60} value={row.bonus.name} onChange={e=>update({bonus:{name:e.target.value,amount:row.bonus!.amount}})}/>
              <input type="number" required min="0" max="999999" placeholder="追加值" value={row.bonus.amount} onChange={e=>update({bonus:{name:row.bonus!.name,amount:e.target.value}})}/>
              <span>共 {rowDamage(row)}</span>
              <button type="button" aria-label="移除追加伤害" onClick={()=>update({bonus:undefined})}>×</button>
            </span>:<button type="button" onClick={()=>update({bonus:{name:"",amount:""}})}>＋伤害</button>)}
          {!isObjectCid(row.cid) && statuses.map((s,j)=>{
            const change=(patch:Partial<Status>)=>j===0?update(patch):update({extra:row.extra?.map((v,n)=>n===j-1?{...v,...patch}:v)});
            return <span key={j} className="manual-status">
            <select aria-label="施加状态" value={s.condition} onChange={e=>change({condition:e.target.value as Entry["condition"],...(e.target.value==="marked"?{duration:"keep" as const}:{})})}>
            <option value="">无状态</option>
            {ALL_CONDITIONS.filter(k=>k!=="bloodied" && k!=="dying").map(k=><option key={k} disabled={statuses.some((v,n)=>n!==j && v.condition===k)} value={k}>{CONDITION_LABEL[k]}</option>)}
          </select>
          {s.condition && <select aria-label="持续时间" value={s.duration} onChange={e=>change({duration:e.target.value as Entry["duration"]})}>
            {Object.entries(durations).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select>}
          {j>0 && <button type="button" aria-label="移除此状态" onClick={()=>update({extra:row.extra?.filter((_,n)=>n!==j-1)})}>×</button>}
          </span>})}
          {!isObjectCid(row.cid) && row.note===undefined && row.result!=="未命中" && attack.effectText?.includes("擒抱") &&
            <button type="button" onClick={()=>update({note:"擒抱",timer:"keep"})}>＋擒抱</button>}
          {!isObjectCid(row.cid) && (row.note===undefined ?
            <button type="button" onClick={()=>update({note:""})}>＋自定义</button> :
            <span className="manual-status">
              <input style={{width:145}} maxLength={80} placeholder="擒抱、易伤 2、AC +4" value={row.note} onChange={e=>update({note:e.target.value})}/>
              <select aria-label="自定义效果时限" value={row.timer??"keep"} onChange={e=>update({timer:e.target.value as Entry["timer"]})}>
                {Object.entries(durations).filter(([key])=>key!=="save").map(([key,label])=><option key={key} value={key}>{label}</option>)}
              </select>
              <button type="button" onClick={()=>update({note:undefined})}>×</button>
            </span>)}
          {statuses.every(s=>s.condition) && statuses.length<ALL_CONDITIONS.length-2 &&
            <button type="button" onClick={()=>update({extra:[...row.extra??[],{condition:"",duration:row.duration}]})}>＋状态</button>}
          {!isObjectCid(row.cid) && preset===undefined && <button type="button" onClick={()=>addSegment(row.cid)}>再攻一次</button>}
        </>}
      </div>;
    })}
    {preset===undefined && <details className="manual-group">
      <summary>追加攻击 · 选择其他目标</summary>
      <small>同一行动者按行依次结算，只扣主威能次数。追加威能次数由 DM 另记。</small>
      <div>{all.filter(c=>c.pos).map(c=><button type="button" key={c.cid} onClick={()=>addSegment(c.cid)}>{tokenName(c,all)}</button>)}</div>
    </details>}
    <div className="manual-target"><span>{rows.filter(r=>!r.result).length} 待判定 · {active.filter(r=>r.result && (!r.damage || r.bonus?.amount==="")).length} 待填伤害 · 共 {active.reduce((sum,r)=>sum+rowDamage(r),0)} 伤害</span>
      <button type="button" onClick={onClose}>取消</button>
      <button className="md-btn" disabled={!active.length || active.some(r=>!r.result)}>确认并记录</button></div>
  </form>;
}
