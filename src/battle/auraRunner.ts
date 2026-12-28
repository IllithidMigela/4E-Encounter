import { isBloodied } from "../core/rules/hp";
import { addOngoingDamage, applyAuraCondition, computeDamage, damageTypesOf, dealDamage, heal, affectedIn, auraRadius, auraCellsOf, currentAuraRadius, fmtMod, isDead, parseRange, sameTeam, tokenDistance, type Point, type DamageOpts } from "../engine";
import type { OngoingDamage } from "../types";
import { DEFENSE_LABEL, type AttackOption, type BattlePhase, type Combatant, type EffectApplyTarget, type EffectSpec, type PhaseTriggerHit } from "../types";
import { auraRules, matchesAuraCondition, readAura, type AuraAmount, type AuraSpec } from "./auraSpec";
import { auraStatusTarget, withAuraEffects } from "./auraStatus";
import { isRangeEffect } from "./effectiveStats";
import { checkModifier, projectModifiers, type FieldFacts } from "./statSelectors";
import { applyEffectToCombatant, effectApplyParts, type ActionSlot } from "./resolve";
import { immediateRangeOk, immediateTriggerPhase, spaceIntersects } from "./triggers";

export { auraCellsOf };

type AuraHit = {
  owner: Combatant; power: AttackOption; target: Combatant;
  eff: EffectApplyTarget | null; passive: boolean; raw: string;
  reason?:string;
  stackCap?:number;
};

function bloodiedMatches(condition:AuraSpec["condition"],owner:Combatant,target:Combatant) {
  return (condition.ownerBloodied==null || isBloodied(owner)===condition.ownerBloodied) &&
    (condition.targetBloodied==null || isBloodied(target)===condition.targetBloodied);
}

function auraAmount(effect:AuraAmount,condition:AuraSpec["condition"],owner:Combatant,target:Combatant) {
  const source=effect.ownerBloodiedValue!=null && isBloodied(owner);
  const recipient=effect.targetBloodiedValue!=null && isBloodied(target);
  const amount=recipient ? effect.targetBloodiedValue! : source ? effect.ownerBloodiedValue! : effect.amount;
  const who=[source || condition.ownerBloodied ? "持有者" : "",recipient || condition.targetBloodied ? "目标" : ""].filter(Boolean);
  const reason=who.length ? who.join("和")+"因重伤改判为 "+amount :
    condition.ownerBloodied===false ? "持有者非重伤，生效 "+amount : undefined;
  return {amount,reason};
}

/** 范围与事件由调用方确认。这里只绑定阵营、条件和目标，绝不把描述性旧规格当作效果。 */
function auraHit(owner: Combatant, power: AttackOption, target: Combatant, byCid: Map<string,Combatant>,
  spec: Exclude<ReturnType<typeof readAura>, {mode:"phase"}>, current?:string): AuraHit | undefined {
  if (target.hp <= 0 || (owner.cid === target.cid && (spec.mode!=="auto" || !spec.includeOwner))) return;
  const hit = {owner, power, target, raw:spec.raw, passive:false};
  if (spec.target && spec.target !== "any" && owner.cid!==target.cid && sameTeam(owner,target,byCid) !== (spec.target === "ally")) return;
  if (spec.condition && !bloodiedMatches(spec.condition,owner,target)) return;
  if (spec.mode === "manual") return {...hit, eff:null,reason:spec.reason};
  const eligible = matchesAuraCondition(spec,target);
  if (eligible === false) return;
  if (eligible == null) return {...hit, eff:null};
  const passive = "duration" in spec.effect && spec.effect.duration === "inside";
  const value="amount" in spec.effect ? auraAmount(spec.effect,spec.condition,owner,target) : undefined;
  return {...hit, passive, reason:value?.reason, eff:auraPayload(owner,power,target,spec,value?.amount,current),
    ...(spec.effect.kind==="damage" && spec.effect.stackCap ? {stackCap:spec.effect.stackCap} : {})};
}

