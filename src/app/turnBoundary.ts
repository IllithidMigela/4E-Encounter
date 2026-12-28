import { affectedIn, fmtMod, isDead, syncGrabDamage, zoneCellsOf } from "../engine";
import { CONDITION_LABEL, DAMAGE_TYPE_LABEL, type Combatant, type ConditionKey, type DamageType,
  type EffectApplyTarget, type LogEntry, type Zone } from "../types";
import type { Settings } from "../uiPrefs";
import type { TraceNode } from "../flow/types";
import { spaceIntersects } from "../battle/triggers";
import { applyAuraHit, auraCellsOf, ongoingAuraBonus } from "../battle/auraRunner";
import { effectStatus } from "../battle/auraStatus";
import { saveModOf } from "../battle/conditionRules";
import { tickNotes } from "../battle/ManualAttack";
import { areaReminders, liveAreas } from "../battle/manualAreas";
import { done, saveId, tasks } from "../battle/ManualTurn";
import { arrange, needsChoice, type PhaseChoice, type PhaseItem } from "../battle/phaseOrder";
import { applyEffectToCombatant, effectApplyParts, applyOngoingAtTurnStart, applyRegenAtTurnStart,
  conditionSaves, finishConditionSave, rollDeathSave, rollSavesAtTurnEnd } from "../battle/resolve";
import { applyResponses, damageResponseEvents, responseEffectText, responseLabel, responseName, resolveTurnResponse,
  responseSteps, reviewResponse, type ResponseEvent, type ResponseNote } from "../battle/turnResponse";
import type { saveRoll } from "../battle/saveRoll";
import { expiredConditionTargets } from "../battle/turn";
import { planPhaseTriggers, resolvePhaseHit } from "./phaseTriggers";
import { ongoingSave } from "../battle/ongoingSave";
import { anchorId, checkRemoval, endRemoval, returnToPlay } from "../battle/removal";
import type { PendingGrant } from "../battle/grantedAction";

type Check = ReturnType<typeof saveRoll>;
type Tone = LogEntry["tone"];
type At = "start" | "end";
interface BoundaryInput {
  turnOrder:string[]; turnIndex:number; round:number; combatants:Combatant[];
  mapCols:number; mapRows:number; obstacles:Set<string>; zones:Zone[];
  settings:Pick<Settings,"auto"|"manualMode">;
}
type BoundaryEvent =
  | {kind:"grant"; order:PendingGrant}
  | {kind:"battle"; event:ResponseEvent}
  | {kind:"snapshot"; cid:string}
  | {kind:"write"; next:Combatant}
  | {kind:"log"; text:string; tone:Tone; cid:string; dice?:LogEntry["dice"]; note?:ResponseNote}
  | {kind:"death"; target:Combatant}
  | {kind:"hpZero"; cid:string; hp:number};

interface Step {
  grant:(order:PendingGrant)=>void;
  node:TraceNode;
  field:Map<string,Combatant>;
  get:(id?:string)=>Combatant;
  change:(id:string,fn:(x:Combatant)=>Combatant)=>void;
  log:(text:string,tone?:Tone,id?:string,note?:ResponseNote)=>void;
  refreshed:EffectApplyTarget[];
  roll:(key:string,mod:number)=>Check;
  saveResult:(check:Check,ok:boolean,label:string)=>void;
  deathSave:(check:Check)=>void;
  died:(target:Combatant)=>void;
}
type Row = PhaseItem & {run:(step:Step)=>void};

/** 手动和边界共用已有的死亡豁免规则。仅返回本次需要提交的变化。 */
export function resolveDeathSave(c:Combatant,check:Check) {
  const ds = rollDeathSave(c,()=>check.value);
  let next = c;
  let text:string;
  let tone:Tone = "normal";
  if (ds.outcome==="revive") {
    next = ds.next;
    text = `${responseName(c)} 死亡豁免：天然 20！花费 1 次回复力，恢复 ${c.surgeValue} 点生命脱离濒死。`;
  } else if (ds.outcome==="success") {
    text = `${responseName(c)} 死亡豁免：天然 20！但没有回复力，本次视为豁免成功（失败保持 ${ds.fails}/3，仍需继续豁免）。`;
  } else if (ds.dead) {
    next = {...ds.next,hp:-c.bloodied-1};
    text = `☠ ${responseName(c)} 死亡豁免：d20 ${ds.d20}，累计三次失败，死亡。`;
    tone = "crit";
  } else {
    const label = ds.outcome==="fail" ? `d20 ${ds.d20}（≤9）记 1 次失败` : `d20 ${ds.d20}（10–19）无变化`;
    if (ds.outcome!=="none") { next=ds.next; tone="warn"; }
    text = `${responseName(c)} 死亡豁免：${label}（失败 ${ds.fails}/3）${ds.fails>=2 ? "，濒临死亡！" : ""}`;
  }
  return {next,text,tone,dead:ds.dead};
}

