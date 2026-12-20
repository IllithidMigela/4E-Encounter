// B5 调试指令窗口（最小版）：只用于快速布置验收场景，不新增规则。
// 展开/收起由左侧导航栏的「调试」入口控制（open / onClose）；展开后在战斗视图底部显示一行输入 + 帮助/裁决计数。
import { useState } from "react";
import { debugHelpText } from "./debugCommands";

interface Props {
  /** 是否已展开（由左栏导航入口控制） */
  open: boolean;
  /** 收起窗口 */
  onClose: () => void;
  onCommand: (line: string) => void;
  /** 本场遭遇中「需要 DM 裁决/审批」的日志条数（KPI 基线） */
  kpi: number;
}

export default function DebugConsole({ open, onClose, onCommand, kpi }: Props) {
  const [text, setText] = useState("");
  const [showHelp, setShowHelp] = useState(false);

  const send = () => {
    const line = text.trim();
    if (!line) return;
    onCommand(line);
    setText("");
  };

  if (!open) return null;

  return (
    <div
      style={{
        position: "fixed",
        left: "var(--es-left-w, 260px)",
        right: "var(--es-right-w, 336px)",
        bottom: 0,
        zIndex: 41,
        background: "rgba(28,28,30,.94)",
        color: "#eee",
        fontSize: 12,
        padding: "6px 10px",
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <b style={{ whiteSpace: "nowrap" }}>调试指令</b>
        <span style={{ opacity: 0.7, whiteSpace: "nowrap" }}>DM 裁决 {kpi}</span>
        <input
          value={text}
          autoFocus
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") send();
            if (e.key === "Escape") onClose();
          }}
          placeholder="add 地精 2 / hp 地精 -5 / cond 地精 stunned on / terrain water 3,4 / help"
          style={{ flex: 1, background: "#111", color: "#eee", border: "1px solid #444", borderRadius: 6, padding: "3px 8px" }}
        />
        <button style={{ padding: "2px 10px" }} onClick={send}>执行</button>
        <button style={{ padding: "2px 8px" }} onClick={() => setShowHelp((v) => !v)}>帮助</button>
        <button style={{ padding: "2px 8px" }} onClick={onClose}>收起</button>
      </div>
      {showHelp && (
        <div style={{ maxHeight: 140, overflow: "auto", opacity: 0.9, fontFamily: "monospace", lineHeight: 1.5 }}>
          {debugHelpText().map((l) => (
            <div key={l}>{l}</div>
          ))}
        </div>
      )}
    </div>
  );
}