function auraPayload(holder: Combatant, power: AttackOption, target: Combatant, spec: AuraSpec, amount?:number,current?:string): EffectApplyTarget {
  const effect = spec.effect;
  const base: EffectApplyTarget = {cid:target.cid, conditions:[]};
  if ("amount" in effect) {
    if (effect.kind==="ongoing") return {...base,ongoingDamage:{value:amount!,type:effect.type,saveOn:"end"}};
    if (effect.kind==="heal") return {...base,heal:amount};
    return {...base,damage:amount,damageType:effect.type};
  }
  if (effect.kind === "condition") return auraStatusTarget(holder,power,target,effect,current);
  const checks = effect.checks.map(k=>k === "attack" ? "攻击骰" : DEFENSE_LABEL[k]).join("、");
  const label = holder.name+"【"+power.name+"】"+(effect.opponentBloodied ? "仅对重伤目标" : "")+
    checks+fmtMod(effect.value)+(effect.damageValue ? "、伤害骰"+fmtMod(effect.damageValue) : "");
  const inside = effect.duration === "inside";
  const duration = inside ? "灵气内" : effect.duration === "ownerEnd" ? "直到持有者回合结束" : "直到目标回合结束";
  return {...base, effects:[{
    kind:"buff", label:label+"（"+duration+"）", source:holder.name+"【"+power.name+"】", raw:spec.raw, duration,
    aura:{ownerCid:holder.cid, powerKey:power.key},
    ...(effect.power ? {bonusType:"power"} : {}),
    ...(effect.opponentBloodied ? {statCheck:{
      opponent:{status:{condition:"bloodied" as const}},stats:effect.damageValue ? ["attack","damage"] : ["attack"],
      value:effect.value,damageValue:effect.damageValue,
    }} : effect.checks.includes("attack") ? {atkMods:effect.value}
      : {defMods:Object.fromEntries(effect.checks.map(k=>[k,effect.value]))}),
    ...(!inside ? {manualTimer:{source:holder.cid,owner:effect.duration === "ownerEnd" ? holder.cid : target.cid,
      at:"end",skip:false}} : {}),
  }]};
}

/** EffectSpec.trigger（start/end/enter）→ 战斗阶段（BattlePhase）映射；enter 由移动时点独立处理，返回 null。 */
function specTriggerPhase(trigger?: EffectSpec["trigger"]): BattlePhase | null {
  if (trigger === "start") return "turnStart";
  if (trigger === "end") return "turnEnd";
  return null;
}

type AuraAttack = {range:string;targets:readonly {cid:string;hit:boolean}[]};
type AuraEvent =
  | {kind:"bloodied"|"attack";actor:Combatant;attack?:AuraAttack}
  | {kind:"standardAction"|"moveAction";actor:Combatant}
  | {kind:"ongoingDamage";actor:Combatant;types:string[]}
  | {kind:"enter"; mover:Combatant; from:Point; to:Point; current:string}
  | {kind:"ownerStart"; holder:Combatant}
  | {kind:"project"}
  | {kind:"target"; phase:BattlePhase; actor:Combatant};

type Field = {combatants:Combatant[]; cols:number; rows:number; blocked?:Set<string>};
type UnknownTarget = {holder:Combatant; power:AttackOption;reason?:string};

/** 所有时点共用一次整句判读、覆盖格、阵营和目标限定。进入取足迹差，离开随下一次投影失效。
 * 保留持有者 → 威能 → 目标 → 分句顺序。旧档持有者标记排在目标阶段和即时反应之后。 */
