/**
 * P0 规则样本格式。
 *
 * 这里只描述“题目、标准答案、依据”，不含任何结算代码。
 * P1 起由新内核逐条跑这些样本，P0 阶段只检查样本本身是否完整、是否失衡。
 */

/** 样本分组（先攻、视线与隐蔽为 P2 起始时按 Q-001 补入）。 */
export type FixtureGroup =
  | "action-economy"
  | "attack-damage"
  | "conditions"
  | "ongoing-damage"
  | "opportunity-attack-reaction"
  | "zones"
  | "auras"
  | "forced-movement-dying"
  | "surprise-round"
  | "initiative"
  | "visibility";

export const FIXTURE_GROUPS = [
  "action-economy",
  "attack-damage",
  "conditions",
  "ongoing-damage",
  "opportunity-attack-reaction",
  "zones",
  "auras",
  "forced-movement-dying",
  "surprise-round",
  "initiative",
  "visibility",
] as const satisfies readonly FixtureGroup[];

/**
 * confirmed：万律书、需求文档、归档表现一致，可直接作为验收答案。
 * pending-ruling：存在口径分歧或 V1 范围未定，必须由 DM 裁定后才能实现。
 */
export type FixtureStatus = "confirmed" | "pending-ruling";

export type GridPosition = { x: number; y: number };

export type DefenseKey = "ac" | "fort" | "ref" | "will";

export type DamageType =
  | "untyped"
  | "fire"
  | "cold"
  | "lightning"
  | "thunder"
  | "acid"
  | "poison"
  | "necrotic"
  | "radiant"
  | "psychic"
  | "force";

/** 动作槽。action-point 不是动作本身，而是“花行动点换来的额外动作”。 */
export type ActionSlot =
  | "standard"
  | "move"
  | "minor"
  | "free"
  | "immediate"
  | "opportunity"
  | "action-point";

/** 行动经济的统计口径：本回合 / 本轮 / 本遭遇。 */
export type EconomyWindow = "turn" | "round" | "encounter";

export type LifeState = "alive" | "bloodied" | "dying" | "unconscious" | "dead";

/** 一次伤害的输入或结果。amount 是已掷出的总伤害，dice 只用于说明来源。 */
export type DamageSpec = {
  amount: number;
  dice?: string;
  types?: DamageType[];
  /** 伤害从哪来，决定虚弱、抗力等是否适用。 */
  origin?: "attack" | "ongoing" | "effect" | "aura" | "zone" | "terrain";
};

/** 已消耗的行动，用来设置“这个动作已经用过了”的初始局面。 */
export type EconomyState = {
  turn?: Partial<Record<ActionSlot, number>> & { freeAttack?: number };
  round?: Partial<Record<ActionSlot, number>>;
  encounter?: Partial<Record<ActionSlot, number>>;
};

export type CombatantSetup = {
  id: string;
  name: string;
  role: "pc" | "monster" | "ally" | "object";
  hp: number;
  maxHp?: number;
  bloodied?: number;
  tempHp?: number;
  defenses?: Partial<Record<DefenseKey, number>>;
  speed?: number;
  position?: GridPosition;
  size?: 1 | 2 | 3;
  reach?: number;
  conditions?: string[];
  resistances?: Partial<Record<DamageType | "all", number>>;
  vulnerabilities?: Partial<Record<DamageType | "all", number>>;
  immunities?: DamageType[];
  regeneration?: number;
  surges?: number;
  /** “被标记”状态的标记来源 id；用于判断攻击非标记者时的 -2。 */
  markedBy?: string;
  economy?: EconomyState;
  /** 先攻检定结果（已掷出的总数）。 */
  initiative?: number;
  /** 先攻调整值，用于平局决胜。 */
  initiativeMod?: number;
};

/** 区域、灵气、地形、陷阱等不占先攻的永久物。 */
export type PermanentSetup = {
  id: string;
  name: string;
  kind: "zone" | "aura" | "terrain" | "trap";
  owner?: string;
  /** 固定覆盖格。区域落地后不再变化。 */
  cells?: GridPosition[];
  /** 灵气：跟随谁 + 半径。 */
  follows?: string;
  radius?: number;
  origin?: GridPosition;
  /** 阻挡移动（墙等）。 */
  blocksMovement?: boolean;
  /** 困难地形：主动移动多花 1 格，被迫移动无视。 */
  difficult?: boolean;
  /** 区域/灵气在受影响者回合开始时造成的伤害。 */
  turnStartDamage?: { amount: number; type?: DamageType };
  /** 区域内生物的攻击骰减值（同类只取最严重，不叠加）。 */
  attackPenalty?: number;
  /** 区域内生物的所有防御减值（同类只取最严重，不叠加）。 */
  defensePenalty?: number;
  /** 可移动区域：创造者回合结束时失去效果线则结束。 */
  movable?: boolean;
  note?: string;
};

