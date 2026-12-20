/**
 * 区域（Zone）↔ World 纯函数桥接。
 *
 * 应用层 `Zone`（types.ts，含触发/时长/来源等 UI 语义）以永久物形式存入 World：
 * - kind = "zone"，cells 取 zone.cells 解析后的固定格；
 * - id 固定前缀 app:zone:${zone.id}；
 * - data 保存完整 `{ zone }`，读出时原样取回；
 * - expiry = neverExpire()（到期由应用层 expireZones 决定，不交给内核时间推进）。
 *
 * 只识别/删除带 data.zone 的区域永久物，避免误删将来由内核直接创建的区域。
 * 两个函数都不修改入参 world（replaceZones 返回新 World）。
 */
import type { Point } from "../core/map";
import { makeZone, type Permanent } from "../core/permanent";
import { neverExpire } from "../core/expiry";
import type { World } from "../core/world";
import type { Zone } from "../types";

const ZONE_ID_PREFIX = "app:zone:";

const zonePermanentId = (zone: Zone): string => `${ZONE_ID_PREFIX}${zone.id}`;

/** "x,y" → Point；非法格丢弃。 */
function pointsOf(cells: readonly string[]): Point[] {
  const out: Point[] = [];
  for (const key of cells) {
    const [xs, ys] = key.split(",");
    const x = Number(xs);
    const y = Number(ys);
    if (Number.isInteger(x) && Number.isInteger(y)) out.push({ x, y });
  }
  return out;
}

/** 从永久物取出应用层 Zone；非区域或非应用层区域返回 null。 */
function appZoneOf(perm: Permanent): Zone | null {
  if (perm.kind !== "zone" || !perm.data || typeof perm.data !== "object") return null;
  const zone = (perm.data as Record<string, unknown>).zone;
  if (!zone || typeof zone !== "object") return null;
  return zone as Zone;
}

/** 按 world.permanents 的插入顺序取出应用层区域。 */
export function zonesFromWorld(world: World): Zone[] {
  const out: Zone[] = [];
  for (const perm of world.permanents.values()) {
    const zone = appZoneOf(perm);
    if (zone) out.push(zone);
  }
  return out;
}

/** 移除全部应用层区域永久物后按顺序加入 zones；返回新 World，version +1。 */
export function replaceZones(world: World, zones: readonly Zone[]): World {
  const permanents = new Map(world.permanents);
  for (const [id, perm] of permanents) {
    if (appZoneOf(perm)) permanents.delete(id);
  }
  for (const zone of zones) {
    const base = makeZone(zonePermanentId(zone), pointsOf(zone.cells), neverExpire());
    permanents.set(base.id, { ...base, name: zone.source.name, data: { zone } });
  }
  return { ...world, permanents, version: world.version + 1 };
}
