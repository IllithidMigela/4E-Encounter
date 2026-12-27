import {canAct} from "./conditionRules";
import {powerPayment} from "./declaration";
import {itemPowers} from "./pcPower";
import type {Entry as CardEntry} from "../4ebuild/data/types";
import type {Combatant,AttackOption} from "../types";
import {sameTeam,parseRange,tokenDistance} from "../engine";
import {detectPowerOA} from "./triggers";
import {isAttackResponse} from "./turnResponse";
import type {Entry} from "./ManualAttack";
export type Power={id:string;fields:{details?:string;actionType?:string}};
let library:Promise<Map<string,Power>>|undefined;
export function loadPowers(){
  return library??=Promise.all(["power","equipment"].map(async name=>(await fetch("./data/categories/"+name+".json")).json() as Promise<CardEntry[]>)).then(([list,items])=>{
    const map=new Map<string,Power>(list.map(p=>[p.id,p]));
    for(const item of items)map.set("item:"+item.id,item);
    return map;
  }).catch(()=>{library=undefined;return new Map<string,Power>()});
}

export type ResponsePick={targetId?:string;power?:AttackOption;cid:string;slot:"immediate"|"opportunity";name:string;trigger:string};
export function responseUnavailable(p:ResponsePick,c:Combatant,enforce:boolean,used:ResponsePick[]=[]){
  if(!p.power || !canAct(c).ok || c.hp<=0 || c.conditions.some(k=>k==="dazed" || k==="surprised" || k==="helpless"))return "不能响应";
  if(used.some(x=>x.cid===p.cid && x.slot===p.slot) || (enforce && c.actionBudget?.[p.slot]===false))return "已用";
  if(powerPayment(p.power,c.powerUses).status==="exhausted")return "已耗尽";
}

export type PowerBook=Map<string,{fields:{details?:string;actionType?:string}}>;
export function markerOf(actor:Combatant,all:Combatant[]){
  if(!actor.conditions.includes("marked"))return;
  const meta=actor.condUntil?.marked;
  if(meta?.markerId)return all.find(c=>c.cid===meta.markerId);
  const matches=all.filter(c=>c.cid===meta?.source || c.name===meta?.source);
  return matches.length===1?matches[0]:undefined;
}
export function responseOptions(actor:Combatant,attack:AttackOption,rows:Pick<Entry,"cid"|"result">[],all:Combatant[],current:string,book:PowerBook|undefined,ctx:Parameters<typeof detectPowerOA>[2]){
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
    // 由实际命中、重伤或归零事件开启的攻击不能在宣告面板再提前发动一次。
    const powers:{name:string;details:string;power:AttackOption}[]=c.attacks.filter(a=>a.kind==="immediate" && !isAttackResponse(a))
      .map(a=>({name:a.name,details:a.trigger||a.effectText,power:a}));
    for(const id of c.char?.equipmentNames??[]){
      const item=book?.get("item:"+id) as CardEntry|undefined;
      if(!item)continue;
      for(const action of itemPowers(item)){
        if(!action.actionType?.includes("即时"))continue;
        const details=(action.details??"").replace(/<[^>]*>/g,"");
        const basic=/近战基本攻击/.test(details)?c.attacks.find(a=>a.key==="basic-melee"):undefined;
        powers.push({name:action.name,details,power:{range:"自身",target:"自身",attack:null,defense:"ac",damageExpr:"",...basic,
          key:"pcp-"+action.id,name:action.name,freq:action.usageZh,kind:"immediate",effectText:details}});
      }
    }
    for(const key of new Set(c.char?.powerNames??[])){
      const f=book?.get(key)?.fields;
      if(f?.actionType?.includes("即时")){
        const details=f.actionType+" "+(f.details??"").replace(/<[^>]*>/g,"");
        const name=key.split(" ")[0];
        const card=book?.get(key) as CardEntry;
        const vs=details.match(/攻击[：:]([^：:]*?)vs\.?\s*(AC|强韧|反射|意志)/i);
        const defense=vs?.[2]==="强韧"?"fort":vs?.[2]==="反射"?"ref":vs?.[2]==="意志"?"will":"ac";
        const range=card.range==="近战武器"?c.attacks.find(a=>a.key==="basic-melee")?.range:card.range;
        if(!powers.some(p=>p.name===name))powers.push({name,details,power:{name,key:"pcp-"+key,kind:"immediate",
          target:details.match(/目标[：:]([^：:。]*?)(?=攻击[：:]|效果[：:]|。|$)/)?.[1]??"自身",
          range:range??"自身",attack:null,attackVar:!!vs,defense,damageExpr:"",effectText:details,freq:card.usageZh}});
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
      const targetId=/触发的盟友/.test(p.power.target)?relevant[0]?.cid:/触发的敌人/.test(p.power.target)?actor.cid:undefined;
      choices.push({targetId,power:p.power,cid:c.cid,slot:"immediate",name:p.name,trigger});
    }
  }
  return choices;
}
