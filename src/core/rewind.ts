/**
 * 节点级回退（P5）。
 *
 * 第一版按执行方案：每个节点保存“当场世界的完整快照”，简单可靠；
 * 回退时把快照克隆一份交给调用方，快照本身保持不变，原时间线仍可追溯。
 */
import type { World } from "./world";

export interface WorldSnapshot {
  nodeId: string;
  world: World;
}

/** 深拷贝世界（含 Map / Set）。 */
export function cloneWorld(world: World): World {
  return structuredClone(world);
}

/** 为某个节点记录当前世界快照。 */
export function snapshotWorld(nodeId: string, world: World): WorldSnapshot {
  return { nodeId, world: cloneWorld(world) };
}

/** 回退到某个节点：返回快照的克隆；找不到返回 undefined（不静默回退到别处）。 */
export function rewindTo(snapshots: readonly WorldSnapshot[], nodeId: string): World | undefined {
  const found = snapshots.find((s) => s.nodeId === nodeId);
  return found ? cloneWorld(found.world) : undefined;
}

/** 手动清理：只保留指定节点的快照，其余丢弃。 */
export function pruneSnapshots(snapshots: readonly WorldSnapshot[], keepNodeIds: readonly string[]): WorldSnapshot[] {
  const keep = new Set(keepNodeIds);
  return snapshots.filter((s) => keep.has(s.nodeId));
}
