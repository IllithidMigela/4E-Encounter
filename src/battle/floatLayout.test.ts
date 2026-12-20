import { beforeEach, describe, expect, it } from "vitest";
import { loadFloatLayout, saveFloatRect } from "./floatLayout";

// Node 测试环境没有 localStorage：用内存实现兜底，验证浮窗布局迁移逻辑。
const store = new Map<string, string>();
const fakeStorage: Storage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};
Object.defineProperty(globalThis, "localStorage", { value: fakeStorage, configurable: true });

describe("浮窗布局持久化（floatLayout）", () => {
  beforeEach(() => {
    store.clear();
  });

  it("v3 → v4 迁移：回合栏旧缓存（含被压缩高度）清除，其余已展开浮窗保留坐标并标记手动摆放", () => {
    store.set("es.floatPanels.ver", "3");
    store.set(
      "es.floatPanels",
      JSON.stringify({
        left: { x: 240, y: 180, w: 338, h: 607, collapsed: false },
        turn: { x: 12, y: 627, w: 300, h: 180, collapsed: false },
        roster: { x: 300, y: 700, w: 700, h: 220, collapsed: true },
      }),
    );
    const layout = loadFloatLayout();
    expect(store.get("es.floatPanels.ver")).toBe("4");
    expect(layout.turn).toBeUndefined();
    expect(layout.left).toMatchObject({ x: 240, y: 180, w: 338, h: 607, collapsed: false, free: true });
    expect(layout.roster).toMatchObject({ collapsed: true });
    expect(layout.roster.free).toBeUndefined();
  });

  it("v4 起保存 free / prefH 字段，读回完整保留", () => {
    store.set("es.floatPanels.ver", "4");
    saveFloatRect("turn", { x: 12, y: 50, w: 300, h: 184, collapsed: false, free: false, prefH: 320 });
    saveFloatRect("left", { x: 232, y: 537, w: 338, h: 607, collapsed: true, free: true, prefH: 607 });
    const layout = loadFloatLayout();
    expect(layout.turn).toEqual({ x: 12, y: 50, w: 300, h: 184, collapsed: false, free: false, prefH: 320 });
    expect(layout.left).toEqual({ x: 232, y: 537, w: 338, h: 607, collapsed: true, free: true, prefH: 607 });
    // 已是 v4 时不再触发迁移（手动摆放的 free 与缓存不被改写）
    expect(layout.turn.free).toBe(false);
    expect(layout.left.free).toBe(true);
  });
});
