/**
 * 回合指针 / 行动经济 ↔ World 纯函数桥接（重构第 4 阶段）。
 *
 * 唯一真源是世界：
 * - world.turn：先攻顺序、当前下标、轮次、阶段。
 * - world.economy：cid → 动作预算 / 行动点 / 本回合是否用过行动点。
 *
 * App 的 combatants 投影在此基础上叠加这些字段（storedCombatants 里的同名字段不再作数）。
 * 所有函数都不修改入参 world（返回新 World），避免污染撤销快照；未变化时原样返回。
 */
import type { World, WorldEconomy, WorldTurn } from "../core/world";
import type { Combatant } from "../types";

export type Updater<T> = T | ((prev: T) => T);

/** 解包「值或更新函数」：兼容 App 里两套 setter 用法。 */
export function resolveValue<T>(input: Updater<T>, prev: T): T {
  return typeof input === "function" ? (input as (p: T) => T)(prev) : input;
}

function sameBudget(a: WorldEconomy["actionBudget"], b: WorldEconomy["actionBudget"]): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  // 必须比较全部额度：借机/即时/自由攻击只改这些字段时，若漏比会被当成「未变化」丢写。
  return (
    a.standard === b.standard &&
    a.move === b.move &&
    a.minor === b.minor &&
    a.opportunity === b.opportunity &&
    a.immediate === b.immediate &&
    a.freeAttack === b.freeAttack
  );
}

function sameEconomy(a: WorldEconomy, b: WorldEconomy): boolean {
  return (
    sameBudget(a.actionBudget, b.actionBudget) &&
    a.actionPoints === b.actionPoints &&
    a.apUsedThisRound === b.apUsedThisRound
  );
}

/** 从棋子取出三项行动经济字段（写入世界 / 存档恢复用）。 */
export function economyFromCombatant(
  c: Pick<Combatant, "actionBudget" | "actionPoints" | "apUsedThisRound">,
): WorldEconomy {
  return { actionBudget: c.actionBudget, actionPoints: c.actionPoints, apUsedThisRound: c.apUsedThisRound };
}

/** 把棋子的行动经济写入世界（不存在则创建，已存在则整体覆盖）。 */
export function setEconomy(world: World, cid: string, next: WorldEconomy | null): World {
  if (!next) {
    if (!world.economy.has(cid)) return world;
    const economy = new Map(world.economy);
    economy.delete(cid);
    return { ...world, economy, version: world.version + 1 };
  }
  const prev = world.economy.get(cid);
  if (prev && sameEconomy(prev, next)) return world;
  const economy = new Map(world.economy);
  economy.set(cid, next);
  return { ...world, economy, version: world.version + 1 };
}

/** 局部更新一个角色的行动经济（未给出的字段保持原值）。 */
export function patchEconomy(world: World, cid: string, patch: Partial<WorldEconomy>): World {
  const prev = world.economy.get(cid) ?? {};
  return setEconomy(world, cid, { ...prev, ...patch });
}

/** 批量局部更新（先攻重掷、突袭轮统一改预算等）。 */
export function patchEconomies(
  world: World,
  cids: Iterable<string>,
  patch: (prev: WorldEconomy, cid: string) => Partial<WorldEconomy>,
): World {
  let next = world;
  for (const cid of cids) {
    next = patchEconomy(next, cid, patch(next.economy.get(cid) ?? {}, cid));
  }
  return next;
}

/** 整体替换行动经济（读档时按存档棋子重建）。 */
export function replaceEconomy(world: World, entries: Iterable<readonly [string, WorldEconomy]>): World {
  const economy = new Map<string, WorldEconomy>();
  for (const [cid, eco] of entries) economy.set(cid, eco);
  return { ...world, economy, version: world.version + 1 };
}

/** 清空全部行动经济（清空遭遇时）。 */
export function clearEconomy(world: World): World {
  if (world.economy.size === 0) return world;
  return { ...world, economy: new Map(), version: world.version + 1 };
}

/** 更新回合指针；四项都未变化时原样返回。 */
export function setTurn(world: World, patch: Partial<WorldTurn>): World {
  const prev = world.turn;
  const next: WorldTurn = { ...prev, ...patch };
  if (
    next.order === prev.order &&
    next.index === prev.index &&
    next.round === prev.round &&
    next.phase === prev.phase
  ) {
    return world;
  }
  return { ...world, turn: next, version: world.version + 1 };
}
