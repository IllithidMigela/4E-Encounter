import type {Combatant,AttackOption} from "../types";
import {sameTeam,parseRange,tokenDistance} from "../engine";
import {detectPowerOA} from "./triggers";
import type {Entry} from "./ManualAttack";
export type Power={id:string;fields:{details?:string;actionType?:string}};
let library:Promise<Map<string,Power>>|undefined;
export function loadPowers(){
  return library??=fetch("./data/categories/power.json").then(r=>r.json()).then((list:Power[])=>new Map(list.map(p=>[p.id,p]))).catch(()=>{library=undefined;return new Map<string,Power>()});
}

export type ResponsePick={power?:AttackOption;cid:string;slot:"immediate"|"opportunity";name:string;trigger:string};
export type PowerBook=Map<string,{fields:{details?:string;actionType?:string}}>;
export function markerOf(actor:Combatant,all:Combatant[]){
  if(!actor.conditions.includes("marked"))return;
  const meta=actor.condUntil?.marked;
  if(meta?.markerId)return all.find(c=>c.cid===meta.markerId);
  const matches=all.filter(c=>c.cid===meta?.source || c.name===meta?.source);
  return matches.length===1?matches[0]:undefined;
}
export function responseOptions(actor:Combatant,attack:AttackOption,rows:Entry[],all:Combatant[],current:string,book:PowerBook|undefined,ctx:Parameters<typeof detectPowerOA>[2]){
  const choices:ResponsePick[]=[];
  const byId=new Map(all.map(c=>[c.cid,c]));
  const targets=rows.map(r=>byId.get(r.cid)).filter((x):x is Combatant=>!!x);
  if(!rows.length || rows.every(r=>r.result==="仅效果"))return choices;
  for(const oa of detectPowerOA(actor,attack,ctx)){
    if(oa.enemyCid!==current)choices.push({cid:oa.enemyCid,slot:"opportunity",power:oa.power,name:oa.power.name,trigger:"远程或区域攻击处于威胁范围内"});
  }
  const marker=markerOf(actor,all);
  for(const c of all){
    if(!c.pos || c.cid===current || c.cid===actor.cid || c.hp<=0 || sameTeam(c,actor,byId))continue;
    const powers:{name:string;details:string;power:AttackOption}[]=c.attacks.filter(a=>a.kind==="immediate").map(a=>({name:a.name,details:a.trigger||a.effectText,power:a}));
    for(const key of new Set(c.char?.powerNames??[])){
      const f=book?.get(key)?.fields;
      if(f?.actionType?.includes("即时")){
        const details=f.actionType+" "+(f.details??"").replace(/<[^>]*>/g,"");
        const name=key.split(" ")[0];
        if(!powers.some(p=>p.name===name))powers.push({name,details,power:{name,key,kind:"immediate",target:"自身",range:"",attack:null,defense:"ac",damageExpr:"",effectText:details}});
      }
    }
    for(const p of powers){
      const trigger=p.details.split(/效果[：:]|目标[：:]/)[0].slice(0,120);
      if(!/攻击|命中|伤害|失手/.test(trigger) || /自由动作/.test(p.details))continue;
      if(/标记/.test(trigger) && (marker!==c || targets.includes(c)))continue;
      if(/盟友/.test(trigger)?!targets.some(t=>t!==c && sameTeam(c,t,byId)):!targets.includes(c))continue;
      const range=parseRange(attack.range).type;
      if(range==="ranged" && /近战攻击/.test(trigger) && !/远程/.test(trigger))continue;
      if(range==="melee" && /远程攻击/.test(trigger) && !/近战/.test(trigger))continue;
      const relevant=rows.filter(row=>/盟友/.test(trigger)?targets.some(t=>t.cid===row.cid && t!==c && sameTeam(c,t,byId)):row.cid===c.cid);
      const distance=trigger.match(/(?:离你|你周围|距你)(\d+)格(?:内)?的盟友/);
      if(distance && relevant.every(row=>{
        const t=byId.get(row.cid);
        return t?.pos && tokenDistance(c.pos!,c.size,t.pos,t.size)>Number(distance[1]);
      }))continue;
      if(/命中/.test(trigger) && !/未命中|失手/.test(trigger) && relevant.every(r=>r.result!=="命中" && r.result!=="重击"))continue;
      if(/未命中|失手/.test(trigger) && !relevant.some(r=>r.result==="未命中"))continue;
      choices.push({power:p.power,cid:c.cid,slot:"immediate",name:p.name,trigger});
    }
  }
  return choices;
}
