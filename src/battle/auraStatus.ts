import { CONDITION_LABEL, type ActiveEffect, type AttackOption, type Combatant, type EffectApplyTarget } from "../types";
import type { AuraStatus } from "./auraSpec";

/** 同一条状态刷新，其他分句和来源各自计时。 */
export function sameAuraEffect(a:ActiveEffect,b:ActiveEffect) {
  return !!a.aura && a.aura.ownerCid===b.aura?.ownerCid && a.aura.powerKey===b.aura.powerKey &&
    a.aura.status===b.aura.status && (!a.aura.status || a.duration===b.duration);
}

/** 下一回合按实际行动者计时。在自己的回合中获得的结束时限跳过本次结束。 */
export function auraStatusTarget(holder:Combatant, power:AttackOption, target:Combatant,
  {status,duration}:AuraStatus, current?:string): EffectApplyTarget {
  const source = holder.name+"【"+power.name+"】";
  if (duration==="save" && status!=="grantCA")
    return {cid:target.cid,conditions:[status],condUntil:{
      [status]:{at:"end",saveOn:"end",appliedBy:holder.cid,dur:"豁免终止"},
    }};
  const byOwner = duration.startsWith("owner");
  const owner = byOwner ? holder.cid : target.cid;
  const at = duration.endsWith("Start") ? "start" : "end";
  const inside = duration === "inside";
  const text = inside ? "灵气内" : "直到"+(byOwner ? "持有者" : "目标")+"下回合"+(at === "start" ? "开始" : "结束");
  const label = status === "grantCA" ? "提供战斗优势" : CONDITION_LABEL[status];
  return {cid:target.cid, conditions:[], effects:[{
    kind:status === "grantCA" ? "buff" : status === "marked" ? "mark" : "condition",
    label:source+label+"（"+text+"）", source, duration:text, raw:power.effectText,
    aura:{ownerCid:holder.cid,powerKey:power.key,status},
    ...(status === "grantCA" ? {grantCA:true} : {}),
    ...(!inside ? {manualTimer:{source:holder.cid,owner,at,skip:at==="end" && current===owner}} : {}),
  }]};
}

export function effectStatus(e:ActiveEffect) {
  return e.response?.status ?? e.aura?.status;
}

/** 灵气和回合特性分别计时。多来源共用一个可见状态，普通状态仍由原有期限或 DM 解除。 */
export function withAuraEffects(c:Combatant, effects:ActiveEffect[]):Combatant {
  const next = {...c,effects};
  const previous = c.effects ?? [];
  const keys = new Set([...previous,...effects].map(effectStatus));
  for (const k of keys) {
    if (!k || k === "grantCA") continue;
    const old = previous.find(e=>effectStatus(e)===k);
    const active = effects.find(e=>effectStatus(e)===k);
    const meta = c.condUntil?.[k];
    if (active) {
      if (!next.conditions.includes(k)) next.conditions = [...next.conditions,k];
      else if (!old && !meta && k!=="marked") {
        // 原先手勾且没有时限的同名状态，不能随最后一份灵气消失。
        next.condUntil = {...next.condUntil,[k]:{at:"end",manualRemoval:true}};
      }
      if (k==="marked" && active.aura && active!==old) {
        // 标记者与到期锚点可能不同。这里只记标记者，到期只走 manualTimer。
        next.condUntil = {...next.condUntil,marked:{at:"end",manualRemoval:true,
          markerId:active.aura!.ownerCid,dur:active.duration}};
      }
    } else if (old) {
      if (k==="marked" && old.aura && meta?.manualRemoval && meta.markerId===old.aura.ownerCid) {
        next.condUntil = {...next.condUntil};
        delete next.condUntil.marked;
      } else if (meta) continue;
      next.conditions = next.conditions.filter(v=>v!==k);
    }
  }
  return next;
}