function collectAuras(event:AuraEvent, {combatants,cols,rows,blocked}:Field) {
  const active: AuraHit[] = [];
  const hits: PhaseTriggerHit[] = [];
  const legacyOwner: PhaseTriggerHit[] = [];
  const unknown: UnknownTarget[] = [];
  const byCid = new Map(combatants.map(c=>[c.cid,c]));
  const actor = "actor" in event ? event.actor : undefined;
  const timing = event.kind==="target" ? (event.phase==="turnStart" ? "targetStart" : "targetEnd")
    : event.kind==="ownerStart" || event.kind==="project" ? "ownerStart" : event.kind;
  const owners = event.kind==="ownerStart" ? [event.holder] : combatants;
  for (const owner of owners) {
    if (!owner.pos || owner.hp<=0 || owner.cid===actor?.cid) continue;
    if ((event.kind==="ongoingDamage" || event.kind==="standardAction" || event.kind==="moveAction") &&
        owner.kind!=="monster") continue;
    for (const power of owner.attacks ?? []) {
      if (power.kind!=="aura" || power.statRule || auraRadius(power.range)===null) continue;
      if (event.kind==="target" && event.phase==="hit") continue;
      if (power.turnResponse) {
        if (event.kind==="enter" && power.turnResponse.event==="enterAura" && event.mover.hp>0 &&
            event.mover.cid!==owner.cid) {
          const cells=auraCellsOf(owner,power,cols,rows,blocked);
          if (!spaceIntersects(event.from,event.mover.size,cells) && spaceIntersects(event.to,event.mover.size,cells))
            active.push({owner,power,target:event.mover,raw:power.effectText,passive:false,eff:null});
        }
        continue;
      }
      const reading = readAura(power,owner.name);
      const rules = reading.mode==="auto" ? auraRules(reading).filter(r=>r.events.includes(timing))
        : reading.mode==="manual" && reading.event===timing ? [reading] : [];
      if (reading.mode==="phase" ? event.kind==="project" || event.kind==="enter" : !rules.length) continue;
      const cells = auraCellsOf(owner,power,cols,rows,blocked);
      const targets = event.kind==="enter"
        ? (!spaceIntersects(event.from,event.mover.size,cells) && spaceIntersects(event.to,event.mover.size,cells) ? [event.mover] : [])
        : affectedIn(actor ? [actor] : combatants,cells,owner.cid);
      if (event.kind==="project" && rules.some(r=>r.mode==="auto" && r.includeOwner)) targets.push(owner);
      const current = event.kind==="enter" ? event.current : actor?.cid ?? owner.cid;
      let needsReview = false;
      for (const target of targets) {
        if ((target.cid===owner.cid && event.kind!=="project") || target.hp<=0) continue;
        if (reading.mode==="phase") {
          if (event.kind==="ownerStart" || event.kind==="target")
            collectLegacy(event,reading.specs,owner,power,target,byCid,event.kind==="target" ? hits : legacyOwner);
          continue;
        }
        for (const rule of rules) {
          if (rule.condition?.ongoingType && (event.kind!=="ongoingDamage" ||
              !event.types.includes(rule.condition.ongoingType))) continue;
          const hit = auraHit(owner,power,target,byCid,rule,current);
          if (!hit) continue;
          if (rule.condition?.hitOwner) {
            if (event.kind!=="attack" || !event.attack?.targets.some(t=>t.hit && t.cid===owner.cid)) continue;
            const {type}=parseRange(event.attack.range);
            if (type==="none") {
              hit.eff=null;
              hit.reason="缺攻击类型，需核对是否为近战命中";
            } else if (type!==rule.condition.hitOwner) continue;
          }
          if (event.kind!=="target") {
            if (event.kind!=="project" || hit.passive) active.push(hit);
            continue;
          }
          if (!hit.eff) { needsReview = true; continue; }
          if (rule.mode==="auto") {
            const base = {owner,power,target,auraRule:rule,note:hit.reason};
            const effect = rule.effect;
            if (effect.kind==="damage") {
              hits.push({...base,kind:"auraDamage",dmg:hit.eff.damage,type:effect.type,bloodied:isBloodied(owner)});
            } else if (effect.kind==="ongoing") {
              hits.push({...base,kind:"auraOngoing",value:hit.eff.ongoingDamage!.value,type:effect.type,saveOn:"end"});
            } else if (effect.kind==="heal") {
              hits.push({...base,kind:"auraHeal",heal:hit.eff.heal,targetBloodied:rule.condition.targetBloodied});
            } else if (effect.kind==="condition") {
              hits.push({...base,kind:"auraCondition",auraEffect:hit.eff,
                condition:effect.status==="grantCA" ? undefined : effect.status,
                expires:effect.duration.endsWith("Start") ? "start" : "end",
                expiryOwner:effect.duration.startsWith("owner")});
            }
          }
        }
      }
      if (needsReview) unknown.push({holder:owner,power,reason:reading.mode==="manual" ? reading.reason : undefined});
    }
    // 每个来源的即时反应紧跟该来源的灵气，保持原排序。
    if (event.kind==="target" && actor?.pos && actor.hp>0) {
      for (const power of owner.attacks ?? []) {
        if (power.kind!=="immediate" || immediateTriggerPhase(power)!==event.phase) continue;
        if (!immediateRangeOk(power.trigger ?? "",owner,actor)) continue;
        if (/敌人/.test(power.trigger ?? "") && sameTeam(actor,owner,byCid)) continue;
        if (/盟友/.test(power.trigger ?? "") && !sameTeam(actor,owner,byCid)) continue;
        hits.push({kind:"immediate",owner,power,target:actor});
      }
    }
  }
  return {active,hits,legacyOwner,unknown};
}

