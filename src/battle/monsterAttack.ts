import {isDead,losBlocked,parseRange,sameTeam,tokenDistance} from "../engine";
import {effectLine} from "./effectLine";
import type {HitContext} from "./hitState";
import {recheckAttack} from "./recheckAttack";
import {planAttack,validCount} from "../attackPlan";
import {currentForm} from "./form";
import {isObjectCid,type AttackOption,type Combatant,type TargetResolution} from "../types";

/** 按实例检查擒抱，命中时以同次结算已写入的副本为准。来源缺失不能当成空手。 */
export function grabAvailability(sourceId:string|undefined,units?:Combatant[],changed?:ReadonlyMap<string,Combatant>) {
  if (!sourceId || !units) return "unknown";
  let unknown=false;
  for (const unit of units) {
    const current=changed?.get(unit.cid)??unit;
    if (!current.conditions.includes("grabbed")) continue;
    const meta=current.condUntil?.grabbed;
    for (const entry of [meta,...meta?.parallel??[]]) {
      if (entry?.appliedBy===sourceId) return "occupied";
      if (!entry?.appliedBy) unknown=true;
    }
  }
  return unknown?"unknown":"free";
}

/** 未记录的事实由 DM 核实。不能从同名攻击推断持有装备或当前形态。 */
export function checkRequirements(actor:Pick<Combatant,"equippedItems"|"currentForm"|"effects"> & {cid?:string},power:AttackOption,units?:Combatant[]) {
  const unknown:string[]=[],unmet:string[]=[];
  const form=currentForm(actor);
  for (const req of power.requirements??[]) {
    if (req.kind==="noGrab" || req.kind==="hasGrab") {
      const state=grabAvailability(actor.cid,units);
      if (state==="unknown") unknown.push(req.name);
      else if ((state==="occupied") !== (req.kind==="hasGrab")) unmet.push(req.name);
      continue;
    }
    const gear=req.kind==="equipment";
    const ok=gear ? actor.equippedItems?.includes(req.name) :
      !form ? undefined : (req.alternatives??[req.name]).includes(form.replace(/形态$/,""));
    const label=gear?"装备"+req.name:"处于"+req.name+"形态";
    if (ok===undefined) unknown.push(label);
    else if (!ok) unmet.push(label);
  }
  return {unknown,unmet};
}

/** 沿用多段引用的唯一选招及骰式校验。本段使用原文列出的攻值，冲锋费用在起步时支付。 */
export function replacementCharge(power:AttackOption,powers:AttackOption[]) {
  const charge=power.charge;
  const refs=powers.filter(a=>a.key===charge?.powerKey);
  if (!charge || refs.length!==1 || refs[0].key!==power.key || !/^近战\s*\d+$/.test(power.range) ||
      power.kind!=="standard" || !validCount(power.multiHits??1) || power.multiRefs || power.multiSplit || power.multiCond || power.coverage!=="fully") return;
  const name=refs[0].name.replace(/（[^）]*）/g,"").trim();
  const plan=planAttack({...power,multiHits:undefined,multiRefs:[{name,count:1}]},powers,1);
  if (typeof plan==="string" || plan.segRefs?.length!==1) return;
  const segment=plan.segRefs[0];
  return {...power,key:"es-act-charge",attack:segment.attackBonus,defense:segment.defense,
    damageExpr:segment.damageExpr,critExpr:segment.critExpr,rollCritical:segment.rollCritical,
    freq:undefined,roundLimit:undefined};
}

/** 仅投影到移动借机的检定副本，中断、取消和正常结束均无须清理棋子。 */
export function chargeDefense(mover:Combatant,attack?:AttackOption):Combatant {
  if (!attack?.charge || !Object.keys(attack.charge.defMods).length) return mover;
  return {...mover,effects:[...mover.effects??[],{kind:"buff",label:"冲锋期间",source:attack.name,
    defMods:attack.charge.defMods}]};
}

export function monsterHitPush(power:AttackOption) {
  return power.monsterSource && power.effectSpecs?.find(s=>s.kind==="push" && s.when==="hit");
}

