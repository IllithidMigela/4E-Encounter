import {endFormOnAttack} from "./form";
import {parseDiceExpr} from "../dice";
import {fmtMod,freqKindOf,isDead,parseRange,tokenDistance} from "../engine";
import {checkRequirements} from "./monsterAttack";
import {chooseHitDamage} from "./hitState";
import {RollHistory,type RollEvent} from "../rollHistory";
import {DEFENSE_LABEL,isObjectCid,type AttackOption,type Combatant,type TargetResolution} from "../types";
import {originalAttackDamage,prepareAttackDamage} from "./attackDamage";
import {auraCheckView,masterAuraDamage} from "./auraRunner";
import {canAct} from "./conditionRules";
import {paidUses,powerPayment,type PowerCharge,type PowerRecord} from "./declaration";
import type {StopMatch} from "./movingAttack";
import type {Bindings} from "./damageResponse";
import {recheckAttack} from "./recheckAttack";
import {applyEffectToCombatant,freshActionBudget,resolveCombatantHitDamagesWithFlow,spendAction,splitAttackSpecs} from "./resolve";
import type {FieldFacts} from "./statSelectors";
import {settleOABatch,specsToApplyTarget} from "./triggers";
import {damageResponseEvents,relationOf,type AttackMatch,type ResponseEvent} from "./turnResponse";

export type ExtraScene = {
  units:Combatant[]; walls:Set<string>; cols:number; rows:number; facts?:FieldFacts; bindings?:Bindings;
  enforce:boolean; noMod:boolean; manual:boolean; inputDice?:boolean;
};
export type DiceInput={d20:number; damage?:number};
type StrikeMatch=AttackMatch|StopMatch;
type Field=Map<string,Combatant>;

export function hitEvent(cid:string,source:string,round:number,range:string):ResponseEvent {
  const {type}=parseRange(range);
  return {type:"hit",cid,source,round,...(type==="melee"||type==="ranged"?{attackType:type}:{})};
}

export function attackPayment(match:StrikeMatch,ref:AttackOption,holder:Combatant,scene:ExtraScene,active?:string) {
  const {power,round}=match;
  const slot="rule" in match?match.rule.action:undefined;
  if (slot==="immediate" && (holder.cid===active || holder.conditions.includes("dazed"))) return;
  const budget=scene.enforce && slot && slot!=="none"
    ? spendAction(holder.actionBudget??freshActionBudget(),slot) : holder.actionBudget;
  if (budget===null) return;
  let uses=holder.powerUses;
  const charges:PowerCharge[]=[];
  // 本次响应与被引用攻击各自有独立的频率，绝不重复支付父攻击或引用攻击的标准动作。
  for (const p of ("stop" in match?[ref]:[power,ref])) {
    const payment=powerPayment(p,uses,round);
    if (payment.status!=="accepted") return;
    if (payment.charges.length) uses=paidUses(uses,payment);
    for (const {key,count,limit} of payment.charges)
      charges.push({role:"extra",actor:holder.cid,key,before:count-1,after:count,limit});
  }
  return {charges,budget,uses};
}

