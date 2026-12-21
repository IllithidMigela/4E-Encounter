import type { LogEntry } from "../types";

/** 回合栏文字编辑：把指定日志条目的 text 换成新文本；空文本 / 未变化 / 未命中时返回原数组。 */
export function applyLogEdit(log: LogEntry[], id: number, text: string): LogEntry[] {
  const next = text.trim();
  if (!next) return log;
  let changed = false;
  const out = log.map((e) => {
    if (e.id !== id || e.text === next) return e;
    changed = true;
    return { ...e, text: next };
  });
  return changed ? out : log;
}
