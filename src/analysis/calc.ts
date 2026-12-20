// 演算（备团分析）：命中概率、伤害期望、先攻胜率与能力归类的纯计算。
// 口径依据《万律书》战斗章与《法师手册·附录1：先攻》：
//  - 攻击骰 d20 + 攻加值 ± 情境调整 ≥ 防御则命中；天然 1 必失手，天然 20 必命中且为重击。
//  - 重击伤害取最大值（有显式重击表达式时按该表达式取满；否则伤害骰取满）。
//  - 「失手：一半伤害」先应用抗力/易伤，再减半（D-089）。
//  - 双骰取高：两枚 d20 任取高，命中率 1-(1-p)²，重击率 1-0.95²。
//  - 先攻对抗：双方 d20 + 先攻加值，平手时加值高者先，加值也相同则掷硬币（附录1）。
import type { AttackOption, Combatant, DamageType, DefenseKey } from "../types";
import { computeDamage } from "../engine";
import { maxDamage, parseDiceExpr } from "../dice";
import { planAttack, type SegStats } from "../attackPlan";

/** 攻击骰的情境调整（与结算条一致；演算时整张表统一套用） */
export interface ScenarioDef {
  id: string;
  label: string;
  mod: number;
  hint?: string;
}

export const SCENARIOS: ScenarioDef[] = [
  { id: "none", label: "无调整", mod: 0 },
  { id: "combatAdv", label: "战斗优势", mod: 2, hint: "对目标有战斗优势 +2" },
  { id: "cover", label: "目标部分掩护", mod: -2, hint: "目标有部分掩护 -2" },
  { id: "superCover", label: "目标超级掩护", mod: -5, hint: "目标有超级掩护 -5" },
  { id: "conceal", label: "目标部分隐蔽", mod: -2, hint: "目标有部分隐蔽 -2" },
  { id: "totalConceal", label: "目标全隐蔽", mod: -5, hint: "目标有全隐蔽 -5" },
  { id: "targetProne", label: "目标倒地（远程）", mod: -2, hint: "对非邻接的远程攻击按 +2 防御 → 攻击 -2" },
  { id: "prone", label: "攻击者倒地", mod: -2, hint: "攻击者倒地 -2" },
  { id: "marked", label: "被标记（非来源）", mod: -2, hint: "攻击者被标记：攻击非标记来源 -2" },
  { id: "maxRange", label: "最大射程", mod: -2, hint: "最大射程（只适用于武器攻击）-2" },
  { id: "running", label: "奔跑", mod: -5, hint: "攻击者正在奔跑 -5" },
];

export function scenarioById(id: string): ScenarioDef {
  return SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0];
}

export interface RollOptions {
  /** 情境调整合计（命中侧加值） */
  mod?: number;
  /** 双骰取高（如某些威能/资源） */
  doubleRoll?: boolean;
  /** 重击所需天然骰面数（缺省 20，即仅天然 20；无扩展重击范围的数据来源） */
  critFrom?: number;
}

/** 一次 d20 攻击骰的结果分布（0~1） */
export interface HitChance {
  /** 普通命中所需的最小骰面（未夹取；用于展示「需 X+」）。天然 1 必失手、20 必命中。 */
  need: number;
  /** 命中率（含重击） */
  pHit: number;
  /** 重击率 */
  pCrit: number;
  /** 普通命中率（不含重击） */
  pNormal: number;
  /** 失手率 */
  pMiss: number;
}

/**
 * 单次攻击的命中概率。
 * 先按单骰算，再按「双骰取高」修正：至少一枚骰命中即命中、至少一枚骰重击即重击。
 */