/** 仅旧存档兼容。保留旧标注的重伤条件和持有者多条标记共同筛选阵营的语义。 */
function collectLegacy(event:Extract<AuraEvent,{kind:"target"|"ownerStart"}>, specs:EffectSpec[],
  owner:Combatant,power:AttackOption,target:Combatant,byCid:Map<string,Combatant>,out:PhaseTriggerHit[]) {
  const ally = sameTeam(target,owner,byCid);
  const matches = (s:EffectSpec)=>s.faction==="enemy" ? !ally : s.faction==="ally" ? ally : true;
  const bloodied = isBloodied(owner);
  const base = {owner,power,target};
  if (event.kind==="ownerStart") {
    specs = specs.filter(s=>s.kind==="auraCondition" && s.ownerTrigger);
    if (!specs.every(matches)) return;
  }
  for (const spec of specs) {
    if (event.kind==="target" && (spec.ownerTrigger || specTriggerPhase(spec.trigger)!==event.phase ||
        !matches(spec) || (spec.bloodiedOnly && !bloodied))) continue;
    switch (spec.kind) {
      case "auraDamage": {
        const dmg = spec.bloodiedValue && bloodied ? spec.bloodiedValue : (spec.value ?? 0);
        if (dmg>0) out.push({...base,kind:spec.kind,spec,dmg,type:spec.type,bloodied});
        break;
      }
      case "auraHeal":
        if (spec.targetBloodied && !isBloodied(target)) break;
        if ((spec.value ?? 0)>0) out.push({...base,kind:spec.kind,spec,heal:spec.value,targetBloodied:!!spec.targetBloodied});
        break;
      case "auraOngoing":
        if ((spec.value ?? 0)>0) out.push({...base,kind:spec.kind,spec,value:spec.value,type:spec.type,saveOn:spec.saveOn ?? "end",bloodied});
        break;
      case "auraCondition":
        if (spec.condition || (event.kind==="target" && spec.grantCA))
          out.push({...base,kind:spec.kind,spec,condition:spec.condition,expires:spec.expires ?? "start",
            expiryOwner:spec.expiryOwner===true,note:spec.note});
        break;
    }
  }
}

export function auraEnterDetect(mover:Combatant,from:Point,to:Point,combatants:Combatant[],
  cols:number,rows:number,blocked?:Set<string>,current=mover.cid) {
  return collectAuras({kind:"enter",mover,from,to,current},{combatants,cols,rows,blocked}).active;
}

/** 移动会话只排除前面步数已结算的键，同一步的并列分句全部保留。 */
export function planAuraEntry(mover:Combatant,from:Point,to:Point,field:Field,current:string,
  fired?:ReadonlySet<string>) {
  const {combatants,cols,rows,blocked} = field;
  return auraEnterDetect(mover,from,to,combatants,cols,rows,blocked,current).flatMap(hit=>{
    const {owner,power,raw,eff} = hit;
    const key = JSON.stringify([owner.cid,power.key]);
    if (fired?.has(key)) return [];
    const title = mover.name+" 进入 "+owner.name+" 的灵气【"+power.name+"】";
    const evidence = "原文「"+power.range+" "+raw+"」";
    const detail = eff?.damage ? "减免前伤害 "+eff.damage : eff ? effectApplyParts(eff).join("、") : "";
    const text = title+(hit.reason ? "（"+hit.reason+"）" : "")+(eff ? "："+detail+"。" : "（需 DM 裁决）。")+evidence;
    const notice = eff ? undefined : {
      title:"进入灵气【"+power.name+"】",
      lines:[title+"（"+(to.x+1)+", "+(to.y+1)+"）。",evidence,"请 DM 手动裁决后继续。"],
    };
    return [{key,hit,text,notice}];
  });
}

