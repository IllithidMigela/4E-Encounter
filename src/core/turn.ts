/**
 * 行动经济（万律书 ch6：回合中的动作 / 即时动作 / 借机动作 / 自由动作 / 花费行动点）。
 *
 * 纯数据 + 纯函数：不持有世界，只回答“这个动作还能不能用几次”，
 * 以及一次使用动作后额度的改变。放行/拒绝的最终解释交给上层节点记录。
 *
 * 三个时间窗口：
 * - turn：标准 / 移动 / 次要 / 借机 / 自由 / 自由动作攻击（每次自己回合开始重置）
 * - round：即时（中断与反应共用一次，自己下回合开始重置）
 * - encounter：行动点（冒险者每遭遇 1 点；怪物按每轮 1 点，P2 先统一为可用 1）
 */

/** 可在“回合窗口”里计数的额度。free 恒为无限，用 -1 表示。 */
export type TurnSlot = "standard" | "move" | "minor" | "opportunity" | "free" | "freeAttack";
export type RoundSlot = "immediate";
export type EncounterSlot = "action-point";

export type EconomySlot = "standard" | "move" | "minor" | "free" | "immediate" | "opportunity" | "action-point";
export type EconomyWindow = "turn" | "round" | "encounter";

export const UNLIMITED = -1;

export interface TurnEconomy {
  standard: number;
  move: number;
  minor: number;
  opportunity: number;
  /** 恒为 -1（无限）。 */
  free: number;
  /** 每回合能以自由动作使用攻击威能的次数。 */
  freeAttack: number;
}

export interface RoundEconomy {
  immediate: number;
}

export interface EncounterEconomy {
  actionPoint: number;
}

export interface Economy {
  turn: TurnEconomy;
  round: RoundEconomy;
  encounter: EncounterEconomy;
}

/** 一次遭遇开始 / 一个回合开始时的额度。 */
export function defaultEconomy(): Economy {
  return {
    turn: { standard: 1, move: 1, minor: 1, opportunity: 1, free: UNLIMITED, freeAttack: 1 },
    round: { immediate: 1 },
    encounter: { actionPoint: 1 },
  };
}

/**
 * 样本里用来设置“已经用掉多少”的初始局面。
 * - turn / round 填“已用次数”，剩余 = 默认 − 已用（下限 0）。
 * - encounter.actionPoint 填“当前可用行动点”（行动点是资源，不是次数）。
 */
export interface EconomyInit {
  turn?: Partial<Record<TurnSlot, number>>;
  round?: Partial<Record<RoundSlot, number>>;
  encounter?: { actionPoint?: number };
}

export function economyFromInit(init?: EconomyInit): Economy {
  const e = defaultEconomy();
  if (!init) return e;
  if (init.turn) {
    for (const key of Object.keys(init.turn) as TurnSlot[]) {
      const used = init.turn[key] ?? 0;
      if (key === "free") continue; // 无限，永远 -1
      e.turn[key] = Math.max(0, e.turn[key] - used);
    }
  }
  if (init.round?.immediate) {
    e.round.immediate = Math.max(0, e.round.immediate - init.round.immediate);
  }
  if (init.encounter?.actionPoint !== undefined) {
    e.encounter.actionPoint = Math.max(0, init.encounter.actionPoint);
  }
  return e;
}

/** 查询某槽位在某窗口下还剩几次；不匹配的组合返回 0。free 返回 -1。 */
export function remainingOf(economy: Economy, slot: EconomySlot, window: EconomyWindow): number {
  if (window === "turn") {
    switch (slot) {
      case "standard":
      case "move":
      case "minor":
      case "opportunity":
      case "free":
        return economy.turn[slot];
      default:
        return 0;
    }
  }
  if (window === "round") {
    return slot === "immediate" ? economy.round.immediate : 0;
  }
  return slot === "action-point" ? economy.encounter.actionPoint : 0;
}

/** 新回合开始时，回合窗口恢复到各一次；自由动作攻击也恢复。 */
export function resetTurnEconomy(economy: Economy): void {
  economy.turn = { standard: 1, move: 1, minor: 1, opportunity: 1, free: UNLIMITED, freeAttack: 1 };
}

/** 自己回合开始时，即时动作额度恢复（中断与反应共用）。 */
export function resetRoundEconomy(economy: Economy): void {
  economy.round.immediate = 1;
}

export type TurnRejectionCode =
  | "surprised-cannot-act"
  | "surprise-single-action"
  | "no-action-point-in-surprise"
  | "standard-already-spent"
  | "move-already-spent"
  | "minor-already-spent"
  | "immediate-in-own-turn"
  | "immediate-already-used"
  | "opportunity-in-own-turn"
  | "opportunity-already-spent"
  | "free-attack-limit"
  | "action-point-already-spent";

export type TurnPendingCode = "free-attack-over-limit";