export function hitChance(attackBonus: number, defense: number, opts: RollOptions = {}): HitChance {
  const mod = opts.mod ?? 0;
  const need = defense - (attackBonus + mod);
  const critFrom = Math.min(20, Math.max(2, opts.critFrom ?? 20));

  // 天然 1 必失手；重击范围 critFrom..20（缺省仅天然 20）内的骰面自动命中且重击。
  let pCrit = (21 - critFrom) / 20;
  let pNormal = 0;
  for (let face = 2; face < critFrom; face++) {
    if (face >= need) pNormal += 0.05;
  }
  let pHit = pCrit + pNormal;
  if (opts.doubleRoll) {
    // 两枚独立 d20 取高：任一命中即命中；任一重击即重击。
    pHit = 1 - (1 - pHit) * (1 - pHit);
    pCrit = 1 - (1 - pCrit) * (1 - pCrit);
    pNormal = Math.max(0, pHit - pCrit);
  }
  return { need, pHit, pCrit, pNormal, pMiss: Math.max(0, 1 - pHit) };
}

/** 展示「需掷多少」：天然 1 必失手、20 必命中 */
export function neededLabel(need: number): string {
  if (need <= 2) return "2+（天然 1 失手）";
  if (need <= 20) return `${need}+`;
  return "仅天然 20";
}

export function pct(p: number): string {
  return `${Math.round(p * 100)}%`;
}

export function pct1(p: number): string {
  return `${(p * 100).toFixed(1)}%`;
}

/** 单次命中的伤害分布摘要 */
export interface DamageProfile {
  parsed: boolean;
  /** 原表达式（展示用） */
  expr: string;
  /** 最低 / 平均 / 最高（普通命中） */
  min: number;
  avg: number;
  max: number;
  /** 重击伤害：显式重击表达式取满，否则普通表达式骰面取满 */
  crit: number;
  critExpr?: string;
  hasCritExpr: boolean;
  /** 表达式不是来自结构化字段，而是从卡面命中文本推断（界面标注「据卡面文本」） */
  inferred: boolean;
}

export function damageProfile(expr: string, critExpr?: string, inferred = false): DamageProfile {
  const p = parseDiceExpr(expr);
  const base = p
    ? {
        min: p.diceSides > 0 ? p.diceCount + p.bonus : p.bonus,
        avg: p.diceSides > 0 ? (p.diceCount * (p.diceSides + 1)) / 2 + p.bonus : p.bonus,
        max: p.diceCount * p.diceSides + p.bonus,
      }
    : null;
  const cp = critExpr ? parseDiceExpr(critExpr) : null;
  const hasCritExpr = !!cp;
  const crit = cp ? maxDamage(critExpr!) : p ? maxDamage(expr) : 0;
  if (!base) {
    return { parsed: false, expr, min: 0, avg: 0, max: 0, crit, critExpr, hasCritExpr, inferred };
  }
  return {
    parsed: true,
    expr,
    min: Math.max(0, base.min),
    avg: Math.max(0, base.avg),
    max: Math.max(0, base.max),
    crit: Math.max(0, crit),
    critExpr,
    hasCritExpr,
    inferred,
  };
}

