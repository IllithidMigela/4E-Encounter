import { isBloodied } from "../core/rules/hp";
import { isDead, type DamageOpts } from "../engine";
import { CONDITION_LABEL, DAMAGE_TYPE_LABEL, type DamageType, type LogEntry, type Combatant, type PhaseTriggerHit } from "../types";
import type { AutoSettings } from "../uiPrefs";
import { deathLogText, effectApplyParts } from "../battle/resolve";
import { applyPhaseHit, collectPhaseTriggers, currentAuraHit } from "../battle/auraRunner";

/** 首次规划和确认顺序都从同一份当前战场查找行动者、来源和目标。 */
export function planPhaseTriggers(at: "start" | "end", actorCid: string, combatants: Combatant[],
  cols: number, rows: number, obstacles: Set<string>, trigger: AutoSettings["trigger"]) {
  const actor = combatants.find(c => c.cid === actorCid);
  if (!actor) return;
  const boundary = at === "start" ? "turnStart" : "turnEnd";
  const {ownerAuras,unknown,hits} = collectPhaseTriggers(boundary,actor,{combatants,cols,rows,blocked:obstacles},trigger.aura);
  const enabled = hits.filter(hit => hit.kind === "immediate" ? trigger.provoke : trigger.aura).map(hit => {
    const optional = hit.kind === "immediate";
    const kind = {auraDamage:"伤害 "+hit.dmg,auraHeal:"治疗 "+hit.heal,auraOngoing:"持续伤害 "+hit.value,
      auraCondition:hit.condition ? CONDITION_LABEL[hit.condition] : (hit.spec?.grantCA || hit.auraEffect?.effects?.some(e=>e.grantCA)) ? "提供战斗优势" : "状态",
      immediate:"可选反应"}[hit.kind];
    return {hit, label:hit.power.name+" · "+kind, source:hit.owner.name+" → "+hit.target.name,
      manual:optional, optional};
  });
  return {actor, boundary, ownerAuras, unknown, hits, enabled} as const;
}

/** 复核排序后实际的双方，再由同一次结算生成写回值与日志。 */
export function resolvePhaseHit(hit:PhaseTriggerHit, phase:"turnStart"|"turnEnd",
  turnOrder:string[],turnIndex:number,opts?:DamageOpts) {
  const t = hit.target;
  const tname = t.name;
  const logs: {text:string;tone:LogEntry["tone"]}[] = [];
  const record = (text:string,tone:LogEntry["tone"])=>logs.push({text,tone});
  const current=currentAuraHit(hit);
  if (!current || hit.owner.hp<=0 || (hit.targetBloodied && (t.hp<=0 || !isBloodied(t)))) {
    record(hit.power.name+(!current && t.hp>0 ? " 重伤条件已改变，跳过。" : " 触发条件已不满足，跳过。"),"normal");
    return {next:t,logs,skipped:true,died:false};
  }
  hit=current;
  const reason=hit.auraRule && hit.note ? "（"+hit.note+"）" : hit.targetBloodied ? "（目标重伤）" :
    hit.bloodied && !hit.auraRule ? "（持有者重伤）" : "";
  const {next:after,applied} = applyPhaseHit(hit,phase,turnOrder,turnIndex,opts);
  let died = false;
  switch (hit.kind) {
    case "auraDamage": {
      const dmgLabel = (hit.type ? DAMAGE_TYPE_LABEL[hit.type as DamageType] ?? hit.type : "") || "";
      record(
        `${tname} 在 ${hit.owner.name} 的灵气【${hit.power.name}】内${phase === "turnStart" ? "开始" : "结束"}回合，受到 ${applied}${dmgLabel}伤害${reason}，HP ${after.hp}/${after.maxHp}。原文「${hit.power.effectText}」`,
        "warn",
      );
      if (isDead(after)) {
        record(deathLogText(tname, after), "crit");
        died = true;
      }
      for (const clause of hit.auraRule?.manualClauses??[]) record(hit.power.name+" 需 DM 裁决："+clause+"。","warn");
      break;
    }
    case "auraHeal": {
      record(
        `${tname} 在 ${hit.owner.name} 的灵气【${hit.power.name}】内${phase === "turnStart" ? "开始" : "结束"}回合，恢复 ${hit.heal} 点生命${reason}，HP ${after.hp}/${after.maxHp}。`,
        "normal",
      );
      break;
    }
    case "auraOngoing": {
      const typeLabel = hit.type ? (DAMAGE_TYPE_LABEL[hit.type as DamageType] ?? hit.type) : "";
      record(
        `${tname} 在 ${hit.owner.name} 的灵气【${hit.power.name}】内${phase === "turnStart" ? "开始" : "结束"}回合，挂载 ${hit.value} 点${typeLabel}持续伤害（豁免终止）${reason}。`,
        "warn",
      );
      break;
    }
    case "auraCondition": {
      const effect = hit.auraEffect;
      if (effect) {
        record(tname+" · "+effectApplyParts(effect).join("、")+"。原文「"+hit.power.effectText+"」","warn");
        break;
      }
      const condLabel = CONDITION_LABEL[hit.condition!] ?? hit.condition;
      const suffix = `直到${hit.expiryOwner ? `${hit.owner.name}的` : "其"}下回合${hit.expires === "start" ? "开始" : "结束"}${hit.note ? `（且不能${hit.note}）` : ""}`;
      if (hit.spec?.ownerTrigger) {
        record(`${hit.owner.name} 的灵气【${hit.power.name}】标记 ${tname}：${condLabel}${suffix}。`, "warn");
      } else {
        record(`${tname} 在 ${hit.owner.name} 的灵气【${hit.power.name}】内${phase === "turnStart" ? "开始" : "结束"}回合，${condLabel}${suffix}。`, "warn");
      }
      break;
    }
    case "immediate": {
      // 回合边界类反应威能：触发条件满足，提示 DM 裁决（受 trigger.provoke 控制；命中类由借机结算条自动承接）
      record(
        `${tname} 的回合${phase === "turnStart" ? "开始" : "结束"}，${hit.owner.name} 的反应威能【${hit.power.name}】触发条件满足（DM 裁决）。`,
        "warn",
      );
      break;
    }
  }
  return {next:after,logs,skipped:false,died};
}
