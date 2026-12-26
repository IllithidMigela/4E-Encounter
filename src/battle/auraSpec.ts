import { DAMAGE_TYPE_ZH, type AttackOption, type ConditionKey, type DamageType, type DefenseKey, type EffectSpec } from "../types.ts";

type AuraEvent = "ownerStart" | "enter" | "targetStart" | "targetEnd";
export type AuraStatus = {
  kind: "condition";
  status: ConditionKey | "grantCA";
  duration: "inside" | "ownerStart" | "ownerEnd" | "targetStart" | "targetEnd";
};
type AuraEffect =
  | AuraStatus
  | { kind: "damage"; amount: number; type?: DamageType }
  | { kind: "modifier"; checks: ("attack" | DefenseKey)[]; value: number; power: boolean;
      duration: "inside" | "ownerEnd" | "targetEnd" };

/** 从原文即时编译，旧存档也走同一入口。范围修正只在检定时投影，两个钩子都提示来源。 */
type AuraRule = {
  mode: "auto";
  events: AuraEvent[];
  condition: { inside: true; without?: ConditionKey };
  target: "enemy" | "ally" | "any";
  effect: AuraEffect;
  raw: string;
};
export type AuraSpec = AuraRule & { additional?: AuraRule[] };
type AuraReading = AuraSpec | { mode: "manual"; event: AuraEvent; raw: string } | { mode: "phase" };

const defenses: Record<string, DefenseKey> = { AC:"ac", 强韧:"fort", 反射:"ref", 意志:"will" };

const statuses = new Map<string, AuraStatus["status"]>([
  ["迟缓","slowed"], ["减速","slowed"], ["缓慢","slowed"], ["定身","immobilized"],
  ["虚弱","weakened"], ["目盲","blinded"], ["耳聋","deafened"], ["晕眩","dazed"],
  ["眩晕","dazed"], ["震慑","stunned"], ["束缚","restrained"], ["倒地","prone"],
  ["被标记","marked"], ["提供战斗优势","grantCA"],
]);

