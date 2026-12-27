import { isBloodied } from "./rules/hp";
/**
 * 世界投影（P4）：把只读世界投影成界面直接可用的形状。
 *
 * 界面不复制一套平行状态：战斗页、遭遇流、左栏都读这里的投影，
 * 写操作仍然只能回到世界的意图入口（执行方案 4.3）。
 */
import type { GridMap, Point } from "./map";
import { cellKey } from "./map";
import type { CharacterData, Permanent, PermanentKind } from "./permanent";

/** 世界对象只需要这些字段即可投影；这样测试与适配器都能复用。 */
export interface WorldLike {
  map: GridMap;
  permanents: Map<string, Permanent>;
  time: { round: number; step: number };
  version: number;
}

export interface TokenView {
  id: string;
  name: string;
  kind: PermanentKind;
  role?: CharacterData["role"];
  hp: number;
  maxHp: number;
  tempHp: number;
  bloodied: boolean;
  dead: boolean;
  conditions: string[];
  /** 锚点格（左上格），保留给单格显示与旧调用方。 */
  cell: Point | null;
  /** 角色全部占地格（大型生物为 size×size）。 */
  cells: Point[];
  /** 占地边长（1=单格）。 */
  size: number;
}

export interface TerrainView {
  id: string;
  kind: PermanentKind;
  name?: string;
  cells: string[];
  /** 灵气：跟随谁。 */
  followsId?: string;
  radius?: number;
  /** 适配器可放额外标记（如 water / chasm / trap / zone / aura）。 */
  data?: Record<string, unknown>;
}

export interface WorldMapView {
  width: number;
  height: number;
  obstacles: string[];
  difficult: string[];
  sightBlocking: string[];
  transparent: string[];
}

export interface WorldView {
  version: number;
  round: number;
  step: number;
  map: WorldMapView;
  tokens: TokenView[];
  terrain: TerrainView[];
}

export interface WorldViewOptions {
  /** 棋子行的期望顺序（通常是先攻顺序）；未列出的棋子按 id 排在后面。 */
  tokenOrder?: readonly string[];
  /** 覆盖显示名（比如角色表里的名字）。 */
  names?: Readonly<Record<string, string>>;
}

function sortedKeys(set: ReadonlySet<string>): string[] {
  return [...set].sort();
}

function isCharacterData(data: Permanent["data"]): data is CharacterData {
  return !!data && typeof (data as CharacterData).hp === "number" && typeof (data as CharacterData).maxHp === "number";
}

function tokenOf(perm: Permanent, names?: Readonly<Record<string, string>>): TokenView | null {
  if (perm.kind !== "character" || !isCharacterData(perm.data)) return null;
  const data = perm.data;
  const cells = coveredCellsOfFor(perm);
  const role = data.role;
  const dead = role === "monster"
    ? data.hp <= 0
    : data.hp <= -Math.max(1, data.bloodied);
  return {
    id: perm.id,
    name: names?.[perm.id] ?? perm.name ?? perm.id,
    kind: perm.kind,
    role,
    hp: data.hp,
    maxHp: data.maxHp,
    tempHp: data.tempHp,
    bloodied: isBloodied({ kind: role, tier: data.tier, hp: data.hp, bloodied: data.bloodied }),
    dead,
    conditions: data.effects.filter((e) => e.kind === "condition" && e.condition).map((e) => e.condition as string),
    cell: cells[0] ?? null,
    cells,
    size: Math.max(1, Math.floor(data.size ?? 1)),
  };
}

/**
 * 角色永久物的当前格。灵气跟随需要世界上下文，这里只需要角色自身的固定格，
 * 所以直接用 permanent.cells（角色永远是 cells 形态）。
 */
function coveredCellsOfFor(perm: Permanent): Point[] {
  return perm.cells.kind === "cells" ? [...perm.cells.cells] : [];
}

/** 把世界投影成只读视图。灵气等跟随型永久物按“当前位置”展开成实际覆盖格。 */
export function worldViewFromWorld(world: WorldLike, options: WorldViewOptions = {}): WorldView {
  const tokens: TokenView[] = [];
  const terrain: TerrainView[] = [];

  for (const perm of world.permanents.values()) {
    if (perm.kind === "character") {
      const token = tokenOf(perm, options.names);
      if (token) tokens.push(token);
      continue;
    }
    const view: TerrainView = {
      id: perm.id,
      kind: perm.kind,
      name: perm.name,
      cells: resolveCells(world, perm).map((p) => cellKey(p.x, p.y)),
      data: perm.data as Record<string, unknown> | undefined,
    };
    if (perm.cells.kind === "follows") {
      view.followsId = perm.cells.followsId;
      view.radius = perm.cells.radius;
    }
    terrain.push(view);
  }

  const order = options.tokenOrder ?? [];
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length : i;
  };
  tokens.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
  terrain.sort((a, b) => a.id.localeCompare(b.id));

  return {
    version: world.version,
    round: world.time.round,
    step: world.time.step,
    map: {
      width: world.map.width,
      height: world.map.height,
      obstacles: sortedKeys(world.map.obstacles),
      difficult: sortedKeys(world.map.difficult),
      sightBlocking: sortedKeys(world.map.sightBlocking),
      transparent: sortedKeys(world.map.transparent),
    },
    tokens,
    terrain,
  };
}

function resolveCells(world: WorldLike, perm: Permanent): Point[] {
  if (perm.cells.kind === "cells") return [...perm.cells.cells];
  // 跟随型：用世界里的持有者位置展开（不依赖 world.ts 的实现细节）。
  const followed = world.permanents.get(perm.cells.followsId);
  if (!followed || followed.cells.kind !== "cells") return [];
  const center = followed.cells.cells[0];
  if (!center) return [];
  const r = perm.cells.radius;
  const out: Point[] = [];
  for (let y = 0; y < world.map.height; y++) {
    for (let x = 0; x < world.map.width; x++) {
      if (Math.max(Math.abs(x - center.x), Math.abs(y - center.y)) <= r) out.push({ x, y });
    }
  }
  return out;
}

/** 世界投影里某格上的全部棋子（地图行画棋子用；含大型生物占地的每一格）。 */
export function tokensAt(view: WorldView, cell: Point): TokenView[] {
  const key = cellKey(cell.x, cell.y);
  return view.tokens.filter((t) => t.cells.some((c) => cellKey(c.x, c.y) === key));
}

/** 某棋子在投影里的最后一个已知位置；未放置返回 null。 */
export function tokenById(view: WorldView, id: string): TokenView | undefined {
  return view.tokens.find((t) => t.id === id);
}