/** 首次与确认时都重新规划。仅生成排序项，不掷骰、不写入或记录日志。 */
export function planBoundary(input:BoundaryInput, at:At, choice?:PhaseChoice) {
  const {turnOrder,turnIndex,combatants,mapCols,mapRows,obstacles,round,zones,settings} = input;
  const cur = turnOrder[turnIndex];
  const start = at==="start";
  const auto = settings.auto;
  const plan = planPhaseTriggers(at,cur,combatants,mapCols,mapRows,obstacles,auto.trigger);
  if (!plan) return;
  const {actor,boundary,ownerAuras,unknown,enabled} = plan;
  const title = responseName(actor) + (start ? " 回合开始" : " 回合结束");
  const dmg = auto.life.damageMods ? undefined : {noMod:true};
  const rows: Row[] = [];
  const add = (label:string,source:string,run:Row["run"],flags:Partial<Pick<PhaseItem,"scope"|"manual"|"optional"|"response">>={}) => {
    rows.push({id:JSON.stringify([rows.length,label,source,flags]),label,source,run,...flags});
  };
  const addReview = (note:ResponseNote) => {
    const {label,source}=note.review!;
    add(label,source,({log})=>{
      log(note.text,"warn",cur,{...note,review:undefined});
    },{manual:true,optional:true,response:"review"});
  };
  const occurrences = new Map<string,number>();
  const addSave = (label:string,baseKey:string,enabled:boolean,
    run:(step:Step,roll:(mod:number)=>Check)=>void) => {
    const ordinal = (occurrences.get(baseKey) ?? 0)+1;
    occurrences.set(baseKey,ordinal);
    const saveKey = ordinal===1 ? baseKey : JSON.stringify([baseKey,ordinal]);
    const id = JSON.stringify([rows.length,label,saveKey]);
    rows.push({id,label,source:responseName(actor),scope:cur,manual:!enabled,
      run:step=>run(step,mod=>step.roll(saveKey,mod))});
  };
  let mayTakeDamage = false;
  const removal=actor.removal;
  if (removal && !removal.ended) {
    const rule=removal.rule;
    const source=responseName(combatants.find(c=>c.cid===removal.sourceId)??actor);
    const tick=rule.damage;
    if (tick?.at===at) {
      mayTakeDamage=true;
      const label="离场期间 · "+tick.value+" 点"+(tick.type?DAMAGE_TYPE_LABEL[tick.type]:"")+"伤害";
      add(label,source,({get,change,log,died})=>{
        if (!get().removal || get().removal?.ended || isDead(get())) return;
        if (!auto.turn.ongoing) return log("请手动处理"+label,"warn");
        const hp=get().hp;
        change(cur,c=>applyEffectToCombatant(c,{cid:cur,conditions:[],damage:tick.value,damageType:tick.type},dmg));
        log(responseName(actor)+" "+label+"，HP "+hp+" → "+get().hp,"warn");
        if (isDead(get())) died(get());
      },{scope:cur,manual:!auto.turn.ongoing});
    }
    if (rule.saveOn===at) {
      addSave("豁免 · 除出游戏",JSON.stringify([cur,"removal",removal.powerKey]),auto.turn.saveEnd,
        ({get,change,log,saveResult},rollCheck)=>{
          if (!get().removal || get().removal?.ended) return;
          if (!auto.turn.saveEnd) return log("请手动处理离场豁免","warn");
          const check=rollCheck(saveModOf(get()));
          if (check.total>=10) change(cur,c=>endRemoval(c,get(anchorId(removal)),{save:check.total}));
          saveResult(check,check.total>=10,"除出游戏");
        });
    }
    if (!start && rule.turns) add("离场剩余 "+rule.turns+" 回合",source,({get,change,log})=>{
      change(cur,c=>endRemoval(c,get(anchorId(removal)),"turnEnd"));
      log(responseName(actor)+" 离场计时推进");
    },{scope:cur});
  }
  if (auto.turn.stateExpire) {
    for (const target of expiredConditionTargets(combatants,cur,at)) {
      if (target.removal) continue;
      const original = combatants.find(c=>c.cid===target.cid)!;
      const keys = Object.keys(original.condUntil ?? {}).filter(k => {
        const state = k as ConditionKey;
        return JSON.stringify(original.condUntil?.[state]) !== JSON.stringify(target.condUntil?.[state]);
      }) as ConditionKey[];
      for (const k of keys) {
        const meta = target.condUntil?.[k];
        add((meta ? "更新时限 · " : "到期移除 · ") + (CONDITION_LABEL[k] ?? k),responseName(original),({change,log,node})=>{
          change(target.cid,x=>{
            const until = {...x.condUntil};
            if (JSON.stringify(until[k]) !== JSON.stringify(original.condUntil?.[k])) return x;
            if (meta) until[k]=meta;
            else {
              delete until[k];
              if (!x.effects?.some(e=>effectStatus(e)===k)) x.conditions = x.conditions.filter(v=>v!==k);
            }
            return syncGrabDamage({...x,condUntil:until});
          });
          log(responseName(original)+" · "+node.label,"normal",target.cid);
        },{scope:target.cid});
      }
    }
  }
  // DM 可调换边界任务顺序。先刷新的状态不能再被旧的到期任务删掉。
  for(const target of combatants){
    if (target.removal) continue;
    const due=target.effects?.filter(e=>e.manualTimer?.owner===cur && e.manualTimer.at===at);
    if(!due?.length) continue;
    const labels=due.filter(e=>!e.manualTimer?.skip).map(e=>responseEffectText(e,combatants));
    add(labels.length?"到期移除 · "+labels.join("、"):"更新效果时限",responseName(target),({change,log,node,refreshed})=>{
      change(target.cid,c=>tickNotes(c,cur,at,refreshed));
      log(responseName(target)+" · "+node.label,"normal",target.cid);
    },{scope:target.cid});
  }
  const saves = () => {
    if (removal) return;
    // 手动模式已有 ManualTurn.effectSave，不能在这里再掷一次。
    if (!start && !settings.manualMode) for (const effect of actor.effects??[]) {
      if (!effect.form?.ends.includes("save")) continue;
      const key=effect.form.powerKey;
      addSave("豁免 · "+effect.label,JSON.stringify([cur,"form",key]),auto.turn.saveEnd,({get,change,log,saveResult},rollCheck)=>{
        const x=get();
        if (!x.effects?.some(e=>e.form?.powerKey===key)) return;
        if (!auto.turn.saveEnd) return log("请手动豁免 "+effect.label,"warn");
        const check=rollCheck(saveModOf(x));
        const ok=check.total>=10;
        if (ok) change(cur,c=>({...c,effects:c.effects?.filter(e=>e.form?.powerKey!==key)}));
        saveResult(check,ok,effect.label);
      });
    }
    for (const {keys,group} of conditionSaves(actor,at)) {
      if(settings.manualMode && done(actor,round,"save:"+(group??keys[0])))continue;
      const label = keys.map(k=>CONDITION_LABEL[k]).join("、");
      addSave("豁免 · "+label,cur+":"+at+":"+(group??label),auto.turn.saveEnd,({get,log,change,saveResult},rollCheck)=>{
        const x = get();
        const save=conditionSaves(x,at).find(s=>s.group===group && (group!==undefined || s.keys[0]===keys[0]));
        if (!save) return;
        if (!auto.turn.saveEnd) return log("请手动豁免 "+label,"warn");
        const check = rollCheck(saveModOf(x));
        const ok=check.total>=10;
        if (ok) change(cur,c=>finishConditionSave(c,save));
        saveResult(check,ok,label);
      });
    }
    for (const od of actor.ongoingDamage ?? []) {
      if ((od.saveOn ?? "end") !== at) continue;
      if(settings.manualMode && done(actor,round,saveId(od)))continue;
      const label = "持续"+(od.type ? DAMAGE_TYPE_LABEL[od.type as DamageType] ?? od.type : "")+"伤害 "+od.value+
        (od.linkedCondition?"与"+CONDITION_LABEL[od.linkedCondition]:"");
      addSave("豁免 · "+label,cur+":"+at+":"+label,auto.turn.saveEnd,({get,log,change,saveResult,grant},rollCheck)=>{
        const x = get();
        const idx = x.ongoingDamage?.findIndex(v=>v.type===od.type && v.value===od.value && (v.saveOn??"end")===at) ?? -1;
        if (idx<0) return;
        if (!auto.turn.saveEnd) return log("请手动豁免 "+label,"warn");
        const mod = saveModOf(x);
        const check = rollCheck(mod);
        const roll = rollSavesAtTurnEnd({...x,ongoingDamage:[od]},()=>check.value,mod,at).rolls[0];
        const result=ongoingSave(x,idx,roll.ok);
        if (result.next!==x) change(cur,()=>result.next);
        saveResult(check,roll.ok,label);
        if (result.review) log(result.review,"warn");
        if (result.grant) grant({actor:cur,source:od.sourceId??cur,rule:result.grant});
        const linked=result.next.ongoingDamage?.[idx]?.linkedCondition;
        if (!roll.ok && linked && !od.linkedCondition) log("附加"+CONDITION_LABEL[linked]+"，与持续伤害共同豁免终止。");
      });
    }
  };
  const fixedRegen = start && !settings.manualMode && auto.turn.regen && actor.regeneration
    ? actor.attacks?.find(p=>p.passiveRegen===actor.regeneration && p.turnResponse?.event==="turnStart") : undefined;
  if (start && !removal) {
    saves();
    if (actor.regeneration && !fixedRegen) add("再生 "+fmtMod(actor.regeneration),responseName(actor),({log,get,change})=>{
      if (!auto.turn.regen) return log("请手动处理再生","warn");
      const before = get().hp;
      change(cur,x=>applyRegenAtTurnStart(x).next);
      log(responseName(actor)+" 再生 HP "+before+" → "+get().hp);
    },{scope:cur,manual:!auto.turn.regen});
    for (const od of actor.ongoingDamage ?? []) {
      const label = "持续"+(od.type ? DAMAGE_TYPE_LABEL[od.type as DamageType] ?? od.type : "")+"伤害 "+od.value;
      add(label,responseName(actor),({get,log,node,change,died,field})=>{
        if (!auto.turn.ongoing) return log("请手动处理"+label,"warn");
        if (!get().ongoingDamage?.some(v=>v.type===od.type && v.value===od.value)) {
          node.status="skipped"; return log(label+" 已解除，跳过");
        }
        const before = get().hp;
        const bonus=auto.trigger.aura && !settings.manualMode ? ongoingAuraBonus(get(),od,
          {combatants:[...field.values()],cols:mapCols,rows:mapRows,blocked:obstacles},dmg) : undefined;
        const tick=bonus?.value ? {...od,value:od.value+bonus.value} : od;
        change(cur,x=>({...applyOngoingAtTurnStart({...x,ongoingDamage:[tick]},dmg).next,ongoingDamage:x.ongoingDamage}));
        log([responseName(actor)+" "+label,...bonus?.notes??[],"HP "+before+" → "+get().hp].join("，"),"warn");
        if (isDead(get())) died(get());
      },{scope:cur,manual:!auto.turn.ongoing});
    }
  }
  if(settings.manualMode){
    const prefix=start?"回合开始":"回合结束";
    for(const msg of areaReminders(liveAreas(zones,combatants,mapCols,mapRows,obstacles),actor)){
      if(msg.startsWith(prefix))add("区域提醒",responseName(actor),({log})=>log(responseName(actor)+" · "+msg,"warn"),{scope:cur,manual:true});
    }
  }
  const area = (label:string,targets:Combatant[],eff:Parameters<typeof effectApplyParts>[0] | null | undefined) => {
    for (const target of targets) {
      const id = target.cid;
      const spec = eff ? {...eff,cid:id} : undefined;
      if (id===cur && (spec?.damage ?? 0)>0) mayTakeDamage = true;
      const detail = spec ? effectApplyParts(spec).join("、") : "需裁定";
      add(label+" · "+detail,responseName(target),({change,log})=>{
        if (spec) change(id,x=>applyEffectToCombatant(x,spec,dmg));
        log(label+" 影响 "+responseName(target)+"："+detail,"warn",id);
      },{manual:!spec});
    }
  };
  for (const aura of ownerAuras) {
    const {target,power,eff,passive,raw} = aura;
    if (!eff && !settings.manualMode) {
      addReview(reviewResponse(actor,target,power,aura.reason??"回合开始"));
      continue;
    }
    const label = actor.rosterHidden ? "【隐藏特性】" : actor.name+" 的灵气【"+power.name+"】";
    const evidence = actor.rosterHidden ? "请 DM 核对隐藏条目" : "原文「"+power.range+" "+raw+"」";
    const detail = eff ? actor.rosterHidden ? "灵气效果" : effectApplyParts(eff).join("、") :
      (!actor.rosterHidden && aura.reason) || "需 DM 裁决";
    add(label+" · "+detail,responseName(target)+" · "+evidence,({get,log,node,change,refreshed})=>{
      if (get().hp<=0 || get(target.cid).hp<=0) {
        node.status="skipped";
        log(label+" 触发条件已不满足，跳过。","normal",target.cid);
        return;
      }
      if (eff && !passive) {
        refreshed.push(eff);
        change(target.cid,x=>applyAuraHit(x,aura,dmg));
      }
      const result = eff?.damage ? "减免前伤害 "+eff.damage+"，结算后 HP "+get(target.cid).hp : detail;
      log(label+" 影响 "+responseName(target)+"："+result+"。"+evidence,"warn",target.cid);
    },{manual:!eff});
  }
  for (const {holder,power,reason} of unknown) {
    if (!settings.manualMode) {
      addReview(reviewResponse(holder,actor,power,reason??(start?"目标回合开始":"目标回合结束")));
      continue;
    }
    const label = holder.rosterHidden ? "【隐藏特性】" : holder.name+" 的灵气【"+power.name+"】";
    const evidence = holder.rosterHidden ? "请 DM 核对隐藏条目" :
      (reason??responseName(actor)+" 的等级或生物类型不明")+"，需 DM 裁决。原文「"+power.effectText+"」";
    add(label+" · 需 DM 裁决",evidence,({log})=>log(label+" · "+evidence,"warn"),{manual:true});
  }
  for (const {hit,label,source,manual,optional} of enabled) {
    if (optional && !settings.manualMode) {
      addReview(reviewResponse(hit.owner,hit.target,hit.power,start?"目标回合开始":"目标回合结束"));
      continue;
    }
    if (hit.kind==="auraDamage" && hit.target.cid===cur) mayTakeDamage = true;
    const hidden=hit.owner.rosterHidden || hit.target.rosterHidden;
    add(hidden?"【隐藏特性】":label,hidden?"请 DM 核对隐藏条目":source,({get,node,log,change,refreshed,died})=>{
      const owner = get(hit.owner.cid), target = get(hit.target.cid);
      const result = resolvePhaseHit({...hit,owner,target},boundary,turnOrder,turnIndex,dmg);
      if (result.skipped) node.status="skipped";
      else if (hit.auraEffect) refreshed.push(hit.auraEffect);
      if (result.next!==target) change(target.cid,()=>result.next);
      if (hidden) log("【隐藏特性】"+(result.skipped?"已跳过":"已结算"),"normal",target.cid);
      else for (const entry of result.logs) log(entry.text,entry.tone,target.cid);
      if (result.died) died(result.next);
    },{manual,optional});
  }
  if (auto.trigger.zone) {
    for (const z of zones) {
      if (z.trigger !== at) continue;
      area("区域【"+z.source.name+"】",affectedIn(combatants,zoneCellsOf(z)).filter(x=>x.hp>0),
        z.effect.kind==="auto"?{...z.effect.target,cid:cur}:null);
    }
  }
  const edges:ResponseEvent[] = [
    {type:start?"turnStart":"turnEnd",cid:cur,round},
    {type:start?"targetStart":"targetEnd",cid:cur,round},
  ];
  if (!settings.manualMode) {
    const field = new Map(combatants.map(c=>[c.cid,c]));
    for (const event of edges) for (const holder of combatants) for (const hit of responseSteps(event,holder,field)) {
      if ("text" in hit) {
        if (auto.turn.stateExpire) addReview(hit);
        continue;
      }
      const {power,target,holderId,rule} = hit;
      const healingStart=rule.event==="turnStart" && rule.effects.every(e=>e.op==="heal");
      if (power.passiveRegen ? power!==fixedRegen : healingStart ? !auto.turn.regen : !auto.turn.stateExpire) continue;
      if (power.kind==="aura" && (!auto.trigger.aura || !actor.pos || holderId===cur ||
          !spaceIntersects(actor.pos,actor.size,auraCellsOf(holder,power,mapCols,mapRows,obstacles)))) continue;
      const {hidden,label,evidence} = responseLabel(hit,field);
      const action = {removeCondition:"终止状态",condition:"施加状态",modifier:"数值修正",heal:"治疗",attack:"额外攻击"};
      add(hidden ? label : label+" · "+rule.effects.map(e=>action[e.op]).join(" → "),evidence,({field,node,change,log,refreshed})=>{
        const result = resolveTurnResponse(hit,field);
        if (!result) {
          node.status="skipped";
          return log(label+" · 已无适用状态或触发条件不再满足，跳过。");
        }
        refreshed.push(...result.refreshed);
        for (const c of result.writes) change(c.cid,()=>c);
        log(result.text,"normal",target,result.note);
      },{response:"auto",scope:holderId===target ? target : undefined});
    }
  }
  if (!start) {
    saves();
    if (settings.manualMode && !done(actor,round,"death") && actor.kind==="pc" && !isDead(actor) && actor.hp<=0)
      add("死亡豁免",responseName(actor),({log})=>log("请在桌面处理死亡豁免","warn"),{manual:true});
    if (auto.turn.deathSave && actor.kind==="pc" && !isDead(actor) && actor.hp<=0) {
      addSave("死亡豁免（濒死时）",cur+":死亡豁免",true,({get,node,log,deathSave},rollCheck)=>{
        if (get().hp>0 || isDead(get())) {
          node.status="skipped"; log(responseName(actor)+" 不处于濒死状态，无需死亡豁免。");
        } else deathSave(rollCheck(0));
      });
    }
  }
  const ordered = arrange(rows,choice);
  const items = rows.map(({run,...item})=>item);
  if (!ordered || (!choice && needsChoice(rows,auto.turn.manualOrder))) {
    return {kind:"prompt",actor,items} as const;
  }
  return {kind:"ready",actor,ordered,title,at,input,choice,mayTakeDamage,edges} as const;
}