export function attackOptions(match:StrikeMatch,field:Field,scene:ExtraScene,active?:string) {
  const {holderId,power,event,attack}=match;
  const holder=field.get(holderId)!;
  const refs=holder.attacks.filter(a=>a.key===attack.key);
  const ref=refs[0];
  if (!holder.pos || !canAct(holder).ok || (holder.hp<=0 && !(event.type==="hpZero" && holderId===event.cid))) return;
  if (holder.attacks.filter(a=>a.key===power.key).length!==1 || refs.length!==1 ||
      ref===power || ref.attack==null || !Number.isSafeInteger(ref.attack) || ref.attackVar)
    return {reason:"同卡攻击缺失、重名或攻值不确定"};
  const {unmet,unknown}=checkRequirements(holder,ref);
  if (unmet.length || unknown.length || ref.shiftBefore || ref.shiftAfter || ref.targetZone || ref.charge || ref.otherDamage || ref.additionalDamage || ref.criticalReview)
    return {reason:"引用攻击的前提、移动、另选目标、附伤或重击需人工核对"};
  if (("rule" in match && match.rule.limit==="recharge") || ("stop" in match?[ref]:[ref,power]).some(p=>freqKindOf(p.freq)==="recharge"))
    return {reason:"缺少可靠的充能骰值"};
  const type=parseRange(ref.range).type;
  if (power.usageReview || ref.usageReview || ref.attackRoll || ref.multiHits || ref.multiRefs || ref.primary || ref.secondaryOf ||
      ref.second || ref.trigger || ref.triggerAction || ref.attackVar || ref.miss || ref.halfDamageOnMiss ||
      (ref.critExpr && !parseDiceExpr(ref.critExpr)) || ref.conditionalBasic || ref.coverage==="partial" || ref.coverage==="manual" ||
      !["melee","ranged"].includes(type) || /所有|每个|或|两个|多个|范围内/.test(ref.target) ||
      !parseDiceExpr(ref.damageExpr) || /如果|若|额外|加上|以及\d+d/i.test(ref.hit?.replace(/\s/g,"")??""))
    return {reason:"须核对选招、攻击范围、伤害或分支"};
  const specs=ref.effectSpecs??[];
  // 有前置动作的引用仅可由 DM 确认检定部分。它不授权移动、清除标记或选择落点。
  const prelude=specs.some(e=>e.kind==="move" && !e.when) && /^效果[:：].+攻击[:：]/.test(ref.effectText);
  if (specs.some(e=>!["condition","prone","mark","ongoing"].includes(e.kind) && !(prelude && e.kind==="move")) ||
      (ref.effect && !prelude && !specs.length))
    return {reason:"引用攻击的附加效果需人工处理"};
  const cost=attackPayment(match,ref,holder,scene,active);
  if (!cost) return;
  const source="source" in event ? event.source : undefined;
  if (attack.target==="source" && (!source || !field.has(source))) return {reason:"无法确认致伤者"};
  const range=weaponRange(ref);
  const targets=[...field.values()].filter(t=>{
    if (isObjectCid(t.cid) || isDead(t) || t.hp<=0 || !t.pos || recheckAttack(range?.maximum??ref.range,holder,t,scene.walls)) return false;
    if ("stop" in match && match.stop.journey.target && t.cid!==match.stop.journey.target) return false;
    if ("stop" in match && match.stop.journey.entries && t.cid!==event.cid) return false;
    const relation=relationOf(holder,t,field);
    if (/敌人/.test(ref.target) && relation!=="enemy" || /盟友/.test(ref.target) && relation!=="ally") return false;
    if ("stop" in match && power.movingAttack?.otherCreatures) return t.cid!==holderId;
    if (attack.target==="source") return t.cid===source;
    if (attack.target==="event") return t.cid===event.cid;
    return relation===attack.target;
  });
  if (!targets.length) return;
  if (ref.damageReplacement && "ifBattle" in ref.damageReplacement &&
      targets.some(t=>chooseHitDamage(ref,holder,t,{mode:"normal",combatants:[...field.values()],obstacles:scene.walls}).coverage))
    return {reason:"引用攻击的伤害条件需 DM 裁决"};
  // 先核准原招的完整性，避免引用附效掩盖原攻击未解析的效果栏。
  const added="stop" in match?match.attack.effectSpecs:undefined;
  return {ref:added?.length?{...ref,effectSpecs:[...specs,...added]}:ref,cost,targets,prelude};
}

/** 怪物引用武器的近、远两档。保留原文供记录和恢复时重新校验。 */
function weaponRange(ref:AttackOption) {
  const m=ref.monsterSource && /^(?:射程|远程)\s*(\d+)\s*\/\s*(\d+)$/.exec(ref.range);
  if (m && +m[1]>0 && +m[2]>+m[1]) return {normal:+m[1],maximum:"远程"+m[2]};
}

export function rollIdentity(parent:PowerRecord,match:StrikeMatch,target:string,step:string,index:number) {
  const {event}=match;
  return JSON.stringify(["extra",parent.actor,parent.key,match.holderId,match.power.key,match.attack.key,
    event.type,event.cid,"source" in event?event.source:null,target,step,index]);
}

