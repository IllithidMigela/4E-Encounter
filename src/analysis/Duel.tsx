import {Fragment, useState} from "react";
import {createPortal} from "react-dom";
import TokenArtImage from "../battle/TokenArt";
import {MonsterCardEditor} from "../battle/MonsterCardEditor";
import {TokenGlance} from "../battle/TokenSidePanel";
import WikiStatBlock from "../WikiStatBlock";
import {parseDiceExpr} from "../dice";
import {computeDamage,defModOf,teamOf} from "../engine";
import {attackPenaltyFromConditions,cannotActCode} from "../core/rules/conditions";
import {CONDITION_LABEL} from "../types";
import type {Combatant as C,AttackOption as A,ConditionKey,DamageType} from "../types";
import {buildAttackModel,hitChance,expectedDamage,neededLabel,defenseOf} from "./calc";
import {adjustMonsterLevel} from "./assess";
import "./duel.css";

const trollCard = `<div class="creature">
<div class="bg-title font-size-h4"><span>巨魔</span><span>6级 蛮战</span></div>
<div class="bg-title"><span>大型自然类人生物</span><span>示例怪物</span></div>
<div><span>''生命值''50</span><span>''先攻''+3</span></div>
<div><span>''AC''20　''强韧''19　''反射''18　''意志''17</span></div>
<div><span>''速度''6</span><span>''感知''+5</span></div>
<div class="bg-category">标准动作</div>
<div class="bold bg-power">爪击 ✦ 随意</div>
<div class="description">''攻击''：近战 1（一个生物），+11 对 AC。<br>''命中''：2d6+5 点伤害。</div>
<div class="bold bg-power">连续爪击 ✦ 遭遇</div>
<div class="description">''效果''：对同一个目标使用两次爪击。分别进行攻击检定。</div>
<div class="bg-power">力量 20 (+8)　敏捷 10 (+3)　感知 14 (+5)</div>
<div class="bg-power">体质 18 (+7)　智力 6 (+1)　魅力 8 (+2)</div>
<div class="description">''阵营''：无阵营　''语言''：巨人语</div>
</div>`;

function Face({unit}:{unit:C}){
 const i=demo.indexOf(unit);
 return <span className="du-face" aria-hidden="true">
 {i<0?<>{unit.name.slice(0,1)}<TokenArtImage combatant={unit}/></>:<svg viewBox="0 0 40 40">
 <rect width="40" height="40" fill={["#345443","#374e75","#52304d","#28557d"][i]}/>
 <path fill="#191f30" d="M1 40Q7 24 20 26Q33 24 39 40"/>
 <path fill={i?"#e1a677":"#89b06a"} d="M8 13L1 10 9 23 13 30 20 33 27 30 31 23 39 10 32 13Q20 -3 8 13"/>
 <path fill={["#192f2b","#b3c7db","#87395c","#79bee5"][i]} d={[
 "M5 15L10 3 15 8 20 1 23 8 32 4 35 16 20 12Z",
 "M6 25V10L20 2 34 10V25L29 20V15L22 18 20 26 18 18 11 15V20Z",
 "M2 34L6 12 20 1 34 12 38 34 30 29 28 16 19 11 11 17 10 29Z",
 "M1 16L10 11 25 1 29 12 39 16Z"][i]}/>
 <path stroke="#202636" strokeWidth="3" d="M11 18l6 1m6 0 6-1"/>
 <path fill={i===2?"#322034":"#fff2cc"} d={i===2?"M10 22H30L20 33Z":i===0?"M11 22L17 29H23L29 22 28 31H12Z":i===3?"M10 22L20 26 30 22 20 39Z":"M15 26H25V28H15Z"}/>
 </svg>}
 </span>
}

