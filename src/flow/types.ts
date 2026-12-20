/**
 * FightFlow 工作流内核的数据格式。
 *
 * 设计约定：
 * - 一切“持续到……”都归结为指向某个时点（TimeAnchor）。
 * - 状态按“实例”存储，同一状态可多来源、各自独立到期。
 * - 规则分三层：core（核心规则，只读）/ compendium（资料）/ special（特例，可增删）。
 *   特例只能“压过”核心规则的判定结果，不能修改核心规则本身。
 * - 每次执行产出结构化 TraceNode，工作流视图、日志、撤回共用同一份数据。
 */

export type RuleLayer = "core" | "compendium" | "special";

/* ---------------- 时点 ---------------- */

export type TimeAnchor =
  | { kind: "turn"; owner: "source" | "target" | "active"; phase: "start" | "end"; offset: number; baseRound?: number }
  | { kind: "round"; phase: "start" | "end"; offset: number; baseRound?: number }
  | { kind: "encounter"; phase: "end" }
  | { kind: "save" } // 豁免终止
  | { kind: "sustain" } // 需要维持
  | { kind: "permanent" };

export interface TimePoint {
  id: string; // 例：r2:m1:end
  round: number;
  cid?: string; // 回合所属棋子；轮次时点为空
  phase: "start" | "end";
  order: number; // 全局可比较的序号
  label: string;
}

/* ---------------- 状态实例 ---------------- */

export type StackPolicy = "refresh" | "independent" | "ignore";

export interface StateInstance {
  id: string;
  condition: string; // 状态表 key，含 AI 自定义条目
  target: string; // 棋子唯一代号
  source?: string; // 施加者代号
  origin?: string; // 来源威能/特性名
  appliedAt: string; // 施加时的时点 id
  expires: TimeAnchor;
  stack: StackPolicy;
  note?: string;
  /** 豁免时机：save kind 实例在哪个回合边界掷豁免。缺省 = end。 */
  savePhase?: "start" | "end";
}

export interface ConditionDef {
  key: string;
  label: string;
  layer: RuleLayer; // core = 内置；special = AI/DM 自定义
  text?: string; // 原文或说明
}

export interface OngoingInstance {
  id: string;
  amount: number;
  type: string[];
  target: string;
  source?: string;
  expires: TimeAnchor;
  /** 豁免时机：缺省 = end。配合 expires.kind="save" 使用。 */
  savePhase?: "start" | "end";
}

/** 防御/攻击修正也按实例保存，来源与到期时点互不影响 */
export interface ModifierInstance {
  id: string;
  kind: "defense" | "attack";
  defense?: DefenseKey | "all";
  value: number;
  target: string;
  source?: string;
  origin?: string;
  appliedAt: string;
  expires: TimeAnchor;
}

export interface DamageBreakdown {
  raw: number;
  immune: boolean;
  resisted: number;
  vulnBonus: number;
  halfAfterMods?:boolean;
  weakenedHalf: boolean;
  insubHalf: boolean;
  actual: number;
  absorbed: number;
}

/* ---------------- 原子指令 ---------------- */

/** "$target"=当前目标，"$source"=来源棋子，"$active"=当前行动棋子，其余视为具体 cid */
export type TargetRef = string;

export type ConditionExpr =
  | { has: string; target?: TargetRef }
  | { not: ConditionExpr }
  | { all: ConditionExpr[] }
  | { any: ConditionExpr[] }
  | { hpBelow: number; target?: TargetRef };

export type DefenseKey = "ac" | "fort" | "ref" | "will";

export type Op =
  | { op: "roll"; expr: string; manual?: number; as?: string }
  | { op: "dealDamage"; halfAfterMods?:boolean; target: TargetRef; expr: string; type?: string[]; manual?: number }
  | { op: "heal"; target: TargetRef; amount: number }
  | {
      op: "applyCondition";
      target: TargetRef;
      condition: string;
      expires: TimeAnchor;
      stack?: StackPolicy;
      source?: TargetRef;
      origin?: string;
    }
  | { op: "removeCondition"; target: TargetRef; condition: string; instanceId?: string }
  | { op: "addOngoing"; target: TargetRef; amount: number; type?: string[]; expires: TimeAnchor }
  | { op: "removeOngoing"; target: TargetRef; instanceId?: string; type?: string[] }
  | { op: "setTempHp"; target: TargetRef; amount: number }
  | { op: "adjustDefense"; target: TargetRef; defense: DefenseKey | "all"; value: number; expires: TimeAnchor; origin?: string }
  | { op: "adjustAttack"; target: TargetRef; value: number; expires: TimeAnchor; origin?: string }
  | { op: "moveForced"; target: TargetRef; dx: number; dy: number }
  | { op: "if"; when: ConditionExpr; then: Op[]; else?: Op[] }
  | { op: "forEach"; over: TargetRef[]; do: Op[] }
  | { op: "manual"; raw: string };

export interface Workflow {
  id: string;
  name: string;
  trigger: "onHit" | "onMiss" | "effect" | "turnStart" | "turnEnd" | "manual";
  sourceText?: string; // 原文锚点
  steps: Op[];
}

/* ---------------- 执行轨迹 ---------------- */

export interface TraceChange {
  kind: "hp" | "tempHp" | "position" | "stateAdded" | "stateRemoved" | "ongoing" | "modifier" | "note";
  cid?: string;
  text: string;
  before?: unknown;
  after?: unknown;
}

export interface TraceNode {
  id: string;
  op: string;
  layer: RuleLayer; // 视图据此决定节点颜色：核心规则 / 特例
  label: string;
  detail?: string;
  rolls?: { expr: string; value: number; manual: boolean; event?: import("../rollHistory").RollEvent; modifier?: number; total?: number }[];
  damage?: DamageBreakdown;
  changes: TraceChange[];
  status: "ok" | "skipped" | "manual";
  children: TraceNode[];
}

/* ---------------- 世界状态 ---------------- */

export interface FlowToken {
  cid: string;
  name: string;
  hp: number;
  maxHp: number;
  speed: number;
  x: number;
  y: number;
  states: StateInstance[];
  ongoing: OngoingInstance[];
  modifiers?: ModifierInstance[];
  tempHp?: number;
  kind?: "pc" | "monster";
  bloodied?: number;
  deathSaveFails?: number;
  defenses?: Partial<Record<DefenseKey, number>>;
  resistances?: Record<string, number>;
  vulnerabilities?: Record<string, number>;
  immunities?: string[];
  insubstantial?: boolean;
}

/** 核心规则：只读。特例可以覆盖它的判定结果，但不能修改它 */
export interface CoreRule {
  id: string;
  name: string;
  layer: "core";
  when?: ConditionExpr;
  set: { speed?: number };
}

/** 特例：作用范围内压过 overrides 指向的核心规则 */
export interface SpecialRule {
  id: string;
  name: string;
  layer: "special";
  overrides: string; // 核心规则 id
  scope?: string[]; // 作用的棋子 cid；缺省为全部
  when?: ConditionExpr;
  set: { speed?: number };
  sourceText?: string;
}

export interface FlowWorld {
  round: number;
  activeCid: string;
  turnOrder: string[]; // 先攻顺序
  now: string; // 当前时点 id
  seq: number; // 世界级递增编号，保证状态/持续伤害实例 id 全局唯一
  tokens: Record<string, FlowToken>;
  conditions: Record<string, ConditionDef>; // 状态表（核心 + 自定义）
  specials: SpecialRule[];
}
