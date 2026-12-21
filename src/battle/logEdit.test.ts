import { expect, it } from "vitest";
import type { LogEntry } from "../types";
import { applyLogEdit } from "./logEdit";

const make = (id: number, text: string): LogEntry => ({ id, time: "12:00:00", text, tone: "normal" });

it("只替换命中条目的文本，并去掉首尾空白", () => {
  const log = [make(1, "原文"), make(2, "另一条")];
  const out = applyLogEdit(log, 1, "  斧骑士 移动 3 格  ");
  expect(out).not.toBe(log);
  expect(out[0].text).toBe("斧骑士 移动 3 格");
  expect(out[1]).toBe(log[1]);
  expect(log[0].text).toBe("原文");
});

it("空文本、未变化、未命中时保持原数组引用", () => {
  const log = [make(1, "原文")];
  expect(applyLogEdit(log, 1, "   ")).toBe(log);
  expect(applyLogEdit(log, 1, "原文")).toBe(log);
  expect(applyLogEdit(log, 9, "新文")).toBe(log);
});
