import type {DamageReceipt} from "./quickDamage";

/** 仅供 DM 的本次预览与上笔核对，不把绑定信息写入公开战报。 */
export function DamageSteps({receipt,onChange}:{receipt?:DamageReceipt;onChange?:(ids:string[])=>void}){
  if(!receipt)return null;
  const steps=receipt.triggers??(receipt.trigger?[{...receipt.trigger,after:receipt.after.tempHp}]:[]);
  if(!steps.length)return null;
  return <section className="damage-steps" aria-label={onChange?"受伤规则预览":"上笔受伤规则"}>
    <strong>{onChange?"受伤后":"上笔受伤"} · 临时生命取高</strong>
    {steps.map(({rule,before,after,skipped,check,amount},i)=>{
      const basis=!check?"":check.status==="unknown"?check.reason:
        `实际扣血 ${check.actual} ${check.status==="met"?"≥":"<"} ${check.minimum}`;
      const calculation=amount?.kind==="scaled"?
        `实际扣血 ${amount.actual} × ${amount.numerator}/${amount.denominator}，向下取整 ${amount.floor}，上限 ${amount.cap}，取 ${amount.value}`:
        amount?.kind==="unknown"?amount.reason:amount?.value ?? String(rule.effect.amount);
      const blocked=check?.status==="unknown" || amount?.kind==="unknown"?"无法判断，未执行":
        check?.status==="unmet"?"条件未满足":amount?.value===0?"数值为零，不授予":null;
      return <div key={rule.id}>
        <span>{i+1}. {rule.id}（{calculation}）{basis && basis+" · "}
          {blocked ?? (skipped?"主动跳过":onChange?"将执行":"已执行")} {before} → {after}</span>
        {onChange && !blocked && <label><input type="checkbox" checked={skipped} aria-label={rule.id+" 本次跳过"}
          onChange={e=>onChange(steps.filter(s=>s.rule.id===rule.id?e.target.checked:s.skipped).map(s=>s.rule.id))}/>本次跳过</label>}
      </div>
    })}
  </section>;
}
