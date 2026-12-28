import { DAMAGE_TYPE_ZH, type AttackOption, type Combatant, type ConditionKey, type DamageType, type DefenseKey, type EffectSpec } from "../types.ts";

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
  condition: { inside: true; without?: ConditionKey; creature?: "活体" | "不死" | "构装" | "植物";
    minLevel?: number; maxLevel?: number };
  target: "enemy" | "ally" | "any";
  effect: AuraEffect;
  raw: string;
};
export type AuraSpec = AuraRule & { additional?: AuraRule[] };
type AuraReading = AuraSpec | { mode: "manual"; event: AuraEvent; raw: string } | { mode: "phase"; specs: EffectSpec[] };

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

/** 只接收标题括注或独立的持有者重伤规则。保留原文，剩余效果仍须整句判读。 */
export function readAuraSize(range:string, raw:string, ownerName:string) {
  if (!range.includes("重伤") && !raw.includes("重伤")) return;
  const header = /^(灵气\s*([1-9]\d*))(?:\s*[（(]\s*重伤时\s*(?:则?为|缩小为|缩小至|减至|减为)?\s*(?:灵气)?\s*([1-9]\d*)\s*格?\s*[）)])?$/.exec(range);
  if (!header) return;
  const clauses = raw.replace(/\s/g,"").replace(/^效果[:：]/,"").replace(/[。.]$/,"").split(/[。；;]/);
  let bloodied = header[3] ? +header[3] : undefined;
  const effects:string[] = [];
  for (const clause of clauses) {
    const m = /^(?:当|在)?(.*?)(?:处于)?重伤(?:时|期间)[，,]?(?:(?:该|此)?灵气(?:的?(?:范围|半径|大小))?(?:缩小为|缩小至|减至|减为|变为|降至|为)(?:灵气)?|(?:则?为|缩小为|缩小至)?灵气)([1-9]\d*)格?$/.exec(clause);
    if (!m) {
      effects.push(clause);
      continue;
    }
    if (bloodied!==undefined || (m[1] && !["它","自身","其"].includes(m[1]) && !isOwner(m[1],ownerName))) return;
    bloodied = +m[2];
  }
  if (bloodied===undefined || !Number.isSafeInteger(+header[2]) || bloodied>=+header[2] || !effects.length) return;
  return {range:header[1],bloodied,text:effects.join("。")};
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

// 各种时点只捕获一个完整主语。限定词不能从攻击对象、效果或时限中提取。
const who = /((?:等级[1-9]\d*或更[低高]的)?(?:(?:(?:活体|不死(?:生物)?|构[装造](?:生物|体)?|植物)的?)?(?:敌人|盟友)|(?:活体|不死|构[装造]|植物)?生物|构[装造]体))/.source;
function readSubject(word: string, withoutDeaf: boolean): Pick<AuraRule,"target"|"condition"> | undefined {
  const condition: AuraRule["condition"] = {inside:true};
  if (withoutDeaf) condition.without = "deafened";
  const level = /^等级(\d+)或更(低|高)的/.exec(word);
  if (level) {
    const n = Number(level[1]);
    if (!Number.isSafeInteger(n)) return;
    if (level[2] === "低") condition.maxLevel = n;
    else condition.minLevel = n;
    word = word.slice(level[0].length);
  }
  const target = word.endsWith("敌人") ? "enemy" : word.endsWith("盟友") ? "ally" : "any";
  if (word.startsWith("活体")) condition.creature = "活体";
  if (word.startsWith("不死")) condition.creature = "不死";
  if (word.startsWith("构")) condition.creature = "构装";
  if (word.startsWith("植物")) condition.creature = "植物";
  return {target,condition};
}

// species 可能只剩次级关键词。仅凭元素、移动方式或不明种群不能排除构装与不死。
const livingSpecies = new Set([
  "活体","活体生物","人类","精灵","半精灵","雅灵","卓尔","矮人","半身人","龙裔","提夫林",
  "地精","兽人","豺狼人","蜥蜴人","战蜥人","蛇人","牛头人","巨人","龙","蜘蛛","鳞爪类",
]);

/** undefined 表示目标资料不足，交给 DM。界域或类别不能单独证明活体。 */
export function matchesAuraCondition(rule: AuraRule, target: Combatant): boolean | undefined {
  return matchesCreature(rule.condition,target);
}

export function matchesCreature({without, creature, minLevel, maxLevel}: Omit<AuraRule["condition"],"inside">,
  target: Combatant): boolean | undefined {
  if (without && target.conditions.includes(without)) return false;
  const {level, species, category, origin} = target;
  let missingLevel = false;
  if (minLevel != null || maxLevel != null) {
    if (level == null || !Number.isSafeInteger(level) || level < 1) missingLevel = true;
    else if ((minLevel != null && level < minLevel) || (maxLevel != null && level > maxLevel)) return false;
  }
  if (creature) {
    const tags = [species,category,origin].join(" ").split(/[，,、（）()\s]+/);
    const undead = tags.some(t=>/^(?:不死生物|不死)$/.test(t));
    const construct = tags.some(t=>/^构[装造](?:生物|体)?$/.test(t));
    const plant = tags.some(t=>/^植物(?:生物)?$/.test(t));
    if (creature === "活体" && (undead || construct)) return false;
    // 自定义棋子可直接把“类人生物”填作种群。仅有同名 category 时仍可能缺失不死等关键词。
    const living = species?.trim() === "类人生物" || tags.some(t=>livingSpecies.has(t));
    if (!undead && !construct && !plant &&
        (category === "活化生物" || !living)) return;
    // “植物，不死生物”导入后也可能只剩“不死生物”。
    if (creature === "植物" && !plant && undead) return;
    if ((creature === "不死" && !undead) || (creature === "构装" && !construct) ||
        (creature === "植物" && !plant)) return false;
  }
  return missingLevel ? undefined : true;
}

const afterTurn = new RegExp(`^(?:任何|所有)?((?:进入或)?在(?:该|此)?灵气内|进入(?:该|此)灵气或在其内)(开始和结束|开始|结束)(?:其)?回合的${who}(.+)$`);
const beforeTurn = new RegExp(`^(?:任何|所有)?${who}在(?:该|此)?灵气内(开始和结束|开始|结束)(?:其)?回合时[，,]?(?:该目标|它|其)?(.+)$`);
const insideTurn = new RegExp(`^(?:任何|所有)?(?:在)?(?:该|此)?灵气内的${who}在其(?:每个?)?回合(开始和结束|开始|结束)时[，,]?(.+)$`);

/** 目标自己的回合不能借用持有者开始钩子。双时点共用同一目标和效果。 */
function targetTiming(text: string) {
  const after = afterTurn.exec(text);
  const parts = after ? [after[3], after[2], after[4]] : (beforeTurn.exec(text) ?? insideTurn.exec(text))?.slice(1);
  if (!parts) return;
  const [who, when, body] = parts;
  const events: AuraEvent[] = [];
  if (after?.[1].startsWith("进入")) events.push("enter");
  if (when.includes("开始")) events.push("targetStart");
  if (when.includes("结束")) events.push("targetEnd");
  return {who,body,events};
}

const ownerAt = new RegExp(`^(?:任何|所有)?在(.+?)回合开始时位于(?:该|此)?灵气内的${who}(.+)$`);
const ownerThen = new RegExp(`^(?:在|当)?(.+?)回合开始时[，,](?:所有|任何)?(?:在)?(?:该|此)?灵气内的${who}(.+)$`);
const entering = new RegExp(`^(?:任何|所有)?进入(?:该|此)?灵气内?的${who}(.+)$`);
const whenEntering = new RegExp(`^(?:当|每当)?${who}进入(?:该|此)?灵气内?时[，,]?(?:该目标|目标|它|其)?(.+)$`);
const inAura = new RegExp(`^(?:所有|任何)?(?:在)?(?:该|此)?灵气内(?:的|没有耳聋的)${who}(.+)$`);
const whileInside = new RegExp(`^${who}在(?:该|此)?灵气内时?(.+)$`);

function readClause(text: string, ownerName: string, raw: string): AuraRule[] | "manual" | undefined {
  const timing = targetTiming(text);
  const owner = ownerAt.exec(text) ?? ownerThen.exec(text);
  if (owner) {
    const subject = owner[1].replace(/的$/,"");
    if (subject !== "该生物" && !isOwner(subject,ownerName)) return "manual";
  }
  const enter = entering.exec(text) ?? whenEntering.exec(text);
  const inside = inAura.exec(text) ?? whileInside.exec(text);
  const match = timing ? [timing.who,timing.body] : owner ? owner.slice(2) : (enter ?? inside)?.slice(1);
  if (!match) return;
  const subject = readSubject(match[0],text.includes("没有耳聋的"));
  if (!subject) return "manual";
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
      ...subject,
    });
  }
  return rules;
}

