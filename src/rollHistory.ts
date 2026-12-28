import { parseDiceExpr, drawFace } from "./dice";

export type Take = "new" | "higher" | "lower";
export interface RollEvent {
  selectedSegments?: number[];
  reactionKey?:string;
  actor?:string;
  power?:string;
  branch?:string;
  choice?:"correct"|"new";
  id:string;
  parent?:string;
  selectedFrom?:string;
  key:string;
  expr:string;
  operation:"roll"|"manual"|"correct"|"reroll"|"amount"|"replace"|"select"|"resize"|"adjust";
  reason:string;
  policy:Take;
  drawn:number[];
  indices:number[];
  parts:number[];
  total:number;
}

export function describeRoll(e:RollEvent) {
  const label = {roll:"初掷",manual:"手填",correct:"更正",reroll:"重掷",amount:"手填总值",replace:"替换",select:"选择",resize:"骰组调整",adjust:"修正"}[e.operation];
  const rule = {new:"用新值",higher:"取高",lower:"取低"}[e.policy];
  return label+" · "+e.expr+" "+(e.drawn.length?"["+e.drawn.join(", ")+"] ":"")+
    (e.operation==="reroll"?rule+"（第"+e.indices.map(i=>i+1).join("、")+"骰） ":"")+(e.parts.length?"采用 ["+e.parts.join(", ")+"] ":"")+"→ "+e.total+" · "+e.reason+(e.selectedFrom?" · 来源 "+e.selectedFrom:"");
}

/** 一次动作共用一个实例。同一检定按目标、段和用途区分。 */
export class RollHistory {
  private readonly events:RollEvent[]=[];
  private readonly last = new Map<string,RollEvent>();
  private readonly pools = new Map<string,number[]>();
  constructor(private readonly rng= Math.random,private readonly id=crypto.randomUUID()) {}
  /** 仅用已保存的原骰重放并核对采用结果，失败时不返回半恢复的骰池。 */
  static restore(data:unknown, rng=Math.random):RollHistory {
    if (!Array.isArray(data)) throw Error("骰值履历格式错误");
    const result=new RollHistory(rng);
    const ids=new Map<string,RollEvent>();
    for(const e of data as RollEvent[]){
      const p=e && typeof e.expr==="string" && parseDiceExpr(e.expr);
      if (!p || typeof e.key!=="string" || typeof e.reason!=="string" ||
          typeof e.id!=="string" || !e.id || ids.has(e.id) ||
          !Array.isArray(e.drawn) || !Array.isArray(e.parts) || !Array.isArray(e.indices) ||
          e.drawn.length>1000 || e.indices.length>1000 || e.parts.length!==p.diceCount ||
          e.parent!==result.last.get(e.key)?.id)
        throw Error("骰值链损坏");

      let cursor=0;
      const replay=new RollHistory(()=>{
        const face=e.drawn[cursor++];
        if(!Number.isSafeInteger(face)||face<1||face>p.diceSides) throw Error("原骰无效");
        return (face-0.5)/p.diceSides;
      });
      const prev=result.last.get(e.key);
      if(prev) replay.last.set(e.key,prev);
      const poolKey=JSON.stringify([e.key,p.diceSides]);
      replay.pools.set(poolKey,result.pools.get(poolKey)?.slice()??[]);
      if(e.operation==="select"){
        const source=ids.get(e.selectedFrom!);
        if(!source)throw Error("选择来源丢失");
        replay.events.push(source);
      }
      const actual=e.operation==="amount" ? replay.amount(e.key,e.total,e.reason)
        : e.operation==="replace" ? replay.replaceFace(e.key,e.total,e.reason)
        : e.operation==="select" ? replay.selectFace(e.key,e.selectedFrom!,e.reason)
        : e.operation==="reroll" ? replay.reroll(e.key,e.policy,e.reason,e.indices)
        : e.operation==="manual" || e.operation==="correct" ? replay.input(e.key,e.total,e.reason)
        : replay.read(e.key,e.expr);
      if(!actual || replay.events.length!==(e.operation==="select"?2:1) || actual.selectedFrom!==e.selectedFrom || cursor!==e.drawn.length ||
         actual.expr!==e.expr || actual.operation!==e.operation || actual.policy!==e.policy ||
         actual.total!==e.total || actual.reason!==e.reason ||
         actual.indices.length!==e.indices.length || actual.indices.some((v,i)=>v!==e.indices[i]) ||
         actual.parts.some((v,i)=>v!==e.parts[i])) throw Error("骰值履历结果不一致");
      const event={...actual,id:e.id};
      ids.set(e.id,event);
      result.events.push(event);
      result.last.set(e.key,event);
      result.pools.set(poolKey,replay.pools.get(poolKey)!);
    }
    return result;
  }

