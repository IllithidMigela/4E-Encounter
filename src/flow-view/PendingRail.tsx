/**
 * 左侧待决栏（P4）：固定在遭遇流左侧，一次只展开一步，不遮挡主地图。
 * 目前只展示待决内容；真正的处理仍沿用现有结算条（借机 / 反应），
 * 等 P5 把写入口迁到意图后再把按钮搬进来。
 */
import type { PendingPoint } from "../core/pending";

interface Props {
  pending: PendingPoint[];
  names: Record<string, string>;
}

export default function PendingRail({ pending, names }: Props) {
  if (pending.length === 0) return null;

  return (
    <aside className="ffv-rail">
      <div className="ffv-rail-head">
        <span className="material-symbols-outlined">pending_actions</span>
        待决点
        <span className="ffv-rail-count">{pending.length}</span>
      </div>
      <div className="ffv-rail-list">
        {pending.map((p, i) => (
          <div key={`${p.code}-${i}`} className={"ffv-pending" + (i === 0 ? " now" : " queued")}>
            <div className="ffv-pending-index">{i + 1}</div>
            <div className="ffv-pending-main">
              <div className="ffv-pending-label">{p.label ?? p.code}</div>
              <div className="ffv-pending-meta">
                {p.actor && <span>行动者：{names[p.actor] ?? p.actor}</span>}
                {p.target && <span>相关：{p.target}</span>}
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="ffv-rail-note">
        一次一步。当前待决点在地图下方的结算条里处理，处理完这里会自动消失。
      </div>
    </aside>
  );
}
