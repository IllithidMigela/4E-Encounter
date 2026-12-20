import { describe, expect, it } from "vitest";
import { appendFlowNode, buildFlowLayout, makeFlowNode, nodesOfRound, roundLabel } from "./nodes";

function sampleNodes() {
  return [
    makeFlowNode({ id: "n1", kind: "turn-start", round: 1, actorId: "pc", label: "pc 回合开始", undoUnitId: 1 }),
    makeFlowNode({
      id: "n2",
      kind: "action",
      round: 1,
      actorId: "pc",
      targetIds: ["m1"],
      label: "pc 攻击 m1",
      steps: [{ label: "命中" }, { label: "造成 8 点伤害" }],
    }),
    makeFlowNode({ id: "n3", kind: "turn-end", round: 1, actorId: "pc", label: "pc 结束回合" }),
    makeFlowNode({ id: "n4", kind: "turn-start", round: 2, actorId: "m1", label: "m1 回合开始" }),
  ];
}

describe("buildFlowLayout", () => {
  it("流程行铺满全部节点，列顺序不变", () => {
    const nodes = sampleNodes();
    const layout = buildFlowLayout(nodes, ["pc", "m1"]);
    expect(layout.columns.map((c) => c.node.id)).toEqual(["n1", "n2", "n3", "n4"]);
    expect(layout.rows[0]).toMatchObject({ id: "__flow", isFlow: true });
    expect(layout.rows[0].cells).toEqual(["n1", "n2", "n3", "n4"]);
  });

  it("棋子行按先攻顺序排列", () => {
    const layout = buildFlowLayout(sampleNodes(), ["m1", "pc"], { m1: "哥布林", pc: "瓦伦" });
    const tokenRows = layout.rows.filter((r) => !r.isFlow);
    expect(tokenRows.map((r) => r.id)).toEqual(["m1", "pc"]);
    expect(tokenRows.map((r) => r.label)).toEqual(["哥布林", "瓦伦"]);
  });

  it("目标行与发动者行共享同一个节点 id（同一套步骤）", () => {
    const layout = buildFlowLayout(sampleNodes(), ["pc", "m1"]);
    const pcRow = layout.rows.find((r) => r.id === "pc")!;
    const m1Row = layout.rows.find((r) => r.id === "m1")!;
    expect(pcRow.cells[1]).toBe("n2");
    expect(m1Row.cells[1]).toBe("n2");
    // 其余列在 m1 行为空
    expect(m1Row.cells[0]).toBeNull();
    expect(m1Row.cells[3]).toBe("n4");
  });

  it("轮分隔：新一轮的第一列标记 newRound", () => {
    const layout = buildFlowLayout(sampleNodes(), ["pc", "m1"]);
    expect(layout.columns.map((c) => c.newRound)).toEqual([true, false, false, true]);
    expect(layout.rounds).toEqual([
      { round: 1, startIndex: 0, count: 3 },
      { round: 2, startIndex: 3, count: 1 },
    ]);
  });

  it("节点里出现但不在先攻顺序里的棋子补到末尾", () => {
    const nodes = [makeFlowNode({ id: "x", round: 1, actorId: "m9", label: "未知棋子行动" })];
    const layout = buildFlowLayout(nodes, ["pc"]);
    const ids = layout.rows.filter((r) => !r.isFlow).map((r) => r.id);
    expect(ids).toEqual(["pc", "m9"]);
  });

  it("空节点时仍保留流程行与棋子行（棋子行全空）", () => {
    const layout = buildFlowLayout([], ["pc"]);
    expect(layout.columns).toEqual([]);
    expect(layout.rows.map((r) => r.id)).toEqual(["__flow", "pc"]);
    expect(layout.rows[1].cells).toEqual([]);
    expect(layout.rounds).toEqual([]);
  });
});

describe("节点辅助", () => {
  it("nodesOfRound 只取指定轮", () => {
    const nodes = sampleNodes();
    expect(nodesOfRound(nodes, 1).map((n) => n.id)).toEqual(["n1", "n2", "n3"]);
    expect(nodesOfRound(nodes, 9)).toEqual([]);
  });

  it("突袭轮显示为第 0 轮", () => {
    expect(roundLabel(0)).toBe("突袭轮");
    expect(roundLabel(3)).toBe("第 3 轮");
  });

  it("makeFlowNode 默认 kind=action、单步步骤", () => {
    const n = makeFlowNode({ id: "a", round: 1, label: "普通动作" });
    expect(n.kind).toBe("action");
    expect(n.steps).toEqual([{ label: "普通动作" }]);
  });
});

describe("appendFlowNode", () => {
  it("同一撤回单元的记录并入上一节点成为步骤", () => {
    let nodes = appendFlowNode([], { id: "n1", round: 1, actorId: "pc", label: "攻击", undoUnitId: 7 });
    nodes = appendFlowNode(nodes, {
      id: "n2",
      round: 1,
      actorId: "pc",
      targetIds: ["m1"],
      label: "造成 8 点伤害",
      detail: "造成 8 点伤害",
      undoUnitId: 7,
    });
    expect(nodes).toHaveLength(1);
    expect(nodes[0].steps.map((s) => s.label)).toEqual(["攻击", "造成 8 点伤害"]);
    expect(nodes[0].targetIds).toEqual(["m1"]);
    expect(nodes[0].detail).toContain("造成 8 点伤害");
  });

  it("不同撤回单元各占一个节点", () => {
    let nodes = appendFlowNode([], { id: "n1", round: 1, label: "动作一", undoUnitId: 1 });
    nodes = appendFlowNode(nodes, { id: "n2", round: 1, label: "动作二", undoUnitId: 2 });
    expect(nodes.map((n) => n.id)).toEqual(["n1", "n2"]);
  });

  it("无撤回单元的记录不并入上一节点", () => {
    let nodes = appendFlowNode([], { id: "n1", round: 1, label: "有单元", undoUnitId: 1 });
    nodes = appendFlowNode(nodes, { id: "n2", round: 1, label: "系统记录" });
    expect(nodes.map((n) => n.id)).toEqual(["n1", "n2"]);
  });

  it("超过上限时丢弃最早节点", () => {
    let nodes = appendFlowNode([], { id: "n1", round: 1, label: "一" }, 2);
    nodes = appendFlowNode(nodes, { id: "n2", round: 1, label: "二" }, 2);
    nodes = appendFlowNode(nodes, { id: "n3", round: 1, label: "三" }, 2);
    expect(nodes.map((n) => n.id)).toEqual(["n2", "n3"]);
  });
});
