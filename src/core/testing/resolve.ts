import type {
  Fixture,
  CombatantSetup,
  ExpectedCheck,
  ScenarioSetup,
  EconomyState,
  DamageSpec,
  PermanentSetup,
} from "./types";
import { resolveDamage } from "../rules/damage";
import { resolveAttack, type AttackOutcome } from "../rules/attack";
import { applyDamageToHp, applyHealing, grantTempHp } from "../rules/hp";
import { parseOngoing, ongoingByType, type OngoingEntry } from "../rules/ongoing";
import {
  attackPenaltyFromConditions,
  cannotActCode,
  conditionFromEffect,
  savedCondition,
} from "../rules/conditions";
import { initiativeOrder } from "../initiative";
import { makeMap, cellKey, inBounds, hasLineOfSight, hasLineOfEffect, gridDistance, type GridMap, type Point } from "../map";
import { concealmentPenalty, type ObscurementDegree } from "../rules/visibility";
import {
  defaultEconomy,
  economyFromInit,
  remainingOf,
  resetTurnEconomy,
  resetRoundEconomy,
  useAction,
  type Economy,
  type EconomyInit,
} from "../turn";
import { forcedSteps, voluntarySteps, type MoveContext } from "../pipeline/move";
import { collectOpportunityAttacks, type ThreatWatcher } from "../pipeline/oa";
import { enteredPermanents } from "../pipeline/enter";

/**
 * P1 增量：把 P0 样本接到新内核的纯函数上做无界面推演。
 * 只处理不依赖回合/经济/触发的自包含动作：damage / heal / effect（临时生命）。
 * 其它动作（attack / move / turn / trigger / custom / use-action / save）暂不结算，
 * runScenario 仍会对它们做结构校验，但 implemented=false。
 *
 * 设计取舍（见 决策记录.md D-009 / D-010）：
 * - 只评估解析器能确定计算的期望断言；note / position / attackOutcome / economy /
 *   nodeOrder / rejected / pending 等先跳过，避免管线未接入时给出假阳性/假阴性。
 * - PC 全程记录当前生命值（含负值），降到负的重伤值即死亡；怪物 hp 归 0 即死（Q-003 用户确认 B）。
 */

export type ResolveOutcome = {
  implemented: boolean;
  pass: boolean;
  checked: number;
  failures: string[];
  log: string[];
};

type RT = {
  id: string;
  hp: number;
  maxHp: number;
  bloodied: number;
  tempHp: number;
  role: string;
  conditions: string[];
  position?: { x: number; y: number };
  defenses?: CombatantSetup["defenses"];
  resistances?: CombatantSetup["resistances"];
  vulnerabilities?: CombatantSetup["vulnerabilities"];
  immunities?: CombatantSetup["immunities"];
  surges?: number;
  /** 再生数值；多个再生只取最高（od-08 / od-09）。 */
  regeneration?: number;
  /** “被标记”的标记来源。 */
  markedBy?: string;
  /** 死亡豁免累计失败三次后置为 true。 */
  dead?: boolean;
  economy: Economy;
  /** 威胁触及；默认 1。 */
  reach: number;
  /** 速度，用于主动移动的上限。 */
  speed: number;
};

/** 把样本里的“已用次数/可用行动点”换算成行动经济初始额度。 */
function toEconomy(init?: EconomyState): Economy {
  if (!init) return defaultEconomy();
  const turn: EconomyInit["turn"] = {};
  for (const key of ["standard", "move", "minor", "opportunity", "free", "freeAttack"] as const) {
    const used = init.turn?.[key];
    if (used !== undefined) turn[key] = used;
  }
  const round: EconomyInit["round"] = {};
  const immediate = init.round?.immediate;
  if (immediate !== undefined) round.immediate = immediate;
  const actionPoint = init.encounter?.["action-point"];
  return economyFromInit({
    turn,
    round,
    encounter: actionPoint !== undefined ? { actionPoint } : undefined,
  });
}

const toRT = (c: CombatantSetup): RT => ({
  id: c.id,
  hp: c.hp,
  maxHp: c.maxHp ?? c.hp,
  bloodied: c.bloodied ?? Math.floor((c.maxHp ?? c.hp) / 2),
  tempHp: c.tempHp ?? 0,
  role: c.role,
  conditions: [...(c.conditions ?? [])],
  position: c.position,
  defenses: c.defenses,
  resistances: c.resistances,
  vulnerabilities: c.vulnerabilities,
  immunities: c.immunities,
  surges: c.surges,
  regeneration: c.regeneration,
  markedBy: c.markedBy,
  economy: toEconomy(c.economy),
  reach: c.reach ?? 1,
  speed: c.speed ?? 6,
});

