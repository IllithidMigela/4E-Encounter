/**
 * 节点树（P4）：遭遇流的最小节点模型。
 *
 * 设计约定（核心需求第 12 条 / 执行方案 P4）：
 * - 时间从左往右：每个节点占一列，数组顺序即发生顺序。
 * - 第 0 行是流程行，展示全部节点；其余行按先攻排列棋子。
 * - 威能/特性在发动者行与目标行各出现一次，但引用同一个节点 id，
 *   展开时看到的是同一套步骤（不在两行各存一份）。
 * - 触发是节点上的标记，不是独立节点。
 * - 节点可携带 undoUnitId，指向现有快照撤回单元，供“回退到这一步之前”使用。
 */

export type FlowNodeKind = "system" | "turn-start" | "turn-end" | "action" | "trigger" | "reaction";

export interface FlowNodeStep {
  initiative?: {cid:string; sourceCid:string; modifier?:number; total:number};
  dice?: import("../rollHistory").RollEvent[];
  label: string;
  detail?: string;
  status?: "ok" | "manual" | "skipped";
}

/** 节点上的触发标记（借机、灵气、区域、受击反应等）。 */
export interface FlowTrigger {
  code: string;
  label?: string;
}

export interface FlowNode {
  id: string;
  kind: FlowNodeKind;
  /** 第几轮；突袭轮记为 0。 */
  round: number;
  /** 主要所属棋子（行）。 */
  actorId?: string;
  /** 受影响棋子（在它们的行里也显示同一个节点）。 */
  targetIds?: string[];
  label: string;
  detail?: string;
  trigger?: FlowTrigger;
  steps: FlowNodeStep[];
  /** 父节点（P5 分支/展开用；P4 可为空）。 */
  parentId?: string;
  /** 对应现有快照撤回单元；undefined 表示这一步没有可回退的快照。 */
  undoUnitId?: number;
}

export interface FlowColumn {
  index: number;
  node: FlowNode;
  /** 该列是否开启新一轮（用于画轮分隔竖线）。 */
  newRound: boolean;
}

export interface FlowRow {
  id: string;
  label: string;
  /** 流程行（第 0 行）为 true。 */
  isFlow: boolean;
  /** 每列对应的节点 id；null 表示该行在该列没有节点。 */
  cells: Array<string | null>;
}

export interface FlowLayout {
  columns: FlowColumn[];
  rows: FlowRow[];
  /** 按轮分组，供表头画“第 N 轮”。 */
  rounds: Array<{ round: number; startIndex: number; count: number }>;
}

export interface FlowNodeInput {
  id: string;
  kind?: FlowNodeKind;
  round: number;
  actorId?: string;
  targetIds?: string[];
  label: string;
  detail?: string;
  trigger?: FlowTrigger;
  steps?: FlowNodeStep[];
  parentId?: string;
  undoUnitId?: number;
}

export function makeFlowNode(input: FlowNodeInput): FlowNode {
  return {
    id: input.id,
    kind: input.kind ?? "action",
    round: input.round,
    actorId: input.actorId,
    targetIds: input.targetIds,
    label: input.label,
    detail: input.detail,
    trigger: input.trigger,
    steps: input.steps ?? [{ label: input.label }],
    parentId: input.parentId,
    undoUnitId: input.undoUnitId,
  };
}

/**
 * 把按时间排好的节点摊成“流程行 + 棋子行”。
 * actorOrder 决定棋子行的上下顺序（先攻高→低）；节点里出现但不在 order 里的棋子在末尾补齐。
 */
export function buildFlowLayout(
  nodes: readonly FlowNode[],
  actorOrder: readonly string[],
  names: Readonly<Record<string, string>> = {},
): FlowLayout {
  const columns: FlowColumn[] = nodes.map((node, index) => ({
    index,
    node,
    newRound: index === 0 || nodes[index - 1].round !== node.round,
  }));

  const rows: FlowRow[] = [
    { id: "__flow", label: "流程", isFlow: true, cells: nodes.map((n) => n.id) },
  ];

  const actorIds: string[] = [];
  const addActor = (id: string | undefined) => {
    if (id && !actorIds.includes(id)) actorIds.push(id);
  };
  for (const id of actorOrder) addActor(id);
  for (const node of nodes) {
    addActor(node.actorId);
    for (const id of node.targetIds ?? []) addActor(id);
  }

  for (const id of actorIds) {
    rows.push({
      id,
      label: names[id] ?? id,
      isFlow: false,
      cells: columns.map((col) =>
        col.node.actorId === id || (col.node.targetIds ?? []).includes(id) ? col.node.id : null,
      ),
    });
  }

  const rounds: FlowLayout["rounds"] = [];
  for (const col of columns) {
    const last = rounds[rounds.length - 1];
    if (!last || last.round !== col.node.round) {
      rounds.push({ round: col.node.round, startIndex: col.index, count: 1 });
    } else {
      last.count++;
    }
  }

  return { columns, rows, rounds };
}

/**
 * 追加记录节点：同一个撤回单元（= 同一次操作）的后续记录并入上一节点，作为它的步骤，
 * 避免一次攻击被拆成「攻击骰」「伤害」「状态」好几列。
 * limit 为保留上限，超出时丢弃最早的节点。
 */
export function appendFlowNode(nodes: readonly FlowNode[], draft: FlowNodeInput, limit = 600): FlowNode[] {
  if (nodes.length === 0) return [makeFlowNode(draft)];
  const last = nodes[nodes.length - 1];
  if (draft.undoUnitId !== undefined && last.undoUnitId === draft.undoUnitId) {
    const targetIds = [...new Set([...(last.targetIds ?? []), ...(draft.targetIds ?? [])])];
    const detail = [last.detail, draft.detail].filter((t): t is string => !!t).join("\n");
    const merged: FlowNode = {
      ...last,
      trigger: last.trigger ?? draft.trigger,
      steps: [...last.steps, ...(draft.steps ?? [{ label: draft.label }])],
      ...(targetIds.length > 0 ? { targetIds } : {}),
      ...(detail ? { detail } : {}),
    };
    return [...nodes.slice(0, -1), merged];
  }
  return [...nodes.slice(-(Math.max(1, limit) - 1)), makeFlowNode(draft)];
}

/** 某一轮的全部节点（按原顺序）。 */
export function nodesOfRound(nodes: readonly FlowNode[], round: number): FlowNode[] {
  return nodes.filter((n) => n.round === round);
}

/** 轮的显示名：0 = 突袭轮。 */
export function roundLabel(round: number): string {
  return round === 0 ? "突袭轮" : `第 ${round} 轮`;
}