  /** 同一次检定的两枚候选骰。恢复或重复渲染时沿用原骰及已作的选择。 */
  either(key:string) {
    if (!this.current(key)) {
      this.read(key,"1d20");
      this.reroll(key,"new","威能的第二枚候选骰");
    }
    const events=this.events.filter(e=>e.key===key);
    return {faces:structuredClone(events.slice(0,2)),selected:events.length>2 ? this.current(key) : undefined};
  }
  history(){return structuredClone(this.events)}
  current(key:string){const e=this.last.get(key);return e && structuredClone(e)}
  private append(e:Omit<RollEvent,"id"|"parent">){
    const event={...e,id:this.id+"-"+(this.events.length+1),parent:this.last.get(e.key)?.id};
    this.events.push(event);
    this.last.set(e.key,event);
    return structuredClone(event);
  }
  read(key:string,expr:string) {
    const p=parseDiceExpr(expr);
    if(!p)return null;
    const prev=this.current(key);
    if(prev?.expr===expr && prev.operation!=="amount")return prev;
    const poolKey=JSON.stringify([key,p.diceSides]);
    const pool=this.pools.get(poolKey)?.slice()??[];
    const indices:number[]=[],drawn:number[]=[];
    while(pool.length<p.diceCount){
      const v=drawFace(p.diceSides,this.rng);
      indices.push(pool.length);drawn.push(v);pool.push(v);
    }
    this.pools.set(poolKey,pool);
    const parts=pool.slice(0,p.diceCount);
    const old=prev && parseDiceExpr(prev.expr);
    const same=old && old.diceSides===p.diceSides && old.diceCount===p.diceCount;
    return this.append({key,expr,parts,indices,drawn,policy:"new",
      operation:!prev?"roll":same?"adjust":"resize",
      reason:!prev?"自动":same?"沿用骰面":"表达式变更",total:parts.reduce((a,b)=>a+b,p.bonus)});
  }
  input(key:string,value:number,reason="DM 手填"){
    if(!Number.isInteger(value)||value<1||value>20)throw Error("d20 应为 1–20");
    const prev=this.current(key);
    if(!reason.trim())throw Error("缺少录入依据");
    if(prev?.expr==="1d20" && prev.total===value)return prev;
    const poolKey=JSON.stringify([key,20]);
    const pool=this.pools.get(poolKey)??[];
    pool[0]=value;
    this.pools.set(poolKey,pool);
    return this.append({key,expr:"1d20",parts:[value],total:value,indices:[0],drawn:[],
      operation:prev?"correct":"manual",policy:"new",reason});
  }
  /** 手填总值没有可推断的骰面，不覆盖自动骰池。 */
  amount(key:string,value:number,reason:string){
    if(!Number.isSafeInteger(value)||value<0||!reason.trim())throw Error("手填总值无效");
    const previous=this.current(key);
    if(previous?.operation==="amount" && previous.total===value && previous.reason===reason)return previous;
    return this.append({key,expr:String(value),parts:[],total:value,indices:[],drawn:[],
      operation:"amount",policy:"new",reason});
  }
  replaceFace(key:string,value:number,reason:string){
    return this.adoptFace(key,value,reason);
  }
  selectFace(key:string,id:string,reason:string){
    const source=this.events.find(e=>e.id===id);
    if(!source || source.key!==key || source.expr!=="1d20")throw Error("只能选择同一检定的 d20");
    return this.adoptFace(key,source.total,reason,id);
  }
  private adoptFace(key:string,value:number,reason:string,selectedFrom?:string){
    const prev=this.last.get(key);
    if(prev?.expr!=="1d20" || !reason.trim() || !Number.isInteger(value) || value<1 || value>20)
      throw Error("缺少原 d20、有效骰值或裁定依据");
    this.pools.get(JSON.stringify([key,20]))![0]=value;
    return this.append({key,expr:"1d20",parts:[value],total:value,indices:[0],drawn:[],
      operation:selectedFrom?"select":"replace",selectedFrom,policy:"new",reason});
  }
  reroll(key:string,policy:Take,reason:string,subset?:number[]){
    const prev=this.current(key);
    if(!["higher","lower","new"].includes(policy))throw Error("无效采用规则");
    if(!prev || !reason.trim())throw Error("缺少原骰或重掷依据");
    const p=parseDiceExpr(prev.expr)!;
    const indices=subset?[...subset]:prev.parts.map((_,i)=>i);
    if(!indices.length||new Set(indices).size!==indices.length||indices.some(i=>!Number.isInteger(i)||i<0||i>=prev.parts.length))throw Error("无效骰子序号");
    const drawn=indices.map(()=>drawFace(p.diceSides,this.rng));
    const parts=prev.parts.slice();
    indices.forEach((i,j)=>{parts[i]=drawn[j]});
    const total=parts.reduce((a,b)=>a+b,p.bonus);
    const keep=policy==="higher"?prev.total>=total:policy==="lower"?prev.total<=total:false;
    const adopted=keep?prev.parts.slice():parts;
    const pool=this.pools.get(JSON.stringify([key,p.diceSides]))!;
    adopted.forEach((v,i)=>{pool[i]=v});
    return this.append({key,expr:prev.expr,parts:adopted,total:keep?prev.total:total,indices,drawn,policy,reason,operation:"reroll"});
  }
}