/** 由样本的结构化地图构建判定用棋盘：格集合 + 每格障目程度。 */
type Board = {
  grid: GridMap;
  degrees: Map<string, ObscurementDegree>;
};

function buildBoard(m: NonNullable<ScenarioSetup["map"]>): Board {
  const grid = makeMap(m.width, m.height);
  const degrees = new Map<string, ObscurementDegree>();
  for (const p of m.obstacles ?? []) grid.obstacles.add(cellKey(p.x, p.y));
  for (const p of m.transparentWalls ?? []) grid.transparent.add(cellKey(p.x, p.y));
  for (const p of m.difficult ?? []) grid.difficult.add(cellKey(p.x, p.y));
  for (const o of m.obscured ?? []) {
    degrees.set(cellKey(o.at.x, o.at.y), o.degree);
    // 重度与完全障目阻挡视线；轻度障目只给隐蔽，不挡视线。
    if (o.degree !== "light") grid.sightBlocking.add(cellKey(o.at.x, o.at.y));
  }
  return { grid, degrees };
}

const find = (list: RT[], id: string | undefined) => (id ? list.find((c) => c.id === id) : undefined);

/** 汇总地图与永久物，得到本次移动的阻挡格、困难格、占据格。 */
function buildMoveContext(
  setup: ScenarioSetup,
  combatants: RT[],
  moverId: string,
  board: Board | null,
): MoveContext {
  const blockers = new Set<string>();
  const difficult = new Set<string>();
  const occupied = new Set<string>();
  if (board) {
    for (const key of board.grid.obstacles) blockers.add(key);
    for (const key of board.grid.transparent) blockers.add(key);
    for (const key of board.grid.difficult) difficult.add(key);
  }
  for (const c of combatants) {
    if (c.id !== moverId && c.position) occupied.add(cellKey(c.position.x, c.position.y));
  }
  for (const p of setup.permanents ?? []) {
    for (const cell of p.cells ?? []) {
      const key = cellKey(cell.x, cell.y);
      if (p.blocksMovement) blockers.add(key);
      if (p.difficult) difficult.add(key);
    }
  }
  const bounds = board ? (pt: Point) => inBounds(board.grid, pt) : undefined;
  return { blockers, difficult, occupied, inBounds: bounds };
}

const NON_REACTIVE = new Set(["dazed", "stunned", "surprised", "unconscious"]);

/** 拥有借机额度、且状态允许反应的旁观者。 */
function threatWatchersFor(combatants: RT[], moverId: string): ThreatWatcher[] {
  return combatants
    .filter((c) => c.id !== moverId && !!c.position && c.economy.turn.opportunity > 0)
    .filter((c) => !c.conditions.some((cond) => NON_REACTIVE.has(cond)))
    .map((c) => ({ id: c.id, position: c.position as Point, reach: c.reach, canReact: true }));
}

/** 生命状态语义（由 P0 样本锁定）：hp>0→alive；pc hp≤0 未死→dying；致死→dead。 */
function lifeStateOf(c: RT): "alive" | "dying" | "dead" {
  if (c.dead) return "dead";
  const lethal = c.role === "pc" ? c.hp <= -c.bloodied : c.hp <= 0;
  if (lethal) return "dead";
  if (c.role === "pc" && c.hp <= 0) return "dying";
  return "alive";
}

const ensure = (c: RT, cond: string) => {
  if (!c.conditions.includes(cond)) c.conditions.push(cond);
};
const remove = (c: RT, cond: string) => {
  c.conditions = c.conditions.filter((x) => x !== cond);
};

/** 对目标结算一次伤害（含抗力/易伤/免疫/虚弱/临时生命），并累计“本次动作受到的伤害”。 */
function applyDamageHit(
  target: RT,
  source: RT | undefined,
  spec: DamageSpec,
  damageTaken: Map<string, number>,
) {
  const origin = spec.origin;
  const attackerWeakened =
    !!source?.conditions.includes("weakened") && (origin === undefined || origin === "attack");
  const bd = resolveDamage(
    {
      resistances: target.resistances,
      vulnerabilities: target.vulnerabilities,
      immunities: target.immunities,
      insubstantial: target.conditions.includes("insubstantial"),
    },
    { amount: spec.amount, types: spec.types, attackerWeakened },
  );
  const r = applyDamageToHp({
    hp: target.hp,
    tempHp: target.tempHp,
    afterMods: bd.afterMods,
    isPc: target.role === "pc",
    bloodied: target.bloodied,
  });
  target.tempHp = r.tempHp;
  target.hp = r.hp;
  damageTaken.set(target.id, (damageTaken.get(target.id) ?? 0) + bd.afterMods);
  if (target.role === "pc" && target.hp <= 0 && !r.lethal) {
    ensure(target, "dying");
    ensure(target, "unconscious");
  }
  return bd;
}