function isOwner(word: string, ownerName: string) {
  const name = ownerName.replace(/\s/g,"");
  // 导入名可能含括注和英文名，正文用括注前的完整简称。
  const subject = word.replace(/的$/,"");
  return ["持有者","灵气持有者","该灵气持有者"].includes(subject) ||
    [name, name.split(/[（(【\[]/)[0]].some(n => n && (subject === "该"+n || subject === n));
}

function readStatus(text:string, passive:boolean, who:string, ownerName:string): AuraStatus | undefined {
  const timed = /^(.+?)[，,]?(?:直到|至)(.+?)(?:的)?下一?回合(开始|结束|终止)$/.exec(text);
  if (passive === !!timed) return;
  const state = (timed?.[1] ?? text).replace(/^(?:将)?(?:陷入|处于)?/,"").replace(/状态$/,"");
  const mark = /^被(.+)标记$/.exec(state);
  const status = mark && isOwner(mark[1],ownerName) ? "marked" : statuses.get(state);
  if (!status) return;
  if (!timed) return {kind:"condition",status,duration:"inside"};
  const anchor = timed[2];
  const start = timed[3] === "开始";
  if (["其","它","目标","该目标","该"+who].includes(anchor))
    return {kind:"condition",status,duration:start ? "targetStart" : "targetEnd"};
  if (isOwner(anchor,ownerName))
    return {kind:"condition",status,duration:start ? "ownerStart" : "ownerEnd"};
}

function readEffect(text: string, passive: boolean): AuraEffect | undefined {
  const damage = /^(?:将)?受到([1-9]\d*)点?([\u4e00-\u9fff]{0,3})伤害$/.exec(text);
  if (damage && !passive) {
    const type = damage[2] === "寒冷" ? "cold" : damage[2] === "黯蚀" ? "necrotic" : DAMAGE_TYPE_ZH[damage[2]];
    if ((damage[2] && !type) || !Number.isSafeInteger(+damage[1])) return;
    return {kind:"damage", amount:+damage[1], type};
  }
  const mod = /^(?:的)?(攻击骰|攻击检定|攻击掷骰|所有防御|(?:AC|强韧|反射|意志)(?:和(?:AC|强韧|反射|意志))?)(?:上)?(?:受到|获得|承受)([+-]?)([1-9]\d*)点?(威能)?(加值|减值)(?:直到(持有者|目标)(?:的)?回合结束)?$/.exec(text);
  if (!mod || !Number.isSafeInteger(+mod[3]) || passive === !!mod[6]) return;
  const positive = mod[5] === "加值";
  if (mod[2] && mod[2] !== (positive ? "+" : "-")) return;
  const attack = mod[1].startsWith("攻击");
  // 现有攻击修正没有威能加值取高的语义。
  if (attack && mod[4] && positive) return;
  return {
    kind:"modifier", value:positive ? +mod[3] : -Number(mod[3]), power:!!mod[4],
    checks:attack ? ["attack"] : mod[1] === "所有防御" ? Object.values(defenses) : mod[1].split("和").map(k=>defenses[k]),
    duration:passive ? "inside" : mod[6] === "持有者" ? "ownerEnd" : "targetEnd",
  };
}

function faction(word: string): AuraRule["target"] {
  return word === "敌人" ? "enemy" : word === "盟友" ? "ally" : "any";
}

/** 目标自己的回合不能借用持有者开始钩子。双时点共用同一目标和效果。 */
function targetTiming(text: string) {
  const after = /^(?:任何|所有)?((?:进入或)?在(?:该|此)?灵气内|进入(?:该|此)灵气或在其内)(开始和结束|开始|结束)(?:其)?回合的(敌人|盟友|生物)(.+)$/.exec(text);
  const before = /^(?:任何|所有)?(敌人|盟友|生物)在(?:该|此)?灵气内(开始和结束|开始|结束)(?:其)?回合时[，,]?(?:该目标|它|其)?(.+)$/.exec(text);
  const inside = /^(?:任何|所有)?(?:在)?(?:该|此)?灵气内的(敌人|盟友|生物)在其(?:每个?)?回合(开始和结束|开始|结束)时[，,]?(.+)$/.exec(text);
  const parts = after ? [after[3], after[2], after[4]] : (before ?? inside)?.slice(1);
  if (!parts) return;
  const [who, when, body] = parts;
  const events: AuraEvent[] = [];
  if (after?.[1].startsWith("进入")) events.push("enter");
  if (when.includes("开始")) events.push("targetStart");
  if (when.includes("结束")) events.push("targetEnd");
  return {who,body,events};
}

function readClause(text: string, ownerName: string, raw: string): AuraRule[] | "manual" | undefined {
  const timing = targetTiming(text);
  const owner = /^(?:任何|所有)?在(.+?)回合开始时位于(?:该|此)?灵气内的(敌人|盟友|生物)(.+)$/.exec(text)
    ?? /^(?:在|当)?(.+?)回合开始时[，,](?:所有|任何)?(?:在)?(?:该|此)?灵气内的(敌人|盟友|生物)(.+)$/.exec(text);
  if (owner) {
    const subject = owner[1].replace(/的$/,"");
    if (subject !== "该生物" && !isOwner(subject,ownerName)) return "manual";
  }
  const enter = /^(?:任何|所有)?进入(?:该|此)?灵气内?的(敌人|盟友|生物)(.+)$/.exec(text)
    ?? /^(?:当|每当)?(敌人|盟友|生物)进入(?:该|此)?灵气内?时[，,]?(?:该目标|目标|它|其)?(.+)$/.exec(text);
  const inside = /^(?:所有|任何)?(?:在)?(?:该|此)?灵气内(?:的|没有耳聋的)(敌人|生物|盟友)(.+)$/.exec(text)
    ?? /^(敌人|生物|盟友)在(?:该|此)?灵气内时?(.+)$/.exec(text);
  const match = timing ? [timing.who,timing.body] : owner ? owner.slice(2) : (enter ?? inside)?.slice(1);
  if (!match) return;
  const passive = !timing && !!inside;
  const events: AuraEvent[] = timing?.events ?? (owner ? ["ownerStart"] : enter ? ["enter"] : ["ownerStart","enter"]);
  const rules: AuraRule[] = [];
  // 共用主语和时点的并列谓语仍须逐个完整匹配。不能借用后一项的时限。
  const parts = match[1].split(/[，,]?(?:并且|并|且|以及|同时)/);
  for (const part of parts) {
    const effect = readEffect(part,passive) ?? readStatus(part,passive,match[0],ownerName);
    if (!effect) return parts.length > 1 ? "manual" : undefined;
    if (timing && (effect.kind === "modifier" || (effect.kind === "condition" && events.includes("targetEnd")))) return "manual";
    rules.push({
      mode:"auto", raw, effect, events,
      condition:text.includes("没有耳聋的") ? {inside:true, without:"deafened"} : {inside:true},
      target:faction(match[0]),
    });
  }
  return rules;
}

/** 整项匹配。不得从一个可识别的数字或旧的描述性 buff 推测余下的限制。 */
export function readAura(power: AttackOption, ownerName: string): AuraReading {
  const raw = power.effectText?.trim() ?? "";
  const text = raw.replace(/\s/g,"").replace(/[。.]$/,"");
  const manual = {mode:"manual", event:/进入/.test(text + (power.trigger ?? "")) ? "enter" : "ownerStart", raw} as const;
  if (!/^灵气\s*[1-9]\d*$/.test(power.range) || (power.freq && power.freq !== power.range) ||
      power.usageReview || power.roundLimit || power.triggerAction || power.trigger || power.attack != null ||
      /每轮|首次|可以|可选择/.test(text)) return manual;

  const clauses = text.split(/[。；;]/);
  const rules: AuraRule[] = [];
  for (const clause of clauses) {
    const rule = readClause(clause, ownerName, raw);
    if (rule === "manual") return manual;
    if (!rule) {
      if (clauses.length > 1) return manual;
      break;
    }
    rules.push(...rule);
  }
  if (rules.length) {
    // 同一来源同一威能共享一个修正归属，不能让两个修正互相覆盖。
    if (rules.filter(r => r.effect.kind === "modifier").length > 1) return manual;
    return rules.length === 1 ? rules[0] : {...rules[0], additional:rules.slice(1)};
  }
  // 旧档的局部阶段标注不能跳过正文中的附带效果。
  if (clauses.length > 1 || /每回合|伤害[，,]?(?:且|并|以及|同时)|豁免|恐惧|战斗优势/.test(text) ||
      [...statuses.keys()].some(word=>text.includes(word))) return manual;
  // 保留已有独立阶段处理的灵气，避免又在持有者侧挂载一次。
  if (manual.event !== "enter" && power.effectSpecs?.some(s =>
    s.kind === "auraDamage" || s.kind === "auraHeal" || s.kind === "auraOngoing" || s.kind === "auraCondition"
  )) return {mode:"phase"};
  return manual;
}

export function auraRules(spec: AuraSpec) {
  return [spec, ...(spec.additional ?? [])];
}

/** 在现有阶段入口生成载荷，旧档缺标注或残留局部标注时也只执行原文一次。 */
export function targetPhaseEffects(spec: AuraSpec): EffectSpec[] {
  const effects: EffectSpec[] = [];
  for (const rule of auraRules(spec)) {
    for (const event of rule.events) {
      if (event !== "targetStart" && event !== "targetEnd") continue;
      const trigger = event === "targetStart" ? "start" : "end";
      const faction = rule.target === "any" ? undefined : rule.target;
      const effect = rule.effect;
      if (effect.kind === "damage") effects.push({kind:"auraDamage", raw:rule.raw, trigger,
        faction, value:effect.amount, type:effect.type});
      if (effect.kind === "condition") effects.push({kind:"auraCondition", raw:rule.raw, trigger, faction,
        ...(effect.status === "grantCA" ? {grantCA:true} : {condition:effect.status}),
        expires:effect.duration.endsWith("Start") ? "start" : "end", expiryOwner:effect.duration.startsWith("owner")});
    }
  }
  return effects;
}
