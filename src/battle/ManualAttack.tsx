import {formAttackBase} from "./form";
import { ResponsePreview } from "./ResponsePreview";
import { useEffect,useState } from "react";
import type {DamageReceipt} from "./quickDamage";
import {DamageSteps} from "./DamageSteps";
import { loadPowers } from "./manualResponses";
import { markerOf,responseOptions,type ResponsePick,type PowerBook } from "./manualResponses";
import { ALL_CONDITIONS, CONDITION_LABEL, KIND_LABEL, isObjectCid, type AttackOption, type ConditionKey, type Combatant } from "../types";
import {DEFENSE_LABEL,type DefenseKey,type EffectApplyTarget} from "../types";
import {coverLines} from "./effectLine";
import { effectiveStatsOf } from "./effectiveStats";
import { sameAuraEffect, withAuraEffects } from "./auraStatus";
import { StatValue, DamageExpr } from "./StatValue";
import { heal,interveningEnemies,tokenDistance,parseRange,dealDamage,mergeDeadline } from "../engine";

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
  skippedIds?:string[];
  skippedResets?:string[];
  healing?:string; total?:string; versus?:string; override?:boolean;
  parts?:{name:string;amount:string;type:string}[];
  mods?:Partial<Record<DefenseKey,number>>;
  segment?:string; followup?: "原动作"|"自由动作"|"借机动作"|"即时动作";
  bonus?:{name:string;amount:string};
  cid:string; result:string; damage:string; extra?:Status[]; note?:string; timer?:Exclude<Status["duration"],"save">;
};

export function tickNotes(c:Combatant,owner:string,at:"start"|"end",refreshed:EffectApplyTarget[]=[]) {
  if (!c.effects) return c;
  return withAuraEffects(c,c.effects.flatMap(e=>{
    const t=e.manualTimer;
    if (!t || t.owner!==owner || t.at!==at) return [e];
    if (e.response && refreshed.some(r=>r.cid===c.cid && r.effects?.some(x=>x.response?.id===e.response!.id))) return [e];
    if (e.aura?.status && refreshed.some(r=>r.cid===c.cid && r.effects?.some(x=>sameAuraEffect(x,e)))) return [e];
    return t.skip?[{...e,manualTimer:{...t,skip:false}}]:[];
  }));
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
  if(Number(row.healing)>0)heal(next,Number(row.healing));
  const label=row.note?.trim();
  if(label){
    const timer=row.timer??"keep";
    const owner=timer.startsWith("source")?source:c.cid;
    const at=timer==="keep"?"keep":timer.endsWith("Start")?"start":"end";
    next.effects=[...(c.effects??[]).filter(e=>e.label!==label || e.manualTimer?.source!==source),
      {kind:"note",label,defMods:row.mods,source:origin,duration:durations[timer],manualTimer:{source,owner,at,skip:at==="end" && current===owner}}];
  }
  for (const {condition:k,duration} of [row,...row.extra??[]]) {
    if (!k) continue;
    const previous = next.condUntil[k];
    if (!next.conditions.includes(k)) next.conditions.push(k);
    const owner = duration.startsWith("source") ? source : c.cid;
    const at = duration.endsWith("Start") ? "start" : "end";
    if (duration==="keep") next.condUntil[k]={at,manualRemoval:true,dur:durations.keep};
    else next.condUntil[k] = duration==="save" ? {at:"end", saveOn:"end",saveGroup:origin} :
      {at, source:owner, phase:at==="end" && current===owner ? 2 : 1, dur:durations[duration]};
    if(k==="marked")next.condUntil.marked={at,...next.condUntil.marked,markerId:source,manualRemoval:duration==="keep",dur:durations[duration]};
    next.condUntil[k]!.appliedBy=source;
    next.condUntil[k]=mergeDeadline(previous,next.condUntil[k]!);
  }
  return next;
}