/** 区域/灵气是否覆盖某个生物当前位置（区域看固定格，灵气看持有者实时位置）。 */
function areaCoversPosition(
  p: PermanentSetup,
  subject: RT,
  combatants: RT[],
  board: Board | null,
): boolean {
  if (!subject.position) return false;
  if (p.kind === "zone") {
    const inCell = (p.cells ?? []).some(
      (c) => c.x === subject.position!.x && c.y === subject.position!.y,
    );
    if (!inCell) return false;
    // 区域覆盖格必须对起始格有效果线（zn-02）。
    if (p.origin && board && !hasLineOfEffect(board.grid, p.origin, subject.position)) return false;
    return true;
  }
  if (p.kind === "aura") {
    const ownerId = p.follows ?? p.owner;
    if (ownerId === subject.id) return false; // 生物通常不吃自己的灵气（au-07）
    const owner = combatants.find((c) => c.id === ownerId);
    const center = owner?.position ?? p.origin;
    if (!center) return false;
    if (gridDistance(center, subject.position) > (p.radius ?? 0)) return false;
    if (board && !hasLineOfEffect(board.grid, center, subject.position)) return false;
    return true;
  }
  return false;
}

/** 同类区域/灵气减值只取最严重的一个（zn-04 / au-05）。 */
function areaPenalty(
  permanents: readonly PermanentSetup[],
  active: Set<string>,
  subject: RT,
  combatants: RT[],
  board: Board | null,
  key: "attackPenalty" | "defensePenalty",
): number {
  let worst = 0;
  for (const p of permanents) {
    if (!active.has(p.id)) continue;
    const value = p[key];
    if (!value) continue;
    if (areaCoversPosition(p, subject, combatants, board)) worst = Math.max(worst, value);
  }
  return worst;
}

/** 创造者死亡（区域）或失去意识/死亡（灵气）后，永久物结束。 */
function pruneEndedPermanents(
  permanents: readonly PermanentSetup[],
  active: Set<string>,
  combatants: RT[],
  log: string[],
): void {
  for (const p of permanents) {
    if (!active.has(p.id) || !p.owner) continue;
    const owner = combatants.find((c) => c.id === p.owner);
    if (!owner) continue;
    const dead = lifeStateOf(owner) === "dead";
    const unconscious = owner.conditions.includes("unconscious");
    if (p.kind === "zone" && dead) {
      active.delete(p.id);
      log.push(`permanent ${p.id}: 创造者死亡，区域结束`);
    } else if (p.kind === "aura" && (dead || unconscious)) {
      active.delete(p.id);
      log.push(`permanent ${p.id}: 持有者${dead ? "死亡" : "失去意识"}，灵气结束`);
    }
  }
}