/** 推动的每一步都必须使目标离来源更远。直线落点也要逐格核对。 */
export function legalPush(source:Combatant|undefined,mover:Combatant,to:{x:number;y:number},limit:number) {
  if (!source?.pos || !mover.pos) return false;
  const from=mover.pos;
  const steps=tokenDistance(from,1,to,1);
  if (!Number.isSafeInteger(steps) || steps<1 || steps>limit) return false;
  const dx=(to.x-from.x)/steps,dy=(to.y-from.y)/steps;
  if (!Number.isInteger(dx) || !Number.isInteger(dy)) return false;
  let distance=tokenDistance(source.pos,source.size,from,mover.size);
  for (let i=1;i<=steps;i++) {
    const next=tokenDistance(source.pos,source.size,{x:from.x+dx*i,y:from.y+dy*i},mover.size);
    if (next<=distance) return false;
    distance=next;
  }
  return true;
}

/** 按爆发中心点名，每个生物只计一次，命中与否和面板勾选不改变计数。 */
export function burstDamageBonus(power:AttackOption,ctx?:HitContext) {
  if (!power.damagePerCreature) return 0;
  const range=parseRange(power.range);
  if (!ctx?.anchor || range.type!=="area" || range.areaKind!=="burst" || range.areaSize===undefined) return;
  const {anchor}=ctx;
  const radius=range.areaSize;
  return power.damagePerCreature*ctx.combatants.filter(c=>c.pos && !c.removal && !isDead(c) && !isObjectCid(c.cid) &&
    tokenDistance(anchor,1,c.pos,c.size)<=radius && effectLine(anchor,c.pos,ctx.obstacles,1,c.size)).length;
}

export function validDamageTarget(power:AttackOption,actor:Combatant,target:Combatant|undefined,walls:Set<string>) {
  if (!target || target.cid===actor.cid || isObjectCid(target.cid) || isDead(target) || target.removal ||
      recheckAttack(power.range,actor,target,walls)) return false;
  if (power.effectDamage==="target") return true;
  const grab=target.condUntil?.grabbed;
  return power.effectDamage==="grabbedBySource" && target.conditions.includes("grabbed") && !!grab &&
    [grab,...grab.parallel??[]].some(d=>d.appliedBy===actor.cid);
}

/** 只进入伤害管线，不向原攻击添加命中、重击、附效或反应目标。 */
export function damageOnlyTarget(c:Combatant,value:number):TargetResolution {
  return {cid:c.cid,name:c.name,damageTotal:value,hit:true,crit:false,fumble:false,
    roll:0,attackBonus:0,modTotal:0,total:0,defense:0,defenseLabel:"无检定"};
}

export function otherDamageTargets(power:AttackOption,actor:Combatant,targets:TargetResolution[],
  units:Combatant[],walls:Set<string>,pick:(choices:Combatant[],value:number)=>string|undefined):TargetResolution[] {
  const rule=power.otherDamage,primary=targets[0];
  if (!rule || targets.length!==1 || !primary.hit || isObjectCid(primary.cid) ||
      !Number.isSafeInteger(rule.value) || rule.value<=0) return [];
  const field=new Map(units.map(c=>[c.cid,c]));
  const origin=rule.origin==="actor"?actor:field.get(primary.cid);
  const reference=rule.relativeTo==="target"?field.get(primary.cid):actor;
  if (!origin?.pos || !reference) return [];
  const choices=units.filter(c=>c.cid!==actor.cid && c.cid!==primary.cid && c.pos && !c.removal && (rule.all || c.hp>0) &&
    !isDead(c) && !isObjectCid(c.cid) && sameTeam(reference,c,field)===(rule.relation==="ally") &&
    tokenDistance(origin.pos!,origin.size,c.pos,c.size)===rule.distance &&
    !losBlocked(origin.pos!,c.pos,walls,origin.size,c.size));
  if (!choices.length) return [];
  const id=rule.all || choices.length===1 ? choices[0].cid : pick(choices,rule.value);
  return choices.filter(c=>rule.all || c.cid===id).map(c=>({
    ...damageOnlyTarget(c,rule.value),damageType:rule.type??"untyped"
  }));
}