export function describeManual(row:Entry) {
  return (row.segment!==undefined?(row.followup??"原动作")+" · "+(row.segment.trim()||"追加攻击")+" · ":"")+
    (row.total?"攻击 "+row.total+" vs. "+row.versus+" · ":"")+row.result+" · 伤害 "+Number(row.damage)+(row.bonus?" + "+(row.bonus.name.trim()||"追加伤害")+" "+Number(row.bonus.amount)+" = "+rowDamage(row):"")+[row,...row.extra??[]].map(s=>
    s.condition ? " · "+CONDITION_LABEL[s.condition]+"（"+durations[s.duration]+"）" : "").join("")+
    (Number(row.healing)>0?" · 治疗 "+row.healing:"")+(row.parts?.length?" · 已含 "+row.parts.map(p=>p.name+" "+p.amount+p.type).join("、")+"，其余 "+(rowDamage(row)-row.parts.reduce((n,p)=>n+Number(p.amount),0)):"")+
    (row.note?.trim()?" · "+row.note.trim()+Object.entries(row.mods??{}).map(([k,v])=>" "+DEFENSE_LABEL[k as DefenseKey]+(v>0?"+":"")+v).join("")+"（"+durations[row.timer??"keep"]+"）":"");
}

export function judged(row:Entry,target:Combatant,key:DefenseKey,attack?:AttackOption,source?:Combatant):Entry{
  if(!row.total || row.result==="跳过")return row;
  // 重新比较当前防御。自动失手不沿用命中时登记的伤害及效果。
  const defense=effectiveStatsOf(target,0,{...attack,opponent:source})[key].effective;
  const result=row.override?row.result:Number(row.total)>=defense?"命中":"未命中";
  return {...row,versus:DEFENSE_LABEL[key]+defense,result,
    ...(result==="未命中" && !row.override?{damage:"0",parts:undefined,note:undefined,mods:undefined,condition:"" as const,extra:undefined}:{})};
}

export function suggestedNote(attack:AttackOption):Partial<Entry>{
  const text=attack.effectText;
  const value=text.match(/AC和反射(?:防御)?上获得\s*\+(\d+)/i)?.[1];
  return {note:attack.name+" · "+text,
    timer:/下(?:一)?回合开始/.test(text)?"sourceStart":/下(?:一)?回合结束/.test(text)?"sourceEnd":"keep",
    mods:value?{ac:Number(value),ref:Number(value)}:undefined};
}

export function ResponseList({possible,all,book,setReply,disabled}:{
  possible:ResponsePick[];all:Combatant[];book?:PowerBook;setReply:(p:ResponsePick)=>void;
  disabled?:(p:ResponsePick,c:Combatant)=>string|undefined;
}){
  return <aside>
      <strong>可能响应 · {possible.length}</strong>
      {!possible.length && <p>暂无候选，判定变化后更新</p>}
      {all.map(c=>{
        const group=possible.filter(p=>p.cid===c.cid);
        return group.length?<div key={c.cid}><h4>{tokenName(c,all)}</h4>
          {group.map((p,i)=><article key={(p.power?.key??p.name)+":"+i}>
            <button type="button" disabled={!!disabled?.(p,c)} onClick={()=>setReply(p)}>{disabled?.(p,c)??"使用"}</button>
            {c.rosterHidden?<strong>{p.name}</strong>:<ResponsePreview pick={p} book={book}/>}<small>{p.slot==="opportunity"?"借机":"即时"}{c.actionBudget?.[p.slot]===false?" · 已用":""}</small>
            {!c.rosterHidden && <div>{p.trigger}</div>}
          </article>)}</div>:null;
      })}
    </aside>;
}