type Ready = Extract<ReturnType<typeof planBoundary>,{kind:"ready"}>;

/** 依次在本地快照上应用，返回有序写回、日志和死亡通知。骰源由调用方提供，预览不会消耗。 */
export function applyBoundary(plan:Ready, seq:number, draw:typeof saveRoll) {
  const {actor,ordered,choice,at,mayTakeDamage,input} = plan;
  const {combatants,round,settings} = input;
  const cur = actor.cid;
  const start = at==="start";
  const events:BoundaryEvent[] = [];
  const trace:TraceNode[] = [];
  const local = new Map(combatants.map(c=>[c.cid,c]));
  const get = (id=cur)=>local.get(id)!;
  const change:Step["change"] = (id,fn)=>{
    const next = fn(structuredClone(get(id)));
    local.set(id,next);
    events.push({kind:"write",next});
  };
  const refreshed:EffectApplyTarget[] = [];
  let node:TraceNode;
  const log:Step["log"] = (text,tone="normal",cid=cur,note)=>{
    const dice=node.rolls?.flatMap(r=>r.event?[r.event]:[]);
    const roll=dice?.[0];
    if (roll?.branch) text=(roll.choice==="correct"?"纠正":"新尝试")+" · 来源 "+roll.branch+" · "+text;
    events.push({kind:"log",text,tone,cid,...(note?{note}:{}),...(dice?.length?{dice}:{})});
    node.detail = [node.detail,text].filter(Boolean).join("\n");
  };
  const roll:Step["roll"] = (key,mod)=>{
    events.push({kind:"snapshot",cid:cur});
    return draw(key,mod);
  };
  const saveResult:Step["saveResult"] = (check,ok,label)=>{
    node.rolls = [check];
    log(`${responseName(actor)} 豁免 · ${label}：d20 ${check.value} ${fmtMod(check.modifier)} = ${check.total}，${ok?"成功":"失败"}`,ok?"normal":"warn");
  };
  let deathCheck=false;
  const deathSave:Step["deathSave"] = check=>{
    deathCheck=true;
    const target = get();
    const {next,text,tone,dead} = resolveDeathSave(target,check);
    node.rolls = [check];
    if (target!==next) change(cur,()=>next);
    log(text,tone);
    if (dead) events.push({kind:"hpZero",cid:cur,hp:next.hp});
  };
  if (start && settings.manualMode) {
    const opening=tasks({...actor,manualTurn:undefined},round).filter(t=>t.at==="start").map(t=>t.id);
    change(cur,c=>({...c,manualTurn:{round,done:[],opening}}));
  }
  for (const row of ordered) {
    node = {id:"phase-"+seq+"-"+trace.length,op:"phase",layer:"core",label:row.label,
      detail:row.source,changes:[],children:[],status:row.manual?"manual":"ok"};
    trace.push(node);
    const before = new Map(local);
    if (choice?.declined.includes(row.id)) {
      node.status="skipped";
      if (!row.response) log("放弃发动 "+row.label);
      continue;
    }
    deathCheck=false;
    const deaths:Combatant[]=[];
    row.run({node,field:local,get,change,log,roll,saveResult,deathSave,refreshed,died:target=>deaths.push(target),
      grant:order=>events.push({kind:"grant",order})});
    if (!settings.manualMode && !deathCheck) for (const [id,old] of before) {
      const after=get(id);
      if (after.hp>=old.hp) continue;
      for (const event of damageResponseEvents(old,after,round,old.hp-after.hp)) {
        events.push({kind:"battle",event});
        const prior=get(id);
        const board=settings.auto.trigger.aura ? {cols:input.mapCols,rows:input.mapRows,blocked:input.obstacles} : undefined;
        for (const note of applyResponses(event,local,undefined,false,board)) {
          if (note.review) events.push({kind:"log",text:note.text,tone:"warn",cid:id,note});
          else log(note.text,"normal",id,note);
        }
        if (get(id)!==prior) events.push({kind:"write",next:get(id)});
      }
    }
    for (const c of deaths) if (isDead(get(c.cid))) events.push({kind:"death",target:get(c.cid)});
    for (const [id,c] of local) {
      if (!c.removal || before.get(id)?.removal?.ended) continue;
      const checked=checkRemoval(c,local.get(anchorId(c.removal)));
      if (!checked.removal?.ended) continue;
      const next=returnToPlay(checked,{combatants:[...local.values()],cols:input.mapCols,rows:input.mapRows,obstacles:input.obstacles});
      if (next!==c) change(id,()=>next);
      log(responseName(c)+(next.removal?" 离场效果结束，待选返场格":" 已返场"),"normal",id);
    }
    for (const [id,c] of local) {
      const old = before.get(id)!;
      if (old.hp!==c.hp) node.changes.push({kind:"hp",cid:id,text:responseName(c)+" HP "+old.hp+" → "+c.hp,before:old.hp,after:c.hp});
    }
  }
  // 本次新进入濒死的角色只能在致伤事件之后检定。
  if (!start && mayTakeDamage && settings.auto.turn.deathSave && actor.kind==="pc" &&
      actor.hp>0 && get().hp<=0 && !isDead(get())) {
    node={id:"phase-"+seq+"-"+trace.length,op:"phase",layer:"core",label:"新进入濒死 · 死亡豁免",
      changes:[],children:[],status:"ok"};
    trace.push(node);
    deathSave(draw(cur+":死亡豁免"));
  }
  return {events,trace,combatants:Array.from(local.values())};
}
