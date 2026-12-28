/**
 * 角色「位置」↔ World 纯函数桥接（重构第 3 阶段）。
 *
 * 只迁位置：每个已放置的参战者对应一个 kind="character" 永久物，id 前缀 `app:char:${cid}`，
 * cells 固定为首格（大型生物仍只记录锚点格，与旧 pos 语义一致）。
 * 未放置（pos=null）＝世界里没有该永久物。
 *
 * 只识别带前缀的角色永久物，避免误删/误读将来由内核直接创建的角色。
 * 所有函数都不修改入参 world（返回新 World），避免污染撤销快照。
 */
import { neverExpire } from "../core/expiry";
import type { Point } from "../core/map";
import type { Permanent } from "../core/permanent";
import { characterFootprint } from "../core/permanent";
import type { World } from "../core/world";
import { anchorId, checkRemoval, returnToPlay } from "../battle/removal";

const CHARACTER_ID_PREFIX = "app:char:";

export const characterPermanentId = (cid: string): string => `${CHARACTER_ID_PREFIX}${cid}`;

/** 从永久物取出应用层 cid；非本模块创建的角色返回 null。 */
function appCharacterCid(perm: Permanent): string | null {
  if (perm.kind !== "character" || !perm.id.startsWith(CHARACTER_ID_PREFIX)) return null;
  const data = perm.data as Record<string, unknown> | undefined;
  const cid = data && typeof data.cid === "string" ? data.cid : perm.id.slice(CHARACTER_ID_PREFIX.length);
  return cid || null;
}

/** 永久物记录的锚点格；无格（未放置）返回 null。 */
function anchorCell(perm: Permanent): Point | null {
  if (perm.cells.kind !== "cells" || perm.cells.cells.length === 0) return null;
  const p = perm.cells.cells[0];
  return { x: p.x, y: p.y };
}

function makeAppCharacter(cid: string, pos: Point, size: number): Permanent {
  return {
    id: characterPermanentId(cid),
    kind: "character",
    cells: { kind: "cells", cells: characterFootprint(pos, size) },
    influence: {},
    expiry: neverExpire(),
    data: { cid },
  };
}

/** 按永久物插入顺序读出全部已放置角色的位置。 */
export function positionsFromWorld(world: World): Map<string, Point> {
  const out = new Map<string, Point>();
  for (const perm of world.permanents.values()) {
    const cid = appCharacterCid(perm);
    if (!cid) continue;
    const p = anchorCell(perm);
    if (p) out.set(cid, p);
  }
  return out;
}

/**
 * 设置（或清除）一个角色的位置与占地边长。
 * pos=null → 删除该角色的永久物（回到「未放置」）。
 * 位置与占地都未变时不产生新 World，避免无意义的版本自增。
 */
export function setCharacterPosition(world: World, cid: string, pos: Point | null, size = 1): World {
  if (pos && world.combatants.some(c=>c.cid===cid && c.removal)) return world;
  const id = characterPermanentId(cid);
  const current = world.permanents.get(id);
  const n = Math.max(1, Math.floor(size || 1));

  if (!pos) {
    if (!current) return world;
    const permanents = new Map(world.permanents);
    permanents.delete(id);
    return { ...world, permanents, version: world.version + 1 };
  }

  if (current) {
    const old = anchorCell(current);
    const oldCount = current.cells.kind === "cells" ? current.cells.cells.length : 0;
    if (old && old.x === pos.x && old.y === pos.y && oldCount === n * n) return world;
  }

  const permanents = new Map(world.permanents);
  permanents.set(id, makeAppCharacter(cid, { x: pos.x, y: pos.y }, n));
  return { ...world, permanents, version: world.version + 1 };
}

/** 与生命、豁免写入同一世界。按当前永久物检查返场，不使用命中时的旧坐标。 */
export function syncRemovals(world:World):World {
  if (!world.combatants.some(c=>c.removal)) return world;
  const positions=positionsFromWorld(world);
  const units=world.combatants.map(c=>({...c,pos:c.removal?null:positions.get(c.cid)??null}));
  const field={combatants:units,cols:world.map.width,rows:world.map.height,obstacles:world.map.obstacles};
  const combatants=world.combatants.map((c,i)=>{
    // 只在效果刚终止时尝试自动落子。已等待选格的快照由明确的返场操作完成，
    // 撤回时棋子和位置分两步恢复，不能按中间状态再次结算。
    if (!c.removal || c.removal.ended) return c;
    const id=anchorId(c.removal);
    const checked=checkRemoval(units[i],units.find(x=>x.cid===id));
    units[i]=returnToPlay(checked,field);
    return units[i].removal===c.removal ? c : {...units[i],pos:null};
  });
  let next={...world,combatants};
  world.combatants.forEach((c,i)=>{
    if (c.removal) next=setCharacterPosition(next,c.cid,units[i].pos,c.size);
  });
  return next;
}

/** 清除全部应用层角色永久物（清空遭遇/读档前用）。 */
export function clearCharacterPositions(world: World): World {
  return replaceCharacterPositions(world, []);
}

/**
 * 整体替换应用层角色位置（读档/批量恢复用）：
 * 先删除所有 app:char: 永久物，再按 entries 逐个放置（pos=null 跳过）。
 * 第三项为占地边长（缺省 1）。墙、区域、内核角色等其它永久物原样保留。
 */
export function replaceCharacterPositions(
  world: World,
  entries: Iterable<readonly [string, Point | null, number?]>,
): World {
  const permanents = new Map(world.permanents);
  for (const [id, perm] of permanents) {
    if (appCharacterCid(perm)) permanents.delete(id);
  }
  for (const [cid, pos, size] of entries) {
    if (!pos) continue;
    permanents.set(characterPermanentId(cid), makeAppCharacter(cid, { x: pos.x, y: pos.y }, Math.max(1, Math.floor(size || 1))));
  }
  return { ...world, permanents, version: world.version + 1 };
}
