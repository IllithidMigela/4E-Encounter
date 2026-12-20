// 待裁决弹窗（D-053）：区域/灵气等含 DM 裁决项的提示，逐条弹出，处理后继续后续动作。
interface Props {
  title: string;
  lines: string[];
  /** 队列中剩余条数（含当前这条） */
  count: number;
  onClose: () => void;
}

export default function NoticeDialog({ title, lines, count, onClose }: Props) {
  return (
    <div className="es-overlay">
      <div className="es-dialog" style={{ width: 480 }} onClick={(e) => e.stopPropagation()}>
        <div className="es-dialog-head">
          <span className="es-dialog-title">{title}</span>
        </div>
        <div className="es-dialog-sub">
          {lines.map((l, i) => (
            <p key={i} style={{ margin: "4px 0" }}>
              {l}
            </p>
          ))}
          {count > 1 && <p style={{ margin: "4px 0", opacity: 0.7 }}>后面还有 {count - 1} 条待处理。</p>}
        </div>
        <div className="es-dialog-actions">
          <button className="es-btn-apply" onClick={onClose} autoFocus>
            已处理，继续
          </button>
        </div>
      </div>
    </div>
  );
}
