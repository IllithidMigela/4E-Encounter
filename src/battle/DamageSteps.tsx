import {drawFace} from "../dice";
import {describeResponse} from "./damageResponse";
import {rollKey} from "./quickBurst";
import {DAMAGE_TYPE_LABEL} from "../types";
import type {DamageReceipt} from "./quickDamage";

/** 仅供 DM 的本次预览与上笔核对，不把绑定信息写入公开战报。 */
export function DamageSteps({receipt,onChange,onResets,onResponse,rolls,setRolls,correction,preview=false}:{
  onResponse?:(key:string,skip:boolean)=>void;
  rolls?:Record<string,number>;setRolls?:(r:Record<string,number>)=>void;correction?:DamageReceipt;preview?:boolean;
  receipt?:DamageReceipt;onChange?:(ids:string[])=>void;onResets?:(ids:string[])=>void
}){
  if(!receipt)return null;
  const steps=receipt.triggers??(receipt.trigger?[{...receipt.trigger,after:receipt.after.tempHp}]:[]);
  if(!steps.length && !receipt.responses?.length)return null;
  const b=receipt.burst, old=correction?.burst;
  const reuse=b && old && rollKey(receipt.operation.target,b)===rollKey(correction.operation.target,old);
  const pending=onChange || preview;
  return <section className="damage-steps" aria-label={pending?"受伤规则预览":"上笔受伤规则"}>
    <strong>{pending?"受伤后":"上笔受伤"}{steps.some(s=>!s.resource) && " · 临时生命取高"}</strong>
    {steps.map(({rule,before,after,skipped,check,amount,resource,full,reset,burst,fullNote},i)=>{
      const basis=!check?"":check.status==="unknown"?check.reason:
        `实际扣血 ${check.actual} ${check.status==="met"?"≥":"<"} ${check.minimum}`;
      const calculation=amount?.kind==="scaled"?
        `实际扣血 ${amount.actual} × ${amount.numerator}/${amount.denominator}，向下取整 ${amount.floor}，上限 ${amount.cap}，取 ${amount.value}`:
        amount?.kind==="unknown"?amount.reason:amount?.value ?? String(rule.effect.amount);
      const blocked=resource && "error" in resource?resource.error+"，未执行":
        check?.status==="unknown" || amount?.kind==="unknown"?"无法判断，未执行":
        check?.status==="unmet"?"条件未满足":amount?.value===0?"数值为零，不授予":null;
      const result=!resource?`${before} → ${after}`:"error" in resource?"":
        `${before}/${resource.max} → ${after}/${resource.max}（实际 +${resource.delta}${resource.capped?"，封顶":""}）`;
      return <div key={rule.id}>
        <span>{i+1}. {rule.id}（{calculation}）{basis && basis+" · "}
          {resource && resource.id+" · "}{blocked ?? (skipped?"主动跳过":pending?"将执行":"已执行")} {result}</span>
        {onChange && !blocked && <label><input type="checkbox" checked={skipped} aria-label={rule.id+" 本次跳过"}
          onChange={e=>onChange(steps.filter(s=>s.rule.id===rule.id?e.target.checked:s.skipped).map(s=>s.rule.id))}/>本次跳过</label>}
        {full && (reset || fullNote) && <span style={{flexBasis:"100%"}}>
          {full.resourceId} 达到上限 {full.max} · {fullNote}
          {reset && <>{burst?"清零及爆炸":"清零"}{reset.skipped?"已跳过":pending?"将执行":"已执行"} {reset.before} → {reset.after}
            {onResets && <label><input type="checkbox" aria-label={full.resourceId+(burst?" 本次跳过满层响应":" 本次跳过清零")} checked={reset.skipped}
              onChange={e=>onResets(steps.flatMap(s=>s.full && s.reset &&
                (s.full.resourceId===full.resourceId?e.target.checked:s.reset.skipped)?[s.full.resourceId]:[]))}/>{burst?"本次跳过满层响应":"本次跳过清零"}</label>}
          </>}
        </span>}
      </div>
    })}
    {b && <>
      <strong>爆炸 · {b.spec.radius} 格内敌人 · 1d{b.spec.sides} {b.spec.type==="untyped"?"无类型":DAMAGE_TYPE_LABEL[b.spec.type]}</strong>
      {!b.targets.length && <p>没有效果线畅通的范围内敌人</p>}
      {!!b.targets.length && setRolls && <div>
        <button type="button" onClick={()=>setRolls(Object.fromEntries(b.targets.map(t=>[t.cid,drawFace(b.spec.sides)])))}>逐目标掷骰</button>
        {reuse && <button type="button" onClick={()=>setRolls(Object.fromEntries(old.targets.map(t=>[t.cid,t.roll!])))}>纠正用原骰</button>}
      </div>}
      {b.targets.map(({cid,name,distance,roll,hit})=><article key={cid}>
        <div><b>{name} · {distance} 格</b>
          {setRolls?<input aria-label={name+" 骰值"} type="number" placeholder="骰值" min="1" max={b.spec.sides}
            value={rolls?.[cid]??""} onChange={e=>{
              const next={...rolls};
              if(e.target.value)next[cid]=Number(e.target.value);else delete next[cid];
              setRolls(next);
            }}/>:<span>骰值 {roll}</span>}</div>
        {hit && <>修正后 {hit.result.parts[0].afterMods} · HP {hit.before.hp} → {hit.after.hp} · 临时 {hit.before.tempHp} → {hit.after.tempHp}
          <DamageSteps receipt={hit} preview={!!pending} onResponse={onResponse}/></>}
      </article>)}
    </>}
    {receipt.responses?.map(row=><div key={row.key}>
      <span>{describeResponse(row)} · {row.status==="unknown"?"未执行，请 DM 核对":row.status==="unmet"?"未执行":
        row.status==="skipped"?"主动跳过":pending?"将执行":"已执行"}</span>
      {onResponse && (row.status==="skipped" || row.status==="applied") &&
        <label><input type="checkbox" aria-label={row.ruleId+" 本次跳过"} checked={row.status==="skipped"}
          onChange={e=>onResponse(row.key,e.target.checked)}/>本次跳过</label>}
    </div>)}
  </section>;
}