export function auraTurnStartTick(holder:Combatant,combatants:Combatant[],cols:number,rows:number,blocked?:Set<string>) {
  return collectAuras({kind:"ownerStart",holder},{combatants,cols,rows,blocked}).active;
}

export function phaseTriggerCheck(phase:BattlePhase,actor:Combatant,combatants:Combatant[],cols:number,rows:number,
  blocked?:Set<string>,onUnknownTarget?:(owner:Combatant,power:AttackOption)=>void) {
  const {hits,unknown} = collectAuras({kind:"target",phase,actor},{combatants,cols,rows,blocked});
  for (const {holder,power} of unknown) onUnknownTarget?.(holder,power);
  return hits;
}

export function collectPhaseTriggers(phase:"turnStart"|"turnEnd",actor:Combatant,field:Field,enabled:boolean) {
  const owner = enabled && phase==="turnStart" ? collectAuras({kind:"ownerStart",holder:actor},field) : undefined;
  const {hits,unknown} = collectAuras({kind:"target",phase,actor},field);
  if (owner) hits.push(...owner.legacyOwner);
  return {hits,unknown:enabled ? unknown : [],ownerAuras:owner?.active ?? []};
}

/** 范围投影不落盘。定时灵气离开范围后继续计时，但来源死亡或移除时随本次写入清理。
 * 没有归属的旧效果不参与清理。 */
export function withoutExpiredAuras(combatants: Combatant[]) {
  if (!combatants.some(c => c.effects?.some(e => e.aura))) return combatants;
  const owners = new Set(combatants.filter(c => !isDead(c)).map(c => c.cid));
  let changed = false;
  const result = combatants.map(c => {
    if (!c.effects?.some(e => e.aura)) return c;
    const effects = c.effects.filter(e => !e.aura || (!isRangeEffect(e) && owners.has(e.aura.ownerCid)));
    // 普通同名状态可能先豁免或到期。仍在计时的灵气保留自己的可见状态。
    if (effects.length === c.effects.length && !effects.some(e=>{
      const status = e.aura?.status;
      return status && status!=="grantCA" && !c.conditions.includes(status);
    })) return c;
    changed = true;
    return withAuraEffects(c,effects);
  });
  return changed ? result : combatants;
}

/** 卡面与检定共享。范围修正随持有者和目标的可撤回位置、生命及墙体重建。 */
export function auraCheckView(combatants: Combatant[], cols: number, rows: number, blocked: Set<string>, facts:FieldFacts={}) {
  combatants = withoutExpiredAuras(combatants);
  if (facts.auras===false) return projectModifiers(combatants,blocked,facts);
  const view = new Map<string,Combatant>();
  const {active} = collectAuras({kind:"project"},{combatants,cols,rows,blocked});
  for (const hit of active) {
    if (!hit.eff) continue;
    const target = view.get(hit.target.cid) ?? hit.target;
    view.set(target.cid,applyEffectToCombatant(target,hit.eff));
  }
  return projectModifiers(view.size ? combatants.map(c=>view.get(c.cid) ?? c) : combatants,blocked,facts);
}

/** 进入和持有者开始共用写入路径。常驻条目仅出现在检定和数据表的投影中。 */
export function applyAuraHit(target:Combatant,hit:AuraHit,opts?:DamageOpts) {
  if (hit.passive || !hit.eff || hit.target.cid!==target.cid) return target;
  return applyEffectToCombatant(target,hit.eff,opts);
}

