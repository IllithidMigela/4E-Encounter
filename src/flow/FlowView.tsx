/**
 * N8N 风格的工作流视图：节点卡片 + 连线，节点颜色区分核心规则与特例。
 * 同级节点表示顺序执行，子节点表示分支/循环展开；点击节点查看该步详情。
 */
import { useMemo } from "react";
import type { TraceNode } from "./types";

const NODE_W = 212;
const NODE_H = 66;
const GAP_X = 44;
const ROW_H = 120;
const PAD = 24;

interface Placed {
  node: TraceNode;
  x: number;
  y: number;
  kids: Placed[];
}

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export default function FlowView(props: { trace: TraceNode[]; selectedId?: string; onSelect: (n: TraceNode) => void }) {
  const { roots, width, height } = useMemo(() => {
    let maxDepth = 1;
    function place(list: TraceNode[], startX: number, depth: number): { items: Placed[]; width: number } {
      maxDepth = Math.max(maxDepth, depth);
      let x = startX;
      const items: Placed[] = [];
      for (const n of list) {
        const sub = n.children.length ? place(n.children, x, depth + 1) : { items: [], width: 0 };
        const w = Math.max(NODE_W, sub.width);
        items.push({ node: n, x: x + (w - NODE_W) / 2, y: PAD + (depth - 1) * ROW_H, kids: sub.items });
        x += w + GAP_X;
      }
      return { items, width: Math.max(NODE_W, x - startX - GAP_X) };
    }
    const { items, width } = place(props.trace, PAD, 1);
    return { roots: items, width: width + PAD * 2, height: Math.max(150, maxDepth * ROW_H + PAD) };
  }, [props.trace]);

  if (props.trace.length === 0) {
    return <div className="fv-empty">尚无执行记录。执行一段工作流后，这里会显示每一步的过程。</div>;
  }

  const lines: React.ReactElement[] = [];
  const cards: React.ReactElement[] = [];
  let key = 0;

  function walk(items: Placed[]) {
    items.forEach((p, i) => {
      const { node, x, y } = p;
      // 同级顺序连线（N8N 主干）
      if (i > 0) {
        const prev = items[i - 1];
        const x1 = prev.x + NODE_W;
        const y1 = prev.y + NODE_H / 2;
        const x2 = x;
        const y2 = y + NODE_H / 2;
        lines.push(<path key={`l${key++}`} className="fv-link" d={`M ${x1} ${y1} C ${x1 + 22} ${y1}, ${x2 - 22} ${y2}, ${x2} ${y2}`} />);
      }
      // 父子分支连线
      for (const k of p.kids) {
        const x1 = x + NODE_W / 2;
        const y1 = y + NODE_H;
        const x2 = k.x + NODE_W / 2;
        const y2 = k.y;
        lines.push(<path key={`l${key++}`} className="fv-link fv-branch" d={`M ${x1} ${y1} C ${x1} ${y1 + 30}, ${x2} ${y2 - 30}, ${x2} ${y2}`} />);
      }
      const cls = ["fv-node", node.layer, node.status, props.selectedId === node.id ? "selected" : ""].join(" ");
      cards.push(
        <g key={`n${key++}`} className={cls} transform={`translate(${x},${y})`} onClick={() => props.onSelect(node)}>
          <rect width={NODE_W} height={NODE_H} rx={10} />
          <text className="fv-title" x={12} y={26}>{clip(node.label, 22)}</text>
          <text className="fv-sub" x={12} y={48}>
            {node.layer === "special" ? "特例" : node.op === "manual" ? "人工" : "核心"} · {node.op}
            {node.status === "skipped" ? " · 已跳过" : node.status === "manual" ? " · 待裁决" : ""}
          </text>
          {node.rolls?.some((r) => r.manual) ? <text className="fv-manual" x={NODE_W - 12} y={26} textAnchor="end">手填</text> : null}
        </g>,
      );
      walk(p.kids);
    });
  }
  walk(roots);

  return (
    <div className="fv-canvas">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {lines}
        {cards}
      </svg>
    </div>
  );
}
