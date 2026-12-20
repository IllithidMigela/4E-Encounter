/**
 * 遭遇流画布（P4）：时间从上往下；
 * 左侧一列是流程，右侧每列按先攻排一个棋子；轮与轮之间插入“第 N 轮”分隔行。
 */
import { Fragment } from "react";
import type { FlowLayout, FlowNode } from "../core/nodes";
import { roundLabel } from "../core/nodes";

interface Props {
  layout: FlowLayout;
  selectedId: string | null;
  onSelect: (node: FlowNode) => void;
}

const FLOW_W = 300;
const LANE_W = 168;

const KIND_SHORT: Record<FlowNode["kind"], string> = {
  system: "系",
  "turn-start": "始",
  "turn-end": "终",
  action: "行",
  trigger: "触",
  reaction: "反",
};

export default function FlowCanvas({ layout, selectedId, onSelect }: Props) {
  const nodeById = new Map<string, FlowNode>();
  for (const col of layout.columns) nodeById.set(col.node.id, col.node);

  const flowRow = layout.rows.find((row) => row.isFlow);
  const actorRows = layout.rows.filter((row) => !row.isFlow);
  const roundStarts = new Map<number, number>();
  for (const r of layout.rounds) roundStarts.set(r.startIndex, r.round);

  const renderNode = (node: FlowNode, variant: "flow" | "lane" | "target") => (
    <button
      className={
        "ffv-node" +
        (variant === "flow" ? " flow" : variant === "target" ? " target" : "") +
        (node.id === selectedId ? " selected" : "") +
        (node.kind === "trigger" ? " trigger" : "")
      }
      onClick={() => onSelect(node)}
      title={node.detail ?? node.label}
    >
      <span className={"ffv-node-kind " + node.kind}>{KIND_SHORT[node.kind]}</span>
      <span className="ffv-node-label">{node.label}</span>
      {node.trigger && <span className="ffv-node-flag">触</span>}
    </button>
  );

  return (
    <div className="ffv-flow">
      <div className="ffv-flow-head">
        <span className="ffv-section-title">流程列 / 棋子列</span>
        <span className="ffv-section-sub">时间从上往下 · 横线分隔轮次</span>
      </div>
      <div className="ffv-scroll">
        <div className="ffv-vinner" style={{ minWidth: FLOW_W + actorRows.length * LANE_W }}>
          <div className="ffv-vhead">
            <div className="ffv-vcorner">轮次 / 流程</div>
            {actorRows.map((row) => (
              <div key={row.id} className="ffv-vactor" title={row.label}>
                {row.label}
              </div>
            ))}
          </div>

          {layout.columns.map((col) => {
            const flowId = flowRow?.cells[col.index];
            const flowNode = flowId ? nodeById.get(flowId) : undefined;
            const round = roundStarts.get(col.index);
            return (
              <Fragment key={col.index}>
                {round !== undefined && <div className="ffv-vround">{roundLabel(round)}</div>}
                <div className="ffv-vrow">
                  <div className="ffv-vflowcell">
                    {flowNode ? renderNode(flowNode, "flow") : <span className="ffv-slot-empty">·</span>}
                  </div>
                  {actorRows.map((row) => {
                    const nodeId = row.cells[col.index];
                    const node = nodeId ? nodeById.get(nodeId) : undefined;
                    return (
                      <div key={row.id} className="ffv-vcell">
                        {node ? (
                          renderNode(node, node.actorId !== row.id ? "target" : "lane")
                        ) : (
                          <span className="ffv-slot-empty">·</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
}
