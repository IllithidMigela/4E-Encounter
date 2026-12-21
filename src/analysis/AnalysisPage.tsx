/**
 * 演算（备团分析）整页视图。
 * 入口与「遭遇流」同级：在遭遇中出现在左侧导航底部。
 * 口径：按当前遭遇里已布置的棋子分组（玩家 / 怪物），统计
 *   - 每组关键数据与能力标签
 *   - 怪物 → 玩家、玩家 → 怪物的命中概率矩阵
 *   - 单次攻击的期望伤害、每轮输出与击杀所需轮数
 *   - 角色能力（职业/属性/威能/专长/装备）与怪物能力标签
 *   - 先攻先手概率（《法师手册·附录1：先攻》）
 * 纯计算见 ./calc.ts；本页只负责展示与交互。
 */
import { Fragment, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { Combatant, CombatantStats, DefenseKey } from "../types";
import { DEFENSE_LABEL } from "../types";
import {
  CAPABILITY_META,
  SCENARIOS,
  bestAttackAgainst,
  buildAttackModel,
  defenseOf,
  expectedDamage,
  extractCapabilities,
  groupSummary,
  hitChance,
  initiativeWinProb,
  neededLabel,
  pct,
  roundsToDefeat,
  scenarioById,
  type AttackModel,
  type CapabilityHit,
  type HitChance,
  type RollOptions,
} from "./calc";
import {
  MONSTER_ROLES,
  adjustMonsterLevel,
  allowedBoostCount,
  evaluateEncounter,
  evaluateTemplate,
  normalizeBoosts,
  roleKey,
  type EncounterEvalResult,
  type EvalPlayerResult,
  type EvalRisk,
  type EvalTemplateResult,
  type MonsterTier,
} from "./assess";
import "./analysis.css";

export interface AnalysisPageProps {
  encounterName: string;
  combatants: Combatant[];
  /** 怪物库（用于按等级/职能取模板样本；缺省时评估页只算玩家侧输出） */
  library?: CombatantStats[];
  /** 把演算页里编辑好的怪物卡写回当前遭遇（cid 为遭遇内棋子 id，groupValues 存在时批量应用到同名怪物） */
  onApplyToEncounter?: (cid: string, patch: Partial<Combatant>, groupValues?: string[]) => void;
  onBack: () => void;
}

type Tab = "assess" | "overview" | "hit" | "damage" | "abilities" | "init";
type Dir = "m2p" | "p2m";

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "assess", label: "评估", icon: "insights" },
  { id: "overview", label: "总览", icon: "dashboard" },
  { id: "hit", label: "命中概率", icon: "track_changes" },
  { id: "damage", label: "伤害期望", icon: "swords" },
  { id: "abilities", label: "能力一览", icon: "category" },
  { id: "init", label: "先攻", icon: "speed" },
];

/** 去掉卡面名里的 TiddlyWiki 图像占位（如 {{$:/dnd/images/area}}） */
function cleanName(name: string): string {
  return (name ?? "").replace(/\{\{[^}]*\}\}/g, "").trim() || "未命名";
}

function fmt(v: number, digits = 1): string {
  const r = Number(v.toFixed(digits));
  return Number.isInteger(r) ? String(r) : r.toFixed(digits);
}

function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

function probCellStyle(p: number): CSSProperties {
  const a = Math.max(0, Math.min(1, p));
  return { background: `rgba(179, 38, 30, ${(a * 0.26).toFixed(3)})` };
}

interface SideView {
  cid: string;
  /** 该棋子的全部攻击模型（与 attacks 同序） */
  models: AttackModel[];
}

function modelMeta(m: AttackModel): string {
  const seg = m.segments[0];
  const bonus = m.attackBonus;
  const def = seg ? DEFENSE_LABEL[seg.defense] : "";
  const parts: string[] = [];
  parts.push(bonus === null ? (seg?.attackVar ? "加值随等级" : "无攻击骰") : `${signed(bonus)} vs ${def}`);
  const n = m.segments.length;
  if (n > 1) parts.push(`${n} 段`);
  return parts.join(" · ");
}

import Duel from "./Duel";

export default function AnalysisPage(props: AnalysisPageProps) {
  const [legacy,setLegacy] = useState(false);
  return legacy ? <Legacy {...props} onBack={()=>setLegacy(false)} /> : <Duel {...props} apply={props.onApplyToEncounter} legacy={()=>setLegacy(true)} />;
}

function Legacy({ encounterName, combatants, library = [], onBack }: AnalysisPageProps) {
  const [tab, setTab] = useState<Tab>("assess");
  const [dir, setDir] = useState<Dir>("m2p");
  const [scenarioId, setScenarioId] = useState("none");
  const [doubleRoll, setDoubleRoll] = useState(false);
  const [take10, setTake10] = useState(false);

  const pcs = useMemo(() => combatants.filter((c) => c.kind === "pc"), [combatants]);
  const monsters = useMemo(() => combatants.filter((c) => c.kind !== "pc"), [combatants]);

  const views = useMemo(() => {
    const map = new Map<string, SideView>();
    for (const c of combatants) {
      map.set(c.cid, { cid: c.cid, models: (c.attacks ?? []).map((a) => buildAttackModel(a, c.attacks ?? [])) });
    }
    return map;
  }, [combatants]);

  const scenario = scenarioById(scenarioId);
  const opts: RollOptions = { mod: scenario.mod, doubleRoll };

  const attackers = dir === "m2p" ? monsters : pcs;
  const defenders = dir === "m2p" ? pcs : monsters;
  const attackerLabel = dir === "m2p" ? "怪物" : "玩家";
  const defenderLabel = dir === "m2p" ? "玩家" : "怪物";

  const capsByCid = useMemo(() => {
    const map = new Map<string, CapabilityHit[]>();
    for (const c of combatants) map.set(c.cid, extractCapabilities(c.attacks ?? []));
    return map;
  }, [combatants]);

  return (
    <div className="an-page">
      <header className="an-page-head">
        <div className="an-page-titlewrap">
          <h1 className="an-page-title">演算</h1>
          <span className="an-page-sub">
            {encounterName} · 玩家 {pcs.length} 人 / 怪物 {monsters.length} 只 · 备团估算，结算以实际掷骰为准
          </span>
        </div>
        <div className="an-page-actions">
          <button className="md-btn" onClick={onBack}>
            <span className="material-symbols-outlined">arrow_back</span>
            返回新版
          </button>
        </div>
      </header>

      <div className="an-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={"an-tab" + (tab === t.id ? " on" : "")}
            onClick={() => setTab(t.id)}
          >
            <span className="material-symbols-outlined">{t.icon}</span>
            {t.label}
          </button>
        ))}
      </div>

      <div className="an-body">
        {combatants.length === 0 ? (
          <div className="an-empty an-empty--page">
            <span className="material-symbols-outlined">calculate</span>
            <div className="an-empty-title">本场遭遇还没有棋子</div>
            <p>先回到遭遇里布置玩家与怪物棋子，再打开演算查看命中概率、伤害期望与能力。</p>
            <button className="md-btn" onClick={onBack}>返回新版</button>
          </div>
        ) : tab === "assess" ? (
          <AssessmentTab pcs={pcs} monsters={monsters} library={library} />
        ) : tab === "overview" ? (
          <OverviewTab pcs={pcs} monsters={monsters} views={views} capsByCid={capsByCid} onOpenTab={setTab} />
        ) : tab === "hit" ? (
          <HitTab
            dir={dir}
            onDir={setDir}
            attackers={attackers}
            defenders={defenders}
            views={views}
            opts={opts}
            scenarioId={scenarioId}
            onScenario={setScenarioId}
            doubleRoll={doubleRoll}
            onDoubleRoll={setDoubleRoll}
            attackerLabel={attackerLabel}
            defenderLabel={defenderLabel}
          />
        ) : tab === "damage" ? (
          <DamageTab
            dir={dir}
            onDir={setDir}
            attackers={attackers}
            defenders={defenders}
            views={views}
            opts={opts}
            scenarioId={scenarioId}
            onScenario={setScenarioId}
            doubleRoll={doubleRoll}
            onDoubleRoll={setDoubleRoll}
            attackerLabel={attackerLabel}
            defenderLabel={defenderLabel}
          />
        ) : tab === "abilities" ? (
          <AbilitiesTab pcs={pcs} monsters={monsters} capsByCid={capsByCid} views={views} />
        ) : (
          <InitTab pcs={pcs} monsters={monsters} take10={take10} onTake10={setTake10} />
        )}
      </div>
    </div>
  );
}

/* ---------------- 评估（一眼结论 + 确定性推演） ---------------- */

const DEFENSE_ORDER: DefenseKey[] = ["ac", "fort", "ref", "will"];
const TIER_OPTIONS: { id: MonsterTier; label: string }[] = [
  { id: "normal", label: "普通" },
  { id: "elite", label: "精英" },
  { id: "solo", label: "独战" },
];
const TIER_LABEL: Record<MonsterTier, string> = { normal: "普通", elite: "精英", solo: "独战" };
const RISK_META: Record<EvalRisk, { label: string; cls: string; hint: string }> = {
  safe: { label: "安全", cls: "safe", hint: "1v1 约 0.6 倍被击倒时间以内就能打死怪物" },
  strained: { label: "吃力", cls: "strained", hint: "1v1 能打死怪物，但基本要扛到快倒下" },
  danger: { label: "危险", cls: "danger", hint: "1v1 在打死怪物前会先被击倒" },
  na: { label: "—", cls: "na", hint: "缺少怪物攻击样本，无法评估 1v1 风险" },
};

/** 精英 = AC 固定 + 从强韧/反射/意志再选 2 项；独战 = 全部 4 项；普通无 */
function defaultBoostsFor(tier: MonsterTier): DefenseKey[] {
  return tier === "elite" ? ["ac", "fort", "ref"] : tier === "solo" ? [...DEFENSE_ORDER] : [];
}

function pickExtraBoost(tier: MonsterTier, cur: DefenseKey[], k: DefenseKey): DefenseKey[] {
  if (tier !== "elite" || k === "ac") return cur;
  if (cur.includes(k)) return cur;
  const extras = cur.filter((x) => x !== "ac");
  const next: DefenseKey[] = extras.length < 2 ? [...cur, k] : ["ac", extras[extras.length - 1], k];
  return normalizeBoosts(tier, next);
}

function templateFromEncounter(monsters: Combatant[]): { level: number; role: string; tier: MonsterTier; boosts: DefenseKey[] } {
  const m = monsters[0];
  const lv = typeof m?.level === "number" && m.level > 0 ? Math.min(30, Math.round(m.level)) : 5;
  const rk = roleKey(m?.role);
  const role = (MONSTER_ROLES as readonly string[]).includes(rk) ? rk : "";
  const rawTier = m?.tier ?? "";
  const tier: MonsterTier = rawTier === "精英" ? "elite" : /强者|独战|独行/.test(rawTier) ? "solo" : "normal";
  return { level: lv, role, tier, boosts: defaultBoostsFor(tier) };
}

function ceilRound(v: number | null): number | null {
  if (v === null || !Number.isFinite(v)) return null;
  return Math.max(1, Math.ceil(v - 1e-9));
}

function roundSpan(a: number | null, b: number | null): string {
  const lo = ceilRound(a);
  const hi = ceilRound(b);
  if (lo === null || hi === null) return "—";
  return lo === hi ? `${lo} 轮` : `${lo}–${hi} 轮`;
}