export function resolveFixture(fixture: Fixture): ResolveOutcome {
  const log: string[] = [];
  const failures: string[] = [];
  const combatants = fixture.setup.combatants.map(toRT);
  const damageTaken = new Map<string, number>();
  const deathSaves = new Map<string, number>();
  const permanents = fixture.setup.permanents ?? [];
  const activePermanents = new Set(permanents.map((p) => p.id));

  const action = fixture.action;
  let handled = false;
  let initiativeResult: string[] | null = null;
  let attackResult: AttackOutcome | null = null;
  const rejectedCodes: string[] = [];
  const pendingCodes: string[] = [];
  const board = fixture.setup.map ? buildBoard(fixture.setup.map) : null;

  if (action.kind === "damage") {
    handled = true;
    const target = find(combatants, action.target);
    const source = find(combatants, action.source);
    if (!target) {
      failures.push(`找不到目标 ${action.target}`);
    } else {
      const bd = applyDamageHit(target, source, action.damage, damageTaken);
      log.push(
        `damage ${target.id}: raw=${bd.raw} resisted=${bd.resisted} vuln=${bd.vulnBonus} immune=${bd.immune} afterMods=${bd.afterMods} → hp=${target.hp}`,
      );
    }
  } else if (action.kind === "heal") {
    handled = true;
    const target = find(combatants, action.target);
    if (!target) {
      failures.push(`找不到目标 ${action.target}`);
    } else {
      const hasSurges = (target.surges ?? 0) > 0;
      // 濒死且无回复力、被要求花回复力治疗时：生命回到 1（万律书 治疗和濒死）。
      if (action.spendSurge && target.hp <= 0 && !hasSurges) {
        target.hp = 1;
      } else {
        target.hp = applyHealing(target.hp, target.maxHp, action.amount);
      }
      if (action.spendSurge && hasSurges) target.surges = (target.surges ?? 0) - 1;
      if (target.hp > 0) {
        remove(target, "dying");
        remove(target, "unconscious");
      }
      log.push(`heal ${target.id}: → hp=${target.hp}`);
    }
  } else if (action.kind === "effect") {
    const target = find(combatants, action.target);
    const amountMatch = action.effect.match(/(\d+)/);
    const amount = amountMatch ? parseInt(amountMatch[1], 10) : 0;
    if (!target) {
      failures.push(`找不到目标 ${action.target}`);
    } else if (action.effect.includes("临时生命") && amount > 0) {
      // 临时生命取最高、不累加（ad-18）。
      handled = true;
      target.tempHp = grantTempHp(target.tempHp, amount);
      log.push(`effect ${target.id}: tempHp → ${target.tempHp}（取最高）`);
    } else if (action.effect.includes("再生")) {
      // 多个再生只取最高；再次获得较低值不改变现状（od-09）。
      handled = true;
      if (amount > 0) target.regeneration = Math.max(target.regeneration ?? 0, amount);
      log.push(`effect ${target.id}: 再生 → ${target.regeneration ?? 0}（取最高）`);
    } else {
      const condition = conditionFromEffect(action.effect);
      if (condition) {
        // 状态没有程度之分，重复施加不叠加（cd-08 / cd-11）；持续时间本步不跟踪。
        handled = true;
        ensure(target, condition);
        log.push(`effect ${target.id}: ${condition}（已存在则不重复）`);
      }
    }
  } else if (action.kind === "attack") {
    handled = true;
    const permanent = permanents.find((p) => p.id === action.target);
    const actor = find(combatants, action.actor);
    const target = find(combatants, action.target);
    if (permanent) {
      // 区域/灵气不是生物，不能被攻击（zn-03）。
      const code =
        permanent.kind === "zone"
          ? "zone-untargetable"
          : permanent.kind === "aura"
            ? "aura-untargetable"
            : "permanent-untargetable";
      rejectedCodes.push(code);
      log.push(`attack → ${permanent.id}: ${permanent.kind} 不是生物，不能被攻击`);
    } else if (!actor) {
      failures.push(`找不到攻击者 ${action.actor}`);
    } else if (!target) {
      failures.push(`找不到目标 ${action.target}`);
    } else {
      // 邻接时使用远程/区域威能会引发借机动作（oa-03）。
      if (
        (action.powerKind === "ranged" || action.powerKind === "area") &&
        actor.position &&
        threatWatchersFor(combatants, actor.id).some(
          (w) => gridDistance(w.position, actor.position as Point) <= w.reach,
        )
      ) {
        pendingCodes.push("opportunity-attack-choice");
        log.push("pending: opportunity-attack-choice（邻接使用远程/区域威能）");
      }

      const defenseKey = action.defense ?? "ac";
      const defensePenalty = areaPenalty(
        permanents,
        activePermanents,
        target,
        combatants,
        board,
        "defensePenalty",
      );
      const defense = (target.defenses?.[defenseKey] ?? 10) - defensePenalty;
      const coverPenalty = action.cover === "superior" ? 5 : action.cover === "partial" ? 2 : 0;
      // 被突袭者提供战斗优势（ch6/被突袭）；目盲者不能获得战斗优势（cd-01）。
      const hasAdvantage =
        (action.combatAdvantage || target.conditions.includes("surprised")) &&
        !actor.conditions.includes("blinded");
      const conditionPenalty = attackPenaltyFromConditions({
        conditions: actor.conditions,
        targetId: target.id,
        markedBy: actor.markedBy,
      });
      const auraPenalty = areaPenalty(
        permanents,
        activePermanents,
        actor,
        combatants,
        board,
        "attackPenalty",
      );
      const attackBonus =
        (action.attackBonus ?? 0) +
        (hasAdvantage ? 2 : 0) -
        coverPenalty -
        conditionPenalty -
        auraPenalty;
      const d20 = action.d20 ?? 10;
      const outcome = resolveAttack({ d20, attackBonus, defense });
      attackResult = outcome;
      log.push(
        `attack ${actor.id} → ${target.id}: d20=${d20} bonus=${attackBonus}` +
          ` (状态-${conditionPenalty} 灵气-${auraPenalty}) vs ${defenseKey}=${defense}` +
          ` (区域防御-${defensePenalty}) → ${outcome}`,
      );

      if (outcome !== "miss" && action.damage) {
        const bd = applyDamageHit(target, actor, action.damage, damageTaken);
        log.push(`damage ${target.id}: afterMods=${bd.afterMods} → hp=${target.hp}`);
      }
    }
  } else if (action.kind === "initiative") {
    handled = true;
    initiativeResult = initiativeOrder(
      fixture.setup.combatants
        .filter((c) => c.initiative !== undefined)
        .map((c) => ({ id: c.id, initiative: c.initiative as number, modifier: c.initiativeMod })),
    );
    log.push(`initiative: [${initiativeResult.join(" → ")}]`);
  } else if (action.kind === "visibility") {
    handled = true;
    log.push("visibility: 按当前地图与位置判定视线/效果线/隐蔽");
  } else if (action.kind === "move") {
    handled = true;
    const mover = find(combatants, action.actor);
    const path = action.path ?? (action.to ? [action.to] : []);
    if (!mover) {
      failures.push(`找不到移动者 ${action.actor}`);
    } else if (!mover.position) {
      failures.push(`移动者 ${action.actor} 没有位置`);
    } else {
      const start = mover.position;
      const ctx = buildMoveContext(fixture.setup, combatants, mover.id, board);
      const forced =
        action.mode === "forced-pull" || action.mode === "forced-push" || action.mode === "forced-slide";
      if (forced && mover.conditions.includes("restrained")) {
        rejectedCodes.push("restrained-blocks-forced-move");
        log.push(`move ${mover.id}: 束缚阻止被迫移动`);
      } else if (!forced && (mover.conditions.includes("immobilized") || mover.conditions.includes("restrained"))) {
        rejectedCodes.push("immobilized-blocks-move");
        log.push(`move ${mover.id}: 定身/束缚阻止主动移动`);
      } else {
        const slowed = mover.conditions.includes("slowed");
        const effectiveSpeed = slowed ? Math.min(mover.speed, 2) : mover.speed;
        if (!forced && slowed && path.length > effectiveSpeed) {
          rejectedCodes.push("slowed-speed-2");
          log.push(`move ${mover.id}: 迟缓后速度 ${effectiveSpeed}，路径 ${path.length} 格超出`);
        } else {
          const outcome = forced
            ? forcedSteps(start, path, ctx)
            : voluntarySteps(start, path, action.mode, ctx, effectiveSpeed);
          mover.position = outcome.position;
          log.push(
            `move ${mover.id} (${action.mode}): ${start.x},${start.y} → ${outcome.position.x},${outcome.position.y}` +
              ` cost=${outcome.cost}${outcome.stopped ? ` stopped=${outcome.reason}` : ""}`,
          );

          // 主动的步行/爬行可能引发借机动作；快步、传送、被迫移动都不触发。
          if (!forced && (action.mode === "walk" || action.mode === "crawl")) {
            const triggers = collectOpportunityAttacks({
              path: [start, ...outcome.steps],
              mode: action.mode,
              watchers: threatWatchersFor(combatants, mover.id),
              map: board?.grid,
            });
            for (const pending of triggers) {
              pendingCodes.push(pending.code);
              log.push(`pending: ${pending.code}（${pending.actor}）`);
            }
          }

          const entered = enteredPermanents(outcome.steps, fixture.setup.permanents ?? []);
          if (entered.length) log.push(`enter: [${entered.join(", ")}]`);
        }
      }
    }
  } else if (action.kind === "use-action") {
    handled = true;
    const actor = find(combatants, action.actor);
    if (!actor) {
      failures.push(`找不到行动者 ${action.actor}`);
    } else {
      const blocked = cannotActCode(actor.conditions);
      const mainSlots: readonly string[] = ["standard", "move", "minor"];
      const usedMain =
        actor.economy.turn.standard < 1 ||
        actor.economy.turn.move < 1 ||
        actor.economy.turn.minor < 1;
      if (blocked) {
        rejectedCodes.push(blocked);
        log.push(`rejected: ${blocked}（状态不允许行动）`);
      } else if (actor.conditions.includes("dazed") && mainSlots.includes(action.slot) && usedMain) {
        rejectedCodes.push("dazed-single-action");
        log.push("rejected: dazed-single-action（晕眩时本回合已用一个主动作）");
      } else {
        const result = useAction(actor.economy, action.actor, {
          slot: action.slot,
          attack: action.attack,
          currentTurn: fixture.setup.currentTurn,
          inSurpriseRound: fixture.setup.inSurpriseRound,
          surprised: actor.conditions.includes("surprised"),
        });
        rejectedCodes.push(...result.rejected);
        pendingCodes.push(...result.pending);
        log.push(...result.log);

        // 次要动作解除灵气（au-08）。
        if (action.slot === "minor" && action.detail && action.detail.includes("解除")) {
          const detail = action.detail;
          const dismissed = permanents.find(
            (p) => activePermanents.has(p.id) && (detail.includes(p.name) || detail.includes(p.id)),
          );
          if (dismissed) {
            activePermanents.delete(dismissed.id);
            log.push(`permanent ${dismissed.id}: 以次要动作解除`);
          }
        }
      }
    }
  } else if (action.kind === "turn") {
    handled = true;
    const actor = find(combatants, action.actor);
    if (!actor) {
      failures.push(`找不到行动者 ${action.actor}`);
    } else if (action.phase === "end") {
      resetTurnEconomy(actor.economy);
      log.push(`turn end ${actor.id}: 回合窗口恢复为各一次（不累积）`);

      // 可移动区域：创造者回合结束时，只要有至少 1 格没有效果线就结束（zn-05）。
      for (const p of permanents) {
        if (!activePermanents.has(p.id) || p.kind !== "zone" || !p.movable) continue;
        if (p.owner !== actor.id) continue;
        if (!actor.position) continue;
        const cells = p.cells ?? [];
        const allVisible = cells.every(
          (cell) => !board || hasLineOfEffect(board.grid, actor.position as Point, cell),
        );
        if (!allVisible) {
          activePermanents.delete(p.id);
          log.push(`permanent ${p.id}: 创造者回合结束时失去效果线，区域结束`);
        }
      }
    } else {
      // 回合开始：先恢复额度，再结算持续伤害 / 区域伤害 / 再生。
      resetTurnEconomy(actor.economy);
      resetRoundEconomy(actor.economy);

      // 1) 持续伤害：不同类型分别结算，同类型取最高（od-01..07）。
      const ongoing: OngoingEntry[] = ongoingByType(parseOngoing(actor.conditions));
      for (const entry of ongoing) {
        const bd = applyDamageHit(
          actor,
          undefined,
          { amount: entry.amount, types: [entry.type], origin: "ongoing" },
          damageTaken,
        );
        log.push(`turn start ${actor.id}: 持续${entry.type} ${bd.afterMods} → hp=${actor.hp}`);
      }

      // 2) 区域回合开始伤害（zn-02 / zn-07）。
      for (const p of permanents) {
        if (!activePermanents.has(p.id) || p.kind !== "zone" || !p.turnStartDamage) continue;
        if (!areaCoversPosition(p, actor, combatants, board)) continue;
        const dmg = p.turnStartDamage;
        const bd = applyDamageHit(
          actor,
          undefined,
          { amount: dmg.amount, types: dmg.type ? [dmg.type] : undefined, origin: "zone" },
          damageTaken,
        );
        log.push(`turn start ${actor.id}: 区域 ${p.id} 造成 ${bd.afterMods} → hp=${actor.hp}`);
      }

      // 3) 再生：至少 1 点生命才生效，不花回复力（od-08）。
      if (actor.regeneration && actor.regeneration > 0 && actor.hp >= 1) {
        const before = actor.hp;
        actor.hp = applyHealing(actor.hp, actor.maxHp, actor.regeneration);
        log.push(`turn start ${actor.id}: 再生 ${before} → ${actor.hp}`);
      }
    }
  } else if (action.kind === "save") {
    handled = true;
    const target = find(combatants, action.target);
    if (!target) {
      failures.push(`找不到目标 ${action.target}`);
    } else if (action.against === "死亡豁免") {
      // 9 或更低累计一次失败；10-19 无变化；20+ 花费回复力恢复意识（fm-13）。
      if (action.d20 <= 9) {
        const fails = (deathSaves.get(target.id) ?? 0) + 1;
        deathSaves.set(target.id, fails);
        if (fails >= 3) target.dead = true;
        log.push(`death save ${target.id}: ${action.d20} → 失败 ${fails}/3`);
      } else if (action.d20 >= 20) {
        const hasSurge = (target.surges ?? 0) > 0;
        if (hasSurge) target.surges = (target.surges as number) - 1;
        const surgeValue = Math.max(1, Math.floor(target.maxHp / 4));
        target.hp = Math.max(target.hp, hasSurge ? surgeValue : 1);
        remove(target, "dying");
        remove(target, "unconscious");
        log.push(`death save ${target.id}: ${action.d20} → 恢复意识，hp=${target.hp}`);
      } else {
        log.push(`death save ${target.id}: ${action.d20} → 无变化`);
      }
    } else if (action.against === "避免进入妨害地形") {
      // 豁免成功：在进入妨害地形前的最后一格倒地，被迫移动结束（fm-08）。
      if (action.d20 >= 10) {
        const hazard = permanents.find(
          (p) => (p.kind === "terrain" || p.kind === "trap") && (p.cells?.length ?? 0) > 0,
        );
        const cell = hazard?.cells?.[0];
        if (cell && target.position) {
          const dirX = Math.sign(target.position.x - cell.x) || 0;
          const dirY = Math.sign(target.position.y - cell.y) || 0;
          target.position = { x: cell.x + dirX, y: cell.y + dirY };
          ensure(target, "prone");
          log.push(`save ${target.id}: 避免妨害地形，停在 (${target.position.x},${target.position.y}) 并倒地`);
        }
      } else {
        log.push(`save ${target.id}: 避免妨害地形失败`);
      }
    } else {
      // 一般“豁免终止”：10 或更高时移除对应状态（od-03 / cd-12）。
      const against = action.against ?? "";
      if (action.d20 >= 10) {
        if (against && target.conditions.includes(against)) {
          remove(target, against);
          log.push(`save ${target.id}: ${against} 结束`);
        } else {
          const condition = savedCondition(against);
          if (condition) {
            remove(target, condition);
            log.push(`save ${target.id}: ${condition} 结束`);
          } else {
            log.push(`save ${target.id}: 没有可移除的状态（${against}）`);
          }
        }
      } else {
        log.push(`save ${target.id}: ${action.d20} 失败，状态保留`);
      }
    }
  } else if (action.kind === "surprise") {
    handled = true;
    if (action.phase === "end") {
      for (const c of combatants) remove(c, "surprised");
      log.push("surprise end: 移除全部被突袭状态");
    } else {
      log.push("surprise start: 进入第 0 轮（突袭轮）");
    }
  }

  // 创造者死亡 / 持有者失去意识后，区域与灵气结束。
  pruneEndedPermanents(permanents, activePermanents, combatants, log);

  // 位置只在移动动作（以及妨害地形豁免）里被本推演真正改变；其它动作样本的位置期望先跳过。
  const positionTracked =
    action.kind === "move" || (action.kind === "save" && action.against === "避免进入妨害地形");

  let checked = 0;
  for (const check of fixture.expected) {
    const r = evalCheck(
      check,
      combatants,
      damageTaken,
      initiativeResult,
      board,
      rejectedCodes,
      pendingCodes,
      activePermanents,
      positionTracked,
      attackResult,
    );
    if (r === "skip") continue;
    checked++;
    if (!r.ok) failures.push(`${check.kind}: ${r.reason}`);
  }

  return {
    implemented: handled,
    pass: handled && checked > 0 && failures.length === 0,
    checked,
    failures,
    log,
  };
}

