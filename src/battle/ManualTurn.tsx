import {dealDamage,heal,freqKindOf,isDead} from "../engine";
import {ongoingSave} from "./ongoingSave";
import {DAMAGE_TYPE_LABEL, type Combatant,type DamageType,type OngoingDamage} from "../types";

export type Task={id:string;label:string;at:"start"|"end";kind:"damage"|"regen"|"save"|"effectSave"|"charge"|"death";amount?:number;key?:string;od?:OngoingDamage};
export const saveId=(od:OngoingDamage)=>JSON.stringify(["save",od.type,od.value,od.saveOn]);
export function done(c:Combatant,round:number,id:string){
  return c.manualTurn?.round===round && c.manualTurn.done.includes(id);
}
export function markDone(c:Combatant,round:number,ids:string[]):Combatant{
  const prev=c.manualTurn?.round===round?c.manualTurn:{round,done:[]};
  return {...c,manualTurn:{...prev,done:[...new Set([...prev.done,...ids])]}};
}
export function tasks(c:Combatant,round:number){
  const rows:Task[]=[];
  if (c.removal) return rows;
  if(c.regeneration)rows.push({id:"regen",kind:c.regeneration>0?"regen":"damage",label:c.regeneration>0?"再生":"生命损失",amount:Math.abs(c.regeneration),at:"start"});
  for(const od of c.ongoingDamage??[]){
    const label="持续"+(DAMAGE_TYPE_LABEL[od.type as DamageType]??od.type??"")+"伤害 "+od.value;
    rows.push({id:"hit"+saveId(od),kind:"damage",amount:od.value,label,at:"start"});
    if (od.saveOn!=="grabEnd") rows.push({id:saveId(od),kind:"save",od,label:label+" · 豁免",at:od.saveOn??"end"});
  }
  for(const a of c.attacks??[]){
    if(freqKindOf(a.freq)!=="recharge" || !c.powerUses?.[a.key])continue;
    rows.push({id:"charge:"+a.key,kind:"charge",label:a.name+" · "+a.freq?.replace(/\{\{[^}]*?([a-z]+)\}\}/g,(_,n)=>({five:"5",six:"6",four:"4",three:"3",two:"2",one:"1"} as Record<string,string>)[n]??n),at:"start",key:a.key});
  }
  for(const effect of c.effects??[]){
    if(effect.duration!=="豁免终止" || effect.kind!=="buff")continue;
    const id=JSON.stringify(["effectSave",effect.label,effect.source,effect.manualTimer?.source]);
    if(!rows.some(t=>t.id===id))rows.push({id,kind:"effectSave",label:effect.label+" · 豁免",at:"end"});
  }
  if(c.kind==="pc" && c.hp<=0 && !isDead(c))rows.push({id:"death",label:"死亡豁免 · 已失败 "+(c.deathSaveFails??0)+" 次",at:"end",kind:"death"});
  const opening=c.manualTurn?.round===round?c.manualTurn.opening:undefined;
  return rows.filter(t=>!done(c,round,t.id) && (t.at==="end" || !opening || opening.includes(t.id)));
}
export function settleTask(c:Combatant,round:number,t:Task,result:string){
  if(!tasks(c,round).some(x=>x.id===t.id))return c;
  const next=markDone(c,round,[t.id]);
  if(result==="跳过")return next;
  if(t.amount!==undefined){
    if(!/^\d{1,6}$/.test(result))return c;
    next.conditions=[...c.conditions];
    if(Number(result)>0){
      if(t.kind==="regen")heal(next,Number(result));
      else dealDamage(next,Number(result),{noMod:true});
    }
  }
  if(t.kind==="charge" && result==="充能成功" && t.key)next.powerUses={...c.powerUses,[t.key]:0};
  if(t.kind==="save" && (result==="成功" || result==="失败")){
    const index=c.ongoingDamage?.findIndex(o=>saveId(o)===t.id)??-1;
    return ongoingSave(next,index,result==="成功").next;
  }
  if(t.kind==="effectSave" && result==="成功")next.effects=c.effects?.filter(e=>
    e.duration!=="豁免终止" || e.kind!=="buff" ||
    JSON.stringify(["effectSave",e.label,e.source,e.manualTimer?.source])!==t.id);
  if(t.kind==="death" && result==="失败"){
    next.deathSaveFails=(c.deathSaveFails??0)+1;
    if(next.deathSaveFails>=3)next.hp=-c.bloodied-1;
  }
  return next;
}
export function TurnTasks({actor,round,apply}:{actor:Combatant;round:number;apply:(task:Task,result:string)=>void}){
  const rows=tasks(actor,round);
  return <>{(["start","end"] as const).map(at=>{
    const group=rows.filter(t=>t.at===at);
    return group.length>0 && <section key={at}><b>{at==="start"?"回合开始":"回合结束"} · {actor.name}　{!actor.rosterHidden && "HP "+actor.hp+"/"+actor.maxHp}</b>
      {group.map(t=><div key={t.id} className="manual-task"><span>{t.label}</span>
        {t.amount!==undefined?<form onSubmit={e=>{e.preventDefault();apply(t,String(new FormData(e.currentTarget).get("n")))}}>
          <input name="n" aria-label="最终数值" type="number" required min="0" max="999999" defaultValue={t.amount}/>
          <button>{t.kind==="regen"?"回复":"扣血"}</button></form>:
          (t.kind==="charge"?["充能成功","未充能"]:t.kind==="death"?["无变化","失败","已另行处理"]:["成功","失败"]).map(r=>
            <button key={r} onClick={()=>apply(t,r)}>{r}</button>)}
        <button onClick={()=>apply(t,"跳过")}>跳过</button>
      </div>)}
    </section>;
  })}</>;
}