export interface UseActionInput {
  slot: EconomySlot;
  /** 自由动作是否在使用攻击威能（决定是否受每回合一次限制）。 */
  attack?: boolean;
  /** 当前是谁的回合；undefined 表示不在任何人的回合内。 */
  currentTurn?: string;
  /** 是否处于突袭轮。 */
  inSurpriseRound?: boolean;
  /** 行动者是否“被突袭”。 */
  surprised?: boolean;
}

export interface UseActionResult {
  ok: boolean;
  rejected: TurnRejectionCode[];
  pending: TurnPendingCode[];
  log: string[];
}

const usedAnyMainAction = (turn: TurnEconomy): boolean =>
  turn.standard < 1 || turn.move < 1 || turn.minor < 1;

const MAIN_SLOTS: ReadonlyArray<"standard" | "move" | "minor"> = ["standard", "move", "minor"];

/**
 * 尝试使用一个动作。会就地修改 economy。
 * 先检查禁止类（被突袭、突袭轮、自己的回合、额度），通过后才扣减额度。
 */
export function useAction(economy: Economy, actor: string, input: UseActionInput): UseActionResult {
  const rejected: TurnRejectionCode[] = [];
  const pending: TurnPendingCode[] = [];
  const log: string[] = [];
  const reject = (code: TurnRejectionCode, text: string) => {
    rejected.push(code);
    log.push(`rejected: ${code}（${text}）`);
  };

  // 被突袭者在本轮完全不能行动，连自由动作也不行。
  if (input.surprised) {
    reject("surprised-cannot-act", "被突袭者不能进行任何动作");
    return { ok: false, rejected, pending, log };
  }

  if (input.inSurpriseRound) {
    // 突袭轮不能花行动点。
    if (input.slot === "action-point") {
      reject("no-action-point-in-surprise", "突袭轮不能花费行动点");
      return { ok: false, rejected, pending, log };
    }
    // 未突袭者在突袭轮只能做一个标准/移动/次要动作。
    if ((MAIN_SLOTS as readonly string[]).includes(input.slot)) {
      if (usedAnyMainAction(economy.turn)) {
        reject("surprise-single-action", "突袭轮只能选择一个主动作");
        return { ok: false, rejected, pending, log };
      }
    }
  }

  const ownTurn = input.currentTurn !== undefined && input.currentTurn === actor;

  switch (input.slot) {
    case "action-point": {
      if (economy.encounter.actionPoint <= 0) {
        reject("action-point-already-spent", "本遭遇的行动点已用完");
        return { ok: false, rejected, pending, log };
      }
      economy.encounter.actionPoint -= 1;
      economy.turn.standard += 1;
      log.push("action-point: 消耗 1 点，获得一个额外标准动作");
      return { ok: true, rejected, pending, log };
    }
    case "immediate": {
      if (ownTurn) {
        reject("immediate-in-own-turn", "不能在自己的回合使用即时动作");
        return { ok: false, rejected, pending, log };
      }
      if (economy.round.immediate <= 0) {
        reject("immediate-already-used", "本轮即时动作已用完");
        return { ok: false, rejected, pending, log };
      }
      economy.round.immediate -= 1;
      log.push("immediate: 本轮额度 -1");
      return { ok: true, rejected, pending, log };
    }
    case "opportunity": {
      if (ownTurn) {
        reject("opportunity-in-own-turn", "不能在自己的回合使用借机动作");
        return { ok: false, rejected, pending, log };
      }
      if (economy.turn.opportunity <= 0) {
        reject("opportunity-already-spent", "本回合借机动作已用完");
        return { ok: false, rejected, pending, log };
      }
      economy.turn.opportunity -= 1;
      log.push("opportunity: 本回合额度 -1");
      return { ok: true, rejected, pending, log };
    }
    case "free": {
      if (input.attack) {
        if (economy.turn.freeAttack <= 0) {
          reject("free-attack-limit", "每回合只能以自由动作使用攻击威能一次");
          pending.push("free-attack-over-limit");
          log.push("pending: free-attack-over-limit（默认拒绝；DM 可放行并留痕）");
          return { ok: false, rejected, pending, log };
        }
        economy.turn.freeAttack -= 1;
        log.push("free-attack: 本回合攻击额度 -1");
        return { ok: true, rejected, pending, log };
      }
      log.push("free: 自由动作不限次数");
      return { ok: true, rejected, pending, log };
    }
    default: {
      // standard / move / minor
      const slot = input.slot as "standard" | "move" | "minor";
      if (economy.turn[slot] <= 0) {
        reject(`${slot}-already-spent` as TurnRejectionCode, "本回合该动作已用完");
        return { ok: false, rejected, pending, log };
      }
      economy.turn[slot] -= 1;
      log.push(`${slot}: 本回合额度 -1`);
      return { ok: true, rejected, pending, log };
    }
  }
}