function PowerPreview({power:p,owner}:{power:A,owner:C}){
 const [rect,show]=useState<DOMRect|null>(null);
 const text=[p.trigger&&"触发："+p.trigger,p.effectText,p.hit&&"命中："+p.hit,p.second,p.miss&&"未命中："+p.miss,p.effect,p.sustain]
 .filter((s,i,arr)=>s&&arr.indexOf(s)===i&&(i===1||!p.effectText?.includes(String(s))));
 return <div className="du-link" tabIndex={0}
 onMouseEnter={e=>show(e.currentTarget.getBoundingClientRect())} onMouseLeave={()=>show(null)}
 onFocus={e=>show(e.currentTarget.getBoundingClientRect())} onBlur={()=>show(null)}
 onKeyDown={e=>{if(e.key==="Escape")show(null)}}>
 {p.name}
 {rect&&createPortal(<div role="tooltip" className="du-tip" style={{
 left:Math.max(8,Math.min(rect.left,window.innerWidth-376)),
 ...(rect.top>window.innerHeight/2?{bottom:window.innerHeight-rect.top+6}:{top:rect.bottom+6})
 }}>
 <strong>{p.name}　{p.freq}</strong>
 <div>{owner.name} · {p.range}　{p.target}</div>
 {p.attack!=null&&<div>攻击 {p.attack>=0?"+":""}{p.attack} 对 {p.defense.toUpperCase()}　{p.damageExpr}</div>}
 {[...new Set(text)].map(s=><div key={s}>{s}</div>)}
 </div>,document.body)}
 </div>
}

export function distribution(q:ReturnType<typeof evaluate>,t:C){
 if(q.ev==null || q.hits.length>8)return null;
 let total=[1];
 for(const [i,s] of q.model.segments.entries()){
  const dice=parseDiceExpr(s.damage.expr), h=q.hits[i]!;
  if(!dice || dice.diceCount>20 || dice.diceSides>100 || s.damage.max>200 || s.damage.crit>200)return null;
  let rolls=[1];
  for(let n=0;n<dice.diceCount;n++){
   const next=Array(rolls.length+dice.diceSides).fill(0);
   rolls.forEach((v,j)=>{for(let k=1;k<=dice.diceSides;k++)next[j+k]+=v/dice.diceSides});
   rolls=next;
  }
  const next:number[]=[];
  function add(raw:number,p:number,half=false){
   if(!p)return;
   const value=raw>0?computeDamage(t,raw,{type:s.damageType as DamageType,halfAfterMods:half}).actual:0;
   total.forEach((v,n)=>{next[n+value]=(next[n+value]||0)+v*p});
  }
  add(s.damage.crit,h.pCrit);
  if(!s.halfOnMiss)add(0,h.pMiss);
  rolls.forEach((v,j)=>{
   add(j+dice.bonus,v*h.pNormal);
   if(s.halfOnMiss)add(j+dice.bonus,v*h.pMiss,true);
  });
  total=next;
 }
 return total;
}

function Chart({q,t}:{q:ReturnType<typeof evaluate>,t:C}){
 const bins=distribution(q,t);
 if(!bins)return null;
 const hp=t.hp+(t.tempHp||0);
 return <div>伤害分布　{hp>0&&<>击倒概率 {pct(bins.slice(hp).reduce((v,p)=>v+p,0))}（含临时生命共 {hp}）</>}
 <div style={{maxHeight:210,overflow:"auto"}}>{bins.map((v,n)=><div key={n} style={{display:"grid",gridTemplateColumns:"55px 1fr 70px",alignItems:"center",gap:8,lineHeight:1.8}}>
 {n} 点<div style={{background:"#e4ebf4"}}><div style={{background:n>=hp?"#be4a34":"#3475bd",width:v*100+"%",height:9}}/></div>{pct(v)}
 </div>)}</div></div>
}

type Mod={atk?:number,def?:number,lv?:number,conditions?:ConditionKey[],marker?:string};
type Row={x:C;p:A;key:string;n?:number};
const noop=()=>{};
/** 当前威能：优先用户所选。角色卡速览生成的威能 key 为 pcp-*，不在遭遇结构化表内，也要保留；
 *  若所选威能确实在表内（怪物卡选的），则取表中最新版本以跟随卡片编辑。 */
