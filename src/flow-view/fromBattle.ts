/**
 * 战斗页 → 世界投影的适配器（P4）。
 *
 * 现状：App 仍持有战斗状态，所以这里把“当前战斗状态”拍成一个只读世界快照，
 * 再交给 core/selectors 投影。它不参与结算，也不回写 App；
 * 等 P5 把状态所有权交给世界后，只需把输入换成真正的世界对象。
 */
import type { Combatant, FogLevel, LogEntry, Zone } from "../types";
import type { ActiveEffect } from "../core/state";
import type { CharacterData, Permanent } from "../core/permanent";
import type { Point } from "../core/map";
import { cellKey, makeMap } from "../core/map";
import { neverExpire } from "../core/expiry";
import {
  makeAura,
  makeCharacter,
  makeDifficultTerrain,
  makeHazardousTerrain,
  makeTrap,
  makeWall,
  makeZone,
} from "../core/permanent";
import { addPermanent, createWorld } from "../core/world";
import type { PendingPoint } from "../core/pending";
import type { FlowNode } from "../core/nodes";
import { makeFlowNode } from "../core/nodes";
import type { WorldView } from "../core/selectors";
import { worldViewFromWorld } from "../core/selectors";

export interface BattleFlowInput {
  combatants: Combatant[];
  obstacles: Set<string>;
  difficult: Set<string>;
  fog: Record<string, FogLevel>;
  water: Set<string>;
  chasm: Set<string>;
  traps: Set<string>;
  zones: Zone[];
  mapCols: number;
  mapRows: number;
  turnOrder: string[];
  turnIndex: number;
  round: number;
  log: LogEntry[];
  /** 已持久化的节点（P4 起由 App 逐条记录）；缺省时回退为从日志临时投影。 */
  nodes?: FlowNode[];
  pendingOA?: {
    kind: "move" | "power" | "reaction";
    mover: Combatant;
    provokers: { enemyCid: string }[];
  } | null;
  auraView?: { attackerId: string; radius: number } | null;
}

export interface BattleFlowProjection {
  world: WorldView;
  nodes: FlowNode[];
  pending: PendingPoint[];
  names: Record<string, string>;
}

/** "x,y" → Point；非法键丢弃。 */
function parseCells(keys: Iterable<string>): Point[] {
  const out: Point[] = [];
  for (const key of keys) {
    const [x, y] = key.split(",").map(Number);
    if (Number.isFinite(x) && Number.isFinite(y)) out.push({ x, y });
  }
  return out;
}

function tagTerrain(perm: Permanent, terrain: string): Permanent {
  perm.data = { ...((perm.data as Record<string, unknown> | undefined) ?? {}), terrain };
  return perm;
}

function effectsOf(c: Combatant): ActiveEffect[] {
  const out: ActiveEffect[] = [];
  for (const cond of c.conditions) {
    out.push({ id: `cond:${c.cid}:${cond}`, name: cond, kind: "condition", condition: cond, expiry: neverExpire() });
  }
  (c.ongoingDamage ?? []).forEach((od, i) => {
    out.push({
      id: `ongoing:${c.cid}:${i}`,
      name: `持续${od.type ?? ""} ${od.value}`,
      kind: "ongoing",
      amount: od.value,
      types: od.type ? [od.type] : [],
      expiry: neverExpire(),
    });
  });
  return out;
}

function characterDataOf(c: Combatant): CharacterData {
  return {
    role: c.kind,
    tier: c.tier,
    hp: c.hp,
    maxHp: c.maxHp,
    bloodied: c.bloodied,
    tempHp: c.tempHp,
    effects: effectsOf(c),
    defenses: { ac: c.ac, fort: c.fort, ref: c.ref, will: c.will },
    speed: c.speed,
    surges: c.surges,
    size: c.size,
  };
}