export type ScenarioSetup = {
  combatants: CombatantSetup[];
  permanents?: PermanentSetup[];
  /** 地图尺寸与结构化地形。 */
  map?: {
    width: number;
    height: number;
    /** 障碍格：阻移动、阻效果线、阻视线（石墙、岩石等）。 */
    obstacles?: GridPosition[];
    /** 透明墙：阻效果线但不阻视线（力场墙等）。 */
    transparentWalls?: GridPosition[];
    /** 困难地形：只影响移动。 */
    difficult?: GridPosition[];
    /** 障目格及程度；轻度不阻视线，重度与完全阻视线。 */
    obscured?: Array<{ at: GridPosition; degree: "light" | "heavy" | "total" }>;
  };
  /** 当前是谁的回合（combtant id）；不填表示不在任何人的回合内。 */
  currentTurn?: string;
  /** 是否处于突袭轮（第 0 轮）。 */
  inSurpriseRound?: boolean;
  /** 无法用结构表达的事实，例如“这是突袭轮”。 */
  situation?: string[];
};

import type { MovementKind } from "../pipeline/move";

/** 移动方式；与内核 pipeline/move.ts 的 MovementKind 保持同一份定义。 */
export type MovementMode = MovementKind;

/** 样本里“做了什么”。一次只写一个主要动作。 */
export type ScenarioAction =
  | { kind: "use-action"; actor: string; slot: ActionSlot; detail?: string; attack?: boolean }
  | {
      kind: "attack";
      actor: string;
      target: string;
      power?: string;
      attackBonus?: number;
      defense?: DefenseKey;
      d20?: number;
      /** 是否具有战斗优势（+2）。 */
      combatAdvantage?: boolean;
      /** 掩护：部分 −2，超级 −5。 */
      cover?: "partial" | "superior";
      /** 威能类型：在邻接时使用远程/区域威能会引发借机动作（oa-03）。 */
      powerKind?: "melee" | "ranged" | "area" | "close";
      damage?: DamageSpec;
      note?: string;
    }
  | { kind: "move"; actor: string; mode: MovementMode; path?: GridPosition[]; to?: GridPosition; note?: string }
  | { kind: "effect"; source?: string; target: string; effect: string; duration?: string; note?: string }
  | { kind: "damage"; source?: string; target: string; damage: DamageSpec; note?: string }
  | { kind: "heal"; source?: string; target: string; amount: number; spendSurge?: boolean; note?: string }
  | { kind: "save"; target: string; d20: number; against?: string }
  | { kind: "trigger"; event: string; actor?: string; target?: string; note?: string }
  | { kind: "turn"; actor: string; phase: "start" | "end" }
  | { kind: "surprise"; phase: "start" | "end" }
  | { kind: "initiative" }
  | { kind: "visibility" }
  | { kind: "custom"; description: string };

/** 标准答案里的一条断言。P1 的内核会逐条比对。 */
export type ExpectedCheck =
  | { kind: "hp"; target: string; value: number }
  | { kind: "tempHp"; target: string; value: number }
  | { kind: "damageTaken"; target: string; value: number }
  | { kind: "condition"; target: string; condition: string; present: boolean }
  | { kind: "lifeState"; target: string; state: LifeState }
  | { kind: "economy"; target: string; slot: ActionSlot; remaining: number; window: EconomyWindow }
  | { kind: "position"; target: string; at: GridPosition }
  | { kind: "attackOutcome"; target: string; outcome: "hit" | "miss" | "crit" }
  | { kind: "permanent"; target: string; state: "present" | "ended" }
  | { kind: "pending"; code: string; label: string }
  | { kind: "rejected"; code: string; label: string }
  | { kind: "nodeOrder"; nodes: string[] }
  | { kind: "initiativeOrder"; order: string[] }
  | { kind: "lineOfSight"; from: string; to: string; visible: boolean }
  | { kind: "lineOfEffect"; from: string; to: string; effect: boolean }
  | {
      kind: "concealment";
      attacker: string;
      target: string;
      powerKind?: "melee" | "ranged" | "area" | "close";
      penalty: number;
    }
  | { kind: "note"; text: string };

/** 依据。万律书优先；需求文档次之；归档表现只作参考。 */
export type RuleBasis = {
  source: "万律书" | "核心需求" | "执行方案" | "归档系统";
  /** 万律书用章节路径，例如 ch6/回合结构；其它来源写文档小节。 */
  ref: string;
  title: string;
  quote?: string;
};

export type Fixture = {
  /** 组前缀 + 两位序号，例如 ae-01。 */
  id: string;
  group: FixtureGroup;
  title: string;
  /** 这个样本只回答的一个关键结论。 */
  question: string;
  setup: ScenarioSetup;
  action: ScenarioAction;
  expected: ExpectedCheck[];
  basis: RuleBasis[];
  /** 覆盖的规则点，必须在 REQUIRED_RULES 的清单里。 */
  covers: string[];
  status: FixtureStatus;
  /** pending-ruling 时必须写明要 DM 决定什么。 */
  ruling?: string;
};

/** 明确排除在 P0 之外的万律书内容。 */
export type ScopeExclusion = {
  area: string;
  bookRef: string;
  reason: string;
};

export type RequiredRule = {
  key: string;
  label: string;
};