export function selectPower(chosen:A|undefined,attacks:A[]):A|undefined{
 if(!chosen)return attacks.find(p=>p.attack!=null)??attacks[0];
 return attacks.find(a=>a.key===chosen.key)??chosen;
}
const pct=(p:number)=>+(100*p).toFixed(2)+"%";
const signed=(n:number)=>n>=0?"+"+n:String(n);
const keys:ConditionKey[]=["prone","restrained","marked","stunned","unconscious"];
export const demo:C[]=["巨魔","战士","游荡者","法师"].map((name,i)=>{
 const power:A={key:"a",kind:"standard",name:["爪击","盾击","突刺","冰矢"][i],attack:11,defense:"ac",damageExpr:"2d6+5",range:"近战 1",target:"一个生物",effectText:"",effectSpecs:i===1?[{kind:"condition",condition:"prone",raw:"倒地"}]:[]};
 power.freq="随意"; power.range=i===3?"远程 10":"近战 1"; power.effectText="命中：2d6+5 点伤害。"+(i===1?"目标倒地。":"");
 return {rawText:i?undefined:trollCard,cid:name,name,kind:i?"pc":"monster",level:6,hp:i===1?15:50,maxHp:50,tempHp:0,bloodied:25,surgeValue:12,ac:[20,20,19,18][i],fort:19,ref:18,will:17,init:3,speed:6,size:1,pos:null,initResult:null,conditions:[],attacks:[power,{...power,key:"b",freq:"遭遇",effectText:"效果：对同一个目标使用两次"+power.name+"。",name:"连续"+power.name,multiHits:2}] } as C;
});