/** 只增强本次确实造成伤害的持续伤害，不改写后续回合的数值。同名无叠加许可时取高。 */
export function ongoingAuraBonus(actor:Combatant,od:OngoingDamage,field:Field,opts?:DamageOpts) {
  const types=damageTypesOf(od.type);
  const bonuses=new Map<string,{value:number;source:string}>();
  if (types.length && od.value>0 && computeDamage(actor,od.value,{...opts,type:od.type}).actual>0) {
    const {active}=collectAuras({kind:"ongoingDamage",actor,types},field);
    for (const {eff,owner,power} of active) {
      if (!eff?.damage || eff.damage<=(bonuses.get(power.name)?.value??0)) continue;
      const source=actor.rosterHidden || owner.rosterHidden ? "【隐藏特性】" : owner.name+"【"+power.name+"】";
      bonuses.set(power.name,{value:eff.damage,source});
    }
  }
  const entries=[...bonuses.values()];
  return {value:entries.reduce((sum,b)=>sum+b.value,0),notes:entries.map(b=>b.source+" 额外伤害 +"+b.value)};
}

/** 每次动作独立汇总，先封顶再进伤害管线。不同灵气、不同类型不共享上限。 */
function stackActionHits(active:AuraHit[]) {
  const groups=new Map<string,AuraHit>();
  const hits:AuraHit[]=[];
  for (const hit of active) {
    const {eff,stackCap}=hit;
    if (!stackCap || !eff?.damage) { hits.push(hit); continue; }
    const key=JSON.stringify([hit.power.name,eff.damageType,stackCap]);
    const group=groups.get(key);
    if (!group) {
      groups.set(key,hit);
      hits.push(hit);
    } else if (group.eff?.damage) {
      group.eff.damage=Math.min(stackCap,group.eff.damage+eff.damage);
      group.reason="同名灵气叠加，上限 "+stackCap;
    }
  }
  return hits;
}

/** 由实际动作或跨线事件调用，使用原动作的写集和撤回单元。来源与范围取动作前快照。 */
export function resolveAuraEvent(kind:"attack"|"bloodied"|"standardAction"|"moveAction",actor:Combatant,field:Field,
  current=actor,opts?:DamageOpts,reviewOnly=false,attack?:AuraAttack) {
  const action=kind==="standardAction" || kind==="moveAction";
  const {active}=collectAuras(action ? {kind,actor} : {kind,actor,attack},field);
  const label={attack:"进行攻击",bloodied:"进入重伤",standardAction:"进行标准动作",moveAction:"进行移动动作"}[kind];
  const logs:string[]=[];
  let next=current;
  for (const hit of action ? stackActionHits(active) : active) {
    if (next.hp<=0) break;
    const hidden=actor.rosterHidden || hit.owner.rosterHidden;
    const title=hidden ? "【隐藏特性】" : actor.name+label+
      "，触发"+hit.owner.name+"【"+hit.power.name+"】";
    if (reviewOnly || !hit.eff) {
      logs.push(title+"，需 DM 核对触发次数与结算。"+(hidden?"":(hit.reason ? hit.reason+"。" : "")+"原文「"+hit.raw+"」"));
      continue;
    }
    next=applyAuraHit(next,hit,opts);
    logs.push(title+(hidden ? "已结算。" : (hit.reason ? "（"+hit.reason+"）" : "")+"，"+
      effectApplyParts(hit.eff).join("、")+"，HP "+next.hp+"/"+next.maxHp+"。"));
  }
  return {next,logs};
}

/** 按执行的动作判断，不按替代支付的槽位或攻击段数判断。 */
export function resolveActionAuras(slot:ActionSlot|undefined,actor:Combatant,field:Field,current=actor,opts?:DamageOpts) {
  if (slot!=="standard" && slot!=="move") return {next:current,logs:[]};
  return resolveAuraEvent(slot==="standard" ? "standardAction" : "moveAction",actor,field,current,opts);
}