type EvalResult = { ok: true } | { ok: false; reason: string } | "skip";

function evalCheck(
  check: ExpectedCheck,
  combatants: RT[],
  damageTaken: Map<string, number>,
  initiativeResult: string[] | null,
  board: Board | null,
  rejectedCodes: string[],
  pendingCodes: string[],
  permanentIds: Set<string>,
  positionTracked: boolean,
  attackResult: AttackOutcome | null,
): EvalResult {
  const target = "target" in check ? find(combatants, check.target) : undefined;
  switch (check.kind) {
    case "hp":
      if (!target) return { ok: false, reason: `无目标 ${check.target}` };
      return target.hp === check.value ? { ok: true } : { ok: false, reason: `期望 ${check.value} 实际 ${target.hp}` };
    case "tempHp":
      if (!target) return { ok: false, reason: `无目标 ${check.target}` };
      return target.tempHp === check.value
        ? { ok: true }
        : { ok: false, reason: `期望 ${check.value} 实际 ${target.tempHp}` };
    case "damageTaken":
      return damageTaken.get(check.target) === check.value
        ? { ok: true }
        : { ok: false, reason: `期望 ${check.value} 实际 ${damageTaken.get(check.target)}` };
    case "lifeState": {
      if (!target) return { ok: false, reason: `无目标 ${check.target}` };
      const got = lifeStateOf(target);
      return got === check.state ? { ok: true } : { ok: false, reason: `期望 ${check.state} 实际 ${got}` };
    }
    case "condition":
      if (!target) return { ok: false, reason: `无目标 ${check.target}` };
      return target.conditions.includes(check.condition) === check.present
        ? { ok: true }
        : { ok: false, reason: `${check.condition} present 期望 ${check.present}` };
    case "initiativeOrder":
      if (!initiativeResult) return { ok: false, reason: "先攻未结算" };
      return JSON.stringify(initiativeResult) === JSON.stringify(check.order)
        ? { ok: true }
        : { ok: false, reason: `期望 [${check.order.join(",")}] 实际 [${initiativeResult.join(",")}]` };
    case "economy": {
      if (!target) return { ok: false, reason: `无目标 ${check.target}` };
      const got = remainingOf(target.economy, check.slot, check.window);
      return got === check.remaining
        ? { ok: true }
        : { ok: false, reason: `${check.slot}/${check.window} 期望 ${check.remaining} 实际 ${got}` };
    }
    case "rejected":
      return rejectedCodes.includes(check.code)
        ? { ok: true }
        : { ok: false, reason: `未产生拒绝 ${check.code}` };
    case "pending":
      return pendingCodes.includes(check.code)
        ? { ok: true }
        : { ok: false, reason: `未产生待决点 ${check.code}` };
    case "position": {
      if (!positionTracked) return "skip";
      if (!target?.position) return { ok: false, reason: `无位置 ${check.target}` };
      return target.position.x === check.at.x && target.position.y === check.at.y
        ? { ok: true }
        : { ok: false, reason: `期望 (${check.at.x},${check.at.y}) 实际 (${target.position.x},${target.position.y})` };
    }
    case "permanent": {
      const present = permanentIds.has(check.target);
      const expected = check.state === "present";
      return present === expected
        ? { ok: true }
        : { ok: false, reason: `永久物 ${check.target} 期望 ${check.state}` };
    }
    case "attackOutcome":
      if (!attackResult) return { ok: false, reason: "攻击未结算" };
      return attackResult === check.outcome
        ? { ok: true }
        : { ok: false, reason: `期望 ${check.outcome} 实际 ${attackResult}` };
    case "lineOfSight": {
      if (!board) return { ok: false, reason: "未提供地图" };
      const a = find(combatants, check.from);
      const b = find(combatants, check.to);
      if (!a?.position || !b?.position) return { ok: false, reason: "缺少位置" };
      const visible = hasLineOfSight(board.grid, a.position, b.position);
      return visible === check.visible
        ? { ok: true }
        : { ok: false, reason: `视线期望 ${check.visible} 实际 ${visible}` };
    }
    case "lineOfEffect": {
      if (!board) return { ok: false, reason: "未提供地图" };
      const a = find(combatants, check.from);
      const b = find(combatants, check.to);
      if (!a?.position || !b?.position) return { ok: false, reason: "缺少位置" };
      const effect = hasLineOfEffect(board.grid, a.position, b.position);
      return effect === check.effect
        ? { ok: true }
        : { ok: false, reason: `效果线期望 ${check.effect} 实际 ${effect}` };
    }
    case "concealment": {
      if (!board) return { ok: false, reason: "未提供地图" };
      const attacker = find(combatants, check.attacker);
      const tgt = find(combatants, check.target);
      if (!attacker?.position || !tgt?.position) return { ok: false, reason: "缺少位置" };
      const penalty = concealmentPenalty({
        targetObscured: board.degrees.get(cellKey(tgt.position.x, tgt.position.y)),
        invisible: tgt.conditions.includes("invisible"),
        distance: gridDistance(attacker.position, tgt.position),
        powerKind: check.powerKind,
      });
      return penalty === check.penalty
        ? { ok: true }
        : { ok: false, reason: `隐蔽减值期望 ${check.penalty} 实际 ${penalty}` };
    }
    default:
      return "skip";
  }
}