/** 从卡面命中文本保守推断固定/骰式伤害（结构化 damageExpr 为空时用，界面会标注）。 */
const TEXT_DAMAGE_RE = /(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s*点?([^，。；;：]{0,10}?)伤害/g;

export function inferDamageFromText(attack: AttackOption): string | null {
  const hitText = attack.hit ?? "";
  if (!hitText) return null;
  const re = new RegExp(TEXT_DAMAGE_RE.source, "g");
  let mt: RegExpExecArray | null;
  while ((mt = re.exec(hitText))) {
    if (/持续/.test(mt[2] ?? "")) continue; // 持续伤害不是命中即时伤害
    const before = hitText.slice(0, mt.index);
    // 只接受命中文本开头（可带「目标/受到/造成」等前缀）的伤害表述，避免把条件伤害算进去
    if (!/^\s*(?:目标|每个目标|所有目标|该目标)?\s*(?:受到|承受|造成)?\s*$/.test(before)) continue;
    return mt[1].replace(/\s+/g, "");
  }
  return null;
}

/** 一次威能被拆成的独立攻击段（多重攻击 / 效果型引用各段） */
export interface SegmentProfile {
  label?: string;
  attackBonus: number | null;
  attackVar: boolean;
  defense: DefenseKey;
  damage: DamageProfile;
  damageType?: string;
  halfOnMiss: boolean;
}

export interface AttackModel {
  attack: AttackOption;
  segments: SegmentProfile[];
  /** 无法自动解析（如引用失效/超过实施上限）时的原因 */
  issue?: string;
  /** 是否有可掷的攻击骰（特性/纯效果条目为 false） */
  rollable: boolean;
  /** 是否可用于伤害估算（有攻击骰且伤害表达式可解析） */
  damaging: boolean;
  /** 展示用的攻击加值（首段/本体） */
  attackBonus: number | null;
}

function makeSegment(attack: AttackOption, seg?: Partial<SegStats>): SegmentProfile {
  const bonus = seg?.attackBonus ?? attack.attack;
  let expr = seg?.damageExpr ?? attack.damageExpr ?? "";
  let inferred = false;
  if (!seg && !expr.trim()) {
    const inf = inferDamageFromText(attack);
    if (inf) {
      expr = inf;
      inferred = true;
    }
  }
  const critExpr = seg?.critExpr ?? attack.critExpr;
  return {
    label: seg?.label,
    attackBonus: bonus,
    attackVar: !!attack.attackVar && bonus === null,
    defense: seg?.defense ?? attack.defense,
    damage: damageProfile(expr, critExpr, inferred),
    damageType: attack.damageType,
    halfOnMiss: !!attack.halfDamageOnMiss,
  };
}

/**
 * 把 AttackOption 规整为可计算的模型：解析多段（multiRefs / multiHits）。
 * 不改变任何规则，仅复用攻击计划 planAttack 的分段口径。
 */
export function buildAttackModel(attack: AttackOption, allAttacks: AttackOption[]): AttackModel {
  const planned = planAttack(attack, allAttacks, 1);
  let segments: SegmentProfile[];
  let issue: string | undefined;
  if (typeof planned === "string") {
    issue = planned;
    segments = [makeSegment(attack)];
  } else if (planned.segRefs?.length) {
    segments = planned.segRefs.map((ref) => makeSegment(attack, ref));
  } else {
    const count = planned.multiHits ?? 1;
    const seg = makeSegment(planned);
    segments = Array.from({ length: Math.max(1, count) }, () => seg);
  }
  const rollable = segments.some((s) => s.attackBonus !== null || s.attackVar);
  const damaging = rollable && !issue && segments.every((s) => s.damage.parsed && s.attackBonus !== null);
  return {
    attack,
    segments,
    issue,
    rollable,
    damaging,
    attackBonus: segments[0]?.attackBonus ?? attack.attack,
  };
}

export function defenseOf(c: Pick<Combatant, "ac" | "fort" | "ref" | "will">, key: DefenseKey): number {
  return key === "ac" ? c.ac : key === "fort" ? c.fort : key === "ref" ? c.ref : c.will;
}

export type MitigationTarget = Pick<Combatant, "resistances" | "vulnerabilities" | "immunities" | "insubstantial">;

/** 目标减伤后的实际伤害（逐段应用抗力/易伤/免疫/虚体；失手半伤先加减再取半） */
function mitigate(target: MitigationTarget, amount: number, type: string | undefined, half: boolean): number {
  if (!(amount > 0)) return 0;
  return computeDamage(target, amount, { type, halfAfterMods: half }).actual;
}

/** 一条攻击对单个目标的一次完整期望（含全部段） */
export interface AttackOutcome {
  /** 是否可计算（有攻击骰、伤害可解析、分段无异常） */
  computable: boolean;
  segments: number;
  /** 每段命中情况（首段用于展示命中率；多段引用各自加值见 segmentHits） */
  hit: HitChance;
  /** 每段的命中率（用于逐段展示/核验） */
  segmentHits: HitChance[];
  /** 期望伤害（计入目标抗力/易伤/虚体、重击取满、失手半伤） */
  expected: number;
  /** 期望伤害（不考虑目标减伤，仅作基准对比） */
  expectedRaw: number;
  /** 普通命中一次的平均伤害（减伤后，按首段口径；多段为各段之和/段数） */
  avgOnHit: number;
  /** 重击一次的伤害（减伤后，首段口径） */
  critOnHit: number;
  /** 无法计算时的说明 */
  issue?: string;
}

/**
 * 期望伤害：对每一段独立掷攻击骰与伤害骰：
 *   E = P(普通命中)×平均伤害 + P(重击)×重击伤害 + P(失手)×(失手半伤 ? 半伤期望 : 0)
 * 每项都先按目标抗力/易伤/免疫/虚体修正。
 */
export function expectedDamage(
  attackerAttacks: AttackOption[],
  attack: AttackOption | AttackModel,
  target: MitigationTarget & Pick<Combatant, "ac" | "fort" | "ref" | "will">,
  opts: RollOptions = {},
): AttackOutcome {
  const model = "segments" in attack && "damaging" in attack ? (attack as AttackModel) : buildAttackModel(attack as AttackOption, attackerAttacks);
  const empty: HitChance = hitChance(0, 0, opts);
  if (!model.damaging) {
    const bonus0 = model.segments[0]?.attackBonus;
    const hit0 = bonus0 !== null && bonus0 !== undefined
      ? hitChance(bonus0, defenseOf(target, model.segments[0].defense), opts)
      : empty;
    return {
      computable: false,
      segments: model.segments.length,
      hit: hit0,
      segmentHits: [hit0],
      expected: 0,
      expectedRaw: 0,
      avgOnHit: 0,
      critOnHit: 0,
      issue: model.issue ?? (!model.rollable
        ? "无攻击骰（特性/纯效果）"
        : model.segments.some((s) => s.attackBonus === null)
          ? "攻击加值随等级/DM 手填（如召唤兽），需按实际加值另算"
          : "伤害表达式无法解析，需 DM 手填"),
    };
  }

  let expected = 0;
  let expectedRaw = 0;
  let avgSum = 0;
  let critSum = 0;
  const segmentHits: HitChance[] = [];
  for (const seg of model.segments) {
    // attackVar 的攻击加值由 DM 按等级手填——这里视为不可自动计算
    if (seg.attackBonus === null) {
      return {
        computable: false,
        segments: model.segments.length,
        hit: empty,
        segmentHits: [empty],
        expected: 0,
        expectedRaw: 0,
        avgOnHit: 0,
        critOnHit: 0,
        issue: "攻击加值随等级/DM 手填（如召唤兽），需按实际加值另算",
      };
    }
    const h = hitChance(seg.attackBonus, defenseOf(target, seg.defense), opts);
    const type = seg.damageType as DamageType | undefined;
    const normalHit = mitigate(target, seg.damage.avg, type, false);
    const critHit = mitigate(target, seg.damage.crit, type, false);
    const missHalf = seg.halfOnMiss ? mitigate(target, seg.damage.avg, type, true) : 0;
    expected += h.pNormal * normalHit + h.pCrit * critHit + h.pMiss * missHalf;

    const rawNormal = seg.damage.avg;
    const rawCrit = seg.damage.crit;
    const rawHalf = seg.halfOnMiss ? Math.floor(seg.damage.avg / 2) : 0;
    expectedRaw += h.pNormal * rawNormal + h.pCrit * rawCrit + h.pMiss * rawHalf;

    avgSum += normalHit;
    critSum += critHit;
    segmentHits.push(h);
  }
  const n = model.segments.length;
  return {
    computable: true,
    segments: n,
    hit: segmentHits[0],
    segmentHits,
    expected,
    expectedRaw,
    avgOnHit: avgSum / n,
    critOnHit: critSum / n,
  };
}

/** 攻击者在给定目标上的最佳输出攻击（按期望伤害最高；无可用攻击返回 null） */
export function bestAttackAgainst(
  attacker: Pick<Combatant, "attacks">,
  models: AttackModel[],
  target: MitigationTarget & Pick<Combatant, "ac" | "fort" | "ref" | "will">,
  opts: RollOptions = {},
): { model: AttackModel; outcome: AttackOutcome } | null {
  let best: { model: AttackModel; outcome: AttackOutcome } | null = null;
  for (const model of models) {
    if (!model.damaging) continue;
    const outcome = expectedDamage(attacker.attacks, model, target, opts);
    if (!outcome.computable) continue;
    if (!best || outcome.expected > best.outcome.expected) best = { model, outcome };
  }
  return best;
}

/** 按期望伤害估算：单人持续攻击把目标从满血打到 0 约需几轮（未计控制/治疗/避战） */
export function roundsToDefeat(expectedPerRound: number, maxHp: number): number | null {
  if (!(expectedPerRound > 0.05) || !(maxHp > 0)) return null;
  return maxHp / expectedPerRound;
}

/**
 * 先攻对抗胜率：我方先攻加值 myInit，对方 foeInit。
 * 双方各掷 d20；总和高者先。总和平手时先攻加值高者先；加值也相同则 50%。
 * takeTen=true 时我方不掷骰、先攻检定按 10 计（《法师手册·附录1》的取10）。
 */
export function initiativeWinProb(myInit: number, foeInit: number, opts: { takeTen?: boolean } = {}): number {
  let win = 0;
  const myFaces = opts.takeTen ? [10] : Array.from({ length: 20 }, (_, i) => i + 1);
  for (const a of myFaces) {
    for (let b = 1; b <= 20; b++) {
      const myTotal = a + myInit;
      const foeTotal = b + foeInit;
      if (myTotal > foeTotal) win += 1;
      else if (myTotal === foeTotal) {
        if (myInit > foeInit) win += 1;
        else if (myInit === foeInit) win += 0.5;
      }
    }
  }
  return win / (myFaces.length * 20);
}

// ---------- 能力归类 ----------

export type CapabilityKey =
  | "hardControl"
  | "softControl"
  | "ongoing"
  | "forcedMove"
  | "area"
  | "aura"
  | "multiHit"
  | "heal"
  | "defense"
  | "summon"
  | "advantage"
  | "teleport"
  | "mark";

export const CAPABILITY_META: Record<CapabilityKey, { label: string; icon: string; desc: string }> = {
  hardControl: { label: "硬控", icon: "block", desc: "震慑/晕眩/定身/支配/石化/失去意识等使目标无法行动" },
  softControl: { label: "减益", icon: "trending_down", desc: "迟缓/束缚/虚弱/目盲/耳聋/倒地等削弱" },
  ongoing: { label: "持续伤害", icon: "local_fire_department", desc: "造成持续伤害（通常豁免终止）" },
  forcedMove: { label: "强制移动", icon: "swap_horiz", desc: "推离/拉近/滑动/击倒" },
  area: { label: "范围攻击", icon: "blur_circular", desc: "爆发/近程/范围多目标" },
  aura: { label: "灵气/光环", icon: "radio_button_checked", desc: "灵气范围内的持续影响" },
  multiHit: { label: "多打", icon: "repeat", desc: "同回合多次攻击或效果型连击" },
  heal: { label: "治疗/支援", icon: "healing", desc: "恢复生命/临时生命/再生/移除负面" },
  defense: { label: "防御/减伤", icon: "shield", desc: "抗性/免疫/防御加值/全防御" },
  summon: { label: "召唤", icon: "pets", desc: "召唤生物或创造物" },
  advantage: { label: "战斗优势", icon: "visibility", desc: "提供或利用战斗优势/夹击" },
  teleport: { label: "传送/位移", icon: "my_location", desc: "传送或自身位移" },
  mark: { label: "标记", icon: "label", desc: "标记目标（被标记者攻击非来源 -2）" },
};

export interface CapabilityHit {
  key: CapabilityKey;
  powers: string[];
}

const CAPABILITY_RULES: { key: CapabilityKey; test: (text: string, a: AttackOption) => boolean }[] = [
  {
    key: "hardControl",
    test: (t, a) =>
      /震慑|晕眩|定身|支配|石化|失去意识|无助|昏迷/.test(t) ||
      a.effectSpecs?.some((s) => s.kind === "condition" && ["stunned", "dazed", "immobilized", "dominated", "petrified", "unconscious", "helpless"].includes(s.condition ?? "")) === true,
  },
  {
    key: "softControl",
    test: (t, a) =>
      /迟缓|束缚|虚弱|目盲|耳聋|倒地|攻击骰.*(?:-\d|减值)|防御.*(?:-\d|减值)/.test(t) ||
      a.effectSpecs?.some((s) => s.kind === "prone" || (s.kind === "condition" && ["slowed", "weakened", "blinded", "deafened", "restrained"].includes(s.condition ?? ""))) === true,
  },
  {
    key: "ongoing",
    test: (t, a) => /持续伤害/.test(t) || a.effectSpecs?.some((s) => s.kind === "ongoing" || s.kind === "auraOngoing") === true,
  },
  {
    key: "forcedMove",
    test: (t, a) => /推离|拉近|滑动|击退|拖拽|击倒/.test(t) || a.effectSpecs?.some((s) => ["push", "pull", "slide", "prone"].includes(s.kind)) === true,
  },
  {
    key: "area",
    test: (t, a) =>
      (a.attack !== null || /伤害/.test(t)) &&
      (/爆发|近程/.test(a.range ?? "") || /爆发|范围内|范围内的|所有(?:敌人|生物|目标)/.test(`${a.target ?? ""} ${a.name ?? ""}`)),
  },
  { key: "aura", test: (_t, a) => a.kind === "aura" || a.aura === true || /灵气|光环/.test(a.name ?? "") },
  { key: "multiHit", test: (_t, a) => (a.multiHits ?? 1) > 1 || !!a.multiRefs?.length },
  {
    key: "heal",
    test: (t, a) =>
      /恢复.*生命|回复.*生命|治疗|临时生命|再生|移除.*状态|状态.*终止/.test(t) ||
      a.effectSpecs?.some((s) => ["heal", "tempHp", "regeneration", "removeCondition"].includes(s.kind)) === true,
  },
  {
    key: "defense",
    test: (t, a) =>
      /抗性|抗力|免疫|全防御|伤害减半|虚体|防御.*(?:获得|\+\d)/.test(t) ||
      a.effectSpecs?.some((s) => s.kind === "resist" || s.kind === "buff") === true,
  },
  { key: "summon", test: (t) => /召唤/.test(t) },
  { key: "advantage", test: (t) => /战斗优势/.test(t) },
  { key: "teleport", test: (t, a) => /传送/.test(t) || a.effectSpecs?.some((s) => s.kind === "teleport") === true },
  { key: "mark", test: (t, a) => /被标记|标记.*目标|标记该|目标被标记|makes? .*marked/.test(t) || a.effectSpecs?.some((s) => s.kind === "mark") === true },
];

function attackText(a: AttackOption): string {
  return [a.name, a.effectText, a.hit, a.miss, a.effect, a.trigger, a.sustain, a.second]
    .filter(Boolean)
    .join(" ");
}

/** 从一名战斗者的全部能力条目中提取能力标签及来源威能名 */
export function extractCapabilities(attacks: AttackOption[]): CapabilityHit[] {
  const hits = new Map<CapabilityKey, string[]>();
  for (const a of attacks ?? []) {
    if (!a) continue;
    const text = attackText(a);
    for (const rule of CAPABILITY_RULES) {
      if (!rule.test(text, a)) continue;
      const list = hits.get(rule.key) ?? [];
      const name = (a.name || "未命名").trim();
      if (!list.includes(name)) list.push(name);
      hits.set(rule.key, list);
    }
  }
  const order = Object.keys(CAPABILITY_META) as CapabilityKey[];
  return order.filter((k) => hits.has(k)).map((key) => ({ key, powers: hits.get(key)! }));
}

/** 群体摘要（总览用） */
export function groupSummary(list: Pick<Combatant, "maxHp" | "ac" | "fort" | "ref" | "will" | "init">[]) {
  if (list.length === 0) {
    return { count: 0, totalHp: 0, avgAc: 0, avgFort: 0, avgRef: 0, avgWill: 0, avgInit: 0 };
  }
  const avg = (fn: (c: (typeof list)[number]) => number) => list.reduce((s, c) => s + fn(c), 0) / list.length;
  return {
    count: list.length,
    totalHp: list.reduce((s, c) => s + Math.max(0, c.maxHp), 0),
    avgAc: avg((c) => c.ac),
    avgFort: avg((c) => c.fort),
    avgRef: avg((c) => c.ref),
    avgWill: avg((c) => c.will),
    avgInit: avg((c) => c.init),
  };
}
