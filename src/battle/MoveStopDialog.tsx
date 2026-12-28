import {useState} from "react";
import {isDead,type Point} from "../engine";
import type {AttackOption,Combatant} from "../types";
import MapThumbnail from "./MapThumbnail";
import {left,modeName,onEntry,skipReason,type Journey} from "./movingAttack";
import {planSegment,type MoveField} from "./selfMove";
import {relationOf,responseName} from "./turnResponse";

export type Waypoint={segments?:number;dest?:Point; key?:string; target?:string};
export default function MoveStopDialog({actor,power,journey,field,started,submit,close}:{
  actor:Combatant;power:AttackOption;journey:Journey;field:MoveField;started:boolean;
  submit:(choice:Waypoint)=>void;close:()=>void;
}) {
  const move=power.movingAttack!;
  const remaining=left(move,journey);
  const [segments,setSegments]=useState(move.segmentCounts?.[0]);
  const [dest,setDest]=useState<Point>();
  const [key,setKey]=useState(journey.preferred??move.attacks[0].key);
  const units=new Map(field.combatants.map(c=>[c.cid,c]));
  const targets=field.combatants.filter(c=>c.pos && !isDead(c) && move.attacks.some(a=>a.target===relationOf(actor,c,units)));
  const [target,setTarget]=useState(journey.target??targets[0]?.cid);
  const scoped=move.avoidOA==="target";
  const plan=dest && planSegment(actor,move.mode,remaining,dest,field,move.throughEnemies);
  const ref=actor.attacks.find(a=>a.key===key);
  const entry=onEntry(move);
  const canStop=!entry && !journey.attacked;
  const pos=actor.pos!;
  const distance=journey.limit;
  const width=field.cols*20+6,height=field.rows*20+6;
  return <div className="es-overlay" style={{zIndex:390}}>
    <section role="dialog" aria-modal="true" aria-label="分段移动" className="es-dialog"
      style={{width:"min(94vw,760px)",maxHeight:"94vh",overflow:"auto",padding:18}}>
      <strong className="es-dialog-title">{responseName(actor)} · {actor.rosterHidden?"隐藏威能":power.name}</strong>
      <p>{modeName[move.mode]} · 当前位置 ({pos.x+1},{pos.y+1}) · 剩余 {remaining}/{distance} 格 · 已被借机 {journey.attempts.length} 次</p>
      {scoped && <label>宣告目标 <select disabled={started} value={target} onChange={e=>setTarget(e.target.value)}>
        {targets.map(c=><option value={c.cid} key={c.cid}>{responseName(c)} ({c.pos!.x+1},{c.pos!.y+1})</option>)}
      </select> </label>}
      <span>{[skipReason(move),move.throughEnemies?"可穿过敌人空间":""].filter(Boolean).join(" · ")}</span>
      {entry && <p>{move.timing==="firstEntry"?"首次":"每次"}进入{move.attacks[0].target==="ally"?"盟友":"敌人"}空间时，
        可对该生物使用{actor.rosterHidden?"引用攻击":ref?.name}。结算或放弃后自动续走。</p>}
      {move.review && <p role="note">{actor.rosterHidden?"请 DM 核对原文。":move.review}</p>}
      {remaining>0 && <>
        <p>点选本段落点（大型棋子以左上格定位），确认后逐格移动。{canStop?"到位后可再选下一段或在此停下攻击。":"到位后可续走或结束。"}</p>
        <div style={{maxHeight:"42vh",overflow:"auto"}}>
          <div style={{width,margin:"auto"}}>
            <MapThumbnail {...field} width={width} height={height}
              route={{pick:(x,y)=>setDest({x,y}),path:plan && typeof plan!=="string"?plan.path:[]}}/>
          </div>
        </div>
        <div role="status" style={{marginBlock:12}}>
          {dest && "落点 ("+(dest.x+1)+","+(dest.y+1)+") · "}
          {typeof plan==="string"?plan:plan?"消耗 "+plan.cost+" 格":"请选择落点"}
        </div>
      </>}
      {canStop && <label>攻击方式 <select value={key} onChange={e=>setKey(e.target.value)}>
        {move.attacks.map(a=><option key={a.key} value={a.key}>{actor.rosterHidden?"隐藏攻击":actor.attacks.find(p=>p.key===a.key)?.name}</option>)}
      </select> {ref?.range}</label>}
      {canStop && move.segmentCounts && <label> 攻击次数 <select aria-label="停点攻击次数" value={segments}
        onChange={e=>setSegments(Number(e.target.value))}>
        {move.segmentCounts.map(n=><option key={n} value={n}>{n} 次{n>1?"（分别选不同生物）":""}</option>)}
      </select></label>}
      <div className="es-dialog-actions" style={{flexWrap:"wrap",marginTop:12}}>
        <button className="es-btn-cancel" onClick={close}>{started?(canStop?"结束并放弃攻击":"结束移动"):"取消"}</button>
        {canStop && <button className="es-btn-apply" disabled={scoped && !target}
          onClick={()=>submit({key,segments,target:scoped?target:undefined})}>
          {move.timing==="after"?"结束移动并攻击":"在此停下攻击"}</button>}
        {remaining>0 && <button className="es-btn-apply" disabled={!plan || typeof plan==="string" || (scoped && !target)}
          onClick={()=>submit({dest,key,target:scoped?target:undefined})}>{journey.attacked?"继续移动":"移动到此"}</button>}
      </div>
    </section>
  </div>;
}
