// 遭遇评估（备团估算）：怪物模板、遭遇 XP/等级与整场确定性评估。
// 规则基准（只读引用本地《城主手册》dmg1.json 与《玩家手册1》phb1.json）：
//  - 《城主手册·第十章·创建怪物》：AC 一般 = 14 + 怪物等级，其他防御 = 12 + 怪物等级；按职能修正见《怪物职能相关表》。
//  - 《城主手册·第十章·怪物职能相关表》：各职能 AC / 攻击加值 / 生命值 / 标准伤害。
//  - 《城主手册·第十章·创建精英怪物 / 创建强者怪物》：精英生命 ×2、三项防御（含 AC）+2；独战生命 ×4（11 级起 ×5）、全部防御 +2。
//  - 《城主手册·第四章·遭遇组件 / 确定XP奖励》：标准怪物 XP 表、遭遇 XP 预算 = 同级标准怪 XP × 队伍人数、遭遇等级与难度分档。
//  - 《城主手册·第三章·附加规则·难度和伤害》：按等级的标准伤害基准。
//  - 《城主手册·第十章·提高或降低等级》：每 +1 级攻击检定与各防御 +1、每 +2 级伤害 +1、生命按职能成长。
//  - 三档情景（±2 / ±20%）与覆盖率线性加权、有效输出/行动率是项目显式假设（非规则），由 DM 在界面调整。
// 本模块不做随机采样、不调用随机数生成器：同一输入永远得到同一结果。

import type { AttackOption, Combatant, CombatantStats, DefenseKey } from "../types";
import {
  bestAttackAgainst,
  buildAttackModel,
  expectedDamage,
  type AttackModel,
  type RollOptions,
} from "./calc";

/* ---------------- 基础常量（《城主手册》表格） ---------------- */

export type MonsterTier = "normal" | "elite" | "solo";
export type EvalScenarioId = "optimistic" | "baseline" | "pessimistic";
export type EvalRisk = "safe" | "strained" | "danger" | "na";

export const MONSTER_ROLES = ["蛮战", "护卫", "游击", "伏兵", "控制", "远程"] as const;

/** 去掉「（头目）」等副标签，归一化职能 */
export function roleKey(role?: string): string {
  return (role ?? "").replace(/（[^）]*）|\([^)]*\)/g, "").trim();
}

/** 《城主手册·第十章·怪物职能相关表》AC 相对「14 + 等级」的修正 */
export const ROLE_AC_MOD: Record<string, number> = {
  游击: 0,
  蛮战: -2,
  护卫: 2,
  伏兵: 0,
  控制: 0,
  远程: -2,
};

/** 同表：攻击 vs. AC 的「等级 + N」偏移 */
export const ROLE_ATK_AC: Record<string, number> = {
  游击: 5,
  蛮战: 3,
  护卫: 7,
  伏兵: 5,
  控制: 5,
  远程: 7,
};

/** 同表：攻击 vs. 其他防御（强韧/反射/意志）的「等级 + N」偏移 */
export const ROLE_ATK_NAD: Record<string, number> = {
  游击: 3,
  蛮战: 1,
  护卫: 5,
  伏兵: 3,
  控制: 4,
  远程: 5,
};

/** 同表：生命值公式 = base + 体质调整 + 等级 × per */
export const ROLE_HP: Record<string, { base: number; per: number }> = {
  游击: { base: 8, per: 8 },
  蛮战: { base: 10, per: 10 },
  护卫: { base: 8, per: 8 },
  伏兵: { base: 6, per: 6 },
  控制: { base: 8, per: 8 },
  远程: { base: 6, per: 6 },
};

/** 《城主手册·第三章·附加规则·难度和伤害》普通伤害列（低/中/高） */
export const DAMAGE_TABLE: { max: number; low: string; mid: string; high: string }[] = [
  { max: 3, low: "1d6+3", mid: "1d10+3", high: "2d6+3" },
  { max: 6, low: "1d6+4", mid: "1d10+4", high: "2d8+4" },
  { max: 9, low: "1d8+5", mid: "2d6+5", high: "2d8+5" },
  { max: 12, low: "1d8+5", mid: "2d6+5", high: "3d6+5" },
  { max: 15, low: "1d10+6", mid: "2d8+6", high: "3d6+6" },
  { max: 18, low: "1d10+7", mid: "2d8+7", high: "3d8+7" },
  { max: 21, low: "2d6+7", mid: "3d6+8", high: "3d8+7" },
  { max: 24, low: "2d6+8", mid: "3d6+8", high: "4d6+8" },
  { max: 27, low: "2d8+9", mid: "3d8+9", high: "4d6+9" },
  { max: 30, low: "2d8+10", mid: "3d8+10", high: "4d8+10" },
];

export function damageBand(level: number): (typeof DAMAGE_TABLE)[number] {
  const lv = Math.max(1, Math.min(30, Math.round(level)));
  return DAMAGE_TABLE.find((b) => lv <= b.max) ?? DAMAGE_TABLE[DAMAGE_TABLE.length - 1];
}