/** 整项匹配。不得从一个可识别的数字或旧的描述性 buff 推测余下的限制。 */
export function readAura(power: AttackOption, ownerName: string): AuraReading {
  const raw = power.effectText?.trim() ?? "";
  const size = power.bloodiedAuraRadius!=null && readAuraSize(power.range,raw,ownerName);
  const text = size && size.bloodied===power.bloodiedAuraRadius ? size.text :
    raw.replace(/^效果[:：]/,"").replace(/\s/g,"").replace(/[。.]$/,"");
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
  if (clauses.length > 1 || /活体|不死|构[装造]|植物|等级|每回合|伤害[，,]?(?:且|并|以及|同时)|豁免|恐惧|战斗优势/.test(text) ||
      [...statuses.keys()].some(word=>text.includes(word))) return manual;
  // 仅旧存档兼容。所有支持的遭遇、热恢复和导入快照都已迁移或停止接收
  // 仅靠阶段标注才能执行的灵气后，可连同 runner 的 phase 分支一起删除。
  // 整句自动规则和上方明确要求人工裁决的限制始终优先。
  const specs = power.effectSpecs?.filter(s =>
    s.kind === "auraDamage" || s.kind === "auraHeal" || s.kind === "auraOngoing" || s.kind === "auraCondition");
  if (manual.event !== "enter" && specs?.length) return {mode:"phase", specs};
  return manual;
}

export function auraRules(spec: AuraSpec) {
  return [spec, ...(spec.additional ?? [])];
}