function simulate(c:C,m:Mod={},sync=false){
 const next=adjustMonsterLevel(c,m.lv||0);
 const d=(k:A["defense"])=>next[k]+(m.def||0)+(sync?defModOf(c,k):0);
 return {...next,conditions:m.conditions??(sync?c.conditions:[]),ac:d("ac"),fort:d("fort"),ref:d("ref"),will:d("will")};
}
export function evaluate(a:C,t:C,p:A,m:Mod={}){
 const power=a.attacks.find(x=>x.key===p.key)??p;
 const model=buildAttackModel(power,a.attacks);
 const mod=(m.atk||0)-attackPenaltyFromConditions({conditions:a.conditions,targetId:t.cid,markedBy:m.marker});
 const hits=model.segments.map(s=>s.attackBonus==null?null:hitChance(s.attackBonus,defenseOf(t,s.defense),{mod}));
 const damage=expectedDamage(a.attacks,model,t,{mod});
 const blocked=cannotActCode(a.conditions);
 const ok=!blocked&&!model.issue&&hits.every(Boolean)&&hits.length>0;
 const any=ok?1-hits.reduce((v,h)=>v*h!.pMiss,1):null;
 const all=ok?hits.reduce((v,h)=>v*h!.pHit,1):null;
 return {blocked,model,hits,mod,any,all,damage,ev:ok&&damage.computable?damage.expected:null};
}
export default function Duel({combatants,encounterName,legacy,onBack,apply}:{combatants:C[],encounterName:string,legacy:()=>void,onBack:()=>void,apply?:(cid:string,patch:Partial<C>,groupValues?:string[])=>void}){
 const units=combatants.length?combatants:demo;
 const [gid,pick]=useState("");
 const [def,setDef]=useState(false);
 const [sync,setSync]=useState(false);
 const [mods,setMods]=useState<Record<string,Mod>>({});
 const [powers,setPowers]=useState<Record<string,A>>({});
 const [lists,setLists]=useState<Record<string,string[]>>({});
 const [edit,setEdit]=useState("");
 const [open,setOpen]=useState(combatants.length?"":"战士");
 // 怪物卡编辑：先作用于演算页，点「应用到遭遇」才写回遭遇
 const [cardPatches,setCardPatches]=useState<Record<string,Partial<C>>>({});
 const [cardGroups,setCardGroups]=useState<Record<string,string[]>>({});
 const [editingCard,setEditingCard]=useState(false);
 const byId=new Map(units.map(c=>[c.cid,c]));
 // 同名怪物合并成一个窗口：按名字分组，玩家按 cid 独立
 type Group={key:string;name:string;ids:string[];rep:C};
 const groups:Group[]=[];
 const gmap=new Map<string,Group>();
 for(const x of units){
  const k=x.kind==="monster"?"m:"+x.name:"u:"+x.cid;
  const g=gmap.get(k);
  if(g)g.ids.push(x.cid);
  else{const ng:Group={key:k,name:x.name,ids:[x.cid],rep:x};gmap.set(k,ng);groups.push(ng);}
 }
 const group=groups.find(g=>g.key===gid)??groups[0];
 const enemies=(c:C)=>units.filter(x=>teamOf(c,byId)!==teamOf(x,byId));
 const c=byId.get(group.ids[0])??units[0], foes=enemies(c), cid=c.cid, same=group.ids.length;
 const current=(x:C)=>{
  const s=simulate(x,mods[x.cid],sync);
  const p=cardPatches[x.cid];
  return p?{...s,...p}:s;
 };
 const live=current(c);
 // 整卡编辑基于「遭遇卡片 + 未应用的本地草稿」，不掺入模拟修正，避免把推演数值写回遭遇
 const cardBase:C={...c,...cardPatches[cid]};
 const liveAttacks=live.attacks??[];
 const chosen=powers[cid];
 const power=selectPower(chosen,liveAttacks);
 function choose(p:A){setPowers({...powers,[cid]:p});setDef(false);setOpen("")}
 const options=foes.flatMap(x=>(current(x).attacks??[]).map((p,i)=>({x,p,key:JSON.stringify([x.cid,i])})));
 // 同名怪物的同款威能只列一次
 const optionMap=new Map<string,typeof options[number]>();
 for(const o of options){const k=o.x.name+"·"+o.p.name;if(!optionMap.has(k))optionMap.set(k,o);}
 const optionRows=[...optionMap.values()];
 // 进攻模式：同名目标合并成一行，key 仍用代表 cid 以兼容详情展开
 const enemyMap=new Map<string,Row>();
 for(const x of foes){
  const k=x.kind==="monster"?"m:"+x.name:"u:"+x.cid;
  const g=enemyMap.get(k);
  if(g)g.n=(g.n??1)+1;
  else enemyMap.set(k,{x,p:power as A,key:x.cid,n:1});
 }
 const enemyRows=[...enemyMap.values()];
 const list=lists[cid]??[];
 const change=(v:string[])=>setLists({...lists,[cid]:v});
 const rows:Row[]=def?optionRows.filter(o=>list.includes(o.key)).map(o=>({...o,n:1})):power?enemyRows:[];
 const subject=byId.get(edit)??c, sid=subject.cid, m=mods[sid]??{};
 const patch=(v:Mod)=>setMods({...mods,[sid]:{...m,...v}});
 const conditions=current(subject).conditions;
 const sources=enemies(subject).flatMap(x=>x.attacks.flatMap(p=>(p.effectSpecs??[]).flatMap(s=>s.condition&&keys.includes(s.condition)&&(s.kind==="condition"||s.kind==="auraCondition")?[{x,p,k:s.condition}]:[])));
 function toggle(k:ConditionKey,source?:string){
  const remove=conditions.includes(k)&&(k!=="marked"||m.marker===source);
  patch({conditions:remove?conditions.filter(v=>v!==k):[...new Set([...conditions,k])],...(k==="marked"?{marker:remove?undefined:source}:{})});
 }
 function reset(v:boolean){setSync(v);setMods({});setEdit("")}
 const cardPatch=cardPatches[cid];
 function saveCard(p:Partial<C>,values?:string[]){
  setCardPatches({...cardPatches,[cid]:{...cardPatches[cid],...p}});
  const ng={...cardGroups};
  if(values)ng[cid]=values;else delete ng[cid];
  setCardGroups(ng);
  setEditingCard(false);
 }
 function applyToEncounter(){
  if(!cardPatch||!apply)return;
  apply(cid,cardPatch,cardGroups[cid]);
  const np={...cardPatches},ng={...cardGroups};
  delete np[cid];delete ng[cid];
  setCardPatches(np);setCardGroups(ng);
 }
 return <div className="an-page duel">
 <header><strong>演算</strong><span>{combatants.length?encounterName:"示例遭遇 · 布置棋子后自动替换"}</span>
 <button onClick={legacy}>旧版评估</button><button onClick={onBack}>返回遭遇</button></header>
 <nav>{groups.map(g=><button key={g.key} aria-pressed={group.key===g.key} onClick={()=>{pick(g.key);setEdit("");setOpen("")}}>{g.rep.kind==="pc"?"玩家":"怪物"} · {g.name}{g.ids.length>1?" ×"+g.ids.length:""}</button>)}</nav>
 <div className="du-body">
 <aside>{c.kind!=="pc"&&c.rawText?<>
  <div className="du-cardbar">
   <button aria-pressed={editingCard} onClick={()=>setEditingCard(true)}>编辑怪物卡</button>
   <button disabled={!cardPatch||!apply} onClick={applyToEncounter}
    title={same>1&&cardGroups[cid]?"把本次修改应用到遭遇里全部 "+same+" 只同名怪物":"把本次修改写回遭遇中的这只怪物"}>应用到遭遇{same>1?" ×"+same:""}</button>
  </div>
  <WikiStatBlock c={live} onPatch={(p)=>{
   setCardPatches({...cardPatches,[cid]:{...cardPatches[cid],...p}});
   // 就地编辑只针对当前棋子，不再沿用「应用于同名棋子」的批量值
   const ng={...cardGroups};delete ng[cid];setCardGroups(ng);
  }}
   onRemove={noop} onSelectAttack={noop} previewAttack={choose}/>
  {editingCard&&<MonsterCardEditor combatants={units} c={cardBase} close={()=>setEditingCard(false)} save={saveCard}/>}
 </>:<>
 <h2>{c.name}　<small>等级 {live.level??"—"}</small></h2>
 <div className="du-stats">{["AC","强韧","反射","意志"].map((s,i)=><div key={s}>{s}<b>{[live.ac,live.fort,live.ref,live.will][i]}</b></div>)}</div>
 <h4>选择威能</h4>
 {liveAttacks.map((p,i)=><button key={i} aria-pressed={!def&&p.key===power?.key} onClick={()=>choose(p)}>{p.name}</button>)}
 {!liveAttacks.length&&<p>暂无结构化威能</p>}
 {c.kind==="pc"&&c.rawChar?<TokenGlance key={cid} c={c} onPatchCid={noop} onSelectAttack={(_,p)=>choose(p)}/>:c.rawText?null:<p>生命 {c.hp}/{c.maxHp}　速度 {c.speed}　先攻 {c.init}</p>}
 </>}
 </aside>
 <main>
 <div className="du-tools"><button aria-pressed={!def} onClick={()=>setDef(false)}>进攻</button><button aria-pressed={def} onClick={()=>setDef(true)}>防御</button>
 <span/><button title="清除模拟修正，读取战场状态和防御修正" aria-pressed={sync} onClick={()=>reset(true)}>同步当前战场</button><button onClick={()=>reset(false)}>恢复原始</button></div>
 <section>
 <div className="du-tools"><b>模拟效果 · {subject.name}</b><span/>
 {sid!==cid&&<button onClick={()=>setEdit("")}>返回 {c.name}</button>}<button onClick={()=>setMods({...mods,[sid]:{}})}>清除此棋子</button></div>
 {sources.map(({x,p,k},i)=><button key={i} aria-pressed={conditions.includes(k)&&(k!=="marked"||m.marker===x.cid)} onClick={()=>toggle(k,x.cid)}>{CONDITION_LABEL[k]} · {x.name} / {p.name}</button>)}
 {!sources.length&&<small>未识别到可计算的敌方状态，可手动添加。</small>}
 <details key={sid}><summary>＋ 添加效果与数值修正</summary>
 {keys.filter(k=>k!=="marked").map(k=><button key={k} aria-pressed={conditions.includes(k)} onClick={()=>toggle(k)}>{CONDITION_LABEL[k]}</button>)}
 {enemies(subject).map(x=><button key={x.cid} aria-pressed={conditions.includes("marked")&&m.marker===x.cid} onClick={()=>toggle("marked",x.cid)}>被 {x.name} 标记</button>)}
 <div>{(["atk","def","lv"] as const).map((k,i)=>k==="lv"&&(subject.kind==="pc"||!subject.level)?null:<label key={k}>{["攻击 ±","四防 ±","等级 ±"][i]} <input type="number" value={m[k]??0} onChange={e=>patch({[k]:Number(e.target.value)})}/></label>)}</div>
 </details>
 <small>已模拟　{conditions.filter(k=>keys.includes(k)).map(k=>CONDITION_LABEL[k]).join("、")||"无状态"}　攻击 {m.atk||0}　四防 {m.def||0}　等级 {current(subject).level??"—"}</small>
 </section>
 <section>
 <h2>{def?"敌方威能对比":power?.name??"请选择威能"}</h2>
 {def?<select value="" onChange={e=>change([...list,e.target.value])}><option value="" disabled>＋ 添加敌方威能</option>{optionRows.map(o=><option key={o.key} disabled={list.includes(o.key)} value={o.key}>{o.x.name} · {o.p.name}</option>)}</select>:<p>{power?.range}　{power?.target}　{power?.effectText}</p>}
 {!rows.length?<p>{!foes.length?"请在遭遇中布置敌方棋子。":def?"从上方选择威能，可添加多项。":"请从左侧选择威能。"}</p>:
 <div style={{overflowX:"auto"}}><table><thead><tr>{[def?"攻击者 / 威能":"目标","加值","命中率","需掷","普通命中伤害","期望伤害","重击",""].map(s=><th key={s}>{s}</th>)}</tr></thead>
 <tbody>{rows.map(({x,p,key,n})=>{
 const [a,t]=def?[x,c]:[c,x];
 const q=evaluate(current(a),current(t),p,mods[a.cid]),base=evaluate(simulate(a),simulate(t),p);
 const multi=q.hits.length>1, d=q.model.segments[0]?.damage;
 const seg=q.model.segments.find(s=>s.attackBonus!==null)??q.model.segments[0];
 const bonus=seg&&seg.attackBonus!==null?seg.attackBonus+q.mod:null;
 function delta(n:number|null,b:number|null,scale=1){
  if(n==null||b==null)return null;
  const diff=+((n-b)*scale).toFixed(2);
  return diff?<small style={{color:(def?diff<0:diff>0)?"#087452":"#b03833"}}>{diff>0?"＋":""}{diff}{scale===100?" 点":""}</small>:null;
 }
 return <Fragment key={key}><tr>
 <td><Face key={x.cid} unit={x}/><button onClick={()=>setEdit(x.cid)}>{x.name} ⚙</button>{n&&n>1&&<small className="du-count">×{n}</small>}{def&&<PowerPreview power={p} owner={x}/>}</td>
 {q.any===null?<td colSpan={6}>{q.blocked?"无法行动":q.model.issue||"需手动判定"}</td>:<>
 <td>{bonus===null?"—":<b title={`原加值 ${signed(seg!.attackBonus!)} · 模拟修正 ${signed(q.mod)}`}>{signed(bonus)}</b>}{multi&&<small>首段 · {q.hits.length} 段</small>}</td>
 <td><b>{pct(q.any)}</b>{delta(q.any,base.any,100)}{multi&&<small>至少一次</small>}</td>
 <td>{multi?q.hits.length+" 段":neededLabel(q.hits[0]!.need)}</td>
 <td>{multi?"见分段":d?.parsed?d.avg+"（"+d.min+"～"+d.max+"）":"—"}</td>
 <td><b>{q.ev?.toFixed(2)??"—"}</b>{delta(q.ev,base.ev)}</td>
 <td>{multi?"见分段":q.damage.computable?q.damage.critOnHit:"—"}</td></>}
 <td><button onClick={()=>setOpen(open===key?"":key)}>{open===key?"收起":"详情"}</button>{def&&<button onClick={()=>change(list.filter(k=>k!==key))}>移除</button>}</td></tr>
 {open===key&&<tr><td colSpan={8} className="du-detail">
 {multi&&q.all!=null&&<b>全部命中 {pct(q.all)}　全部未中 {pct(1-q.any!)}</b>}
 {q.model.segments.map((s,i)=><p key={i}>{i+1} · {s.label||p.name}　攻击 {s.attackBonus??"?"}（修正 {q.mod}）对 {s.defense.toUpperCase()} {current(t)[s.defense]}　{q.hits[i]&&!q.blocked&&neededLabel(q.hits[i]!.need)+" / "+pct(q.hits[i]!.pHit)}　{s.damage.parsed&&s.damage.expr+" · 均伤 "+s.damage.avg+" · 重击 "+s.damage.crit}</p>)}
 {p.effectText}<Chart q={q} t={current(t)}/></td></tr>}
 </Fragment>})}</tbody></table></div>}
 <small>点击棋子名调整效果。变化量对比原始状态，绿色对当前棋子有利。「加值」为含模拟修正后的攻击加值，普通命中列为减伤前数值，期望含重击与目标减伤。</small>
 </section>
 <small>原型 · 仅模拟倒地、束缚、标记、震慑、失去意识和数值修正。同步读取这些状态与防御修正，标记来源需手选。暂不计地图、触发条件及其他效果。怪物卡可编辑，点「应用到遭遇」后写回遭遇。</small>
 </main></div></div>
}
