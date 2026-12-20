/**
 * 遭遇流整页视图（P4）。
 * 层级与「遭遇 / 怪物 / 角色卡」相同，从左侧导航最底部进入。
 * 版式：左待决栏 · 中地图行+纵向流程列/棋子列 · 右节点详情。
 */
import { useState } from "react";
import type { FlowNode } from "../core/nodes";
import { buildFlowLayout } from "../core/nodes";
import type { PendingPoint } from "../core/pending";
import type { WorldView } from "../core/selectors";
import FlowCanvas from "./FlowCanvas";
import MapRow from "./MapRow";
import NodeInspector from "./NodeInspector";
import PendingRail from "./PendingRail";
import "./flow-view.css";

export interface FlowPageProps {
  encounterName: string;
  world: WorldView;
  nodes: FlowNode[];
  pending: PendingPoint[];
  names: Record<string, string>;
  actorOrder: string[];
  activeId?: string | null;
  /** 仍可回退的撤回单元 id（读档后为空 → 历史节点禁用回退）。 */
  undoUnitIds?: readonly number[];
  onRewindNode?: (node: FlowNode) => void;
  onBack: () => void;
}

export default function FlowPage(props: FlowPageProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const layout = buildFlowLayout(props.nodes, props.actorOrder, props.names);
  const selected = props.nodes.find((n) => n.id === selectedId) ?? null;

  return (
    <div className="ffv-page">
      <header className="ffv-page-head">
        <div className="ffv-page-titlewrap">
          <h1 className="ffv-page-title">遭遇流</h1>
          <span className="ffv-page-sub">
            {props.encounterName} · {props.nodes.length} 步
            {props.pending.length > 0 ? ` · ${props.pending.length} 个待决` : ""}
          </span>
        </div>
        <div className="ffv-page-actions">
          <button className="md-btn" onClick={props.onBack}>
            <span className="material-symbols-outlined">arrow_back</span>
            返回遭遇
          </button>
        </div>
      </header>

      <div className="ffv-page-body">
        <PendingRail pending={props.pending} names={props.names} />

        <div className="ffv-page-main">
          <MapRow view={props.world} activeId={props.activeId} maxCellSize={26} />
          {props.nodes.length === 0 ? (
            <div className="ffv-empty">还没有记录。在遭遇里开始行动后，每一步会按时间顺序出现在这里。</div>
          ) : (
            <FlowCanvas layout={layout} selectedId={selectedId} onSelect={(n) => setSelectedId(n.id)} />
          )}
        </div>

        <aside className="ffv-page-side">
          {selected ? (
            <NodeInspector
              node={selected}
              names={props.names}
              undoUnitIds={props.undoUnitIds}
              onClose={() => setSelectedId(null)}
              onRewind={props.onRewindNode}
            />
          ) : (
            <div className="ffv-page-hint">
              <div className="ffv-page-hint-title">节点详情</div>
              <p>点击流程列或棋子列里的任意节点，这里会显示它的完整步骤。</p>
              <p>带“回退”的节点可以回到执行它之前的状态。</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
