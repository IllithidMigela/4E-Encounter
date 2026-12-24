import type {DamageReceipt} from "./quickDamage";

/** 仅供 DM 的本次预览与上笔核对，不把绑定信息写入公开战报。 */
export function DamageSteps({receipt,onChange}:{receipt?:DamageReceipt;onChange?:(ids:string[])=>void}){
  if(!receipt)return null;
  const steps=receipt.triggers??(receipt.trigger?[{...receipt.trigger,after:receipt.after.tempHp}]:[]);
  if(!steps.length)return null;
  return <section className="damage-steps" aria-label={onChange?"受伤规则预览":"上笔受伤规则"}>
    <strong>{onChange?"受伤后":"上笔受伤"} · 临时生命取高</strong>
    {steps.map(({rule,before,after,skipped,check},i)=>{
      const basis=!check?"":check.status==="unknown"?check.reason:
        `实际扣血 ${check.actual} ${check.status==="met"?"≥":"<"} ${check.minimum}`;
      const blocked=check?.status==="unknown"?"无法判断，未执行":check?.status==="unmet"?"条件未满足":null;
      return <div key={rule.id}>
        <span>{i+1}. {rule.id}（{rule.effect.amount}）{basis && basis+" · "}
          {blocked ?? (skipped?"主动跳过":onChange?"将执行":"已执行")} {before} → {after}</span>
        {onChange && !blocked && <label><input type="checkbox" checked={skipped} aria-label={rule.id+" 本次跳过"}
          onChange={e=>onChange(steps.filter(s=>s.rule.id===rule.id?e.target.checked:s.skipped).map(s=>s.rule.id))}/>本次跳过</label>}
      </div>
    })}
  </section>;
}
