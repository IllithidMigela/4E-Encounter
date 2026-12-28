import { useEffect, useRef, useState } from "react";
import { CONDITION_LABEL, KIND_LABEL, type Combatant, type ConditionKey, type AttackKind, type AttackOption } from "../types";
import { tokenName } from "./ManualAttack";
import {markerOf,loadPowers,type Power} from "./manualResponses";
import {done,tasks,TurnTasks,type Task} from "./ManualTurn";
import {affectedIn} from "../engine";
import type {Zone} from "../types";
import {areaReminders,type AreaSpec} from "./manualAreas";
import {conditionSaves} from "./resolve";

export function pendingSaves(c:Combatant,round:number) {
  return conditionSaves(c).filter(({keys,group})=>!done(c,round,"save:"+(group??keys[0])));
}

export function manualHints(all:Combatant[],current:string,round=0){
  const actor=all.find(c=>c.cid===current);
  if(!actor)return [];
  const hints=pendingSaves(actor,round).map(({keys})=>"豁免 · "+keys.map(k=>CONDITION_LABEL[k]).join("、"));
  hints.push(...tasks(actor,round).map(t=>t.label));
  for(const c of all)for(const e of c.effects??[]){
    if(e.manualTimer && (c===actor || e.manualTimer.source===current || e.manualTimer.owner===current))
      hints.push(tokenName(c,all)+" · "+e.label+" · "+e.duration);
  }
  return hints;
}
export function effectGroups(all:Combatant[],source:string){
  const groups=new Map<string,Combatant[]>();
  for(const target of all){
    if(!target.pos)continue;
    for(const effect of target.effects??[]){
      if(effect.manualTimer?.source!==source)continue;
      const members=groups.get(effect.label)??[];
      if(!members.includes(target))members.push(target);
      groups.set(effect.label,members);
    }
  }
  return [...groups];
}
export default function ManualDesk({aimPower,all,current,initialActor,close,start,resolve,round,apply,advance,zones,place,remove}:{
  initialActor?:string;aimPower?:(id:string,power:AttackOption)=>void;
  zones:Zone[];place:(cid:string,a:AttackOption,spec:AreaSpec,movingId?:string)=>void;remove:(z:Zone)=>void;
  round:number;apply:(task:Task,result:string)=>void;advance?:()=>void;
  all:Combatant[];current:string;close:()=>void;
  start:(actor:string,attack:AttackOption,ids:string[],damage?:string)=>void;
  resolve:(target:Combatant,keys:ConditionKey[],index:number,success:boolean,group?:string)=>void;
}){
  const ref=useRef<HTMLDialogElement>(null);
  const roster=all.filter(c=>c.pos);
  const [id,setId]=useState(initialActor??current);
  const actor=roster.find(c=>c.cid===id)??roster[0];
  const [power,setPower]=useState("");
  const [text,setText]=useState("");
  const [kind,setKind]=useState<AttackKind>("standard");
  const [ids,setIds]=useState<string[]>([]);
  const [book,setBook]=useState<Map<string,Power>>();
  const [checks,setChecks]=useState<Record<string,ConditionKey[]>>({});
  useEffect(()=>{ref.current?.showModal();void loadPowers().then(setBook)},[]);
  const name=(c:Combatant)=>tokenName(c,all);
  const attack=actor?.attacks.find(a=>a.key===power);
  const info=book?.get(power)?.fields;
  const description=attack?.effectText??info?.details?.replace(/<[^>]*>/g," ").replace(/&nbsp;|\s+/g," ");
  const title=attack?.name??(power||text.trim());
  const hints=manualHints(all,current,round);
  const active=all.find(c=>c.cid===current);
  const pending=!!active && (tasks(active,round).length>0 || pendingSaves(active,round).length>0);
  const advanced=useRef(false);
  useEffect(()=>{
    if(!advance || !active || pending || advanced.current)return;
    advanced.current=true;
    advance();
  },[advance,active,pending]);
  return <dialog className="manual-desk" ref={ref} onCancel={close}>
    <header><b>{advance?"回合待办 · "+active?.name:"效果与待办"}</b><button onClick={close}>{advance?"返回本回合":"关闭"}</button></header>
    {active && <TurnTasks actor={active} round={round} apply={apply}/>}
    {areaReminders(zones,active).map((line,i)=><p key={i}>{line}</p>)}
    {!advance && roster.some(c=>c.summoned) && <details className="manual-group">
      <summary>召唤物 · {roster.filter(c=>c.summoned).length}</summary>
      {roster.filter(c=>c.summoned).map(c=>{
        const owner=roster.find(x=>x.cid===c.summonerCid);
        return <div key={c.cid}>{name(c)} · HP {c.hp}/{c.maxHp} · {owner?"召出者 "+name(owner):"未绑定或已离场"}
          <button onClick={()=>{setId(c.cid);setIds([]);setKind("standard");setPower("");setText("")}}>切换行动者</button>
        </div>;
      })}
    </details>}
    {!advance && zones.filter(z=>z.manualArea).map(z=>{
      const members=affectedIn(roster,new Set(z.cells));
      const owner=roster.find(c=>c.cid===z.ownerCid);
      const spec=z.manualArea!;
      return <details className="manual-group" key={z.id}>
        <summary>{spec.mode==="aura"?"灵气":"区域"} · {z.source.name} · {owner?name(owner):"来源离场"}（{members.length}）</summary>
        <p>{z.effect.kind==="manual" && z.effect.raw}</p>
        <div>{members.map(name).join("、")||"暂无目标"}</div>
        {owner && spec.mode!=="aura" && <button onClick={()=>place(owner.cid,{name:z.source.name,key:z.source.powerKey,attack:null,kind:"minor",range:"",target:"",damageExpr:"",defense:"ac",effectText:""},spec,z.id)}>移动区域</button>}
        {owner && !!members.length && <button onClick={()=>{setId(owner.cid);setPower("");setText(z.source.name+" · 区域效果");setKind("none");setIds(members.map(c=>c.cid))}}>选中范围内棋子</button>}
        <button onClick={()=>remove(z)}>移除区域</button>
      </details>;
    })}
    {!!hints.length && <details><summary>当前回合提醒 · {hints.length}</summary>
      {hints.map((h,i)=><div key={i}>{h}</div>)}
    </details>}
    {roster.slice().sort((a,b)=>Number(b.cid===current)-Number(a.cid===current)).map(c=>{
      if(advance && c!==active)return null;
      const pendingConditions=pendingSaves(c,round);
      const saves=pendingConditions.filter(s=>!s.group).flatMap(s=>s.keys);
      const selected=saves.filter(k=>checks[c.cid]?.includes(k));
      const notes=c.effects??[];
      const marker=markerOf(c,all);
      if(!pendingConditions.length && !notes.length && !c.conditions.includes("marked"))return null;
      return <section key={c.cid}><b>{name(c)}</b>
        {c.conditions.includes("marked") && <div>标记者 · {marker?name(marker):"请核对来源"}　{c.condUntil?.marked?.dur}
          <button onClick={()=>resolve(c,["marked"],-2,true)}>解除标记</button></div>}
        {notes.map((e,i)=> <div key={i}>{e.label} · {e.source} · {e.duration} <button onClick={()=>resolve(c,[],i,true)}>解除</button></div>)}
        {!!pendingConditions.length && <div className="ff-saves">
          {pendingConditions.map(({keys,group})=>group && <div key={group}>
            <strong>{keys.map(k=>CONDITION_LABEL[k]).join("、")} · 共同豁免</strong>
            <button onClick={()=>resolve(c,keys,-1,true,group)}>成功</button>
            <button onClick={()=>resolve(c,keys,-1,false,group)}>失败</button>
          </div>)}
          {Array.from(new Set(saves.map(k=>c.condUntil?.[k]?.saveGroup))).map(group=>{
            const keys=saves.filter(k=>c.condUntil?.[k]?.saveGroup===group);
            return <div key={group??"unknown"}><small>{group??"未指定来源"}</small>
              {keys.map(k=><div key={k}><strong>{CONDITION_LABEL[k]}</strong>
                <button onClick={()=>resolve(c,[k],-1,true)}>成功</button>
                <button onClick={()=>resolve(c,[k],-1,false)}>失败</button>
              </div>)}
              {keys.length>1 && <button onClick={()=>setChecks({...checks,[c.cid]:keys})}>勾选这组</button>}
            </div>;
          })}
          {saves.length>1 && <div>合并豁免　
          {saves.map(k=><label key={k}><input type="checkbox" checked={selected.includes(k)} onChange={e=>setChecks({...checks,[c.cid]:e.target.checked?[...selected,k]:selected.filter(x=>x!==k)})}/>{CONDITION_LABEL[k]}</label>)}
          {[true,false].map(ok=><button key={String(ok)} disabled={!selected.length} onClick={()=>{resolve(c,selected,-1,ok);setChecks({...checks,[c.cid]:[]})}}>{ok?"成功":"失败"}</button>)}
          </div>}
        </div>}
      </section>;
    })}
    {advance && <button className="md-btn" onClick={advance}>{pending?"跳过剩余待办并结束回合":"结束回合"}</button>}
    {!advance && actor && <details className="manual-group" open={!!initialActor}>
      <summary>使用威能、区域与自定义动作</summary>
      <section>
        <select aria-label="行动者" value={actor.cid} onChange={e=>{setId(e.target.value);setPower("");setText("");setIds([]);setKind("standard")}}>
          {roster.map(c=><option key={c.cid} value={c.cid}>{name(c)}</option>)}
        </select>
        <select aria-label="卡上威能" value={power} onChange={e=>{
          const key=e.target.value;
          setPower(key);
          const action=book?.get(key)?.fields.actionType??"";
          setKind(actor.attacks.find(a=>a.key===key)?.kind??(action.includes("即时")?"immediate":(Object.keys(KIND_LABEL) as AttackKind[]).find(k=>action.startsWith(KIND_LABEL[k]))??"standard"));
        }}>
          <option value="">自定义动作</option>
          {actor.attacks.map(a=><option key={a.key} value={a.key}>{a.name}</option>)}
          {[...new Set(actor.char?.powerNames??[])].map(n=><option key={n} disabled={!book} value={n}>{n}</option>)}
        </select>
        <select aria-label="动作" value={kind} onChange={e=>setKind(e.target.value as AttackKind)}>
          {Object.entries(KIND_LABEL).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select>
        {actor.cid!==current && <div className="manual-budget">即时动作{actor.actionBudget?.immediate===false?"已用":"未用"} · 借机动作{actor.actionBudget?.opportunity===false?"已用":"未用"}</div>}
        {!power && <input placeholder="动作或效果名" value={text} onChange={e=>setText(e.target.value)}/>}
        {power && !attack && !info && <p>未找到原文，请核对动作类型并按角色卡裁定。</p>}
        {attack && aimPower && (attack.attack!==null || attack.attackVar) &&
          <button className="md-btn" onClick={()=>aimPower(actor.cid,{...attack,kind})}>在地图上选择目标</button>}
        {description && <p>{info?.actionType} {description}</p>}
        {title && <details className="manual-group" key={actor.cid+power}>
          <summary>放置区域或灵气</summary>
          <form onSubmit={e=>{
            e.preventDefault();
            const f=new FormData(e.currentTarget);
            place(actor.cid,{...(attack??{key:"manual:"+title,name:title,attack:null,range:"",target:"",defense:"ac",damageExpr:""}),kind,effectText:String(f.get("note"))},
              {radius:Number(f.get("radius")),mode:f.get("mode") as AreaSpec["mode"],timing:f.get("timing") as AreaSpec["timing"],size:actor.size});
          }}>
            <select name="mode" aria-label="区域形状" defaultValue={kind==="aura"?"aura":/近程爆发/.test(description??"")?"close":"burst"}>
              <option value="burst">指定中心爆发</option><option value="close">近程爆发（排除起始空间）</option><option value="aura">跟随灵气（排除自身）</option>
            </select>
            <label>半径<input type="number" min="1" max="30" required name="radius" defaultValue={description?.match(/(?:爆发|灵气)\s*(\d+)/)?.[1]??1}/></label>
            <select name="timing" aria-label="区域提醒"><option value="start">回合开始提醒</option><option value="end">回合结束提醒</option><option value="none">仅显示</option></select>
            <textarea name="note" aria-label="区域效果说明" defaultValue={description} placeholder="例如：困难地形，伤害 5，滑移 2 格"/>
            <small>保留到手动移除。覆盖格仅作提示，地形、伤害和位移由 DM 裁定。</small>
            <button>放置到地图</button>
          </form>
        </details>}
      </section>
      {effectGroups(all,actor.cid).map(([label,members])=>
        <details key={JSON.stringify([actor.cid,label])} className="manual-group">
          <summary>{name(actor)} · {label}（{members.length}） · {members.map(name).join("、")}</summary>
          <button onClick={()=>setIds(members.map(c=>c.cid))}>选为本次目标</button>
          <form onSubmit={e=>{
            e.preventDefault();
            const data=new FormData(e.currentTarget);
            const action=String(data.get("action")).trim();
            if(!action)return;
            start(actor.cid,{name:action,key:"manual:group:"+action,kind:data.get("kind") as AttackKind,
              range:"",target:"",attack:null,defense:"ac",damageExpr:"",effectText:"来自"+name(actor)+"的"+label+"，按目标核对最终伤害。"},
              members.map(c=>c.cid),String(data.get("amount")));
          }}>
            <input name="action" aria-label="批量动作名" defaultValue={"维持 · "+label} required maxLength={80}/>
            <select name="kind" aria-label="批量动作类型" defaultValue="minor">
              {Object.entries(KIND_LABEL).map(([k,v])=><option key={k} value={k}>{v}</option>)}
            </select>
            <input name="amount" aria-label="每人伤害" type="number" min="0" max="999999" required placeholder="每人伤害" style={{width:94}}/>
            <button>核对伤害</button>
          </form>
        </details>)}
      <section>目标（由 DM 指定，跳过距离校验）
        <div>{roster.map(c=><label key={c.cid} title={c.pos?c.pos.x+","+c.pos.y:""}>
          <input type="checkbox" checked={ids.includes(c.cid)} onChange={e=>setIds(e.target.checked?[...ids,c.cid]:ids.filter(x=>x!==c.cid))}/>{name(c)}
        </label>)}</div>
      </section>
      <button className="md-btn" disabled={!title || !ids.length} onClick={()=>start(actor.cid,attack?{...attack,kind}:{
        name:title,key:"manual:"+title,kind,range:"",target:"",attack:null,defense:"ac",damageExpr:"",effectText:description??""
      },ids)}>录入结果（{ids.length}）</button>
    </details>}
  </dialog>;
}