/** 与响应面板共用攻击检定，与主动攻击共用伤害管线。恢复只读核验过的原骰。 */
export function strike(scene:ExtraScene,field:Field,parent:PowerRecord,match:StrikeMatch,ref:AttackOption,
  target:string,step:string,index:number,saved?:RollEvent[],input?:DiceInput) {
  const holder=field.get(match.holderId)!, before=field.get(target)!;
  const units=[...field.values()];
  const {cols,rows,walls:obstacles}=scene;
  const view=auraCheckView(units,cols,rows,obstacles,scene.facts);
  const victim=view.find(c=>c.cid===target)!;
  const key=rollIdentity(parent,match,target,step,index);
  if (saved && (!saved.length || saved.some(r=>r.reactionKey!==key))) throw Error("额外攻击骰值来源不匹配");
  const book=saved?RollHistory.restore(saved):new RollHistory();
  function value(name:string,expr:string,manual?:number) {
    if (saved) {
      const e=book.current(name);
      if (!e || (e.expr!==expr && !(name==="伤害" && e.operation==="amount"))) throw Error("缺少额外攻击原骰");
      return e.total;
    }
    if (manual!=null) return (name==="攻击"?book.input(name,manual):book.amount(name,manual,"DM 手填伤害")).total;
    return book.read(name,expr)!.total;
  }
  const range=weaponRange(ref);
  const far=range && tokenDistance(holder.pos!,holder.size,victim.pos!,victim.size)>range.normal;
  const power=far?{...ref,attack:ref.attack!-2}:ref;
  const [r]=settleOABatch([{enemyCid:holder.cid,power,fromCell:holder.pos!,atIndex:0}],victim,
    {cols,rows,obstacles,combatants:view,mode:"normal",noDamageMods:scene.noMod},
    {d20:()=>value("攻击","1d20",input?.d20),damage:expr=>value("伤害",expr,input?.damage)}).results;
  const rolls=saved??book.history().map(e=>({...e,reactionKey:key}));
  if (rolls.length!==(r.hit && (!r.crit || ref.rollCritical && ref.critExpr) ? 2 : 1) || rolls[0].key!=="攻击" || (rolls[1] && rolls[1].key!=="伤害"))
    throw Error("额外攻击骰值与检定不一致");
  const damageTotal=r.hit?Math.max(0,r.rawDamage!+("stop" in match?match.bonus:0)):0;
  const t:TargetResolution={cid:target,name:before.name,hit:r.hit,crit:r.crit,fumble:r.fumble,roll:r.d20,
    attackBonus:r.attackBonus,modTotal:0,total:r.total,damageTotal,defense:r.defense,defenseLabel:r.defenseLabel};
  const {outcomes}=resolveCombatantHitDamagesWithFlow([t],cid=>field.get(cid),
    (c,raw)=>masterAuraDamage(c,raw,{combatants:units,cols,rows,blocked:obstacles}),holder,
    {type:ref.damageType,weakened:r.weakened,noMod:scene.noMod});
  const record:PowerRecord={id:JSON.stringify([parent.id,step,index]),actor:holder.cid,key:ref.key,
    targets:[target],moment:parent.moment,charges:[],outcome:"resolved"};
  const inputDamage={record,hurt:outcomes,units,walls:obstacles,bindings:scene.bindings,damageType:ref.damageType};
  const preview=prepareAttackDamage(inputDamage);
  const reviews=preview.reviews;
  const plan=reviews.length ? originalAttackDamage(inputDamage) : preview;
  const events:ResponseEvent[]=[];
  const outcome=outcomes[0];
  if (outcome) {
    // 回退报价为避免再触发而去掉了规则。战场保留受伤者原有绑定。
    if (reviews.length) field.set(target,outcome.c);
    else for (const c of plan.changes) field.set(c.cid,c);
    events.push(...damageResponseEvents(before,outcome.c,match.round,outcome.result.actual,holder.cid));
    for (const receipt of plan.receipts) receipt.actionId=parent.id;
  }
  if (r.hit) events.push(hitEvent(target,holder.cid,match.round,ref.range));
  const {hitSpecs,missSpecs}=splitAttackSpecs(ref.effectSpecs??[]);
  const specs=(r.hit?hitSpecs:missSpecs).filter(e=>e.kind!=="move");
  const after=field.get(target)!;
  const changes=specsToApplyTarget(after,specs,holder.rosterHidden?"隐藏单位":holder.name,
    {sourceId:holder.cid,activeId:parent.moment.active});
  if (changes) field.set(target,applyEffectToCombatant(after,changes));
  const source=field.get(holder.cid)!;
  const expired=endFormOnAttack(source);
  if (expired!==source) field.set(holder.cid,expired);
  const amount=outcome?.result.actual??0;
  const result=r.crit?"重击":r.hit?"命中":"未命中";
  const text=(far?"远射程 -2 · ":"")+"d20 "+r.d20+fmtMod(r.attackBonus)+"="+r.total+" 对 "+DEFENSE_LABEL[ref.defense]+" "+r.defense+
    "，"+result+"，伤害 "+amount+"，HP "+before.hp+" → "+after.hp+
    (outcome?.result.absorbed?"（临时生命吸收 "+outcome.result.absorbed+"）":"")+(r.damageReason?" · "+r.damageReason:"");
  return {events,rolls,receipts:plan.receipts,text,hit:r.hit,damage:amount,reviews};
}