export default function ManualAttack({preview,attack,actor,targets,onClose,onApply,all=targets,preset,source,current,ctx,pick,picking,parent}:{
  preview?:(row:Entry,id:string)=>DamageReceipt|undefined;
  picking?:boolean;pick?:(cid:string,power:AttackOption,callback:(cid:string)=>void)=>void;
  parent?:string;
  source:Combatant; current:string;ctx:Parameters<typeof responseOptions>[6];
  preset?:string;
  all?:Combatant[];
  attack:AttackOption; actor:string; targets:Combatant[]; onClose:()=>void; onApply:(rows:Entry[],picks:ResponsePick[],response?:ResponsePick,proof?:DamageReceipt)=>void;
}) {
  const [intent]=useState(()=>crypto.randomUUID());
  const [responded,setResponded]=useState(false);
  const [reply,setReply]=useState<ResponsePick>();
  const [mini,setMini]=useState(false);
  const [collapsed,setCollapsed]=useState(false);
  const [draft,setRows]=useState<Entry[]>(()=>targets.map(t=>({cid:t.cid,result:preset===undefined?"":"仅效果",damage:preset??"",condition:"",duration:"sourceEnd"})));
  const rows=draft.map(r=>{
    const t=all.find(x=>x.cid===r.cid)??targets.find(x=>x.cid===r.cid);
    return t?judged(r,t,attack.defense,attack,source):r;
  });
  const active=rows.filter(row=>row.result!=="跳过");
  const stats = effectiveStatsOf(source,formAttackBase(source,attack)??attack.attack??0,{...attack,
    opponent:active.length===1 ? all.find(t=>t.cid===active[0].cid) : undefined});
  const names=[...new Set([...source.attacks.map(a=>a.name),...all.flatMap(c=>c.effects?.map(e=>e.label)??[]),...(source.char?.powerNames??[]).map(n=>n.split(" ")[0])])];
  const addSegment=(cid:string)=>{
    setRows(old=>[...old,{cid,result:preset===undefined?"":"仅效果",damage:preset??"",condition:"",duration:"sourceEnd",segment:"",followup:"原动作"}]);
    requestAnimationFrame(()=>document.getElementById("attack-total-"+rows.length)?.focus());
  };
  const [book,setBook]=useState<PowerBook>();
  
  useEffect(()=>{void loadPowers().then(setBook)},[]);
  const marker=markerOf(source,all);
  const possible=responseOptions(source,attack,active,all,current,book,ctx);
  const missingResponses=all.some(c=>c.char?.equipmentNames?.some(key=>!book?.has("item:"+key)) ||
    c.char?.powerNames?.some(key=>!book?.has(key)));
  const proof=!missingResponses && !responded && !possible.length && rows.length===1 && active.length===1
    ?preview?.(active[0],intent):undefined;
  const fee=proof?.declaration;
  // Keep manual edits local. An external change after the first paid preview requires a fresh intent.
  const [basis,setBasis]=useState<string>();
  const currentBasis=proof || basis ? JSON.stringify([source,targets,current]) : undefined;
  useEffect(()=>{
    if(proof && !basis)setBasis(currentBasis);
  },[proof,basis,currentBasis]);
  const stale=!!basis && currentBasis!==basis && !responded && !possible.length;
  const responder=all.find(c=>c.cid===reply?.cid);
  if(responder && reply?.power){
    const p=reply.power;
    const effect=p.attack===null && !p.attackVar;
    return <ManualAttack source={responder} actor={tokenName(responder,all)} attack={p}
      parent={actor+" · "+attack.name} targets={[all.find(c=>c.cid===reply.targetId)??(effect?responder:source)]} all={all} current={current} ctx={ctx}
      preset={effect?"0":undefined} pick={pick} picking={picking}
      onClose={()=>setReply(undefined)} onApply={(entries,choices,nested)=>{
        setResponded(true);
        onApply(entries,choices,nested??reply);
        if(!nested)setReply(undefined);
      }}/>;
  }
  if(picking)return <div className="ff-picking">{actor} · {attack.name}　选择目标 · 右键返回</div>;
  if(mini)return <button className="ff-picking" onClick={()=>setMini(false)}>恢复结算　{actor} · {attack.name}</button>;
  return <form className="manual-attack ff-resolution" onSubmit={e=>{e.preventDefault();if(!stale && !proof?.blocked && active.length && active.every(r=>r.result))onApply(active.map(r=>r.damage ? r : {...r,damage:"0"}),[],undefined,proof)}}>
    <header onPointerDown={e=>{
      if((e.target as HTMLElement).closest("button"))return;
      const panel=e.currentTarget.parentElement!,rect=panel.getBoundingClientRect();
      const dx=e.clientX-rect.left,dy=e.clientY-rect.top;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.onpointermove=ev=>{
        if(!ev.buttons)return;
        panel.style.setProperty("--panel-left",Math.max(0,Math.min(innerWidth-rect.width,ev.clientX-dx))+"px");
        panel.style.setProperty("--panel-top",Math.max(0,Math.min(innerHeight-rect.height,ev.clientY-dy))+"px");
      };
      e.currentTarget.onlostpointercapture=()=>{const h=panel.querySelector("header");if(h)h.onpointermove=null};
    }}><strong>{parent && <small>响应 {parent}　›　</small>}{actor} · {attack.name}</strong>
      {possible.length>0 && <button type="button" onClick={()=>setCollapsed(!collapsed)}>可能响应 {possible.length} {collapsed?"展开":"收起"}</button>}
      <button type="button" aria-label="最小化" onClick={()=>setMini(true)}>—</button>
    </header>
    <div className="ff-body">
    <section>
    <div className="ff-meta">{KIND_LABEL[attack.kind]}　{attack.freq}　{attack.range}　{!source.rosterHidden && attack.attack!==null && <>攻击 <StatValue stat={stats.attack} signed /> vs. {DEFENSE_LABEL[attack.defense]}　<DamageExpr expr={attack.damageExpr} stats={stats} /></>}</div>
    <datalist id="manual-power-names">{names.map(n=><option key={n} value={n}/>)}</datalist>
    {source.conditions.includes("marked") && active.some(r=>r.segment===undefined && r.result!=="仅效果") && <div className="manual-mark">
      {marker?"标记者 "+tokenName(marker,all)+(marker.hp<=0 || marker.conditions.includes("unconscious")?" · 请核对标记是否已结束":active.some(t=>t.segment===undefined && t.cid===marker.cid)?" · 已包含在目标中":" · 未列为目标，请核对攻击骰 −2"):"被标记 · 请核对标记者"}
    </div>}
    
    {!source.rosterHidden && attack.effectText && <details open={preset!==undefined}><summary>查看威能效果</summary>{attack.effectText}</details>}
      {preset!==undefined && attack.attack===null && attack.key.startsWith("pcp-") &&
        <strong role="note">手动结算 · 仅记录所填内容与使用次数。请核对原文、动作及未填写的效果。</strong>}
    <small>填写最终值 · 掩护仅提示 · 临时生命优先抵扣</small>
    {rows.map((row,i)=>{
      const update=(patch:Partial<Entry>)=>setRows(old=>old.map((r,j)=>j===i?{...row,...(row.result==="未命中"?{override:true}:{}),...patch}:r));
      const statuses=[row,...row.extra??[]];
      const target=targets.find(t=>t.cid===row.cid)??all.find(t=>t.cid===row.cid);
      if(!target)return null;
      const defense=effectiveStatsOf(target,0,{...attack,opponent:source})[attack.defense];
      const distance=source.pos && target.pos?tokenDistance(source.pos,source.size,target.pos,target.size):null;
      const cover=source.pos && target.pos && parseRange(attack.range).type==="ranged"?
        coverLines(source.pos,source.size,target.pos,target.size,ctx.obstacles,interveningEnemies(source,target,all)).cover:null;
      const modKeys:DefenseKey[]=["ac","fort","ref","will"];
      return <div key={row.cid+":"+i} className="manual-target">
        <b>{tokenName(target,all)}
          <small>{distance!==null && distance+"格 "}{cover && ({none:"",partial:"部分掩护 −2",superior:"超级掩护 −5",total:"无效果线"})[cover]}</small>
        </b>
        {(row.result==="跳过" || (row.segment===undefined && rows.length>1)) && <button type="button" aria-pressed={row.result==="跳过"}
          onClick={()=>update({result:row.result==="跳过"?"":"跳过",override:false})}>
          {row.result==="跳过"?"重新纳入":"排除"}</button>}
        {row.result==="跳过" ? <small>本次不结算</small> : <>
        {preset===undefined && <><label>{DEFENSE_LABEL[attack.defense]} {target.rosterHidden?"—":<StatValue stat={defense}/>}　<input autoFocus={i===0} type="number" id={"attack-total-"+i} placeholder="攻击" aria-label="攻击总值"
          value={row.total??""} onChange={e=>{
            const total=e.target.value;
            update({total,override:false,result:"",damage:row.result==="未命中"?"":row.damage});
          }}/></label></>}
        {pick && <button type="button" title="在地图上更换本次攻击的目标" onClick={()=>pick(source.cid,attack,cid=>update({cid,override:false}))}>换目标</button>}
        {row.segment!==undefined && <span className="manual-status">
          {marker && marker.cid!==row.cid && row.result!=="仅效果" && <small>追加攻击核对标记 −2</small>}
          <select aria-label="追加动作类型" value={row.followup} onChange={e=>update({followup:e.target.value as Entry["followup"]})}>
            {["原动作","自由动作","借机动作","即时动作"].map(x=><option key={x}>{x}</option>)}
          </select>
          <input id={"segment-"+i} list="manual-power-names" aria-label="追加攻击名称" placeholder="追加攻击" maxLength={60} value={row.segment} onChange={e=>update({segment:e.target.value})}/>
          <button type="button" aria-label="移除追加攻击" onClick={()=>setRows(old=>old.filter((_,j)=>i!==j))}>×</button>
        </span>}
        <select aria-label="判定" className={"ff-verdict "+row.result} value={row.result} onChange={e=>{
          const result=e.target.value;
          update({result,override:true,healing:undefined,damage:result==="未命中"||result==="仅效果"?"0":row.result==="未命中"?"":row.damage});
        }}>
          <option disabled value="">待判定</option>
          {["命中","未命中","重击","仅效果","跳过"].map(v=><option key={v}>{v}</option>)}
        </select>
        </>}
        {row.result && row.result!=="跳过" && <>
          {row.result==="仅效果" && <label>治疗 <input type="number" min="0" max="999999" placeholder="回复量" value={row.healing??""} onChange={e=>update({healing:e.target.value})}/></label>}
          {row.result==="仅效果" && <label htmlFor={"manual-damage-"+i}>伤害</label>}
          <input id={"manual-damage-"+i} aria-label="最终伤害" type="number" min="0" max="999999" placeholder="伤害" title="确认时空白按 0 计算" value={row.damage} onChange={e=>update({damage:e.target.value})}/>
          {row.segment===undefined && row.result==="命中" && /^\d{1,6}$/.test(row.damage) && active.some(r=>r.segment===undefined && r.result==="命中" && !r.damage) &&
            <button type="button" onClick={()=>setRows(old=>shareDamage(old,row.damage))}>填入其余空白命中</button>}
          <details className="ff-parts"><summary>伤害构成</summary>
            {(row.parts??[]).map((part,n)=>{
              const modify=(patch:Partial<typeof part>)=>update({parts:row.parts?.map((item,j)=>j===n?{...item,...patch}:item)});
              return <div key={n}>
                <input required list="manual-power-names" placeholder="来源" value={part.name} onChange={e=>modify({name:e.target.value})}/>
                <input placeholder="类型" value={part.type} onChange={e=>modify({type:e.target.value})}/>
                <input required type="number" placeholder="±数值" value={part.amount} onChange={e=>modify({amount:e.target.value})}/>
                <button type="button" onClick={()=>update({parts:row.parts?.filter((_,j)=>n!==j)})}>移除</button>
              </div>;
            })}
            <button type="button" onClick={()=>update({parts:[...(row.parts??[]),{name:"",amount:"",type:""}]})}>＋ 已含来源</button>
            其余 {Number(row.damage)-(row.parts??[]).reduce((sum,p)=>sum+Number(p.amount),0)}
          </details>
          {!isObjectCid(row.cid) && row.result!=="未命中" && ALL_CONDITIONS.filter(k=>k!=="bloodied" && k!=="dying" && !statuses.some(s=>s.condition===k) &&
            (attack.effectText?.includes(CONDITION_LABEL[k]) || attack.effectSpecs?.some(s=>s.kind==="condition" && s.condition===k))).map(k=>
            <button key={k} type="button" onClick={()=>{
              const value:Status={condition:k,duration:k==="grabbed"?"keep":/豁免终止/.test(attack.effectText)?"save":"sourceEnd"};
              update(row.condition?{extra:[...row.extra??[],value]}:value);
            }}>＋ {CONDITION_LABEL[k]}</button>)}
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

          {row.note===undefined && attack.effectText && row.result==="仅效果" &&
            <button type="button" onClick={()=>update(suggestedNote(attack))}>{suggestedNote(attack).mods?"挂载防御加值":"挂载威能原文"}</button>}
          {!isObjectCid(row.cid) && (row.note===undefined ?
            <button type="button" onClick={()=>update({note:""})}>＋自定义</button> :
            <span className="manual-status">
              <input style={{width:145}} maxLength={4096} required placeholder="效果名称" value={row.note} onChange={e=>update({note:e.target.value})}/>
              <select aria-label="自定义效果时限" value={row.timer??"keep"} onChange={e=>update({timer:e.target.value as Entry["timer"]})}>
                {Object.entries(durations).filter(([key])=>key!=="save").map(([key,label])=><option key={key} value={key}>{label}</option>)}
              </select>
              <details><summary>防御调整</summary>{modKeys.map(k=><label key={k}>{DEFENSE_LABEL[k]} <input type="number" value={row.mods?.[k]??""} onChange={e=>update({mods:{...row.mods,[k]:Number(e.target.value)}})}/></label>)}</details>
              <button type="button" onClick={()=>update({note:undefined,mods:undefined})}>×</button>
            </span>)}
          {statuses.every(s=>s.condition) && statuses.length<ALL_CONDITIONS.length-2 &&
            <button type="button" onClick={()=>update({extra:[...row.extra??[],{condition:"",duration:row.duration}]})}>＋状态</button>}
          {!isObjectCid(row.cid) && preset===undefined && <button type="button" onClick={()=>addSegment(row.cid)}>再攻一次</button>}
        </>}
      </div>;
    })}
    {pick && <button type="button" className="ff-add" onClick={()=>pick(source.cid,attack,addSegment)}>＋ 从地图追加目标</button>}
    </section>
    {possible.length>0 && !collapsed && <ResponseList {...{possible,all,book,setReply}}/>}
    </div>
    {stale && <small role="alert">参战者已变化，请取消后重新选择。尚未扣次。</small>}
    {proof?.blocked && <small role="alert">{proof.blocked}</small>}
    {!proof && active.some(row=>{
      const c=targets.find(t=>t.cid===row.cid)??all.find(t=>t.cid===row.cid);
      return !c?.rosterHidden && Object.values(c?.customResources??{}).some(r=>r?.onFull && r.onFull!=="reset");
    }) &&
      <small role="alert">此手动威能不自动处理满层爆炸，请改用快速记账或人工处理。</small>}
    {!stale && proof && fee && <small className="manual-payment">确认后剩余 {fee.limit-fee.after}/{fee.limit} 次 · HP {proof.before.hp} → {proof.after.hp} · 临时 {proof.before.tempHp} → {proof.after.tempHp}</small>}
    {!stale && proof && <DamageSteps receipt={proof}
      onChange={skippedIds=>setRows(old=>old.map(row=>({...row,skippedIds})))}
      onResets={skippedResets=>setRows(old=>old.map(row=>({...row,skippedResets})))}/>}
    <div className="manual-target"><span>{rows.filter(r=>!r.result).length} 待判定 · {active.filter(r=>r.result && !r.damage).length} 空白按 0 · 共 {active.reduce((sum,r)=>sum+rowDamage(r),0)} 伤害</span>
      <button type="button" onClick={onClose}>取消</button>
      <button className="md-btn" disabled={stale || !!proof?.blocked || !active.length || active.some(r=>!r.result)}>确认并记录</button></div>
  </form>;
}