export function auraAttackReasons(attacker:Combatant,opponent:Combatant,combatants:Combatant[]) {
  if (attacker.rosterHidden || opponent.rosterHidden) return [];
  return (attacker.effects??[]).flatMap(effect=>{
    if (!effect.aura || effect.statCheck?.opponent?.status?.condition!=="bloodied" ||
        combatants.find(c=>c.cid===effect.aura?.ownerCid)?.rosterHidden) return [];
    const checked=checkModifier(effect,{opponent});
    return checked?.atkMods ? [attacker.name+" 对 "+opponent.name+" · "+checked.source] : [];
  });
}

/** 主人半伤沿用原有指定来源与文本判定，不参与普通回合触发。 */
export function masterAuraDamage(target:Combatant,raw:number,{combatants,cols,rows,blocked}:Field) {
  if (!target.masterCid || !target.pos) return null;
  const guard = combatants.find(g=>g.cid===target.masterCid);
  if (!guard?.pos) return null;
  const power = guard.attacks?.find(a=>a.kind==="aura" && /主人/.test(a.effectText ?? "") &&
    /一半伤害|只受到一半/.test(a.effectText ?? ""));
  if (!power || !spaceIntersects(target.pos,target.size ?? 1,auraCellsOf(guard,power,cols,rows,blocked))) return null;
  return Math.max(1,Math.floor(raw/2));
}

/** 排队期间可能有其他效果跨过重伤线。只重算本项，不能重新触发整组灵气。 */
export function currentAuraHit(hit:PhaseTriggerHit):PhaseTriggerHit|undefined {
  const {auraRule:rule,owner,target}=hit;
  if (!rule || !("amount" in rule.effect)) return hit;
  if (target.hp<=0 || !bloodiedMatches(rule.condition,owner,target)) return;
  if (hit.power.bloodiedAuraRadius!=null && owner.pos && target.pos &&
      tokenDistance(owner.pos,owner.size,target.pos,target.size)>(currentAuraRadius(owner,hit.power)??-1)) return;
  const {amount,reason}=auraAmount(rule.effect,rule.condition,owner,target);
  return {...hit,note:reason,bloodied:isBloodied(owner),
    ...(hit.kind==="auraDamage" ? {dmg:amount} : hit.kind==="auraOngoing" ? {value:amount} : {heal:amount})};
}

/** 按队列执行到这一项时的目标结算，保留排在前面的任务已写入的效果。 */
export function applyPhaseCondition(target: Combatant, hit: PhaseTriggerHit,
  boundary: "turnStart" | "turnEnd", turnOrder: string[], turnIndex: number) {
  if (hit.kind !== "auraCondition" || target.cid !== hit.target.cid) return target;
  if (hit.auraEffect) return applyEffectToCombatant(target,hit.auraEffect);
  if (!hit.condition) return target;
  // 旧规格按先攻锚定。目标回合开始施加的“下回合结束”跳过本次结束。
  const skip = hit.expiryOwner ? turnOrder.indexOf(hit.owner.cid) <= turnIndex
    : hit.expires === "end" && boundary === "turnStart";
  return applyAuraCondition(target, hit.condition, hit.expires ?? "start", {
    source: hit.expiryOwner ? hit.owner.cid : undefined, phase: skip ? 2 : 1,
  });
}

/** 只结算一次。状态沿用来源和计时，伤害用原有减免、临时生命和重伤管线。 */
export function applyPhaseHit(hit:PhaseTriggerHit,phase:"turnStart"|"turnEnd",
  turnOrder:string[],turnIndex:number,opts?:DamageOpts) {
  const target = hit.target;
  switch (hit.kind) {
    case "immediate": return {next:target};
    case "auraCondition": return {next:applyPhaseCondition(target,hit,phase,turnOrder,turnIndex)};
    case "auraDamage": {
      const next = {...target};
      const applied = dealDamage(next,hit.dmg!,{...opts,...(hit.type ? {type:hit.type} : {})});
      return {next,applied};
    }
    case "auraHeal": {
      const next = {...target};
      heal(next,hit.heal!);
      return {next};
    }
    case "auraOngoing": {
      const next = {...target};
      addOngoingDamage(next,{value:hit.value!,saveOn:hit.saveOn ?? "end",...(hit.type ? {type:hit.type} : {})});
      return {next};
    }
  }
}
