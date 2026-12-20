/**
 * 节点展开（P4）：显示一个节点的完整步骤。
 * 同一节点在发动者行与目标行都指向这里，所以两行看到的是同一套步骤。
 * “回退到这一步之前”复用现有快照撤回单元（P5 会换成世界快照）。
 */
import type { FlowNode } from "../core/nodes";
import { roundLabel } from "../core/nodes";

interface Props {
  node: FlowNode | null;
  names: Record<string, string>;
  /** 当前仍可回退的撤回单元 id；不在其中的快照已失效（读档后/已撤回）。 */
  undoUnitIds?: readonly number[];
  onClose: () => void;
  onRewind?: (node: FlowNode) => void;
}

const KIND_LABEL: Record<FlowNode["kind"], string> = {
  system: "系统",
  "turn-start": "回合开始",
  "turn-end": "回合结束",
  action: "动作",
  trigger: "触发",
  reaction: "反应",
};

export default function NodeInspector({ node, names, undoUnitIds, onClose, onRewind }: Props) {
  if (!node) return null;

  const hasUnit = node.undoUnitId !== undefined;
  const unitAlive = hasUnit && (undoUnitIds === undefined || undoUnitIds.includes(node.undoUnitId!));
  const rewritable = hasUnit && unitAlive && !!onRewind;
  const rewindTitle = !hasUnit
    ? "这一步没有可回退的快照（系统记录）"
    : !unitAlive
      ? "该步的快照已失效（已撤回或读档后不可回退）"
      : "回到执行这一步之前的状态，后续行动会形成新的时间线（P5 分支）";

  return (
    <div className="ffv-inspector">
      <div className="ffv-inspector-head">
        <div className="ffv-inspector-title">
          <span className="ffv-kind">{KIND_LABEL[node.kind]}</span>
          <span className="ffv-inspector-label">{node.label}</span>
        </div>
        <button className="ffv-close" onClick={onClose} title="收起节点">
          <span className="material-symbols-outlined">close</span>
        </button>
      </div>
      <div className="ffv-inspector-meta">
        <span>{roundLabel(node.round)}</span>
        {node.actorId && <span>发动者：{names[node.actorId] ?? node.actorId}</span>}
        {node.targetIds && node.targetIds.length > 0 && (
          <span>目标：{node.targetIds.map((id) => names[id] ?? id).join("、")}</span>
        )}
        {node.trigger && <span className="ffv-trigger">触发：{node.trigger.label ?? node.trigger.code}</span>}
      </div>
      {node.detail && <div className="ffv-inspector-detail">{node.detail}</div>}
      <ol className="ffv-steps">
        {node.steps.map((step, i) => (
          <li key={i} className={"ffv-step " + (step.status ?? "ok")}>
            <span className="ffv-step-no">{i + 1}</span>
            <span className="ffv-step-label">{step.label}</span>
            {step.detail && <span className="ffv-step-detail">{step.detail}</span>}
            {step.status === "manual" && <span className="ffv-step-tag">待裁决</span>}
          </li>
        ))}
      </ol>
      <div className="ffv-inspector-actions">
        <button
          className="ffv-rewind"
          disabled={!rewritable}
          onClick={() => onRewind?.(node)}
          title={rewindTitle}
        >
          <span className="material-symbols-outlined">undo</span>
          回退到这一步之前
        </button>
      </div>
    </div>
  );
}
