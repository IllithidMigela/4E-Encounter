import { describe, expect, it } from "vitest";
import { makeFlowNode } from "./nodes";
import { makeMap } from "./map";
import { createWorld } from "./world";
import { activeBranch, createBranchList, forkAt, removeBranch, switchBranch } from "./branch";

const nodes = [
  makeFlowNode({ id: "n1", round: 1, actorId: "pc", label: "开始" }),
  makeFlowNode({ id: "n2", round: 1, actorId: "pc", label: "攻击" }),
  makeFlowNode({ id: "n3", round: 1, actorId: "pc", label: "结束" }),
];

describe("branch", () => {
  it("初始只有主时间线", () => {
    const list = createBranchList(nodes);
    expect(list.activeId).toBe("main");
    expect(list.branches).toHaveLength(1);
    expect(activeBranch(list).nodes.map((n) => n.id)).toEqual(["n1", "n2", "n3"]);
  });

  it("从节点分叉：新分支保留到该节点，原分支不动", () => {
    const list = createBranchList(nodes);
    const { list: next, branch } = forkAt(list, "n2", createWorld(makeMap(4, 4)), "新分支", "2026-01-01T00:00:00.000Z");
    expect(branch.nodes.map((n) => n.id)).toEqual(["n1", "n2"]);
    expect(branch.parentNodeId).toBe("n2");
    expect(next.activeId).toBe(branch.id);
    expect(list.branches[0].nodes).toHaveLength(3);
    expect(next.branches).toHaveLength(2);
  });

  it("分叉世界是快照，后续改动不影响原分支", () => {
    const world = createWorld(makeMap(4, 4));
    const { branch } = forkAt(createBranchList(nodes), "n1", world);
    world.map.obstacles.add("0,0");
    expect(branch.world!.map.obstacles.has("0,0")).toBe(false);
  });

  it("切换与删除分支", () => {
    const list = createBranchList(nodes);
    const { list: next, branch } = forkAt(list, "n1", createWorld(makeMap(4, 4)));
    expect(switchBranch(next, "main").activeId).toBe("main");
    expect(switchBranch(next, "不存在").activeId).toBe(branch.id);

    const removed = removeBranch(next, branch.id);
    expect(removed.activeId).toBe("main");
    expect(removed.branches).toHaveLength(1);
    expect(removeBranch(next, "main").branches).toHaveLength(2);
  });

  it("分叉节点不存在时抛错", () => {
    expect(() => forkAt(createBranchList(nodes), "nope", createWorld(makeMap(4, 4)))).toThrow();
  });
});
