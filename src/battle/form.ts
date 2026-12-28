import type {ActiveEffect, AttackOption, Combatant, DefenseKey, FormOption, FormRule} from "../types";

export type FormChoice = {
  index?:number;
  individual?:string;
  seen?:boolean;
  /** DM 确认特定外观满足体型、种族、年龄等全部限制。 */
  eligible?:boolean;
  manualDuration?:boolean;
};

export function currentForm(actor:Pick<Combatant,"effects"|"currentForm">) {
  return actor.effects?.find(e=>e.form?.physical)?.form?.option.name ?? actor.currentForm;
}

export function appearanceFor(actor:Pick<Combatant,"effects">,observer:string) {
  const form=actor.effects?.find(e=>e.form)?.form;
  if (!form || form.revealedTo.includes(observer)) return;
  return {option:form.option,individual:form.individual,equipment:form.equipment};
}

export const describeForm=(o:FormOption)=>[o.restriction,o.size,o.name].filter(Boolean).join("");

// 固定攻击值逐招替代，保留同一威能在射程等判定中已经计入的差额。
export function formAttackBase(actor:Combatant,power:AttackOption) {
  const fixed=actor.effects?.find(e=>e.form)?.form?.option.stats?.attack;
  if (fixed===undefined || power.attack==null) return;
  const base=actor.attacks.find(a=>a.key===power.key)?.attack;
  return fixed+(base==null?0:power.attack-base);
}

// 固定防御按卡面基值计算差额，不覆盖其他效果。
function modifiers(actor:Combatant,o:FormOption) {
  const values={...o.modifiers};
  for (const key of Object.keys(o.stats??{}) as (DefenseKey|"attack")[]) {
    const n=o.stats![key]!;
    if (key==="attack") {
      if (!Number.isSafeInteger(n) || !actor.attacks.some(a=>a.attack!=null) ||
          actor.attacks.some(a=>a.attackVar || a.bloodiedAttack!==undefined)) return;
      continue;
    }
    const base=actor[key];
    if (!Number.isSafeInteger(base) || !Number.isSafeInteger(n)) return;
    values[key]=n-base;
  }
  const {attack,...defMods}=values;
  return {atkMods:attack,defMods};
}

const partial=(reason:string)=>({coverage:"partial" as const,reason});
export function canAdjudicateDuration(rule:FormRule) {
  return !rule.duration && !rule.ends.length && rule.options.length>0 && rule.review?.length===1;
}

/** 只准备效果，不扣次。声明成功后由主流程与动作、费用一次性写回。 */
export function previewForm(actor:Combatant,power:AttackOption,choice:FormChoice={}) {
  const spec=power.effectSpecs?.find(s=>s.kind==="transform");
  const rule=spec?.form;
  if (!rule || actor.kind!=="monster" || actor.hp<=0 || !power.key || power.attack!==null ||
      power.trigger || power.triggerAction || power.usageReview || power.effectSpecs?.length!==1)
    return partial("需核对自身形态、发动资格或附带效果");
  const manual=choice.manualDuration && canAdjudicateDuration(rule);
  if (!manual && (rule.review?.length || !rule.ends.length || power.coverage!=="fully"))
    return partial(rule.review?.join("；") || "缺少可执行期限或完整形态规则");
  const index=choice.index??(rule.options.length===1?0:-1);
  const option=rule.options[index];
  if (!Number.isSafeInteger(index) || !option) return partial("请指定卡面允许的形态");
  const individual=choice.individual?.trim();
  if (choice.individual!==undefined && !individual) return partial("缺少复制个体的身份");
  if (individual && !rule.requiresSeen) return partial("卡面未说明能否复制特定个体，请 DM 核对");
  if (individual && choice.seen!==true)
    return partial(choice.seen===false?"未见过该个体，不能复制":"需 DM 核实是否见过该个体");
  if (individual && choice.eligible!==true)
    return partial("需 DM 核对该个体是否符合形态限制");
  if (rule.insightDC!==undefined && (!Number.isSafeInteger(rule.insightDC) || rule.insightDC<=0))
    return partial("缺少有效的洞察 DC");
  const previous=actor.effects?.find(e=>e.form)?.form;
  if (previous && (previous.powerKey!==power.key || !previous.ends.includes("reuse") && !manual))
    return partial("需 DM 核对现有形态与新形态能否替换");
  const mods=modifiers(actor,option);
  if (!mods) return partial("缺少攻防基值或存在其他条件攻值，需 DM 核对优先级");
  const duration=manual?"DM 裁定期限，手动移除":rule.duration;
  const at=rule.ends.includes("start")?"start":rule.ends.includes("end")?"end":"keep";
  const label=[rule.physical?"形态":"伪装",describeForm(option),individual,
    rule.equipment==="appearance"?"衣物装备同步变貌":rule.equipment==="unchanged"?"所有物不变":undefined,
    rule.insightDC && "洞察 DC"+rule.insightDC].filter(Boolean).join(" · ");
  const effect:ActiveEffect={kind:"buff",label,source:power.name,raw:spec.raw,duration,...mods,
    form:{powerKey:power.key,option,physical:rule.physical,individual,ends:rule.ends,
      insightDC:rule.insightDC,equipment:rule.equipment,revealedTo:[]},
    manualTimer:{owner:actor.cid,source:actor.cid,at,skip:at==="end"}};
  const next={...actor,effects:[...actor.effects?.filter(e=>!e.form)??[],effect]};
  return {coverage:"fully" as const,next,lines:[label,duration??""],distance:undefined};
}

/** 识破只解除对检定者的外观欺骗，不撤去物理形态或其攻防。 */
export function checkDisguise(actor:Combatant,observer:Combatant,total:number) {
  const effect=actor.effects?.find(e=>e.form);
  const form=effect?.form;
  const dc=form?.insightDC;
  if (!effect || !form || !dc || !Number.isSafeInteger(dc) || dc<1) return partial("缺少固定洞察 DC");
  if (!observer.cid || observer.cid===actor.cid || observer.hp<=0 || !Number.isSafeInteger(total))
    return partial("需指定其他生物和洞察检定总值");
  if (form.revealedTo.includes(observer.cid)) return partial("该观察者已经识破外观");
  const success=total>=dc;
  const next=success?{...actor,effects:actor.effects!.map(e=>e!==effect?e:
    {...e,form:{...form,revealedTo:[...form.revealedTo,observer.cid]}})}:actor;
  return {coverage:"fully" as const,success,dc,next};
}

export function endFormOnAttack(actor:Combatant) {
  if (!actor.effects?.some(e=>e.form?.ends.includes("attack"))) return actor;
  return {...actor,effects:actor.effects.filter(e=>!e.form?.ends.includes("attack"))};
}