/** 标准怪物 XP 表（《城主手册·第四章·确定XP奖励》怪物等级 1–40 的标准怪物 XP；22 级以上按章节原表） */
export const STANDARD_XP: Record<number, number> = {
  1: 100, 2: 125, 3: 150, 4: 175, 5: 200, 6: 250, 7: 300, 8: 350, 9: 400, 10: 500,
  11: 600, 12: 700, 13: 800, 14: 1000, 15: 1200, 16: 1400, 17: 1600, 18: 2000, 19: 2400, 20: 2800,
  21: 3200, 22: 4150, 23: 5100, 24: 6050, 25: 7000, 26: 9000, 27: 11000, 28: 13000, 29: 15000, 30: 19000,
  31: 23000, 32: 27000, 33: 31000, 34: 39000, 35: 47000, 36: 55000, 37: 63000, 38: 79000, 39: 95000, 40: 111000,
};

/* ---------------- 显式情景假设（项目口径，不是规则） ---------------- */

export interface EvalScenarioDef {
  id: EvalScenarioId;
  label: string;
  playerMod: number;
  playerDamageScale: number;
  monsterMod: number;
  monsterDamageScale: number;
}

/**
 * 骰运三档（固定口径，不掷骰）：
 *  - 乐观：玩家骰运好（攻击 +2、伤害 +20%），怪物骰运差（攻击 −2、伤害 −20%）
 *  - 基准：期望值
 *  - 悲观：玩家骰运差（攻击 −2、伤害 −20%），怪物骰运好（攻击 +2、伤害 +20%）
 * ±2 约等于两枚骰面的摆动；±20% 是对伤害骰高低分位的粗略近似。
 */
export const EVAL_SCENARIOS: EvalScenarioDef[] = [
  { id: "optimistic", label: "乐观", playerMod: 2, playerDamageScale: 1.2, monsterMod: -2, monsterDamageScale: 0.8 },
  { id: "baseline", label: "基准", playerMod: 0, playerDamageScale: 1, monsterMod: 0, monsterDamageScale: 1 },
  { id: "pessimistic", label: "悲观", playerMod: -2, playerDamageScale: 0.8, monsterMod: 2, monsterDamageScale: 1.2 },
];

interface CoverageExtra extends RollOptions {
  coverage?: number;
  coverageMod?: number;
  damageScale?: number;
}

/** 某战斗者在给定目标上的最佳输出攻击，按战斗优势覆盖率线性加权并乘伤害倍率 */
export function bestExpectedWithCoverage(
  attacker: Pick<Combatant, "attacks">,
  models: AttackModel[],
  target: Parameters<typeof expectedDamage>[2],
  opts: CoverageExtra = {},
): { expected: number; model: AttackModel } | null {
  const cov = clamp01(opts.coverage ?? 0);
  const mod = opts.mod ?? 0;
  const scale = opts.damageScale ?? 1;
  const base = bestAttackAgainst(attacker, models, target, { mod, doubleRoll: opts.doubleRoll });
  if (!base) return null;
  let expected = base.outcome.expected;
  let chosen = base;
  if (cov > 0) {
    const adv = bestAttackAgainst(attacker, models, target, { mod: mod + (opts.coverageMod ?? 2), doubleRoll: opts.doubleRoll });
    if (adv) {
      expected = (1 - cov) * base.outcome.expected + cov * adv.outcome.expected;
      if (adv.outcome.expected > base.outcome.expected) chosen = adv;
    }
  }
  return { expected: expected * scale, model: chosen.model };
}

/* ---------------- 小工具 ---------------- */

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

function clampLevel(v: number): number {
  return Math.max(1, Math.min(30, Math.round(Number.isFinite(v) ? v : 1)));
}

