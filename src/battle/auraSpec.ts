import { DAMAGE_TYPE_ZH, type AttackOption, type ConditionKey, type DamageType, type DefenseKey } from "../types.ts";

type AuraEvent = "ownerStart" | "enter";
type AuraEffect =
  | { kind: "damage"; amount: number; type?: DamageType }
  | { kind: "modifier"; checks: ("attack" | DefenseKey)[]; value: number; power: boolean;
      duration: "inside" | "ownerEnd" | "targetEnd" };

/** 从原文即时编译，旧存档也走同一入口。范围修正只在检定时投影，两个钩子都提示来源。 */
export type AuraSpec = {
  mode: "auto";
  events: AuraEvent[];
  condition: { inside: true; without?: ConditionKey };
  target: "enemy" | "ally" | "any";
  effect: AuraEffect;
  raw: string;
  /** 仅保留原有目标阶段处理器已识别的独立分句。 */
  keepPhase?: boolean;
};
type AuraReading = AuraSpec | { mode: "manual"; event: AuraEvent; raw: string } | { mode: "phase" };

const defenses: Record<string, DefenseKey> = { AC:"ac", 强韧:"fort", 反射:"ref", 意志:"will" };

function readEffect(text: string, passive: boolean): AuraEffect | undefined {
  const damage = /^(?:将)?受到([1-9]\d*)点?([\u4e00-\u9fff]{0,3})伤害$/.exec(text);
  if (damage && !passive) {
    const type = damage[2] === "寒冷" ? "cold" : DAMAGE_TYPE_ZH[damage[2]];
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

/** 整句匹配。不得从一个可识别的数字或旧的描述性 buff 推测余下的限制。 */
export function readAura(power: AttackOption, ownerName: string): AuraReading {
  const raw = power.effectText?.trim() ?? "";
  const text = raw.replace(/\s/g,"").replace(/[。.]$/,"");
  const manual = {mode:"manual", event:/进入/.test(text + (power.trigger ?? "")) ? "enter" : "ownerStart", raw} as const;
  if (!/^灵气\s*[1-9]\d*$/.test(power.range) || (power.freq && power.freq !== power.range) ||
      power.usageReview || power.roundLimit || power.triggerAction || power.trigger || power.attack != null ||
      /每轮|每回合|首次|可以|可选择/.test(text)) return manual;

  const owner = /^(?:任何|所有)?在(.+?)回合开始时位于(?:该|此)?灵气内的(敌人|盟友|生物)(.+)$/.exec(text)
    ?? /^(?:在|当)?(.+?)回合开始时[，,](?:所有|任何)?(?:在)?(?:该|此)?灵气内的(敌人|盟友|生物)(.+)$/.exec(text);
  if (owner) {
    const subject = owner[1].replace(/的$/,"");
    if (!["持有者","灵气持有者","该灵气持有者","该生物","该"+ownerName.replace(/\s/g,"")].includes(subject)) return manual;
  }
  // 「进入或在该灵气内开始回合」的后半句仍属原有目标回合检查。
  const dual = /^任何进入或在(?:该|此)灵气内开始回合的(敌人|生物)((?:将)?受到.+伤害)$/.exec(text);
  const enter = dual ?? /^(?:任何|所有)?进入(?:该|此)?灵气内?的(敌人|盟友|生物)(.+)$/.exec(text)
    ?? /^(?:当|每当)?(敌人|盟友|生物)进入(?:该|此)?灵气内?时[，,]?(?:该目标|目标|它|其)?(.+)$/.exec(text);
  const inside = /^(?:所有|任何)?(?:在)?(?:该|此)?灵气内(?:的|没有耳聋的)(敌人|生物|盟友)(.+)$/.exec(text)
    ?? /^(敌人|生物|盟友)在(?:该|此)?灵气内时?(.+)$/.exec(text);
  const match = owner ? owner.slice(2) : (enter ?? inside)?.slice(1);
  if (match) {
    const effect = readEffect(match[1], !!inside);
    if (effect) return {
      mode:"auto", raw, effect, events:owner ? ["ownerStart"] : enter ? ["enter"] : ["ownerStart","enter"],
      ...(dual ? {keepPhase:true} : {}),
      condition:text.includes("没有耳聋的") ? {inside:true, without:"deafened"} : {inside:true},
      target:match[0] === "敌人" ? "enemy" : match[0] === "盟友" ? "ally" : "any",
    };
  }
  // 保留已有独立阶段处理的灵气，避免又在持有者侧挂载一次。
  if (manual.event !== "enter" && power.effectSpecs?.some(s =>
    s.kind === "auraDamage" || s.kind === "auraHeal" || s.kind === "auraOngoing" || s.kind === "auraCondition"
  )) return {mode:"phase"};
  return manual;
}
