/**
 * 时间点（P1 最小定义；P2 扩展为完整的轮/回合/阶段模型）。
 * 用 (round, step) 做全序比较即可支撑消失条件的判定。
 */
export interface TimePoint {
  /** 第几轮，从 1 开始；突袭轮视为第 0 轮（P2 细化）。 */
  round: number;
  /** 轮内单调递增的步数，用于区分同一轮里的先后。 */
  step: number;
}

export function compareTime(a: TimePoint, b: TimePoint): number {
  return a.round - b.round || a.step - b.step;
}

export const TIME_ZERO: TimePoint = { round: 0, step: 0 };

/**
 * 遭遇阶段：
 * - surprise：第 0 轮（突袭轮），只有未被突袭者按先攻行动；
 * - normal：第 1 轮起的常规轮；
 * - ended：遭遇结束。
 */
export type EncounterPhase = "surprise" | "normal" | "ended";

/** 突袭轮固定记为第 0 轮（核心需求 附录A）。 */
export const SURPRISE_ROUND = 0;

export interface TurnState {
  /** 当前轮实际参与的行动顺序（突袭轮会剔除被突袭者）。 */
  order: string[];
  /** 完整先攻顺序；突袭轮结束后恢复为它。 */
  all: string[];
  /** 当前行动者在 order 中的下标。 */
  index: number;
  /** 第几轮；突袭轮为 0。 */
  round: number;
  phase: EncounterPhase;
}

export interface TurnStateInit {
  /** 完整先攻顺序（高→低）。 */
  order: readonly string[];
  /** 是否存在突袭轮。 */
  hasSurprise?: boolean;
  /** 被突袭者 id；突袭轮中不能行动，直接从行动顺序里剔除。 */
  surprised?: readonly string[];
}

export function createTurnState(init: TurnStateInit): TurnState {
  const all = [...init.order];
  if (init.hasSurprise) {
    const surprised = new Set(init.surprised ?? []);
    return { order: all.filter((id) => !surprised.has(id)), all, index: 0, round: SURPRISE_ROUND, phase: "surprise" };
  }
  return { order: all, all, index: 0, round: 1, phase: "normal" };
}

export function activeCombatant(state: TurnState): string | undefined {
  if (state.phase === "ended") return undefined;
  return state.order[state.index];
}

export function isSurpriseRound(state: TurnState): boolean {
  return state.phase === "surprise";
}

/**
 * 结束当前行动者的回合，推进到下一个行动者。
 * 一轮走完：突袭轮之后进入第 1 轮常规轮（恢复完整顺序）；常规轮则轮数 +1。
 */
export function advanceTurn(state: TurnState): TurnState {
  if (state.phase === "ended") return state;
  const nextIndex = state.index + 1;
  if (nextIndex < state.order.length) {
    return { ...state, index: nextIndex };
  }
  if (state.phase === "surprise") {
    return { order: [...state.all], all: state.all, index: 0, round: 1, phase: "normal" };
  }
  return { order: state.order, all: state.all, index: 0, round: state.round + 1, phase: "normal" };
}

export function endEncounter(state: TurnState): TurnState {
  return { ...state, phase: "ended" };
}
