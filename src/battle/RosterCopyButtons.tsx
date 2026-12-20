import { useState } from "react";
import { toBlob } from "html-to-image";

// 只读取表格已展示的内容。隐藏行没有效果标签，也不会从角色对象补回数据。
export function prepareRosterImage(source: HTMLTableElement, detailed: boolean) {
  const table = source.cloneNode(true) as HTMLTableElement;
  table.querySelectorAll(".c-details, .c-full, .es-roster-eye").forEach(el => el.remove());
  table.querySelectorAll<HTMLElement>("th, td").forEach(cell => cell.style.position = "static");
  table.querySelectorAll<HTMLElement>(".c-name").forEach(cell => cell.style.maxWidth = "none");
  if (detailed) {
    table.querySelector("th.c-effects")?.remove();
    for (const row of Array.from(table.tBodies[0].rows)) {
      const effects = row.querySelector(".c-effects");
      const descriptions = Array.from(effects?.querySelectorAll(".es-eff") ?? [], el => el.getAttribute("title"));
      effects?.remove();
      if (!descriptions.length) continue;
      const detail = document.createElement("tr");
      detail.className = "es-roster-effrow";
      const cell = detail.insertCell();
      cell.colSpan = row.cells.length;
      cell.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere;max-width:0;padding:6px 12px";
      cell.textContent = "当前效果　" + descriptions.join("\n");
      row.after(detail);
    }
  }
  return table;
}

async function rosterPng(source: HTMLTableElement, detailed: boolean) {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-100000px;top:0;width:max-content;pointer-events:none";
  const table = prepareRosterImage(source, detailed);
  table.style.width = "max-content";
  table.style.background = "var(--md-sys-color-surface-container)";
  host.append(table);
  document.body.append(host);
  try {
    await document.fonts.ready;
    const blob = await toBlob(table, { pixelRatio: 2, skipFonts: true });
    if (!blob) throw new Error("PNG 编码失败");
    return blob;
  } finally {
    host.remove();
  }
}

export default function RosterCopyButtons() {
  const [busy, setBusy] = useState<number | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  async function copy(button: HTMLButtonElement, index: number) {
    const table = button.closest(".es-float-win, .es-panelwin--roster")?.querySelector<HTMLTableElement>(".es-roster-table");
    if (!table || busy !== null) return;
    setBusy(index);
    setCopied(null);
    try {
      const blob = await rosterPng(table, index === 1);
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        setCopied(index);
        setTimeout(() => setCopied(null), 1600);
      } catch {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = index ? "战斗数据详情.png" : "战斗数据.png";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        alert("无法写入剪贴板，已改为下载 PNG 图片。");
      }
    } catch (error) {
      alert("战斗数据图片生成失败：" + String(error));
    } finally {
      setBusy(null);
    }
  }
  return <>{["复制战斗数据图片（效果摘要）", "复制战斗数据详情图片（展开效果说明）"].map((label, i) => (
    <button key={label} type="button" className="es-float-btn" disabled={busy !== null}
      title={copied === i ? "已复制到剪贴板" : label} aria-label={label}
      onPointerDown={e => e.stopPropagation()} onClick={e => copy(e.currentTarget, i)}>
      <span className="material-symbols-outlined">
        {busy === i ? "hourglass_empty" : copied === i ? "check" : i ? "article" : "image"}
      </span>
    </button>
  ))}</>;
}
