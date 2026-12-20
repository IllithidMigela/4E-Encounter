/**
 * 新存档格式（P5）。
 *
 * 只保存世界本身（地图、永久物、时间、版本）+ 节点树 + 分支；
 * 静态资料只记引用，不重复保存。旧存档不导入（已确认）。
 */
import type { GridMap } from "../core/map";
import type { Permanent } from "../core/permanent";
import type { FlowNode } from "../core/nodes";
import type { Branch } from "../core/branch";
import type { TimePoint } from "../core/time";
import type { World, WorldEconomy, WorldTurn } from "../core/world";
import { createWorld } from "../core/world";
import type { Combatant } from "../types";

export const ENCOUNTER_FORMAT = "fightflow-encounter";
export const ENCOUNTER_VERSION = 1;

export interface SerializedMap {
  width: number;
  height: number;
  obstacles: string[];
  sightBlocking: string[];
  transparent: string[];
  difficult: string[];
  water: string[];
  chasm: string[];
  traps: string[];
}

export interface EncounterWorldData {
  map: SerializedMap;
  permanents: Permanent[];
  time: TimePoint;
  version: number;
  /** 参战者完整运行时状态（第 5 阶段；旧档缺省 = 空）。 */
  combatants?: Combatant[];
  /** 回合指针（第 4 阶段；旧档缺省 = 空顺序 / 第 1 轮 / 开始阶段）。 */
  turn?: WorldTurn;
  /** 行动经济（第 4 阶段；JSON 中为 [cid, 预算/行动点] 数组）。 */
  economy?: [string, WorldEconomy][];
}

export interface EncounterFile {
  format: typeof ENCOUNTER_FORMAT;
  version: number;
  savedAt: string;
  world: EncounterWorldData;
  nodes: FlowNode[];
  branches: Branch[];
}

function sorted(set: ReadonlySet<string>): string[] {
  return [...set].sort();
}

export function serializeMap(map: GridMap): SerializedMap {
  return {
    width: map.width,
    height: map.height,
    obstacles: sorted(map.obstacles),
    sightBlocking: sorted(map.sightBlocking),
    transparent: sorted(map.transparent),
    difficult: sorted(map.difficult),
    water: sorted(map.water),
    chasm: sorted(map.chasm),
    traps: sorted(map.traps),
  };
}

export function deserializeMap(data: SerializedMap): GridMap {
  return {
    width: data.width,
    height: data.height,
    obstacles: new Set(data.obstacles),
    sightBlocking: new Set(data.sightBlocking),
    transparent: new Set(data.transparent),
    difficult: new Set(data.difficult),
    water: new Set(data.water ?? []),
    chasm: new Set(data.chasm ?? []),
    traps: new Set(data.traps ?? []),
  };
}

export function serializeWorld(world: World): EncounterWorldData {
  return {
    map: serializeMap(world.map),
    // 永久物都是普通对象；静态资料只通过 sourceRef 引用，不复制原文。
    permanents: [...world.permanents.values()],
    time: { ...world.time },
    version: world.version,
    combatants: world.combatants,
    turn: { ...world.turn, order: [...world.turn.order] },
    economy: [...world.economy.entries()],
  };
}

export function deserializeWorld(data: EncounterWorldData): World {
  const world = createWorld(deserializeMap(data.map));
  for (const perm of data.permanents) world.permanents.set(perm.id, perm);
  world.time = { ...data.time };
  // 旧档没有这三块 → 保持 createWorld 的空默认值。
  world.combatants = Array.isArray(data.combatants) ? data.combatants : [];
  if (data.turn) {
    world.turn = { ...world.turn, ...data.turn, order: Array.isArray(data.turn.order) ? data.turn.order : [] };
  }
  if (Array.isArray(data.economy)) world.economy = new Map(data.economy);
  world.version = data.version;
  return world;
}

export interface SaveInput {
  world: World;
  nodes: readonly FlowNode[];
  branches: readonly Branch[];
  savedAt?: string;
}

/** 世界 → JSON 文本。 */
export function saveEncounterFile(input: SaveInput): string {
  const file: EncounterFile = {
    format: ENCOUNTER_FORMAT,
    version: ENCOUNTER_VERSION,
    savedAt: input.savedAt ?? new Date().toISOString(),
    world: serializeWorld(input.world),
    nodes: [...input.nodes],
    branches: [...input.branches],
  };
  return JSON.stringify(file, null, 2);
}

export type LoadResult =
  | { ok: true; file: EncounterFile; world: World }
  | { ok: false; error: string };

/** JSON 文本 → 世界；格式或版本不对时拒绝加载，不改动任何现有数据。 */
export function loadEncounterFile(text: string): LoadResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "不是合法的 JSON" };
  }
  if (!parsed || typeof parsed !== "object") return { ok: false, error: "存档内容不是对象" };
  const file = parsed as Partial<EncounterFile>;
  if (file.format !== ENCOUNTER_FORMAT) return { ok: false, error: "不是 FightFlow 遭遇存档" };
  if (file.version !== ENCOUNTER_VERSION) {
    return { ok: false, error: `存档版本 ${String(file.version)} 与当前版本 ${ENCOUNTER_VERSION} 不一致` };
  }
  if (!file.world || !Array.isArray(file.world.permanents)) return { ok: false, error: "存档缺少世界数据" };
  const {map, permanents, economy} = file.world;
  if (!map || !Number.isSafeInteger(map.width) || !Number.isSafeInteger(map.height) ||
      map.width <= 0 || map.height <= 0) return {ok:false, error:"地图尺寸无效"};
  for (const cells of [map.obstacles,map.sightBlocking,map.transparent,map.difficult,map.water,map.chasm,map.traps]) {
    if (cells !== undefined && (!Array.isArray(cells) || cells.some(cell => typeof cell !== "string")))
      return {ok:false, error:"地图格数据无效"};
  }
  const ids = new Set<string>();
  for (const item of permanents) {
    if (!item || typeof item.id !== "string" || !item.id || ids.has(item.id))
      return {ok:false, error:"永久物编号无效或重复"};
    ids.add(item.id);
  }
  if (economy !== undefined && (!Array.isArray(economy) || economy.some(pair =>
      !Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" ||
      !pair[1] || typeof pair[1] !== "object" || Array.isArray(pair[1]))))
    return {ok:false, error:"行动经济条目无效"};
  if (!Array.isArray(file.nodes) || !Array.isArray(file.branches)) return { ok: false, error: "存档缺少节点或分支" };
  return {
    ok: true,
    file: file as EncounterFile,
    world: deserializeWorld(file.world),
  };
}