function medianOf(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

type Target = Pick<Combatant, "ac" | "fort" | "ref" | "will" | "resistances" | "vulnerabilities" | "immunities" | "insubstantial">;

function targetOf(c: Pick<Combatant, "ac" | "fort" | "ref" | "will"> & Partial<Combatant>): Target {
  return {
    ac: c.ac,
    fort: c.fort,
    ref: c.ref,
    will: c.will,
    resistances: c.resistances,
    vulnerabilities: c.vulnerabilities,
    immunities: c.immunities,
    insubstantial: c.insubstantial,
  };
}

/* ---------------- 模板怪物（《城主手册》口径） ---------------- */

export interface MonsterDefenses {
  ac: number;
  fort: number;
  ref: number;
  will: number;
}

const DEFENSE_KEYS: DefenseKey[] = ["ac", "fort", "ref", "will"];

/** 精英 +2 到三项防御（含 AC），独战 +2 到全部四项防御；普通无加成 */
export function allowedBoostCount(tier: MonsterTier): number {
  return tier === "elite" ? 3 : tier === "solo" ? 4 : 0;
}

/**
 * 规范防御加成项：《城主手册·创建精英怪物》要求三项防御「包括 AC」，
 * 因此精英必须包含 AC，再按输入顺序补足到三项；独战固定四项全加；普通无。
 */
export function normalizeBoosts(tier: MonsterTier, boosts: DefenseKey[]): DefenseKey[] {
  if (tier === "normal") return [];
  if (tier === "solo") return [...DEFENSE_KEYS];
  const out: DefenseKey[] = ["ac"];
  for (const k of boosts) {
    if (out.length >= 3) break;
    if (DEFENSE_KEYS.includes(k) && !out.includes(k)) out.push(k);
  }
  // 若调用方没给够，按强韧→反射→意志顺序补齐（手册「先着重最强防御」由 DM 勾选覆盖）
  for (const k of ["fort", "ref", "will"] as DefenseKey[]) {
    if (out.length >= 3) break;
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

/** 模板防御：AC = 14 + 等级 + 职能修正（护卫 +2、蛮战/远程 −2，其余 0）；强韧/反射/意志 = 12 + 等级；再叠加类型加成 */
export function templateDefenses(input: { level: number; role?: string; tier: MonsterTier; boosts: DefenseKey[] }): MonsterDefenses {
  const lv = clampLevel(input.level);
  const rk = roleKey(input.role);
  const acMod = ROLE_AC_MOD[rk] ?? 0;
  const picked = new Set(normalizeBoosts(input.tier, input.boosts));
  const boost = (k: DefenseKey) => (picked.has(k) ? 2 : 0);
  return {
    ac: 14 + lv + acMod + boost("ac"),
    fort: 12 + lv + boost("fort"),
    ref: 12 + lv + boost("ref"),
    will: 12 + lv + boost("will"),
  };
}

/** 独战生命倍率：10 级及以下 ×4，11 级起 ×5（《城主手册·创建强者怪物》） */
export function soloHpMult(level: number): number {
  return clampLevel(level) >= 11 ? 5 : 4;
}

export function tierHpMult(tier: MonsterTier, level: number): number {
  return tier === "elite" ? 2 : tier === "solo" ? soloHpMult(level) : 1;
}

/** 体质调整的模板推算（《创建怪物》：一对属性较高一方 = 13 + 1/2 等级 → 调整 = floor((属性 − 10) / 2)） */
export function templateConMod(level: number): number {
  const score = 13 + Math.floor(clampLevel(level) / 2);
  return Math.floor((score - 10) / 2);
}

/** 是否算作模板样本的怪物（排除杂兵、魔宠、召唤物） */
function isTemplateSample(m: CombatantStats): boolean {
  if (!m || !Array.isArray(m.attacks) || m.attacks.length === 0) return false;
  if ((m.tier ?? "") === "杂兵") return false;
  if (/魔宠|召唤|伙伴/.test(m.role ?? "")) return false;
  return typeof m.level === "number";
}

function roleMatches(m: CombatantStats, role?: string): boolean {
  const rk = roleKey(role);
  if (!rk) return true;
  return roleKey(m.role) === rk;
}

export interface TemplateSampleSet {
  monsters: CombatantStats[];
  names: string[];
}

/** 取模板攻击样本：等级 ±1、同职能（职能为空则不筛）的标准怪 */
export function templateAttackSamples(library: CombatantStats[], level: number, role?: string): TemplateSampleSet {
  const usable = (library ?? []).filter(isTemplateSample);
  const pick = (window: number, useRole: boolean) =>
    usable.filter((m) => {
      if (Math.abs((m.level ?? 0) - level) > window) return false;
      if (useRole && !roleMatches(m, role)) return false;
      return (m.attacks ?? []).some((a) => buildAttackModel(a, m.attacks).damaging);
    });
  let hit = pick(1, true);
  if (hit.length === 0) hit = pick(1, false);
  if (hit.length === 0) hit = pick(2, true);
  if (hit.length === 0) hit = pick(2, false);
  return { monsters: hit, names: hit.map((m) => m.name) };
}

/** 按《城主手册·怪物职能相关表》生成模板攻击（怪物库无样本时的兜底；来源会明确标注为「手册基准」） */
export function templateAttackFallback(level: number, role?: string): AttackOption {
  const lv = clampLevel(level);
  const rk = roleKey(role);
  const high = rk === "蛮战" || rk === "伏兵";
  const band = damageBand(lv);
  return {
    key: "__template_attack__",
    name: "模板攻击",
    kind: "standard",
    range: "近战1",
    target: "一个生物",
    attack: lv + (ROLE_ATK_AC[rk] ?? 5),
    defense: "ac",
    damageExpr: high ? band.high : band.mid,
    effectText: "",
  };
}

export interface TemplateHpInfo {
  /** 模板生命（已乘类型倍率） */
  hp: number;
  /** 倍率前的基础生命 */
  baseHp: number;
  /** 库内样本数量（0 表示按手册公式兜底） */
  count: number;
  source: "library" | "formula" | "none";
}

/** 模板生命：怪物库同级（±1 兜底）标准怪生命中位 × 类型倍率；无样本时按职能生命公式（体质取次要属性推算） */
export function templateHp(library: CombatantStats[], level: number, role: string | undefined, tier: MonsterTier): TemplateHpInfo {
  const lv = clampLevel(level);
  const usable = (library ?? []).filter((m) => isTemplateSample(m) && m.maxHp > 0);
  const pick = (window: number, useRole: boolean) => usable.filter((m) => Math.abs((m.level ?? 0) - lv) <= window && (!useRole || roleMatches(m, role)));
  let hit = pick(0, true);
  if (hit.length < 3) hit = pick(1, true);
  if (hit.length < 3) hit = pick(1, false);
  if (hit.length < 3) hit = pick(2, true);
  if (hit.length < 3) hit = pick(2, false);
  if (hit.length > 0) {
    const baseHp = medianOf(hit.map((m) => m.maxHp));
    return { hp: Math.round(baseHp * tierHpMult(tier, lv)), baseHp, count: hit.length, source: "library" };
  }
  const rk = roleKey(role);
  const formula = ROLE_HP[rk] ?? { base: 8, per: 8 };
  const baseHp = formula.base + templateConMod(lv) + formula.per * lv;
  return { hp: Math.round(baseHp * tierHpMult(tier, lv)), baseHp, count: 0, source: "formula" };
}

/* ---------------- 模板推演（一只/多只同型怪 vs 玩家队伍） ---------------- */

export interface EvalPlayerResult {
  cid: string;
  name: string;
  maxHp: number;
  /** 每轮期望输出（已计有效输出率） */
  dpr: Record<EvalScenarioId, number | null>;
  /** 单人击杀模板怪（一只）所需轮数 */
  killRounds: Record<EvalScenarioId, number | null>;
  /** 全部模板怪每轮对 TA 的期望伤害（已计数量与怪物有效行动率） */
  taken: Record<EvalScenarioId, number | null>;
  /** 单只模板怪的每轮期望伤害（爆发/1v1 用） */
  takenSingle: Record<EvalScenarioId, number | null>;
  /** 承受全部模板怪攻击可撑轮数 */
  surviveRounds: Record<EvalScenarioId, number | null>;
  /** 1v1 对单只模板怪的风险档（基准情景） */
  risk: EvalRisk;
}

export interface EvaluateTemplateInput {
  pcs: Combatant[];
  library: CombatantStats[];
  level: number;
  role?: string;
  tier: MonsterTier;
  boosts: DefenseKey[];
  /** 同型模板怪物数量（默认 1） */
  count?: number;
  /** 手动覆盖生命（单只，null/undefined 用模板自动值） */
  hpOverride?: number | null;
  playerCoverage?: number;
  monsterCoverage?: number;
  teamEfficiency?: number;
  monsterEfficiency?: number;
  doubleRoll?: boolean;
}

export interface EvalTemplateResult {
  defenses: MonsterDefenses;
  /** 单只模板怪生命 */
  hp: number;
  hpAuto: number;
  hpSource: TemplateHpInfo["source"];
  hpSampleCount: number;
  /** 同型怪数量与总生命 */
  count: number;
  totalHp: number;
  attackSampleCount: number;
  attackSampleNames: string[];
  attackSource: "library" | "table";
  players: EvalPlayerResult[];
  teamDpr: Record<EvalScenarioId, number>;
  teamKillRounds: Record<EvalScenarioId, number | null>;
}

function emptyScenarios(): Record<EvalScenarioId, number | null> {
  return { optimistic: null, baseline: null, pessimistic: null };
}

function riskOf(killRounds: number | null, takenSingle: number | null, surviveSingle: number | null): EvalRisk {
  if (takenSingle === null) return "na";
  if (killRounds === null) return "danger";
  if (surviveSingle === null) return "safe";
  return killRounds / surviveSingle <= 0.6 ? "safe" : killRounds / surviveSingle <= 1 ? "strained" : "danger";
}

/**
 * 模板推演的确定性计算：给定玩家、怪物库与模板参数（等级/职能/类型/数量），输出：
 *  - 每名玩家对模板怪的每轮期望输出与单人击杀轮数（三档情景）
 *  - 全部模板怪集火每名玩家的每轮期望伤害与可撑轮数（三档情景）
 *  - 全队集火清空模板怪群的轮数
 * 不模拟走位/控制链/治疗，也不随机采样；策略折损用显式系数由 DM 调整。
 */
export function evaluateTemplate(input: EvaluateTemplateInput): EvalTemplateResult {
  const { pcs, library } = input;
  const lv = clampLevel(input.level);
  const count = Math.max(1, Math.min(20, Math.round(input.count ?? 1)));
  const defenses = templateDefenses(input);
  const hpInfo = templateHp(library, lv, input.role, input.tier);
  const hp = input.hpOverride && input.hpOverride > 0 ? Math.round(input.hpOverride) : hpInfo.hp;
  const sampleSet = templateAttackSamples(library, lv, input.role);
  const samples = sampleSet.monsters.map((m) => ({
    attacks: m.attacks,
    models: (m.attacks ?? []).map((a) => buildAttackModel(a, m.attacks)),
  }));
  const fallbackAtk = templateAttackFallback(lv, input.role);
  const monsterSide: { attacks: AttackOption[]; models: AttackModel[] }[] =
    samples.length > 0 ? samples : [{ attacks: [fallbackAtk], models: [buildAttackModel(fallbackAtk, [fallbackAtk])] }];
  const attackSource: "library" | "table" = samples.length > 0 ? "library" : "table";
  const target = { ac: defenses.ac, fort: defenses.fort, ref: defenses.ref, will: defenses.will };
  const pCov = clamp01(input.playerCoverage ?? 0);
  const mCov = clamp01(input.monsterCoverage ?? 0);
  const eta = Math.max(0.1, Math.min(1, input.teamEfficiency ?? 1));
  const mEta = clamp01(input.monsterEfficiency ?? 1);

  const players: EvalPlayerResult[] = pcs.map((pc) => {
    const models = (pc.attacks ?? []).map((a) => buildAttackModel(a, pc.attacks ?? []));
    const res: EvalPlayerResult = {
      cid: pc.cid,
      name: pc.name,
      maxHp: pc.maxHp,
      dpr: emptyScenarios(),
      killRounds: emptyScenarios(),
      taken: emptyScenarios(),
      takenSingle: emptyScenarios(),
      surviveRounds: emptyScenarios(),
      risk: "na",
    };
    for (const sc of EVAL_SCENARIOS) {
      const atk = bestExpectedWithCoverage(pc, models, target, {
        mod: sc.playerMod,
        damageScale: sc.playerDamageScale,
        coverage: pCov,
        doubleRoll: input.doubleRoll,
      });
      const dpr = atk ? atk.expected * eta : null;
      res.dpr[sc.id] = dpr;
      res.killRounds[sc.id] = dpr !== null && dpr > 0.05 && hp > 0 ? hp / dpr : null;

      const vals: number[] = [];
      for (const s of monsterSide) {
        const o = bestExpectedWithCoverage({ attacks: s.attacks }, s.models, targetOf(pc), {
          mod: sc.monsterMod,
          damageScale: sc.monsterDamageScale,
          coverage: mCov,
          doubleRoll: input.doubleRoll,
        });
        if (o) vals.push(o.expected);
      }
      if (vals.length > 0) {
        const single = medianOf(vals) * mEta;
        const taken = single * count;
        res.takenSingle[sc.id] = single;
        res.taken[sc.id] = taken;
        res.surviveRounds[sc.id] = taken > 0.05 && pc.maxHp > 0 ? pc.maxHp / taken : null;
      }
    }
    const surviveSingle = res.takenSingle.baseline !== null && res.takenSingle.baseline! > 0.05 ? res.maxHp / res.takenSingle.baseline! : null;
    res.risk = riskOf(res.killRounds.baseline, res.takenSingle.baseline, surviveSingle);
    return res;
  });

  const teamDpr: Record<EvalScenarioId, number> = { optimistic: 0, baseline: 0, pessimistic: 0 };
  for (const p of players) {
    for (const sc of EVAL_SCENARIOS) {
      if (p.dpr[sc.id] !== null) teamDpr[sc.id] += p.dpr[sc.id]!;
    }
  }
  const totalHp = hp * count;
  const teamKillRounds = emptyScenarios();
  for (const sc of EVAL_SCENARIOS) {
    teamKillRounds[sc.id] = teamDpr[sc.id] > 0.05 && totalHp > 0 ? totalHp / teamDpr[sc.id] : null;
  }

  return {
    defenses,
    hp,
    hpAuto: hpInfo.hp,
    hpSource: hpInfo.source,
    hpSampleCount: hpInfo.count,
    count,
    totalHp,
    attackSampleCount: samples.length,
    attackSampleNames: sampleSet.names,
    attackSource,
    players,
    teamDpr,
    teamKillRounds,
  };
}

/* ---------------- 遭遇等级与 XP 预算（《城主手册·第四章》） ---------------- */

/** 怪物类型相对标准怪物的 XP 倍率：杂兵 1/4、精英 2、强者（独战）5、标准 1 */
export function tierXpFactor(tier?: string): number {
  const t = tier ?? "";
  if (/杂兵/.test(t)) return 0.25;
  if (/精英/.test(t)) return 2;
  if (/强者|独战|独行|solo/i.test(t)) return 5;
  return 1;
}

/** 单只怪物 XP：优先使用卡面 XP；缺省按等级标准 XP × 类型倍率 */
export function monsterXp(c: Pick<CombatantStats, "level" | "tier" | "xp">): number {
  if (typeof c.xp === "number" && c.xp > 0) return c.xp;
  if (typeof c.level === "number" && c.level >= 1) {
    const lv = clampLevel(c.level);
    return Math.round((STANDARD_XP[lv] ?? 0) * tierXpFactor(c.tier));
  }
  return 0;
}

export function encounterXp(monsters: Pick<CombatantStats, "level" | "tier" | "xp">[]): number {
  return (monsters ?? []).reduce((s, m) => s + monsterXp(m), 0);
}

/**
 * 遭遇等级：把总 XP 摊到队伍人数，取「标准怪 XP ≤ 人均 XP」的最高等级。
 * （《城主手册·确定XP奖励》：5 人 2,200 XP 不足 10 级预算 2,500 → 视为 9 级遭遇，2,000 XP。）
 */
export function encounterLevelFromXp(totalXp: number, partySize: number): number | null {
  if (!(totalXp > 0) || !(partySize > 0)) return null;
  const perPc = totalXp / partySize;
  let el = 0;
  for (let lv = 1; lv <= 40; lv++) {
    if ((STANDARD_XP[lv] ?? Infinity) <= perPc + 1e-6) el = lv;
  }
  return el;
}

/** 与遭遇等级对应的标准 XP 预算（同级标准怪 XP × 队伍人数） */
export function encounterBudget(level: number, partySize: number): number {
  return (STANDARD_XP[clampLevel(level)] ?? 0) * Math.max(0, partySize);
}

export type DifficultyKey = "trivial" | "easy" | "standard" | "hard" | "deadly" | "na";

export interface DifficultyVerdict {
  key: DifficultyKey;
  label: string;
  hint: string;
}

/**
 * 难度分档（《城主手册·第四章·遭遇组件 / 遭遇模板》）：
 * 简单 = 队伍等级 −1～−2；标准 = 同级或 +1；困难 = +2～+4；更低为「很简单」、+5 起为「超纲」。
 */
export function difficultyOf(encounterLv: number | null, partyLevel: number | null): DifficultyVerdict {
  if (encounterLv === null || partyLevel === null || partyLevel <= 0) {
    return { key: "na", label: "无法判断", hint: "缺少遭遇 XP 或队伍等级" };
  }
  const d = encounterLv - partyLevel;
  if (d <= -3) return { key: "trivial", label: "很简单", hint: "遭遇等级比队伍低 3 级以上：几乎不消耗资源" };
  if (d <= -1) return { key: "easy", label: "简单", hint: "遭遇等级比队伍低 1～2 级" };
  if (d <= 1) return { key: "standard", label: "标准", hint: "遭遇等级与队伍同级或高 1 级" };
  if (d <= 4) return { key: "hard", label: "困难", hint: "遭遇等级比队伍高 2～4 级" };
  return { key: "deadly", label: "超纲", hint: "遭遇等级比队伍高 5 级以上，有灭团风险" };
}

/** 队伍等级：取有等级棋子的中位数（3 人及以上比平均数更稳） */
export function partyLevelOf(pcs: Pick<CombatantStats, "level">[]): number | null {
  const lv = (pcs ?? []).map((p) => p.level).filter((n): n is number => typeof n === "number" && n > 0);
  if (lv.length === 0) return null;
  return clampLevel(medianOf(lv));
}

/* ---------------- 整场遭遇评估（用实际布置的棋子） ---------------- */

export interface EncounterEvalInput {
  pcs: Combatant[];
  monsters: Combatant[];
  playerCoverage?: number;
  monsterCoverage?: number;
  teamEfficiency?: number;
  monsterEfficiency?: number;
  doubleRoll?: boolean;
}

export interface EncounterPcResult {
  cid: string;
  name: string;
  maxHp: number;
  /** 每轮输出：取对当前怪物中期望最高者（已计有效输出率） */
  dpr: Record<EvalScenarioId, number | null>;
  targetName?: string;
  /** 全部怪物每轮集火此人的期望伤害合计 */
  taken: Record<EvalScenarioId, number | null>;
  /** 单只怪物对 TA 的每轮最高期望（判断单轮爆发） */
  takenSingle: Record<EvalScenarioId, number | null>;
  /** 被全部怪物集火可撑轮数 */
  surviveRounds: Record<EvalScenarioId, number | null>;
  /** 基准情景：在队伍清场前先被集火打倒 */
  downedBeforeClear: boolean;
  /** 1v1 对单只最强怪的粗风险档 */
  risk: EvalRisk;
}

export interface EncounterMonsterResult {
  cid: string;
  name: string;
  level: number | null;
  tier: string;
  role: string;
  xp: number;
  maxHp: number;
  ac: number;
  fort: number;
  ref: number;
  will: number;
  /** 基准情景：全队每轮对这只怪的最佳输出合计 */
  teamDpr: number | null;
  /** 全队打掉这只怪所需轮数 */
  killRounds: number | null;
  /** 基准情景：这只怪每轮最能威胁的玩家 */
  threatTo: string | null;
  threatDamage: number | null;
  /** 威胁目标每轮受到的伤害占其生命比例 */
  threatRatio: number | null;
  /** 可用攻击数 / 可计算攻击数 */
  attackCount: number;
}

export interface EncounterEvalResult {
  partyLevel: number | null;
  xpTotal: number;
  encounterLevel: number | null;
  budgetAtLevel: number | null;
  difficulty: DifficultyVerdict;
  totalMonsterHp: number;
  teamDpr: Record<EvalScenarioId, number>;
  teamKillRounds: Record<EvalScenarioId, number | null>;
  players: EncounterPcResult[];
  monsters: EncounterMonsterResult[];
  /** 基准情景下最危险的人（集火承伤 / 生命 最高） */
  focusCid: string | null;
  focusName: string | null;
  focusTaken: Record<EvalScenarioId, number | null>;
  focusSurviveRounds: Record<EvalScenarioId, number | null>;
  /** 全部怪物一轮集火能否直接打倒最脆者（基准期望口径，不含先手） */
  burstRisk: boolean;
  /** 基准情景下清场前会先被集火打倒的人数 */
  downedBeforeClear: number;
  /** 无法计算的原因（面向界面直接展示） */
  issues: string[];
}

function modelsOf(c: Pick<Combatant, "attacks">): AttackModel[] {
  return (c.attacks ?? []).map((a) => buildAttackModel(a, c.attacks ?? []));
}

function fmtIssueName(c: Pick<Combatant, "name">): string {
  return (c.name || "未命名").replace(/\{\{[^}]*\}\}/g, "").trim() || "未命名";
}

/**
 * 用当前遭遇里实际布置的棋子做确定性评估：
 *  - 遭遇 XP 总表与遭遇等级 vs 队伍等级 → 难度档
 *  - 全队集火清空所有怪物生命所需的轮数（三档情景）
 *  - 每名玩家被全部怪物集火每轮承伤与可撑轮数；找出最危险的人
 *  - 逐只怪物的清场轮数与被谁威胁
 * 所有数值只来自棋子数据 + 显式假设；缺攻击/缺数据时返回 null 并写进 issues，不按 0 处理。
 */
export function evaluateEncounter(input: EncounterEvalInput): EncounterEvalResult {
  const pcs = input.pcs ?? [];
  const monsters = input.monsters ?? [];
  const pCov = clamp01(input.playerCoverage ?? 0);
  const mCov = clamp01(input.monsterCoverage ?? 0);
  const eta = Math.max(0.1, Math.min(1, input.teamEfficiency ?? 1));
  const mEta = clamp01(input.monsterEfficiency ?? 1);
  const doubleRoll = !!input.doubleRoll;

  const pcModels = new Map(pcs.map((p) => [p.cid, modelsOf(p)]));
  const mModels = new Map(monsters.map((m) => [m.cid, modelsOf(m)]));

  const xpTotal = encounterXp(monsters);
  const partyLevel = partyLevelOf(pcs);
  const encounterLevel = pcs.length > 0 ? encounterLevelFromXp(xpTotal, pcs.length) : null;
  const difficulty = difficultyOf(encounterLevel, partyLevel);
  const budgetAtLevel = encounterLevel !== null && pcs.length > 0 ? encounterBudget(encounterLevel, pcs.length) : null;
  const totalMonsterHp = monsters.reduce((s, m) => s + Math.max(0, m.maxHp || 0), 0);

  // ---- 玩家输出与承伤 ----
  const players: EncounterPcResult[] = pcs.map((pc) => {
    const models = pcModels.get(pc.cid) ?? [];
    const res: EncounterPcResult = {
      cid: pc.cid,
      name: pc.name,
      maxHp: pc.maxHp,
      dpr: emptyScenarios(),
      taken: emptyScenarios(),
      takenSingle: emptyScenarios(),
      surviveRounds: emptyScenarios(),
      downedBeforeClear: false,
      risk: "na",
    };
    let bestTargetName: string | undefined;
    let bestTargetHp = 0;
    for (const sc of EVAL_SCENARIOS) {
      let best: { expected: number; name: string; hp: number } | null = null;
      for (const m of monsters) {
        const o = bestExpectedWithCoverage(pc, models, targetOf(m), {
          mod: sc.playerMod,
          damageScale: sc.playerDamageScale,
          coverage: pCov,
          doubleRoll,
        });
        if (o && (!best || o.expected > best.expected)) best = { expected: o.expected, name: fmtIssueName(m), hp: m.maxHp };
      }
      res.dpr[sc.id] = best ? best.expected * eta : null;
      if (sc.id === "baseline" && best) {
        bestTargetName = best.name;
        bestTargetHp = best.hp;
      }
      let sum = 0;
      let single = 0;
      let any = false;
      for (const m of monsters) {
        const o = bestExpectedWithCoverage(m, mModels.get(m.cid) ?? [], targetOf(pc), {
          mod: sc.monsterMod,
          damageScale: sc.monsterDamageScale,
          coverage: mCov,
          doubleRoll,
        });
        if (!o) continue;
        any = true;
        const v = o.expected * mEta;
        sum += v;
        if (v > single) single = v;
      }
      if (any) {
        res.taken[sc.id] = sum;
        res.takenSingle[sc.id] = single;
        res.surviveRounds[sc.id] = sum > 0.05 && pc.maxHp > 0 ? pc.maxHp / sum : null;
      }
    }
    res.targetName = bestTargetName;
    const killOne = res.dpr.baseline !== null && res.dpr.baseline! > 0.05 && bestTargetHp > 0 ? bestTargetHp / res.dpr.baseline! : null;
    const surviveOne = res.takenSingle.baseline !== null && res.takenSingle.baseline! > 0.05 && pc.maxHp > 0 ? pc.maxHp / res.takenSingle.baseline! : null;
    res.risk = riskOf(killOne, res.takenSingle.baseline, surviveOne);
    return res;
  });

  // ---- 全队集火 ----
  const teamDpr: Record<EvalScenarioId, number> = { optimistic: 0, baseline: 0, pessimistic: 0 };
  let anyPlayerComputable = false;
  for (const p of players) {
    for (const sc of EVAL_SCENARIOS) {
      if (p.dpr[sc.id] !== null) {
        teamDpr[sc.id] += p.dpr[sc.id]!;
        anyPlayerComputable = true;
      }
    }
  }
  const teamKillRounds = emptyScenarios();
  for (const sc of EVAL_SCENARIOS) {
    teamKillRounds[sc.id] = monsters.length > 0 && teamDpr[sc.id] > 0.05 && totalMonsterHp > 0 ? totalMonsterHp / teamDpr[sc.id] : null;
  }

  // ---- 逐只怪物 ----
  const monsterResults: EncounterMonsterResult[] = monsters.map((m) => {
    const mm = mModels.get(m.cid) ?? [];
    let teamDprBase = 0;
    let teamComputable = false;
    for (const pc of pcs) {
      const o = bestExpectedWithCoverage(pc, pcModels.get(pc.cid) ?? [], targetOf(m), {
        mod: 0,
        damageScale: 1,
        coverage: pCov,
        doubleRoll,
      });
      if (o) {
        teamDprBase += o.expected * eta;
        teamComputable = true;
      }
    }
    let threatTo: string | null = null;
    let threatDamage: number | null = null;
    let threatRatio: number | null = null;
    for (const pc of pcs) {
      const o = bestExpectedWithCoverage(m, mm, targetOf(pc), { mod: 0, damageScale: 1, coverage: mCov, doubleRoll });
      if (!o) continue;
      const v = o.expected * mEta;
      const ratio = pc.maxHp > 0 ? v / pc.maxHp : 0;
      if (threatRatio === null || ratio > threatRatio) {
        threatTo = pc.name;
        threatDamage = v;
        threatRatio = ratio;
      }
    }
    const computableAttacks = (m.attacks ?? []).filter((a) => buildAttackModel(a, m.attacks ?? []).damaging).length;
    return {
      cid: m.cid,
      name: fmtIssueName(m),
      level: typeof m.level === "number" ? m.level : null,
      tier: m.tier ?? "",
      role: m.role ?? "",
      xp: monsterXp(m),
      maxHp: m.maxHp,
      ac: m.ac,
      fort: m.fort,
      ref: m.ref,
      will: m.will,
      teamDpr: teamComputable ? teamDprBase : null,
      killRounds: teamComputable && teamDprBase > 0.05 && m.maxHp > 0 ? m.maxHp / teamDprBase : null,
      threatTo,
      threatDamage,
      threatRatio,
      attackCount: computableAttacks,
    };
  });

  // ---- 最危险的人 ----
  let focus: EncounterPcResult | null = null;
  let focusPressure = -1;
  for (const p of players) {
    const taken = p.taken.baseline;
    if (taken === null) continue;
    const pressure = taken / Math.max(1, p.maxHp);
    if (pressure > focusPressure) {
      focusPressure = pressure;
      focus = p;
    }
  }
  const burstRisk = players.some((p) => p.taken.baseline !== null && p.maxHp > 0 && p.taken.baseline! >= p.maxHp);

  const clear = teamKillRounds.baseline;
  let downed = 0;
  for (const p of players) {
    const sr = p.surviveRounds.baseline;
    p.downedBeforeClear = clear !== null && sr !== null && sr < clear;
    if (p.downedBeforeClear) downed++;
  }

  // ---- 数据缺口说明 ----
  const issues: string[] = [];
  if (pcs.length === 0) issues.push("没有玩家棋子：先布置玩家角色才能估算承伤与风险");
  if (monsters.length === 0) issues.push("没有怪物棋子：先布置怪物才能估算清场轮数与火力");
  const noAtkPcs = pcs.filter((p) => (pcModels.get(p.cid) ?? []).every((m) => !m.damaging)).map(fmtIssueName);
  if (noAtkPcs.length > 0) issues.push(`这些玩家没有可自动计算的攻击：${noAtkPcs.join("、")}（输出记为无法估算，未按 0 计）`);
  const noAtkMonsters = monsters.filter((m) => !(mModels.get(m.cid) ?? []).some((x) => x.damaging)).map(fmtIssueName);
  if (noAtkMonsters.length > 0) issues.push(`这些怪物没有可自动计算的攻击：${noAtkMonsters.join("、")}（其威胁未计入每轮伤害）`);
  if (pcs.length > 0 && monsters.length > 0 && !anyPlayerComputable) issues.push("玩家侧没有可用于估算的伤害攻击");
  if (partyLevel === null && pcs.length > 0) issues.push("玩家棋子缺少等级：无法判断遭遇等级是否合适");

  return {
    partyLevel,
    xpTotal,
    encounterLevel,
    budgetAtLevel,
    difficulty,
    totalMonsterHp,
    teamDpr,
    teamKillRounds,
    players,
    monsters: monsterResults,
    focusCid: focus?.cid ?? null,
    focusName: focus ? fmtIssueName(focus) : null,
    focusTaken: focus ? { ...focus.taken } : emptyScenarios(),
    focusSurviveRounds: focus ? { ...focus.surviveRounds } : emptyScenarios(),
    burstRisk,
    downedBeforeClear: downed,
    issues,
  };
}

/**
 * 难度杠杆：按《城主手册·第十章·提高或降低等级》克隆一只怪物并升降 ±1 级。
 * 每 +1 级：攻击检定、AC 与强韧/反射/意志各 +1，生命按职能每级成长（蛮战 10、其余 8/6）；
 * 每 +2 级伤害 +1 在 ±1 级杠杆里不体现（注明）。
 */
export function adjustMonsterLevel(monster: Combatant, delta: number): Combatant {
  const lv = monster.level;
  if (typeof lv !== "number" || !Number.isFinite(lv) || delta === 0) return monster;
  const next = clampLevel(lv + delta);
  const applied = next - lv;
  if (applied === 0) return monster;
  const rk = roleKey(monster.role);
  const per = (ROLE_HP[rk] ?? { per: 8 }).per;
  const maxHp = Math.max(1, Math.round(monster.maxHp + applied * per));
  return {
    ...monster,
    level: next,
    ac: monster.ac + applied,
    fort: monster.fort + applied,
    ref: monster.ref + applied,
    will: monster.will + applied,
    maxHp,
    hp: Math.min(monster.hp ?? maxHp, maxHp),
    bloodied: Math.ceil(maxHp / 2),
    xp: undefined,
    attacks: (monster.attacks ?? []).map((a) => (a.attack === null ? a : { ...a, attack: a.attack + applied })),
  };
}