function numSpan(a: number | null, b: number | null): string {
  if (a === null || b === null) return "—";
  const lo = Math.round(Math.min(a, b));
  const hi = Math.round(Math.max(a, b));
  return lo === hi ? String(lo) : `${lo}–${hi}`;
}

function RangeField({
  label,
  value,
  min,
  max,
  step,
  onChange,
  suffix = "%",
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  suffix?: string;
  hint?: string;
}) {
  return (
    <label className="an-range-field" title={hint}>
      <span className="an-range-top">
        <span>{label}</span>
        <b>
          {value}
          {suffix}
        </b>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

interface VerdictCard {
  k: string;
  icon: string;
  label: string;
  value: string;
  sub: string;
  tone?: "ok" | "warn" | "danger" | "neutral";
}

function VerdictHero({ headline, cards, issues }: { headline: string; cards: VerdictCard[]; issues: string[] }) {
  return (
    <section className="an-verdict an-hero">
      <div className="an-verdict-icon">
        <span className="material-symbols-outlined">lightbulb</span>
      </div>
      <div className="an-verdict-body">
        <h2>一眼结论</h2>
        <p className="an-hero-sentence">{headline}</p>
        <div className="an-conc-grid">
          {cards.map((c) => (
            <div key={c.k} className={"an-conc an-conc--" + (c.tone ?? "neutral")}>
              <div className="an-conc-top">
                <span className="material-symbols-outlined">{c.icon}</span>
                <span>{c.label}</span>
              </div>
              <div className="an-conc-value">{c.value}</div>
              <div className="an-conc-sub">{c.sub}</div>
            </div>
          ))}
        </div>
        {issues.length > 0 && (
          <ul className="an-issues">
            {issues.map((t, i) => (
              <li key={i}>
                <span className="material-symbols-outlined">error</span>
                {t}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

interface LeverRow {
  label: string;
  current?: boolean;
  rounds: string;
  threat: string;
  hint?: string;
}

function LeverTable({ rows, note }: { rows: LeverRow[]; note: string }) {
  return (
    <section className="an-panel an-panel--table">
      <div className="an-panel-head">
        <h2>
          <span className="material-symbols-outlined">tune</span>
          调难度杠杆（改一个参数，结论怎么变）
        </h2>
        <span className="an-panel-sub">确定性重算，不掷骰</span>
      </div>
      <div className="an-matrix-scroll">
        <table className="an-matrix an-lever-table">
          <thead>
            <tr>
              <th>调整</th>
              <th>清场轮数（乐观–悲观）</th>
              <th>最危险者（每轮承伤 · 倒下轮数）</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className={r.current ? "on" : ""} title={r.hint}>
                <th className="an-mrow">
                  <div className="an-mrow-name">{r.label}</div>
                </th>
                <td className="an-mcell an-eval-num">
                  <b>{r.rounds}</b>
                </td>
                <td className="an-mcell an-eval-num">
                  <b>{r.threat}</b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="an-eval-footnote">{note}</div>
    </section>
  );
}

function AssessmentTab({
  pcs,
  monsters,
  library,
}: {
  pcs: Combatant[];
  monsters: Combatant[];
  library: CombatantStats[];
}) {
  const init = useMemo(() => templateFromEncounter(monsters), [monsters]);
  const [mode, setMode] = useState<"encounter" | "template">(monsters.length > 0 ? "encounter" : "template");
  const [level, setLevel] = useState(init.level);
  const [role, setRole] = useState(init.role);
  const [tier, setTier] = useState<MonsterTier>(init.tier);
  const [boosts, setBoosts] = useState<DefenseKey[]>(init.boosts);
  const [count, setCount] = useState(monsters.length > 1 ? Math.min(12, monsters.length) : 1);
  const [hpOverride, setHpOverride] = useState<number | null>(null);
  const [playerCov, setPlayerCov] = useState(0);
  const [monsterCov, setMonsterCov] = useState(0);
  const [teamEff, setTeamEff] = useState(100);
  const [monsterEff, setMonsterEff] = useState(100);

  const allowed = allowedBoostCount(tier);
  const effectiveBoosts = normalizeBoosts(tier, boosts);

  const changeTier = (t: MonsterTier) => {
    if (t === tier) return;
    setTier(t);
    setBoosts(defaultBoostsFor(t));
    setHpOverride(null);
  };

  const assumptions = {
    playerCoverage: playerCov / 100,
    monsterCoverage: monsterCov / 100,
    teamEfficiency: teamEff / 100,
    monsterEfficiency: monsterEff / 100,
  };

  const ev: EvalTemplateResult = useMemo(
    () =>
      evaluateTemplate({
        pcs,
        library,
        level,
        role: role || undefined,
        tier,
        boosts: effectiveBoosts,
        count,
        hpOverride,
        ...assumptions,
      }),
    [pcs, library, level, role, tier, effectiveBoosts.join(","), count, hpOverride, playerCov, monsterCov, teamEff, monsterEff],
  );

  const enc: EncounterEvalResult = useMemo(
    () => evaluateEncounter({ pcs, monsters, ...assumptions }),
    [pcs, monsters, playerCov, monsterCov, teamEff, monsterEff],
  );

  // ---------- 模板杠杆 ----------
  const tLvUp = useMemo(() => evaluateTemplate({ pcs, library, level: Math.min(30, level + 1), role: role || undefined, tier, boosts: effectiveBoosts, count, hpOverride, ...assumptions }), [pcs, library, level, role, tier, effectiveBoosts.join(","), count, hpOverride, playerCov, monsterCov, teamEff, monsterEff]);
  const tLvDown = useMemo(() => evaluateTemplate({ pcs, library, level: Math.max(1, level - 1), role: role || undefined, tier, boosts: effectiveBoosts, count, hpOverride, ...assumptions }), [pcs, library, level, role, tier, effectiveBoosts.join(","), count, hpOverride, playerCov, monsterCov, teamEff, monsterEff]);
  const tEffLow = useMemo(() => evaluateTemplate({ pcs, library, level, role: role || undefined, tier, boosts: effectiveBoosts, count, hpOverride, playerCoverage: assumptions.playerCoverage, monsterCoverage: assumptions.monsterCoverage, teamEfficiency: Math.max(0.1, assumptions.teamEfficiency * 0.8), monsterEfficiency: assumptions.monsterEfficiency }), [pcs, library, level, role, tier, effectiveBoosts.join(","), count, hpOverride, playerCov, monsterCov, teamEff, monsterEff]);
  const tMEffLow = useMemo(() => evaluateTemplate({ pcs, library, level, role: role || undefined, tier, boosts: effectiveBoosts, count, hpOverride, playerCoverage: assumptions.playerCoverage, monsterCoverage: assumptions.monsterCoverage, teamEfficiency: assumptions.teamEfficiency, monsterEfficiency: assumptions.monsterEfficiency * 0.8 }), [pcs, library, level, role, tier, effectiveBoosts.join(","), count, hpOverride, playerCov, monsterCov, teamEff, monsterEff]);

  // ---------- 当前遭遇杠杆 ----------
  const eLvUp = useMemo(() => evaluateEncounter({ pcs, monsters: monsters.map((m) => adjustMonsterLevel(m, 1)), ...assumptions }), [pcs, monsters, playerCov, monsterCov, teamEff, monsterEff]);
  const eLvDown = useMemo(() => evaluateEncounter({ pcs, monsters: monsters.map((m) => adjustMonsterLevel(m, -1)), ...assumptions }), [pcs, monsters, playerCov, monsterCov, teamEff, monsterEff]);
  const eEffLow = useMemo(() => evaluateEncounter({ pcs, monsters, playerCoverage: assumptions.playerCoverage, monsterCoverage: assumptions.monsterCoverage, teamEfficiency: Math.max(0.1, assumptions.teamEfficiency * 0.8), monsterEfficiency: assumptions.monsterEfficiency }), [pcs, monsters, playerCov, monsterCov, teamEff, monsterEff]);
  const eMEffLow = useMemo(() => evaluateEncounter({ pcs, monsters, playerCoverage: assumptions.playerCoverage, monsterCoverage: assumptions.monsterCoverage, teamEfficiency: assumptions.teamEfficiency, monsterEfficiency: assumptions.monsterEfficiency * 0.8 }), [pcs, monsters, playerCov, monsterCov, teamEff, monsterEff]);

  const canLevelLever = monsters.length > 0 && monsters.every((m) => typeof m.level === "number" && m.level > 0);

  // ---------- 模板结论 ----------
  const tFocus = useMemo(() => {
    let best: EvalPlayerResult | null = null;
    let pressure = -1;
    for (const p of ev.players) {
      if (p.taken.baseline === null) continue;
      const r = p.taken.baseline / Math.max(1, p.maxHp);
      if (r > pressure) {
        pressure = r;
        best = p;
      }
    }
    return best;
  }, [ev]);
  const tClear = ev.teamKillRounds.baseline;
  const tFocusDowned = !!(tFocus && tClear !== null && tFocus.surviveRounds.baseline !== null && tFocus.surviveRounds.baseline < tClear);
  const tBurst = ev.players.some((p) => p.taken.baseline !== null && p.maxHp > 0 && p.taken.baseline >= p.maxHp);

  const tCards: VerdictCard[] = [
    {
      k: "foe",
      icon: "skull",
      label: "模板对手",
      value: `${level} 级 · ${TIER_LABEL[tier]}${role || "标准"}`,
      sub: `AC ${ev.defenses.ac} / 强韧 ${ev.defenses.fort} / 反射 ${ev.defenses.ref} / 意志 ${ev.defenses.will} · 每只生命 ${ev.hp} × ${count} 只 = ${ev.totalHp}`,
    },
    {
      k: "rounds",
      icon: "hourglass_bottom",
      label: "大概几轮打完",
      value: roundSpan(ev.teamKillRounds.optimistic, ev.teamKillRounds.pessimistic),
      sub:
        ev.teamKillRounds.baseline !== null
          ? `全队集火基准 ${ev.teamKillRounds.baseline.toFixed(1)} 轮 · 每轮约 ${fmt(ev.teamDpr.baseline)} 伤害 · 敌方总生命 ${ev.totalHp}`
          : "无法估算：玩家侧没有可用攻击 / 没有布置玩家",
    },
    {
      k: "threat",
      icon: "warning",
      label: "最危险的人",
      value: tFocus ? tFocus.name : "—",
      sub:
        tFocus && tFocus.taken.baseline !== null
          ? `被全部模板怪集火：每轮约 ${fmt(tFocus.taken.baseline)} 伤害（生命 ${tFocus.maxHp} 的 ${pct(tFocus.taken.baseline / Math.max(1, tFocus.maxHp))}）${
              tFocus.surviveRounds.baseline !== null ? ` · 约 ${tFocus.surviveRounds.baseline.toFixed(1)} 轮倒下` : ""
            }${tFocusDowned ? "，清场前会先倒" : tClear !== null ? "，能撑到清场" : ""}`
          : "无法估算：缺少玩家棋子或怪物攻击样本",
      tone: tFocusDowned || tBurst ? "danger" : tFocus ? "ok" : "neutral",
    },
    {
      k: "lever",
      icon: "tune",
      label: "想调难度先动哪",
      value: `等级 +1 → 清场 ${roundSpan(tLvUp.teamKillRounds.optimistic, tLvUp.teamKillRounds.pessimistic)}`,
      sub: `改上面的等级 / 职能 / 类型 / 数量，或下方「有效输出率」「有效行动率」，数字立即复算`,
    },
  ];

  const tHeadlineParts: string[] = [];
  if (tClear !== null) {
    tHeadlineParts.push(`面对 ${count} 只 ${level} 级${TIER_LABEL[tier]}${role || "标准怪"}（总生命 ${ev.totalHp}），全队约 ${roundSpan(ev.teamKillRounds.optimistic, ev.teamKillRounds.pessimistic)} 清场（基准 ${tClear.toFixed(1)} 轮）`);
  } else {
    tHeadlineParts.push("玩家侧没有可自动计算的攻击，无法估算清场轮数");
  }
  if (tFocus && tFocus.taken.baseline !== null && tFocus.surviveRounds.baseline !== null) {
    tHeadlineParts.push(`最危险的是 ${tFocus.name}：被集火每轮约 ${fmt(tFocus.taken.baseline)}（生命 ${tFocus.maxHp}），约 ${tFocus.surviveRounds.baseline.toFixed(1)} 轮倒下${tFocusDowned ? "，早于清场，有减员风险" : tClear !== null ? "，能撑到清场" : ""}`);
  } else if (pcs.length > 0 && ev.attackSource === "table") {
    tHeadlineParts.push("怪物攻击按《城主手册》职能基准兜底（怪物库无样本）");
  }
  if (tBurst) tHeadlineParts.push("全部模板怪一轮集火的期望伤害就能击倒最脆者，小心开局被秒");
  const tIssues: string[] = [];
  if (pcs.length === 0) tIssues.push("当前遭遇没有玩家角色：先在遭遇里布置玩家棋子，模板才能估算承伤与轮数");
  if (ev.hpSource === "formula") tIssues.push(`怪物库同级同职能样本不足，生命按《城主手册》职能公式兜底：${ev.hp}（可手改）`);
  if (ev.attackSource === "table") tIssues.push("怪物库无可用攻击样本：怪物攻击按《城主手册·怪物职能相关表》的攻击加值与标准伤害兜底，实际以怪物卡为准");
  if (pcs.length > 0 && ev.teamKillRounds.baseline === null) tIssues.push("玩家没有可自动计算的伤害攻击：清场轮数无法估算（未按 0 计）");

  // ---------- 当前遭遇结论 ----------
  const eFocus = enc.players.find((p) => p.cid === enc.focusCid) ?? null;
  const eFocusDown = eFocus ? eFocus.downedBeforeClear && enc.teamKillRounds.baseline !== null : false;
  const eMaxHp = eFocus?.maxHp ?? 1;
  const eCards: VerdictCard[] = [
    {
      k: "diff",
      icon: "flag",
      label: "这队能不能打",
      value: enc.difficulty.label,
      sub:
        enc.encounterLevel !== null
          ? `遭遇等级 ${enc.encounterLevel} · 总 XP ${enc.xpTotal}${enc.partyLevel ? ` · 队伍 ${enc.partyLevel} 级 ${pcs.length} 人` : ""}${enc.budgetAtLevel !== null ? ` · 该级标准预算 ${enc.budgetAtLevel}` : ""}`
          : enc.xpTotal > 0
            ? `总 XP ${enc.xpTotal}；缺少玩家等级，无法对照队伍等级`
            : "怪物缺等级/XP，无法判定遭遇等级",
      tone: enc.difficulty.key === "deadly" || enc.difficulty.key === "hard" ? "danger" : enc.difficulty.key === "standard" ? "warn" : enc.difficulty.key === "na" ? "neutral" : "ok",
    },
    {
      k: "rounds",
      icon: "hourglass_bottom",
      label: "大概几轮打完",
      value: roundSpan(enc.teamKillRounds.optimistic, enc.teamKillRounds.pessimistic),
      sub:
        enc.teamKillRounds.baseline !== null
          ? `全队集火基准 ${enc.teamKillRounds.baseline.toFixed(1)} 轮 · 每轮约 ${fmt(enc.teamDpr.baseline)} 伤害 · 敌方总生命 ${enc.totalMonsterHp}`
          : monsters.length === 0
            ? "没有怪物棋子"
            : "无法估算：玩家没有可用攻击",
    },
    {
      k: "threat",
      icon: "warning",
      label: "最危险的人",
      value: enc.focusName ?? "—",
      sub:
        eFocus && enc.focusTaken.baseline !== null
          ? `若 ${monsters.length} 只怪集火 TA：每轮约 ${fmt(enc.focusTaken.baseline)} 伤害（生命 ${eFocus.maxHp} 的 ${pct(enc.focusTaken.baseline / eMaxHp)}）${
              enc.focusSurviveRounds.baseline !== null ? ` · 约 ${enc.focusSurviveRounds.baseline.toFixed(1)} 轮倒下` : ""
            }${eFocusDown ? "，清场前会先倒" : enc.teamKillRounds.baseline !== null ? "，能撑到清场" : ""}`
          : "无法估算：缺少怪物可用攻击或玩家",
      tone: enc.downedBeforeClear > 0 || enc.burstRisk ? "danger" : enc.focusName ? "ok" : "neutral",
    },
    {
      k: "lever",
      icon: "tune",
      label: "想调难度先动哪",
      value: canLevelLever
        ? `怪物等级 +1 → 清场 ${roundSpan(eLvUp.teamKillRounds.optimistic, eLvUp.teamKillRounds.pessimistic)}`
        : `玩家输出率 ${Math.round(teamEff * 0.8)}% → 清场 ${roundSpan(eEffLow.teamKillRounds.optimistic, eEffLow.teamKillRounds.pessimistic)}`,
      sub: "先行调整：改怪物布置（等级 / 精英独战 / 数量）或下方假设滑块，表格里三行就能看出效果",
    },
  ];

  const eHeadlineParts: string[] = [];
  if (pcs.length === 0 || monsters.length === 0) {
    eHeadlineParts.push(pcs.length === 0 ? "当前没有玩家棋子，无法评估这场遭遇" : "当前没有怪物棋子，无法评估这场遭遇");
  } else {
    if (enc.difficulty.key !== "na") eHeadlineParts.push(`这场对 ${enc.partyLevel} 级 ${pcs.length} 人队属于「${enc.difficulty.label}」（遭遇等级 ${enc.encounterLevel}，XP ${enc.xpTotal}）`);
    if (enc.teamKillRounds.baseline !== null) eHeadlineParts.push(`全队约 ${roundSpan(enc.teamKillRounds.optimistic, enc.teamKillRounds.pessimistic)}清场（基准 ${enc.teamKillRounds.baseline.toFixed(1)} 轮）`);
    if (eFocus && enc.focusTaken.baseline !== null && enc.focusSurviveRounds.baseline !== null) {
      eHeadlineParts.push(`最危险的是 ${enc.focusName}：被全部怪物集火每轮约 ${fmt(enc.focusTaken.baseline)}（生命 ${eFocus.maxHp} 的 ${pct(enc.focusTaken.baseline / eMaxHp)}），约 ${enc.focusSurviveRounds.baseline.toFixed(1)} 轮倒下${eFocusDown ? "，早于清场完成，会减员" : enc.teamKillRounds.baseline !== null ? "，能撑到清场" : ""}`);
    }
    if (enc.burstRisk) eHeadlineParts.push("全部怪物一轮集火的期望伤害即可击倒最脆者，小心开局被秒");
    if (enc.downedBeforeClear > 0) {
      eHeadlineParts.push(enc.downedBeforeClear >= enc.players.length
        ? `逐人检验：若被全部怪物一直集火，${enc.downedBeforeClear} 名玩家都会在清场前倒下（实际同一轮只能盯一人，需靠治疗/控制/抢先清怪化解）`
        : `逐人检验：若被全部怪物一直集火，有 ${enc.downedBeforeClear} 名玩家会在清场前倒下`);
    }
  }
  const eHeadline = eHeadlineParts.join("；") + (eHeadlineParts.length ? "。" : "");

  // ---------- 杠杆表 ----------
  const leverFocusText = (name: string | null, taken: number | null, survive: number | null) => {
    if (!name) return "—";
    if (taken === null) return `${name} · 无可算攻击`;
    return `${name} · 每轮 ${fmt(taken)}${survive !== null ? ` · ${survive.toFixed(1)} 轮` : ""}`;
  };
  const tLeverRows: LeverRow[] = [
    { label: "当前模板", current: true, rounds: roundSpan(ev.teamKillRounds.optimistic, ev.teamKillRounds.pessimistic), threat: leverFocusText(tFocus?.name ?? null, tFocus?.taken.baseline ?? null, tFocus?.surviveRounds.baseline ?? null) },
    { label: "模板等级 +1（手册升降级：防御/攻击 +1，生命按职能成长）", rounds: roundSpan(tLvUp.teamKillRounds.optimistic, tLvUp.teamKillRounds.pessimistic), threat: leverFocusText(tLvUp.players.slice().sort((a, b) => (a.surviveRounds.baseline ?? Infinity) - (b.surviveRounds.baseline ?? Infinity))[0]?.name ?? null, tLvUp.players.slice().sort((a, b) => (a.surviveRounds.baseline ?? Infinity) - (b.surviveRounds.baseline ?? Infinity))[0]?.taken.baseline ?? null, tLvUp.players.slice().sort((a, b) => (a.surviveRounds.baseline ?? Infinity) - (b.surviveRounds.baseline ?? Infinity))[0]?.surviveRounds.baseline ?? null) },
    { label: "模板等级 −1", rounds: roundSpan(tLvDown.teamKillRounds.optimistic, tLvDown.teamKillRounds.pessimistic), threat: leverFocusText(tLvDown.players.slice().sort((a, b) => (a.surviveRounds.baseline ?? Infinity) - (b.surviveRounds.baseline ?? Infinity))[0]?.name ?? null, tLvDown.players.slice().sort((a, b) => (a.surviveRounds.baseline ?? Infinity) - (b.surviveRounds.baseline ?? Infinity))[0]?.taken.baseline ?? null, tLvDown.players.slice().sort((a, b) => (a.surviveRounds.baseline ?? Infinity) - (b.surviveRounds.baseline ?? Infinity))[0]?.surviveRounds.baseline ?? null) },
    { label: `玩家有效输出率再 ×0.8（按 ${Math.round(teamEff * 0.8)}%）`, rounds: roundSpan(tEffLow.teamKillRounds.optimistic, tEffLow.teamKillRounds.pessimistic), threat: leverFocusText(tFocus?.name ?? null, tFocus?.taken.baseline ?? null, tFocus?.surviveRounds.baseline ?? null) },
    { label: `怪物有效行动率再 ×0.8（按 ${Math.round(monsterEff * 0.8)}%）`, rounds: roundSpan(tMEffLow.teamKillRounds.optimistic, tMEffLow.teamKillRounds.pessimistic), threat: leverFocusText(tFocus?.name ?? null, tFocus?.taken.baseline ?? null, tFocus?.surviveRounds.baseline ?? null) },
  ];
  const eLeverRows: LeverRow[] = monsters.length > 0
    ? [
        { label: "当前布置", current: true, rounds: roundSpan(enc.teamKillRounds.optimistic, enc.teamKillRounds.pessimistic), threat: leverFocusText(enc.focusName, enc.focusTaken.baseline, enc.focusSurviveRounds.baseline) },
        ...(canLevelLever
          ? [
              { label: "全部怪物等级 +1（防御/攻击 +1、生命按职能成长；伤害未计+1）", rounds: roundSpan(eLvUp.teamKillRounds.optimistic, eLvUp.teamKillRounds.pessimistic), threat: leverFocusText(eLvUp.focusName, eLvUp.focusTaken.baseline, eLvUp.focusSurviveRounds.baseline) },
              { label: "全部怪物等级 −1", rounds: roundSpan(eLvDown.teamKillRounds.optimistic, eLvDown.teamKillRounds.pessimistic), threat: leverFocusText(eLvDown.focusName, eLvDown.focusTaken.baseline, eLvDown.focusSurviveRounds.baseline) },
            ]
          : []),
        { label: `玩家有效输出率再 ×0.8（按 ${Math.round(teamEff * 0.8)}%）`, rounds: roundSpan(eEffLow.teamKillRounds.optimistic, eEffLow.teamKillRounds.pessimistic), threat: leverFocusText(eEffLow.focusName, eEffLow.focusTaken.baseline, eEffLow.focusSurviveRounds.baseline) },
        { label: `怪物有效行动率再 ×0.8（按 ${Math.round(monsterEff * 0.8)}%）`, rounds: roundSpan(eMEffLow.teamKillRounds.optimistic, eMEffLow.teamKillRounds.pessimistic), threat: leverFocusText(eMEffLow.focusName, eMEffLow.focusTaken.baseline, eMEffLow.focusSurviveRounds.baseline) },
      ]
    : [];

  return (
    <div className="an-tabwrap an-assess">
      <div className="an-assess-bar">
        <div className="an-seg" role="group" aria-label="评估模式">
          <button className={"an-seg-btn" + (mode === "encounter" ? " on" : "")} onClick={() => setMode("encounter")} disabled={monsters.length === 0} title={monsters.length === 0 ? "当前遭遇还没有怪物棋子" : "用已布置的玩家与怪物棋子直接评估"}>
            当前遭遇
          </button>
          <button className={"an-seg-btn" + (mode === "template" ? " on" : "")} onClick={() => setMode("template")}>
            模板推演
          </button>
        </div>
        <span className="an-assess-note">
          <span className="material-symbols-outlined">verified</span>
          确定性估算：同一输入永远同一结果，不掷骰、不采样、不调用 AI；结算以实际掷骰为准
        </span>
      </div>

      {mode === "encounter" ? (
        <>
          <VerdictHero headline={eHeadline} cards={eCards} issues={enc.issues} />
          {monsters.length > 0 && (
            <section className="an-panel an-panel--table">
              <div className="an-panel-head">
                <h2>
                  <span className="material-symbols-outlined">groups</span>
                  本场怪物清单（来自实际棋子）
                </h2>
                <span className="an-panel-sub">XP 合计 {enc.xpTotal} · 敌方总生命 {enc.totalMonsterHp}</span>
              </div>
              <div className="an-matrix-scroll">
                <table className="an-matrix an-eval-table">
                  <thead>
                    <tr>
                      <th>怪物</th>
                      <th>等级 / 职能 / 类型</th>
                      <th>AC / 强 / 反 / 意</th>
                      <th>生命</th>
                      <th>XP</th>
                      <th>全队清它</th>
                      <th>它最能威胁</th>
                    </tr>
                  </thead>
                  <tbody>
                    {enc.monsters.map((m) => (
                      <tr key={m.cid}>
                        <th className="an-mrow">
                          <div className="an-mrow-name">{cleanName(m.name)}</div>
                        </th>
                        <td className="an-mcell">
                          {m.level ?? "?"} 级 · {[m.role ? roleKey(m.role) : "", m.tier ? tierLabelOf(m.tier) : "普通"].filter(Boolean).join(" · ")}
                        </td>
                        <td className="an-mcell an-eval-num">
                          {m.ac} / {m.fort} / {m.ref} / {m.will}
                        </td>
                        <td className="an-mcell an-eval-num">{m.maxHp}</td>
                        <td className="an-mcell an-eval-num">{m.xp}</td>
                        <td className="an-mcell an-eval-num">
                          {m.killRounds !== null ? `${m.killRounds.toFixed(1)} 轮` : "—"}
                          {m.attackCount === 0 && <small>攻击无法计算</small>}
                        </td>
                        <td className="an-mcell an-eval-num">
                          {m.threatTo ? (
                            <>
                              {cleanName(m.threatTo)}
                              <small>
                                每轮 {fmt(m.threatDamage ?? 0)}（{pct(m.threatRatio ?? 0)} 生命）
                              </small>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="an-eval-footnote">
                逐只按「全队所有攻击里期望最高者对它的伤害」估算清场；威胁列取每只怪对每名玩家（含抗性/易伤/虚体）期望最高者。未计范围攻击同时命中多只。
              </div>
            </section>
          )}
          {eLeverRows.length > 0 && (
            <LeverTable
              rows={eLeverRows}
              note="等级杠杆按《城主手册·第十章·提高或降低等级》近似：每 +1 级攻击检定与四项防御 +1、生命按职能成长；手册「每 +2 级伤害 +1」与「+1 级亦增生命」的细则在 ±1 级内未展开，伤害不变。其余杠杆是显式假设系数，改滑块即为当前结果。"
            />
          )}
        </>
      ) : (
        <>
          <VerdictHero headline={tHeadlineParts.length ? tHeadlineParts.join("；") + "。" : "无可用结论"} cards={tCards} issues={tIssues} />

          <section className="an-panel">
            <div className="an-panel-head">
              <h2>
                <span className="material-symbols-outlined">tune</span>
                怪物模板
              </h2>
              <span className="an-panel-sub">只填等级、职能、类型、数量；防御按《城主手册》口径生成，不用翻怪物卡</span>
            </div>
            <div className="an-eval-form">
              <label className="an-eval-field" title="怪物等级（1–30）">
                <span>等级</span>
                <input
                  className="an-num"
                  type="number"
                  min={1}
                  max={30}
                  value={level}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setLevel(Number.isFinite(v) ? Math.max(1, Math.min(30, Math.round(v))) : 1);
                    setHpOverride(null);
                  }}
                />
              </label>
              <label className="an-eval-field">
                <span>职能</span>
                <select
                  value={role}
                  onChange={(e) => {
                    setRole(e.target.value);
                    setHpOverride(null);
                  }}
                >
                  <option value="">不限职能</option>
                  {MONSTER_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
              <div className="an-eval-field">
                <span>类型</span>
                <div className="an-seg" role="group" aria-label="怪物类型">
                  {TIER_OPTIONS.map((t) => (
                    <button
                      key={t.id}
                      className={"an-seg-btn" + (tier === t.id ? " on" : "")}
                      onClick={() => changeTier(t.id)}
                      title={t.id === "elite" ? "精英：生命 ×2，三项防御（含 AC）+2" : t.id === "solo" ? "独战：生命 ×4（11 级起 ×5），全部防御 +2" : "普通标准怪物"}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="an-eval-field" title="同型模板怪数量（1–12）">
                <span>数量</span>
                <input
                  className="an-num"
                  type="number"
                  min={1}
                  max={12}
                  value={count}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setCount(Number.isFinite(v) ? Math.max(1, Math.min(12, Math.round(v))) : 1);
                  }}
                />
              </label>
              <div className="an-eval-field an-eval-field--boosts">
                <span>
                  防御 +2
                  <small>
                    {tier === "normal" ? "普通无加成" : tier === "solo" ? "独战全部四项 +2" : `精英固定 AC + 选 2 项（${effectiveBoosts.length}/${allowed}）`}
                  </small>
                </span>
                <div className="an-boosts">
                  {DEFENSE_ORDER.map((k) => {
                    const checked = effectiveBoosts.includes(k);
                    const locked = tier === "solo" || tier === "normal" || (tier === "elite" && k === "ac");
                    return (
                      <label key={k} className={"an-boost" + (checked ? " on" : "") + (locked && !checked ? " off" : "")} title={locked ? "按《城主手册》固定" : "点击替换已选中的第 2 项"}>
                        <input type="checkbox" checked={checked} disabled={locked} onChange={() => setBoosts((prev) => pickExtraBoost(tier, normalizeBoosts(tier, prev), k))} />
                        <span>{DEFENSE_LABEL[k]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="an-eval-statline">
              <div className="an-eval-stat">
                <small>AC</small>
                <b>{ev.defenses.ac}</b>
              </div>
              <div className="an-eval-stat">
                <small>强韧</small>
                <b>{ev.defenses.fort}</b>
              </div>
              <div className="an-eval-stat">
                <small>反射</small>
                <b>{ev.defenses.ref}</b>
              </div>
              <div className="an-eval-stat">
                <small>意志</small>
                <b>{ev.defenses.will}</b>
              </div>
              <div className="an-eval-stat an-eval-stat--hp">
                <small>每只生命</small>
                <input
                  className="an-num"
                  type="number"
                  min={1}
                  value={hpOverride ?? (ev.hpAuto > 0 ? ev.hpAuto : "")}
                  placeholder="手填"
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setHpOverride(Number.isFinite(v) && v > 0 ? Math.round(v) : null);
                  }}
                />
                {hpOverride !== null && (
                  <button className="an-linkbtn" onClick={() => setHpOverride(null)} title={`恢复自动生命 ${ev.hpAuto}`}>
                    恢复自动
                  </button>
                )}
              </div>
              <div className="an-eval-sample" title={ev.attackSampleNames.slice(0, 12).join("、")}>
                <span className="material-symbols-outlined">database</span>
                攻击样本 {ev.attackSampleCount} 只{ev.attackSource === "table" ? "（改用手册基准）" : ""} · 生命来源{" "}
                {ev.hpSource === "library" ? `${ev.hpSampleCount} 只样本` : ev.hpSource === "formula" ? "手册公式" : "无"}
              </div>
            </div>
            <div className="an-formula">
              <span className="material-symbols-outlined">info</span>
              <span>
                AC = 14 + 等级 + 职能修正（护卫 +2；蛮战/远程 −2；其余 0）{tier === "elite" ? "，+2（AC 与两项防御）" : tier === "solo" ? "，+2（全部四项防御）" : ""}；强韧/反射/意志 = 12 + 等级
                {tier !== "normal" ? `，+2（${tier === "solo" ? "全部四项防御" : "AC 与两项防御"}）` : ""}。生命 = 怪物库同级同职能标准怪中位 × 类型倍率（精英 ×2；独战 ×4，11 级起 ×5）；无样本时按职能生命公式兜底，可手改。
              </span>
            </div>
          </section>
          <LeverTable
            rows={tLeverRows}
            note="等级杠杆按《城主手册·第十章·提高或降低等级》近似：攻击与四项防御 +1、生命按职能成长，伤害不变。其余为显式假设系数。"
          />
        </>
      )}

      <section className="an-panel">
        <div className="an-panel-head">
          <h2>
            <span className="material-symbols-outlined">speed</span>
            情景假设（显式系数，改一个数结果立即变）
          </h2>
          <span className="an-panel-sub">不给 AI 判断策略：所有折损都摆在这里</span>
        </div>
        <div className="an-range-grid">
          <RangeField label="玩家战斗优势覆盖率" value={playerCov} min={0} max={100} step={5} onChange={setPlayerCov} hint="约多少回合玩家能拿到战斗优势（+2 攻击）；按覆盖率在无调整与 +2 之间加权" />
          <RangeField label="怪物战斗优势覆盖率" value={monsterCov} min={0} max={100} step={5} onChange={setMonsterCov} hint="约多少回合怪物能拿到战斗优势（+2 攻击）" />
          <RangeField label="玩家有效输出率" value={teamEff} min={50} max={100} step={5} onChange={setTeamEff} hint="走位、分散、被控、专职治疗占用轮次造成的输出折损；默认 100%" />
          <RangeField label="怪物有效行动率" value={monsterEff} min={0} max={100} step={5} onChange={setMonsterEff} hint="怪物被控制/击倒前实际能行动的轮次占比；默认 100%" />
        </div>
        <div className="an-formula">
          <span className="material-symbols-outlined">info</span>
          <span>
            情景口径（固定，不掷骰）：<b>乐观</b> = 玩家骰运好（攻击 +2、伤害 +20%）、怪物骰运差（攻击 −2、伤害 −20%）；<b>悲观</b> 相反；<b>基准</b> = 期望值。「轮数 / 承伤」区间即 乐观–悲观，不用随机模拟，也不推断战术。
          </span>
        </div>
      </section>

      {mode === "encounter" && enc.players.length > 0 && (
        <section className="an-panel an-panel--table">
          <div className="an-panel-head">
            <h2>
              <span className="material-symbols-outlined">groups</span>
              逐人估算
            </h2>
            <span className="an-panel-sub">输出取对当前怪物中期望最高者；承伤按全部怪物集火此人；未计治疗/回气/队友保护</span>
          </div>
          <div className="an-matrix-scroll">
            <table className="an-matrix an-eval-table">
              <thead>
                <tr>
                  <th>玩家</th>
                  <th>每轮出力（基准）</th>
                  <th>主目标</th>
                  <th>被集火每轮伤害</th>
                  <th>可撑轮数</th>
                  <th>清场前会倒</th>
                  <th>1v1 风险</th>
                </tr>
              </thead>
              <tbody>
                {enc.players.map((p) => (
                  <tr key={p.cid}>
                    <th className="an-mrow">
                      <div className="an-mrow-name">{cleanName(p.name)}</div>
                      <div className="an-mrow-sub">生命 {p.maxHp}</div>
                    </th>
                    <td className="an-mcell an-eval-num">
                      <b>{p.dpr.baseline !== null ? fmt(p.dpr.baseline) : "—"}</b>
                      <small>{p.dpr.baseline !== null ? `区间 ${numSpan(p.dpr.pessimistic, p.dpr.optimistic)}` : "无可用攻击"}</small>
                    </td>
                    <td className="an-mcell">{p.targetName ? cleanName(p.targetName) : "—"}</td>
                    <td className="an-mcell an-eval-num">
                      <b>{p.taken.baseline !== null ? fmt(p.taken.baseline) : "—"}</b>
                      <small>{p.taken.baseline !== null ? `区间 ${numSpan(p.taken.optimistic, p.taken.pessimistic)}` : "无怪物攻击"}</small>
                    </td>
                    <td className="an-mcell an-eval-num">
                      <b>{roundSpan(p.surviveRounds.pessimistic, p.surviveRounds.optimistic)}</b>
                      <small>{p.surviveRounds.baseline !== null ? `基准 ${p.surviveRounds.baseline.toFixed(1)} 轮` : "—"}</small>
                    </td>
                    <td className="an-mcell an-eval-num">{p.downedBeforeClear ? <span className="an-risk an-risk--danger">会先倒</span> : enc.teamKillRounds.baseline !== null ? "能撑住" : "—"}</td>
                    <td className="an-mcell an-eval-risk">
                      <span className={"an-risk an-risk--" + RISK_META[p.risk].cls} title={RISK_META[p.risk].hint}>
                        {RISK_META[p.risk].label}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {mode === "template" && ev.players.length > 0 && (
        <section className="an-panel an-panel--table">
          <div className="an-panel-head">
            <h2>
              <span className="material-symbols-outlined">groups</span>
              逐人估算
            </h2>
            <span className="an-panel-sub">单人对抗按「1v1、无治疗、无队友」粗算；实际遭遇请以全队集火结论为准</span>
          </div>
          <div className="an-matrix-scroll">
            <table className="an-matrix an-eval-table">
              <thead>
                <tr>
                  <th>玩家</th>
                  <th>每轮出力（基准）</th>
                  <th>单人击杀轮数</th>
                  <th>怪物每轮伤害</th>
                  <th>可撑轮数</th>
                  <th>1v1 风险</th>
                </tr>
              </thead>
              <tbody>
                {ev.players.map((p) => (
                  <PlayerEvalRow key={p.cid} p={p} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="an-eval-footnote">
            「怪物每轮伤害」= 全部 {ev.count} 只模板怪每轮对 TA 的期望合计（已计怪物有效行动率）；「可撑轮数」= 生命 ÷ 每轮伤害；已计目标抗性/易伤/虚体，未计治疗与临时生命。
            攻击来源：{ev.attackSource === "library" ? `怪物库同级同职能样本 ${ev.attackSampleCount} 只取中位` : "《城主手册·怪物职能相关表》攻击加值与标准伤害兜底"}。
          </div>
        </section>
      )}

      <div className="an-formula">
        <span className="material-symbols-outlined">warning</span>
        <span>
          未计入：地图与走位、推拉滑的战术价值、控制链与状态造成的行动损失、治疗/回气/队友保护、范围攻击同时命中多个目标、先手顺序。
          需要逐条攻击 × 逐名防御的原始数字，请切到「命中概率」「伤害期望」「能力一览」明细页签。
        </span>
      </div>
    </div>
  );
}

function tierLabelOf(tier: string): string {
  if (/杂兵/.test(tier)) return "杂兵";
  if (/精英/.test(tier)) return "精英";
  if (/强者|独战|独行/.test(tier)) return "独战";
  return "普通";
}

function PlayerEvalRow({ p }: { p: EvalPlayerResult }) {
  const risk = RISK_META[p.risk];
  return (
    <tr>
      <th className="an-mrow">
        <div className="an-mrow-name">{p.name}</div>
        <div className="an-mrow-sub">生命 {p.maxHp}</div>
      </th>
      <td className="an-mcell an-eval-num">
        <b>{p.dpr.baseline !== null ? fmt(p.dpr.baseline) : "—"}</b>
        <small>{p.dpr.optimistic !== null && p.dpr.pessimistic !== null ? `区间 ${fmt(p.dpr.pessimistic)}–${fmt(p.dpr.optimistic)}` : "无可用攻击"}</small>
      </td>
      <td className="an-mcell an-eval-num">
        <b>{roundSpan(p.killRounds.optimistic, p.killRounds.pessimistic)}</b>
        <small>{p.killRounds.baseline !== null ? `基准 ${ceilRound(p.killRounds.baseline)} 轮` : "—"}</small>
      </td>
      <td className="an-mcell an-eval-num">
        <b>{p.taken.baseline !== null ? fmt(p.taken.baseline) : "—"}</b>
        <small>{p.taken.baseline !== null ? `区间 ${numSpan(p.taken.optimistic, p.taken.pessimistic)}` : "无怪物样本"}</small>
      </td>
      <td className="an-mcell an-eval-num">
        <b>{roundSpan(p.surviveRounds.pessimistic, p.surviveRounds.optimistic)}</b>
        <small>{p.surviveRounds.baseline !== null ? `基准 ${ceilRound(p.surviveRounds.baseline)} 轮` : "—"}</small>
      </td>
      <td className="an-mcell an-eval-risk">
        <span className={"an-risk an-risk--" + risk.cls} title={risk.hint}>
          {risk.label}
        </span>
      </td>
    </tr>
  );
}


/* ---------------- 情境控制条 ---------------- */

function ScenarioBar({
  dir,
  onDir,
  scenarioId,
  onScenario,
  doubleRoll,
  onDoubleRoll,
  attackerLabel,
  defenderLabel,
}: {
  dir: Dir;
  onDir: (d: Dir) => void;
  scenarioId: string;
  onScenario: (id: string) => void;
  doubleRoll: boolean;
  onDoubleRoll: (v: boolean) => void;
  attackerLabel: string;
  defenderLabel: string;
}) {
  const scen = scenarioById(scenarioId);
  return (
    <div className="an-controls">
      <div className="an-seg" role="group" aria-label="演算方向">
        <button className={"an-seg-btn" + (dir === "m2p" ? " on" : "")} onClick={() => onDir("m2p")}>
          怪物 → 玩家
        </button>
        <button className={"an-seg-btn" + (dir === "p2m" ? " on" : "")} onClick={() => onDir("p2m")}>
          玩家 → 怪物
        </button>
      </div>
      <label className="an-field">
        <span>情境调整</span>
        <select value={scenarioId} onChange={(e) => onScenario(e.target.value)} title={scen.hint ?? "不调整攻击骰"}>
          {SCENARIOS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}（{signed(s.mod)}）
            </option>
          ))}
        </select>
      </label>
      <label className="an-check" title="两枚 d20 取高：命中率 1-(1-p)²，重击率 1-0.95²">
        <input type="checkbox" checked={doubleRoll} onChange={(e) => onDoubleRoll(e.target.checked)} />
        <span>双骰取高</span>
      </label>
      <span className="an-controls-note">
        当前：{attackerLabel}攻击{defenderLabel}，命中侧 {signed(scen.mod)}{doubleRoll ? " · 双骰取高" : ""}
      </span>
    </div>
  );
}

/* ---------------- 总览 ---------------- */

function OverviewTab({
  pcs,
  monsters,
  views,
  capsByCid,
  onOpenTab,
}: {
  pcs: Combatant[];
  monsters: Combatant[];
  views: Map<string, SideView>;
  capsByCid: Map<string, CapabilityHit[]>;
  onOpenTab: (t: Tab) => void;
}) {
  const ps = groupSummary(pcs);
  const ms = groupSummary(monsters);
  return (
    <div className="an-overview">
      <div className="an-summary-row">
        <SummaryCard
          title="玩家方"
          tone="pc"
          icon="person"
          stats={ps}
          extra={
            <span className="an-summary-note">
              总回复力 {pcs.reduce((s, c) => s + Math.max(0, c.surgesLeft ?? c.surges ?? 0), 0)} 次
            </span>
          }
        />
        <SummaryCard
          title="怪物方"
          tone="monster"
          icon="skull"
          stats={ms}
          extra={<span className="an-summary-note">{monsters.length > 0 ? "按已布置棋子统计" : "尚未布置怪物"}</span>}
        />
      </div>

      {pcs.length === 0 && monsters.length === 0 ? (
        <div className="an-empty">本场遭遇还没有玩家或怪物。</div>
      ) : null}

      <section className="an-section">
        <div className="an-section-head">
          <h2>玩家方</h2>
          <span className="an-section-sub">点击下方「命中概率 / 伤害期望」查看怪物对每名玩家的具体概率</span>
        </div>
        {pcs.length === 0 ? (
          <div className="an-empty">还没有玩家棋子。在遭遇的「桌面工具 → 角色」中把队伍成员放到地图上。</div>
        ) : (
          <div className="an-cards">
            {pcs.map((c) => (
              <CombatantCard key={c.cid} c={c} views={views} caps={capsByCid.get(c.cid) ?? []} />
            ))}
          </div>
        )}
      </section>

      <section className="an-section">
        <div className="an-section-head">
          <h2>怪物方</h2>
          <span className="an-section-sub">怪物攻击的命中率与期望伤害在「命中概率」「伤害期望」页逐项列出</span>
        </div>
        {monsters.length === 0 ? (
          <div className="an-empty">还没有怪物棋子。在遭遇的「桌面工具 → 怪物」中从怪物库或怪物编队放到地图上。</div>
        ) : (
          <div className="an-cards">
            {monsters.map((c) => (
              <CombatantCard key={c.cid} c={c} views={views} caps={capsByCid.get(c.cid) ?? []} />
            ))}
          </div>
        )}
      </section>

      <div className="an-quicklinks">
        <button className="an-quick" onClick={() => onOpenTab("hit")}>
          <span className="material-symbols-outlined">track_changes</span>
          <div>
            <b>命中概率</b>
            <small>怪物打每个玩家、玩家打每只怪物的命中率与所需骰值</small>
          </div>
        </button>
        <button className="an-quick" onClick={() => onOpenTab("damage")}>
          <span className="material-symbols-outlined">swords</span>
          <div>
            <b>伤害期望</b>
            <small>单次攻击与每轮期望伤害、击杀所需轮数</small>
          </div>
        </button>
        <button className="an-quick" onClick={() => onOpenTab("init")}>
          <span className="material-symbols-outlined">speed</span>
          <div>
            <b>先攻</b>
            <small>各玩家对每只怪物抢到先手的概率</small>
          </div>
        </button>
      </div>
    </div>
  );
}

function SummaryCard({
  title,
  tone,
  icon,
  stats,
  extra,
}: {
  title: string;
  tone: "pc" | "monster";
  icon: string;
  stats: ReturnType<typeof groupSummary>;
  extra?: ReactNode;
}) {
  return (
    <div className={`an-summary an-summary--${tone}`}>
      <div className="an-summary-head">
        <span className="material-symbols-outlined">{icon}</span>
        <b>{title}</b>
        <span className="an-summary-count">{stats.count} 个</span>
      </div>
      <div className="an-summary-grid">
        <div><small>总生命</small><strong>{stats.totalHp}</strong></div>
        <div><small>平均 AC</small><strong>{stats.count ? fmt(stats.avgAc) : "—"}</strong></div>
        <div><small>强韧 / 反射 / 意志</small><strong>{stats.count ? `${fmt(stats.avgFort)} / ${fmt(stats.avgRef)} / ${fmt(stats.avgWill)}` : "—"}</strong></div>
        <div><small>平均先攻</small><strong>{stats.count ? signed(Math.round(stats.avgInit * 10) / 10) : "—"}</strong></div>
      </div>
      {extra ? <div className="an-summary-extra">{extra}</div> : null}
    </div>
  );
}

function CapabilityChips({ caps, compact = false }: { caps: CapabilityHit[]; compact?: boolean }) {
  if (caps.length === 0) return <span className="an-cap-none">未识别到显著能力</span>;
  return (
    <div className="an-caps">
      {caps.map((c) => {
        const meta = CAPABILITY_META[c.key];
        return (
          <span key={c.key} className={`an-cap an-cap--${c.key}${compact ? " an-cap--compact" : ""}`} title={`${meta.label}：${meta.desc}\n来源：${c.powers.join("、")}`}>
            <span className="material-symbols-outlined">{meta.icon}</span>
            {meta.label}
            <em>{c.powers.length}</em>
          </span>
        );
      })}
    </div>
  );
}

function CombatantCard({
  c,
  views,
  caps,
}: {
  c: Combatant;
  views: Map<string, SideView>;
  caps: CapabilityHit[];
}) {
  const isPc = c.kind === "pc";
  const view = views.get(c.cid);
  const models = view?.models ?? [];
  const damaging = models.filter((m) => m.damaging);
  const ch = c.char;
  const defenses = `AC ${c.ac} · 强韧 ${c.fort} · 反射 ${c.ref} · 意志 ${c.will}`;

  return (
    <div className={`an-card an-card--${isPc ? "pc" : "monster"}`}>
      <div className="an-card-head">
        <div className="an-card-name" title={c.name}>
          {c.name}
        </div>
        <div className="an-card-tags">
          {c.level !== undefined && <span className="an-tag">Lv{c.level}</span>}
          {isPc ? (
            <>
              {ch?.className && <span className="an-tag">{ch.className}</span>}
              {ch?.race && <span className="an-tag">{ch.race}</span>}
            </>
          ) : (
            <>
              {c.role && <span className="an-tag">{c.role}</span>}
              {c.tier && <span className="an-tag">{c.tier}</span>}
              {c.sizeClass && <span className="an-tag">{c.sizeClass}</span>}
            </>
          )}
        </div>
      </div>

      <div className="an-card-stats">
        <span title="最大生命值"><small>HP</small><b>{c.maxHp}</b></span>
        <span title="重伤值（HP 一半）"><small>重伤</small><b>{c.bloodied}</b></span>
        <span title={defenses}><small>AC</small><b>{c.ac}</b></span>
        <span title={defenses}><small>强/反/意</small><b>{c.fort}/{c.ref}/{c.will}</b></span>
        <span title="先攻加值"><small>先攻</small><b>{signed(c.init)}</b></span>
        <span title="速度（格）"><small>速度</small><b>{c.speed}</b></span>
      </div>

      {isPc && ch ? (
        <>
          {(ch.paragon || ch.epic) && (
            <div className="an-card-line">
              {ch.paragon && <span className="an-tag an-tag--soft">典范：{ch.paragon}</span>}
              {ch.epic && <span className="an-tag an-tag--soft">史诗：{ch.epic}</span>}
            </div>
          )}
          {damaging.length > 0 && (
            <div className="an-card-attacks">
              {damaging.map((m, i) => (
                <div key={i} className="an-atk-line" title={m.attack.effectText || undefined}>
                  <span className="an-atk-name">{cleanName(m.attack.name)}</span>
                  <span className="an-atk-meta">{modelMeta(m)}</span>
                  <span className="an-atk-dmg">{m.segments[0]?.damage.parsed ? `${m.segments[0].damage.expr}（均 ${fmt(m.segments[0].damage.avg)}）` : "需手填"}</span>
                </div>
              ))}
            </div>
          )}
          {ch.powerNames && ch.powerNames.length > 0 && (
            <div className="an-card-list">
              <small>威能（{ch.powerNames.length}）</small>
              <div className="an-chips-wrap">
                {ch.powerNames.slice(0, 14).map((n, i) => (
                  <span key={i} className="an-chip" title={n}>{n}</span>
                ))}
                {ch.powerNames.length > 14 && <span className="an-chip an-chip--more" title={ch.powerNames.slice(14).join("\n")}>+{ch.powerNames.length - 14}</span>}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="an-card-line">
            {damaging.length > 0 ? (
              <span className="an-card-count">攻击项 {models.filter((m) => m.rollable).length} 条（可算伤害 {damaging.length} 条）</span>
            ) : (
              <span className="an-card-count an-card-count--muted">无可自动计算的攻击（特性/纯效果为主）</span>
            )}
            {(c.resistances && Object.keys(c.resistances).length > 0) || (c.immunities?.length ?? 0) > 0 ? (
              <span className="an-card-count" title={JSON.stringify({ 抗力: c.resistances, 易伤: c.vulnerabilities, 免疫: c.immunities })}>
                {c.insubstantial ? "虚体 · " : ""}有抗力/免疫
              </span>
            ) : null}
          </div>
          <div className="an-card-caps">
            <CapabilityChips caps={caps} compact />
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------- 命中概率 ---------------- */

function HitTab({
  dir,
  onDir,
  attackers,
  defenders,
  views,
  opts,
  scenarioId,
  onScenario,
  doubleRoll,
  onDoubleRoll,
  attackerLabel,
  defenderLabel,
}: {
  dir: Dir;
  onDir: (d: Dir) => void;
  attackers: Combatant[];
  defenders: Combatant[];
  views: Map<string, SideView>;
  opts: RollOptions;
  scenarioId: string;
  onScenario: (id: string) => void;
  doubleRoll: boolean;
  onDoubleRoll: (v: boolean) => void;
  attackerLabel: string;
  defenderLabel: string;
}) {
  if (attackers.length === 0 || defenders.length === 0) {
    return (
      <div className="an-tabwrap">
        <ScenarioBar dir={dir} onDir={onDir} scenarioId={scenarioId} onScenario={onScenario} doubleRoll={doubleRoll} onDoubleRoll={onDoubleRoll} attackerLabel={attackerLabel} defenderLabel={defenderLabel} />
        <div className="an-empty">
          {attackers.length === 0 ? `还没有${attackerLabel}棋子。` : `还没有${defenderLabel}棋子。`}
          先在遭遇中布置双方棋子，再回来演算。
        </div>
      </div>
    );
  }

  return (
    <div className="an-tabwrap">
      <ScenarioBar dir={dir} onDir={onDir} scenarioId={scenarioId} onScenario={onScenario} doubleRoll={doubleRoll} onDoubleRoll={onDoubleRoll} attackerLabel={attackerLabel} defenderLabel={defenderLabel} />
      <div className="an-formula">
        <span className="material-symbols-outlined">info</span>
        <span>
          命中判定：d20 + 攻击加值 {signed(opts.mod ?? 0)} ≥ 目标防御 → 命中；<b>天然 1 必失手</b>，<b>天然 20 必命中且重击</b>（重击率 {(hitChance(0, 20, opts).pCrit * 100).toFixed(doubleRoll ? 2 : 0)}%）。
          单元格为命中率（含重击），下方为普通命中所需的最小骰面。多段攻击只显示首段命中率，伤害页按逐段计算。
        </span>
      </div>

      <div className="an-matrix-scroll">
        <table className="an-matrix">
          <thead>
            <tr>
              <th className="an-mcorner">{attackerLabel}攻击 ↓ / {defenderLabel} →</th>
              {defenders.map((d) => (
                <th key={d.cid} className="an-mcol" title={`AC ${d.ac} · 强韧 ${d.fort} · 反射 ${d.ref} · 意志 ${d.will} · HP ${d.maxHp}`}>
                  <div className="an-mcol-name">{d.name}</div>
                  <div className="an-mcol-sub">{d.kind === "pc" ? `Lv${d.level ?? "?"}` : `${d.role ?? "怪物"}${d.level !== undefined ? ` Lv${d.level}` : ""}`}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {attackers.map((a) => {
              const models = views.get(a.cid)?.models ?? [];
              const rollable = models.map((m, idx) => ({ m, idx })).filter((x) => x.m.rollable);
              if (rollable.length === 0) return null;
              return (
                <Fragment key={a.cid}>
                  <tr className="an-mgroup">
                    <td colSpan={defenders.length + 1}>
                      {a.name}
                      <span>
                        {a.kind === "pc" ? (a.char?.className ? `${a.char.className} · ` : "") : `${a.role ?? ""}${a.level !== undefined ? ` Lv${a.level}` : ""}`}
                        {" · "}HP {a.maxHp}
                      </span>
                    </td>
                  </tr>
                  {rollable.map(({ m, idx }) => {
                    const first = m.segments[0];
                    return (
                      <tr key={idx}>
                        <th className="an-mrow" title={m.attack.effectText || m.issue || undefined}>
                          <div className="an-mrow-name">{cleanName(m.attack.name)}</div>
                          <div className="an-mrow-sub">
                            {first?.attackBonus !== null && first ? `${signed(first.attackBonus)} vs ${DEFENSE_LABEL[first.defense]}` : modelMeta(m)}
                            {m.segments.length > 1 ? ` · ${m.segments.length} 段` : ""}
                            {m.attack.range ? ` · ${m.attack.range}` : ""}
                          </div>
                        </th>
                        {defenders.map((d) => (
                          <HitCell key={d.cid} models={m} target={d} opts={opts} />
                        ))}
                      </tr>
                    );
                  })}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function HitCell({ models, target, opts }: { models: AttackModel; target: Combatant; opts: RollOptions }) {
  const segs = models.segments.filter((s) => s.attackBonus !== null);
  if (segs.length === 0) {
    return (
      <td className="an-mcell an-mcell--na" title={models.issue ?? "攻击加值需手填"}>
        —
        <small>需手填加值</small>
      </td>
    );
  }
  const hs: HitChance[] = segs.map((s) => hitChance(s.attackBonus as number, defenseOf(target, s.defense), opts));
  const main = hs[0];
  const varies = hs.some((h) => Math.abs(h.pHit - main.pHit) > 1e-9);
  const title = segs
    .map((s, i) => `${s.label ? s.label + " " : ""}${signed(s.attackBonus as number)} vs ${DEFENSE_LABEL[s.defense]} ${defenseOf(target, s.defense)}：命中 ${pct(hs[i].pHit)}（重击 ${(hs[i].pCrit * 100).toFixed(1)}%）`)
    .join("\n");
  return (
    <td className="an-mcell" style={probCellStyle(main.pHit)} title={title}>
      <b>
        {pct(main.pHit)}
        {varies ? `~${pct(Math.max(...hs.map((h) => h.pHit)))}` : ""}
      </b>
      <small>
        需{neededLabel(main.need)} · 重击 {(main.pCrit * 100).toFixed(1)}%
      </small>
    </td>
  );
}

/* ---------------- 伤害期望 ---------------- */

function DamageTab({
  dir,
  onDir,
  attackers,
  defenders,
  views,
  opts,
  scenarioId,
  onScenario,
  doubleRoll,
  onDoubleRoll,
  attackerLabel,
  defenderLabel,
}: {
  dir: Dir;
  onDir: (d: Dir) => void;
  attackers: Combatant[];
  defenders: Combatant[];
  views: Map<string, SideView>;
  opts: RollOptions;
  scenarioId: string;
  onScenario: (id: string) => void;
  doubleRoll: boolean;
  onDoubleRoll: (v: boolean) => void;
  attackerLabel: string;
  defenderLabel: string;
}) {
  if (attackers.length === 0 || defenders.length === 0) {
    return (
      <div className="an-tabwrap">
        <ScenarioBar dir={dir} onDir={onDir} scenarioId={scenarioId} onScenario={onScenario} doubleRoll={doubleRoll} onDoubleRoll={onDoubleRoll} attackerLabel={attackerLabel} defenderLabel={defenderLabel} />
        <div className="an-empty">
          {attackers.length === 0 ? `还没有${attackerLabel}棋子。` : `还没有${defenderLabel}棋子。`}
          先在遭遇中布置双方棋子，再回来演算。
        </div>
      </div>
    );
  }

  // 每名攻击者对每个目标的最佳攻击（每轮期望输出与击杀轮数）
  const bestRows = attackers.map((a) => {
    const models = views.get(a.cid)?.models ?? [];
    return {
      a,
      cells: defenders.map((d) => bestAttackAgainst(a, models, d, opts)),
    };
  });

  return (
    <div className="an-tabwrap">
      <ScenarioBar dir={dir} onDir={onDir} scenarioId={scenarioId} onScenario={onScenario} doubleRoll={doubleRoll} onDoubleRoll={onDoubleRoll} attackerLabel={attackerLabel} defenderLabel={defenderLabel} />
      <div className="an-formula">
        <span className="material-symbols-outlined">info</span>
        <span>
          期望伤害 = 普通命中 × 平均伤害 + 重击 × 重击伤害（骰面取满）+ 失手 × 半伤（仅「失手：一半伤害」）。
          已按目标抗力 / 易伤 / 免疫 / 虚体修正；「基准」为未计目标减伤的数值。多段攻击逐段独立结算后合计。
        </span>
      </div>

      <section className="an-section">
        <div className="an-section-head">
          <h2>每轮输出与击杀估算</h2>
          <span className="an-section-sub">取该{attackerLabel}期望伤害最高的攻击，对同一目标每轮重复使用；击杀轮数 = 目标最大生命 ÷ 每轮期望（未计控制、治疗、集火与走位）</span>
        </div>
        <div className="an-matrix-scroll">
          <table className="an-matrix an-matrix--best">
            <thead>
              <tr>
                <th className="an-mcorner">攻击者 ↓ / 目标 →</th>
                {defenders.map((d) => (
                  <th key={d.cid} className="an-mcol" title={`HP ${d.maxHp}`}>
                    <div className="an-mcol-name">{d.name}</div>
                    <div className="an-mcol-sub">HP {d.maxHp}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bestRows.map(({ a, cells }) => (
                <tr key={a.cid}>
                  <th className="an-mrow" title={a.kind === "pc" ? a.char?.className : a.role}>
                    <div className="an-mrow-name">{a.name}</div>
                    <div className="an-mrow-sub">{a.kind === "pc" ? (a.char?.className ?? "玩家") : `${a.role ?? ""} Lv${a.level ?? "?"}`}</div>
                  </th>
                  {cells.map((cell, i) => {
                    const d = defenders[i];
                    if (!cell) {
                      return (
                        <td key={d.cid} className="an-mcell an-mcell--na">
                          —
                          <small>无可算攻击</small>
                        </td>
                      );
                    }
                    const rounds = roundsToDefeat(cell.outcome.expected, d.maxHp);
                    return (
                      <td key={d.cid} className="an-mcell an-mcell--best" title={`最佳攻击：${cleanName(cell.model.attack.name)}\n命中 ${pct(cell.outcome.hit.pHit)} · 普通命中均伤 ${fmt(cell.outcome.avgOnHit)} · 重击 ${fmt(cell.outcome.critOnHit)}`}>
                        <b>≈ {fmt(cell.outcome.expected)} / 轮</b>
                        <small>
                          {cleanName(cell.model.attack.name)} · {rounds === null ? "—" : `约 ${fmt(rounds, 1)} 轮击杀`}
                        </small>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="an-section">
        <div className="an-section-head">
          <h2>逐项攻击期望伤害</h2>
          <span className="an-section-sub">每条可造成伤害的攻击各掷一次攻击骰时的期望实际扣血；— 表示该条伤害表达式无法自动解析或需手填</span>
        </div>
        <div className="an-matrix-scroll">
          <table className="an-matrix">
            <thead>
              <tr>
                <th className="an-mcorner">{attackerLabel}攻击 ↓ / {defenderLabel} →</th>
                {defenders.map((d) => (
                  <th key={d.cid} className="an-mcol" title={`抗力 ${JSON.stringify(d.resistances ?? {})} · 易伤 ${JSON.stringify(d.vulnerabilities ?? {})}${d.insubstantial ? " · 虚体" : ""}`}>
                    <div className="an-mcol-name">{d.name}</div>
                    <div className="an-mcol-sub">HP {d.maxHp}{d.insubstantial ? " · 虚体" : ""}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {attackers.map((a) => {
                const models = views.get(a.cid)?.models ?? [];
                const rows = models.map((m, idx) => ({ m, idx })).filter(({ m }) => m.rollable && (m.damaging || m.segments.some((s) => s.damage.expr.trim() !== "")));
                if (rows.length === 0) return null;
                return (
                  <Fragment key={a.cid}>
                    <tr className="an-mgroup">
                      <td colSpan={defenders.length + 1}>
                        {a.name}
                        <span>
                          {a.kind === "pc" ? (a.char?.className ? `${a.char.className} · ` : "") : `${a.role ?? ""}${a.level !== undefined ? ` Lv${a.level}` : ""}`}
                          {" · "}HP {a.maxHp}
                        </span>
                      </td>
                    </tr>
                    {rows.map(({ m, idx }) => (
                      <tr key={idx}>
                        <th className="an-mrow" title={m.attack.effectText || m.issue || undefined}>
                          <div className="an-mrow-name">{cleanName(m.attack.name)}</div>
                          <div className="an-mrow-sub">
                            {m.attack.halfDamageOnMiss ? "失手半伤 · " : ""}
                            {m.segments[0]?.damage.inferred ? "伤害据卡面文本 · " : ""}
                            {m.segments[0]?.damage.parsed ? `${m.segments[0].damage.expr}` : "伤害需手填"}
                            {m.segments.length > 1 ? ` · ${m.segments.length} 段` : ""}
                          </div>
                        </th>
                        {defenders.map((d) => (
                          <DamageCell key={d.cid} attacker={a} model={m} target={d} opts={opts} />
                        ))}
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function DamageCell({ attacker, model, target, opts }: { attacker: Combatant; model: AttackModel; target: Combatant; opts: RollOptions }) {
  const out = expectedDamage(attacker.attacks ?? [], model, target, opts);
  if (!out.computable) {
    return (
      <td className="an-mcell an-mcell--na" title={out.issue}>
        —
        <small>{out.issue && out.issue.length > 14 ? "需手填/见原文" : out.issue}</small>
      </td>
    );
  }
  const mitigated = Math.abs(out.expected - out.expectedRaw) > 0.05;
  return (
    <td
      className="an-mcell an-mcell--dmg"
      title={`期望 ${out.expected.toFixed(2)}（基准 ${out.expectedRaw.toFixed(2)}）\n命中 ${pct(out.hit.pHit)}（普通 ${pct(out.hit.pNormal)} / 重击 ${pct(out.hit.pCrit)} / 失手 ${pct(out.hit.pMiss)}）\n普通命中均伤 ${out.avgOnHit.toFixed(2)} · 重击 ${out.critOnHit.toFixed(2)}${out.segments > 1 ? `\n共 ${out.segments} 段，逐段独立命中` : ""}`}
    >
      <b>≈ {fmt(out.expected)}</b>
      <small>
        {mitigated ? `基准 ${fmt(out.expectedRaw)} · ` : ""}命中 {pct(out.hit.pHit)}
      </small>
    </td>
  );
}

/* ---------------- 能力一览 ---------------- */

function AbilitiesTab({
  pcs,
  monsters,
  capsByCid,
  views,
}: {
  pcs: Combatant[];
  monsters: Combatant[];
  capsByCid: Map<string, CapabilityHit[]>;
  views: Map<string, SideView>;
}) {
  return (
    <div className="an-tabwrap">
      <div className="an-formula">
        <span className="material-symbols-outlined">info</span>
        <span>
          玩家的能力摘要取自角色卡（职业、属性、威能、专长、装备、受训技能）；怪物的能力标签由卡面文字与语义效果按关键词归类（硬控 / 减益 / 持续伤害 / 强制移动 / 范围 / 灵气 / 多打 / 治疗 / 防御 / 召唤 / 战斗优势 / 传送 / 标记），
          仅作备团速览，具体结算以卡面原文为准。
        </span>
      </div>

      <section className="an-section">
        <div className="an-section-head">
          <h2>玩家能力</h2>
          <span className="an-section-sub">按角色卡展示；威能与专长以角色卡实际内容为准</span>
        </div>
        {pcs.length === 0 ? (
          <div className="an-empty">还没有玩家棋子。</div>
        ) : (
          <div className="an-ability-grid">
            {pcs.map((c) => (
              <PcAbilityCard key={c.cid} c={c} caps={capsByCid.get(c.cid) ?? []} models={views.get(c.cid)?.models ?? []} />
            ))}
          </div>
        )}
      </section>

      <section className="an-section">
        <div className="an-section-head">
          <h2>怪物能力</h2>
          <span className="an-section-sub">标签旁数字为涉及条目数，悬停可看来源威能/特性名称</span>
        </div>
        {monsters.length === 0 ? (
          <div className="an-empty">还没有怪物棋子。</div>
        ) : (
          <div className="an-ability-grid">
            {monsters.map((c) => (
              <MonsterAbilityCard key={c.cid} c={c} caps={capsByCid.get(c.cid) ?? []} models={views.get(c.cid)?.models ?? []} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function PcAbilityCard({ c, caps, models }: { c: Combatant; caps: CapabilityHit[]; models: AttackModel[] }) {
  const ch = c.char;
  const abilities = ch?.abilities ? Object.entries(ch.abilities) : [];
  const rollable = models.filter((m) => m.rollable);
  return (
    <div className="an-ability an-ability--pc">
      <div className="an-ability-head">
        <div>
          <div className="an-ability-name">{c.name}</div>
          <div className="an-ability-sub">
            Lv{c.level ?? "?"}
            {ch?.className ? ` · ${ch.className}` : ""}
            {ch?.race ? ` · ${ch.race}` : ""}
            {ch?.paragon ? ` · 典范 ${ch.paragon}` : ""}
            {ch?.epic ? ` · 史诗 ${ch.epic}` : ""}
          </div>
        </div>
      </div>

      <div className="an-ability-stats">
        <span><small>HP</small><b>{c.maxHp}</b></span>
        <span><small>重伤</small><b>{c.bloodied}</b></span>
        <span><small>回复力</small><b>{c.surgesLeft ?? c.surges ?? 0}/{c.surges ?? 0}</b></span>
        <span><small>回复值</small><b>{c.surgeValue}</b></span>
        <span><small>AC</small><b>{c.ac}</b></span>
        <span><small>强/反/意</small><b>{c.fort}/{c.ref}/{c.will}</b></span>
        <span><small>先攻</small><b>{signed(c.init)}</b></span>
        <span><small>速度</small><b>{c.speed}</b></span>
      </div>

      {abilities.length > 0 && (
        <div className="an-ability-block">
          <div className="an-ability-label">属性</div>
          <div className="an-chips-wrap">
            {abilities.map(([k, v]) => (
              <span key={k} className="an-chip an-chip--stat">{k} <b>{v}</b></span>
            ))}
          </div>
        </div>
      )}

      {rollable.length > 0 && (
        <div className="an-ability-block">
          <div className="an-ability-label">可自动演算的攻击</div>
          <div className="an-attack-list">
            {rollable.map((m, i) => (
              <div key={i} className="an-atk-line">
                <span className="an-atk-name">{cleanName(m.attack.name)}</span>
                <span className="an-atk-meta">{modelMeta(m)}</span>
                <span className="an-atk-dmg">
                  {m.segments[0]?.damage.parsed
                    ? `${m.segments[0].damage.expr}（均 ${fmt(m.segments[0].damage.avg)}${m.segments[0].damage.hasCritExpr ? `，重击 ${m.segments[0].damage.crit}` : ""}）`
                    : "伤害需手填"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {ch ? (
        <>
          <ChipBlock label={`威能（${ch.powerNames?.length ?? 0}）`} items={ch.powerNames ?? []} empty="角色卡未列出威能" />
          <ChipBlock label={`专长（${ch.featNames?.length ?? 0}）`} items={ch.featNames ?? []} empty="未列出专长" />
          <ChipBlock label={`装备（${ch.equipmentNames?.length ?? 0}）`} items={ch.equipmentNames ?? []} empty="未列出装备" />
          <ChipBlock label={`受训技能（${ch.trainedSkills?.length ?? 0}）`} items={ch.trainedSkills ?? []} empty="未列出受训技能" />
        </>
      ) : (
        <div className="an-ability-sub">未找到角色卡摘要（可能是 NPC 或旧存档棋子）。</div>
      )}

      {caps.length > 0 && (
        <div className="an-ability-block">
          <div className="an-ability-label">基本攻击能力标签</div>
          <CapabilityDetail caps={caps} />
        </div>
      )}
    </div>
  );
}

function MonsterAbilityCard({ c, caps, models }: { c: Combatant; caps: CapabilityHit[]; models: AttackModel[] }) {
  const traits = models.filter((m) => m.attack.kind === "trait" || m.attack.kind === "aura" || m.attack.aura || !m.rollable);
  return (
    <div className="an-ability an-ability--monster">
      <div className="an-ability-head">
        <div>
          <div className="an-ability-name">{c.name}</div>
          <div className="an-ability-sub">
            Lv{c.level ?? "?"}
            {c.role ? ` · ${c.role}` : ""}
            {c.tier ? ` · ${c.tier}` : ""}
            {c.sizeClass ? ` · ${c.sizeClass}` : c.size ? ` · 占 ${c.size} 格` : ""}
            {c.category ? ` · ${c.category}` : ""}
          </div>
        </div>
      </div>

      <div className="an-ability-stats">
        <span><small>HP</small><b>{c.maxHp}</b></span>
        <span><small>重伤</small><b>{c.bloodied}</b></span>
        <span><small>AC</small><b>{c.ac}</b></span>
        <span><small>强/反/意</small><b>{c.fort}/{c.ref}/{c.will}</b></span>
        <span><small>先攻</small><b>{signed(c.init)}</b></span>
        <span><small>速度</small><b>{c.speed}</b></span>
      </div>

      {(c.resistances && Object.keys(c.resistances).length > 0) || (c.vulnerabilities && Object.keys(c.vulnerabilities).length > 0) || (c.immunities?.length ?? 0) > 0 || c.insubstantial ? (
        <div className="an-ability-line">
          {c.resistances && Object.keys(c.resistances).length > 0 && <span className="an-tag an-tag--soft">抗力 {Object.entries(c.resistances).map(([k, v]) => `${k} ${v}`).join("、")}</span>}
          {c.vulnerabilities && Object.keys(c.vulnerabilities).length > 0 && <span className="an-tag an-tag--soft">易伤 {Object.entries(c.vulnerabilities).map(([k, v]) => `${k} ${v}`).join("、")}</span>}
          {c.immunities && c.immunities.length > 0 && <span className="an-tag an-tag--soft">免疫 {c.immunities.join("、")}</span>}
          {c.insubstantial && <span className="an-tag an-tag--soft">虚体（受伤减半）</span>}
        </div>
      ) : null}

      <div className="an-ability-block">
        <div className="an-ability-label">能力标签</div>
        <CapabilityDetail caps={caps} />
      </div>

      {traits.length > 0 && (
        <div className="an-ability-block">
          <div className="an-ability-label">特性 / 灵气（{traits.length}）</div>
          <div className="an-chips-wrap">
            {traits.slice(0, 18).map((m, i) => (
              <span key={i} className="an-chip" title={m.attack.effectText || undefined}>{cleanName(m.attack.name)}</span>
            ))}
            {traits.length > 18 && <span className="an-chip an-chip--more" title={traits.slice(18).map((m) => cleanName(m.attack.name)).join("\n")}>+{traits.length - 18}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function CapabilityDetail({ caps }: { caps: CapabilityHit[] }) {
  if (caps.length === 0) return <span className="an-cap-none">未识别到显著能力标签</span>;
  return (
    <div className="an-capdetail">
      {caps.map((c) => {
        const meta = CAPABILITY_META[c.key];
        return (
          <div key={c.key} className={`an-capdetail-row an-cap--${c.key}`}>
            <span className="an-capdetail-tag" title={meta.desc}>
              <span className="material-symbols-outlined">{meta.icon}</span>
              {meta.label}
            </span>
            <span className="an-capdetail-powers">{c.powers.join("、")}</span>
          </div>
        );
      })}
    </div>
  );
}

function ChipBlock({ label, items, empty }: { label: string; items: string[]; empty: string }) {
  return (
    <div className="an-ability-block">
      <div className="an-ability-label">{label}</div>
      {items.length === 0 ? (
        <span className="an-cap-none">{empty}</span>
      ) : (
        <div className="an-chips-wrap">
          {items.map((n, i) => (
            <span key={i} className="an-chip" title={n}>{n}</span>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------- 先攻 ---------------- */

function InitTab({
  pcs,
  monsters,
  take10,
  onTake10,
}: {
  pcs: Combatant[];
  monsters: Combatant[];
  take10: boolean;
  onTake10: (v: boolean) => void;
}) {
  if (pcs.length === 0 || monsters.length === 0) {
    return (
      <div className="an-tabwrap">
        <div className="an-empty">先攻概率需要同时有玩家与怪物棋子。</div>
      </div>
    );
  }
  return (
    <div className="an-tabwrap">
      <div className="an-controls">
        <label className="an-check" title="《法师手册·附录1：先攻》：先攻差 ≥ +4 时取10更划算；取10后不再掷骰">
          <input type="checkbox" checked={take10} onChange={(e) => onTake10(e.target.checked)} />
          <span>玩家先攻取 10</span>
        </label>
        <span className="an-controls-note">双方各掷 d20 + 先攻加值；平手时先攻加值高者先，加值也相同则各 50%</span>
      </div>
      <div className="an-formula">
        <span className="material-symbols-outlined">info</span>
        <span>
          两枚 d20 之差的分布中间高两边低，所以先攻胜率随先攻差呈 <b>S 型曲线</b>，不是每点 5% 的直线（同 <code>法师手册·附录1：先攻</code>）。
          表格为「该玩家先于该怪物行动」的概率；怪物先手概率 = 100% − 表中数值。
        </span>
      </div>

      <div className="an-matrix-scroll">
        <table className="an-matrix an-matrix--init">
          <thead>
            <tr>
              <th className="an-mcorner">玩家 ↓ / 怪物 →（先手率）</th>
              {monsters.map((m) => (
                <th key={m.cid} className="an-mcol" title={`先攻 ${signed(m.init)}`}>
                  <div className="an-mcol-name">{m.name}</div>
                  <div className="an-mcol-sub">先攻 {signed(m.init)}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pcs.map((pc) => (
              <tr key={pc.cid}>
                <th className="an-mrow" title={`先攻 ${signed(pc.init)}`}>
                  <div className="an-mrow-name">{pc.name}</div>
                  <div className="an-mrow-sub">先攻 {signed(pc.init)}</div>
                </th>
                {monsters.map((mon) => {
                  const prob = initiativeWinProb(pc.init, mon.init, { takeTen: take10 });
                  const diff = pc.init - mon.init;
                  return (
                    <td key={mon.cid} className="an-mcell an-mcell--init" style={probCellStyle(prob)} title={`先攻差 ${signed(diff)}${take10 ? " · 玩家取10" : ""}`}>
                      <b>{pct(prob)}</b>
                      <small>先攻差 {signed(diff)}</small>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="an-section">
        <div className="an-section-head">
          <h2>先攻加值一览</h2>
          <span className="an-section-sub">加值高者先行动；想抢先手时可参考上表的概率而不是只比加值大小</span>
        </div>
        <div className="an-init-lists">
          <div>
            <div className="an-ability-label">玩家</div>
            <div className="an-chips-wrap">
              {[...pcs].sort((a, b) => b.init - a.init).map((c) => (
                <span key={c.cid} className="an-chip">{c.name} <b>{signed(c.init)}</b></span>
              ))}
            </div>
          </div>
          <div>
            <div className="an-ability-label">怪物</div>
            <div className="an-chips-wrap">
              {[...monsters].sort((a, b) => b.init - a.init).map((c) => (
                <span key={c.cid} className="an-chip">{c.name} <b>{signed(c.init)}</b></span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
