/**
 * 分支（P5，最小形态）。
 *
 * 规则：从某个节点回退后继续行动，不覆盖原时间线，而是开一个新分支单独成页。
 * 原分支节点与世界快照全部保留，只能由 DM 手动清理。
 */
import type { FlowNode } from "./nodes";
import type { World } from "./world";
import { cloneWorld } from "./rewind";

export interface Branch {
  id: string;
  name: string;
  /** 从哪个节点分叉；主时间线为 null。 */
  parentNodeId: string | null;
  createdAt: string;
  note?: string;
  /** 本分支自己的节点列表。 */
  nodes: FlowNode[];
  /** 分叉时的世界快照（第一版直接存整份）。 */
  world?: World;
}

export interface BranchList {
  activeId: string;
  branches: Branch[];
}

function nowIso(): string {
  return new Date().toISOString();
}

/** 创建只含主时间线的分支列表。 */
export function createBranchList(rootNodes: readonly FlowNode[], world?: World, now = nowIso()): BranchList {
  const root: Branch = {
    id: "main",
    name: "主时间线",
    parentNodeId: null,
    createdAt: now,
    nodes: [...rootNodes],
    world: world ? cloneWorld(world) : undefined,
  };
  return { activeId: root.id, branches: [root] };
}

export function activeBranch(list: BranchList): Branch {
  return list.branches.find((b) => b.id === list.activeId) ?? list.branches[0];
}

/**
 * 从节点分叉：新分支只保留到该节点为止的节点，并带上“当场世界”快照；
 * 原分支完全不动。返回值同时给出新分支，方便界面立刻切过去。
 */
export function forkAt(
  list: BranchList,
  fromNodeId: string,
  world: World,
  name?: string,
  now = nowIso(),
): { list: BranchList; branch: Branch } {
  const parent = activeBranch(list);
  const index = parent.nodes.findIndex((n) => n.id === fromNodeId);
  if (index < 0) {
    throw new Error(`节点 ${fromNodeId} 不在当前分支里`);
  }
  const branch: Branch = {
    id: `branch-${list.branches.length + 1}-${Date.now().toString(36)}`,
    name: name ?? `分支 ${list.branches.length}`,
    parentNodeId: fromNodeId,
    createdAt: now,
    nodes: parent.nodes.slice(0, index + 1),
    world: cloneWorld(world),
  };
  return {
    list: { activeId: branch.id, branches: [...list.branches, branch] },
    branch,
  };
}

/** 切换当前分支；id 不存在时保持原状。 */
export function switchBranch(list: BranchList, branchId: string): BranchList {
  if (!list.branches.some((b) => b.id === branchId)) return list;
  return { ...list, activeId: branchId };
}

/** 手动清理分支（主时间线不允许删除）。 */
export function removeBranch(list: BranchList, branchId: string): BranchList {
  if (branchId === "main") return list;
  const branches = list.branches.filter((b) => b.id !== branchId);
  const activeId = list.activeId === branchId ? "main" : list.activeId;
  return { activeId, branches };
}
