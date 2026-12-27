import { defModOf, effectiveMoveLimit, fmtMod, RUN_SPEED_BONUS } from "../engine";
import { DEFENSE_LABEL, type ActiveEffect, type Combatant, type DefenseKey } from "../types";
import { attackModOf, damageModOf } from "./conditionRules";
import { checkModifier, type CheckFacts } from "./statSelectors";

type Part = { source: string; value: number; duration: string };
export type Stat = { base: number; effective: number; delta: number; parts: Part[]; pending?: string[] };
export type EffectiveStats = ReturnType<typeof effectiveStatsOf>;
const defenses = ["ac", "fort", "ref", "will"] as const;

export function isRangeEffect(e: ActiveEffect) {
  return !!e.aura && (e.duration === "灵气内" || e.duration === "条件满足时");
}

function expiry(e: ActiveEffect) {
  const t = e.manualTimer;
  if (e.duration === "灵气内") return "在灵气内";
  if (e.duration) return e.duration;
  if (e.untilNextTurn) return "直到下回合开始";
  if (!t || t.at === "keep") return "手动移除";
  return (t.owner === t.source ? "持有者" : "目标") + (t.skip ? "下" : "") +
    "回合" + (t.at === "end" ? "结束" : "开始");
}

function modifiers(e: ActiveEffect) {
  const entries: [DefenseKey | "attack" | "damage" | "speed", number][] = [];
  for (const k of defenses) {
    const n = e.defMods?.[k];
    if (n) entries.push([k, n]);
  }
  if (e.atkMods) entries.push(["attack", e.atkMods]);
  if (e.dmgMods) entries.push(["damage", e.dmgMods]);
  if (e.speedMod) entries.push(["speed", e.speedMod]);
  if (e.runSpeed) entries.push(["speed", RUN_SPEED_BONUS]);
  return entries;
}

const labels = { ...DEFENSE_LABEL, speed: "速度", attack: "攻击骰", damage: "伤害骰" };

/** 一条挂载效果只占一行。保留 DM 备注，以及未结构化的普通效果。 */
export function effectText(e: ActiveEffect): string {
  if (e.statCheck) return e.label;
  const entries = modifiers(e);
  if (!entries.length) {
    return [e.label, e.duration && !e.label.includes(e.duration) && e.duration,
      e.source && !e.label.includes(e.source) && e.source].filter(Boolean).join(" · ");
  }
  const source = e.source || e.label;
  const values = entries.map(([key, value]) =>
    labels[key] + (key === "speed" && e.speedMod ? " " : "") + fmtMod(value)).join("、");
  const note = e.kind === "note" && e.label !== source ? e.label : "";
  const duration = expiry(e);
  const showsValues = source.includes(values) || source.replace(/\s/g, "") === values.replace(/\s/g, "");
  return [source, note, !showsValues && values, !source.includes(duration) && duration].filter(Boolean).join(" · ");
}

/** 攻加基数属于具体威能，伤害基数留在骰式中。parts 保留各项原值，取高和限速只看引擎。 */
export function effectiveStatsOf(c: Combatant, attackBase = 0, facts?:CheckFacts) {
  if (facts && c.effects?.some(e=>e.statCheck)) {
    c={...c,effects:c.effects.flatMap(e=>e.statCheck ? checkModifier(e,facts) ?? [] : e)};
  }
  const stat = (base: number, delta: number): Stat => ({ base, delta, effective: base + delta, parts: [] });
  const defense = (k: DefenseKey) => stat(c[k], defModOf(c, k));
  const stats = {
    ac: defense("ac"), fort: defense("fort"), ref: defense("ref"), will: defense("will"),
    speed: stat(c.speed, effectiveMoveLimit(c) - c.speed),
    attack: stat(attackBase, attackModOf(c)),
    damage: stat(0, damageModOf(c)),
  };
  for (const effect of c.effects ?? []) {
    for (const key of effect.statCheck?.stats ?? []) (stats[key].pending??=[]).push(effect.label);
    for (const [key, value] of modifiers(effect)) {
      stats[key].parts.push({ source: effect.source || effect.label, value, duration: expiry(effect) });
    }
  }
  return stats;
}
