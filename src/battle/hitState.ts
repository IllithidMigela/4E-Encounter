import {isBloodied} from "../core/rules/hp";
import {isDead,sameTeam,tokenDistance,type CoverLevel,type Point} from "../engine";
import {isObjectCid,type BattlefieldCondition,type Combatant,type FogLevel,type HitState,type AttackOption} from "../types";
import {effectLine} from "./effectLine";
import {visionBetween} from "./vision";

export function matchesState(test:HitState,source:Combatant,target:Combatant):boolean {
  const c=test.subject==="target"?target:source;
  const meta=c.condUntil?.[test.condition];
  const fromOther=!test.otherSource || (meta && [meta,...meta.parallel??[]].some(d=>d.appliedBy && d.appliedBy!==source.cid));
  const present=(test.condition==="bloodied"?isBloodied(c):c.conditions.includes(test.condition) && !!fromOther)
    || !!test.or?.some(t=>matchesState(t,source,target));
  return test.negate ? !present : present;
}

export type HitContext = {combatants:readonly Combatant[]; obstacles:ReadonlySet<string>; fog?:Record<string,FogLevel>;
  combatAdvantage?:boolean;
  mode?:"normal"|"charge"|"opportunity"; anchor?:Point; cover?:Record<string,CoverLevel>};

/** undefined 表示缺少事实。当前形态不能证明正是本次攻击结束了形态。 */
export function checkBattlefield(test:BattlefieldCondition,source:Combatant,target:Combatant,ctx?:HitContext):boolean|undefined {
  if (!ctx || test.kind==="hiddenFromTarget") return;
  if (test.kind==="combatAdvantage") return ctx.combatAdvantage;
  if (test.kind==="endedForm") {
    // 只有卡面明确把本次发动攻击列为结束事件时，才可在宣告前预判。
    const form=source.effects?.find(e=>e.form?.physical)?.form;
    if (form?.ends.includes("attack") && form.option.name===test.form.replace(/形态$/,"")) return true;
    return;
  }
  if (test.kind==="attackMode") return ctx.mode && ctx.mode===test.mode;
  if (test.kind==="noCover") {
    const cover=ctx.cover?.[target.cid];
    return cover===undefined ? undefined : cover==="none";
  }
  if (test.kind==="burstOrigin") {
    if (!ctx.anchor || !target.pos) return;
    return tokenDistance(ctx.anchor,1,target.pos,target.size)===0;
  }
  if (test.kind==="perception") {
    const [observer,subject]=test.observer==="target"?[target,source]:[source,target];
    if (!observer.pos || !subject.pos || isObjectCid(observer.cid)) return;
    const view=visionBetween({pos:observer.pos,size:observer.size,unit:observer},
      {pos:subject.pos,size:subject.size,unit:subject},ctx.obstacles,ctx.fog??{});
    if (view.needsReview) return;
    if (test.test==="invisible") return view.invisible;
    if (test.test==="unseen" && observer.conditions.includes("blinded") && !view.blindsight) return true;
    if (!ctx.fog && view.line) return;
    if (test.test==="unseen") return !view.line;
    return test.test==="concealed" ? !!view.conceal : view.conceal==="total";
  }
  const center=test.center==="source"?source:target;
  if (!center.pos) return;
  const units=new Map(ctx.combatants.map(c=>[c.cid,c]));
  units.set(source.cid,source);
  units.set(target.cid,target);
  let count=0,unknown=0;
  for (const c of units.values()) {
    if (c.cid===center.cid || isObjectCid(c.cid) || isDead(c) || (test.excludeTarget && c.cid===target.cid)) continue;
    if (test.relation==="target" ? c.cid!==target.cid : sameTeam(source,c,units)!==(test.relation==="ally")) continue;
    if (!c.pos) {
      // 未部署的棋子不在战场内。直接指定的目标缺少位置则不能判定。
      if (test.relation==="target") unknown++;
      continue;
    }
    const distance=tokenDistance(center.pos,center.size,c.pos,c.size);
    if (distance>test.distance || (test.adjacent && distance!==1) ||
        !effectLine(center.pos,c.pos,ctx.obstacles,center.size,c.size)) continue;
    if (test.species && ![c.char?.race,c.species,...c.creatureKeywords??[]].includes(test.species)) {
      if (!c.char?.race && !c.species && !c.creatureKeywords?.length) unknown++;
      continue;
    }
    count++;
  }
  const min=test.min??0,max=test.max??Infinity;
  if (count>max || count+unknown<min) return false;
  if (count>=min && count+unknown<=max) return true;
}

type DamagePlan=Pick<AttackOption,"damageExpr"|"damageReplacement">;
export function bonusExpression(p:Pick<AttackOption,"bonusDamage">,source:Combatant,target:Combatant,advantage:boolean) {
  const rule=p.bonusDamage;
  if (rule && ("ifState" in rule ? matchesState(rule.ifState,source,target) : advantage)) return rule.expr;
}

export function chooseHitDamage(p:DamagePlan,source:Combatant,target:Combatant,ctx?:HitContext,ruling?:boolean) {
  const rule=p.damageReplacement;
  if (!rule || "ifState" in rule) return {expr:rule && matchesState(rule.ifState,source,target)?rule.expr:p.damageExpr};
  const fact=checkBattlefield(rule.ifBattle,source,target,ctx);
  const useReplacement=fact??ruling;
  if (useReplacement===undefined) return {coverage:"partial" as const,reason:"需 DM 裁决 · "+rule.label};
  const expr=useReplacement?rule.expr:p.damageExpr;
  const reason=(fact===undefined?"DM 裁决 · ":"")+"「"+rule.label+"」"+(useReplacement?"成立，改用 ":"不成立，使用 ")+expr;
  return {expr,reason};
}

export function hitExpression(p:DamagePlan,source:Combatant,target:Combatant,ctx?:HitContext) {
  return chooseHitDamage(p,source,target,ctx).expr;
}