/** 把当前战斗状态拍成只读世界快照（仅供投影，不参与结算）。 */
export function worldFromBattle(input: BattleFlowInput) {
  const map = makeMap(input.mapCols, input.mapRows);
  for (const k of input.obstacles) map.obstacles.add(k);
  for (const k of input.difficult) map.difficult.add(k);
  for (const k of input.water) map.difficult.add(k);
  for (const k of input.chasm) map.obstacles.add(k);
  // 迷雾只用于地图行展示：统一放进障目格，快照不参与战斗结算。
  for (const k of Object.keys(input.fog)) map.sightBlocking.add(k);

  const world = createWorld(map);

  if (input.obstacles.size > 0) {
    addPermanent(world, makeWall("battle:walls", parseCells(input.obstacles)));
  }
  if (input.difficult.size > 0) {
    addPermanent(world, makeDifficultTerrain("battle:difficult", parseCells(input.difficult)));
  }
  if (input.water.size > 0) {
    addPermanent(world, tagTerrain(makeHazardousTerrain("battle:water", parseCells(input.water)), "water"));
  }
  if (input.chasm.size > 0) {
    addPermanent(world, tagTerrain(makeWall("battle:chasm", parseCells(input.chasm)), "chasm"));
  }
  if (input.traps.size > 0) {
    addPermanent(world, tagTerrain(makeTrap("battle:traps", parseCells(input.traps)), "trap"));
  }
  for (const zone of input.zones) {
    const perm = makeZone(`zone:${zone.id}`, parseCells(zone.cells), neverExpire());
    perm.name = zone.source.name;
    addPermanent(world, tagTerrain(perm, "zone"));
  }
  if (input.auraView) {
    addPermanent(
      world,
      tagTerrain(makeAura("battle:aura", input.auraView.attackerId, input.auraView.radius), "aura"),
    );
  }
  for (const c of input.combatants) {
    if (!c.pos) continue;
    addPermanent(world, makeCharacter(c.cid, { x: c.pos.x, y: c.pos.y }, characterDataOf(c), c.name));
  }

  world.time = { round: input.round, step: 0 };
  return world;
}

const NODE_LIMIT = 60;

function kindOfLog(entry: LogEntry): FlowNode["kind"] {
  switch (entry.phase) {
    case "start":
      return "turn-start";
    case "end":
      return "turn-end";
    case "interrupt":
      return "trigger";
    case "system":
      return "system";
    default:
      return "action";
  }
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * 用现有战斗日志生成节点。
 * 日志已经带轮次、行动者、阶段与撤回单元，正好能映射成遭遇流的一列。
 * 目标行采用启发式：文本里出现棋子名字且不是行动者，就记为目标行节点。
 */
export function flowNodesFromLog(
  log: readonly LogEntry[],
  _combatants: readonly Combatant[],
  currentRound: number,
  limit = NODE_LIMIT,
): FlowNode[] {
  const recent = log.slice(Math.max(0, log.length - limit));
  return recent.map((entry) => {
    const actorId = entry.actorId ?? entry.turnCid;
    const targetIds = entry.targetIds ?? [];
    return makeFlowNode({
      id: `log-${entry.id}`,
      kind: kindOfLog(entry),
      round: entry.round ?? currentRound,
      actorId,
      targetIds: targetIds.length > 0 ? targetIds : undefined,
      label: clip(entry.text, 36),
      detail: entry.text,
      trigger: entry.phase === "interrupt" ? { code: "interrupt", label: "中断 / 反应" } : undefined,
      undoUnitId: entry.undo,
      steps: [{ label: entry.text, ...(entry.dice ? {dice:entry.dice} : {}), status: entry.tone === "warn" ? "manual" : "ok" }],
    });
  });
}

export function pendingFromBattle(input: BattleFlowInput): PendingPoint[] {
  const oa = input.pendingOA;
  if (!oa) return [];
  const label =
    oa.kind === "move"
      ? "移动离开威胁格：是否结算借机攻击"
      : oa.kind === "power"
        ? "邻接使用远程/区域威能：是否结算借机攻击"
        : "被命中：是否使用受击反应";
  const target = oa.provokers
    .map((p) => input.combatants.find((c) => c.cid === p.enemyCid)?.name ?? p.enemyCid)
    .join("、");
  return [{ code: "opportunity-attack", label, actor: oa.mover.cid, target }];
}

/** 一次性构建遭遇流所需的全部只读数据。 */
export function buildBattleFlow(input: BattleFlowInput): BattleFlowProjection {
  const world = worldFromBattle(input);
  const names: Record<string, string> = {};
  for (const c of input.combatants) names[c.cid] = c.name;
  return {
    world: worldViewFromWorld(world, { tokenOrder: input.turnOrder, names }),
    nodes: input.nodes ?? flowNodesFromLog(input.log, input.combatants, input.round),
    pending: pendingFromBattle(input),
    names,
  };
}

/** 当前行动者所在格（地图行高亮用）。 */
export function activeCellOf(input: BattleFlowInput): Point | null {
  const id = input.turnOrder[input.turnIndex];
  const c = input.combatants.find((x) => x.cid === id);
  return c?.pos ? { x: c.pos.x, y: c.pos.y } : null;
}

/** 供测试与调试：格键。 */
export const keyOf = (p: Point) => cellKey(p.x, p.y);
