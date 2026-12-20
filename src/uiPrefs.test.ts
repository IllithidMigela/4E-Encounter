import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadSettings } from "./uiPrefs";

// Node 测试环境没有 localStorage：用内存实现兜底，验证外观设置（地形不透明度）读写。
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

describe("外观设置：地形显示不透明度（uiPrefs）", () => {
  beforeEach(() => {
    store.clear();
  });
  afterEach(() => {
    store.clear();
  });

  it("旧设置缺 terrainOpacity 时默认 1（100%，不改原有显示）", () => {
    store.set("es.settings", JSON.stringify({ accent: "blue", showGrid: true }));
    expect(loadSettings().terrainOpacity).toBe(1);
  });

  it("读取时保留 0~1 的合法值，并把越界/非法值夹取或回退为 1", () => {
    store.set("es.settings", JSON.stringify({ terrainOpacity: 0.35 }));
    expect(loadSettings().terrainOpacity).toBe(0.35);
    store.set("es.settings", JSON.stringify({ terrainOpacity: 0 }));
    expect(loadSettings().terrainOpacity).toBe(0);
    store.set("es.settings", JSON.stringify({ terrainOpacity: 1.8 }));
    expect(loadSettings().terrainOpacity).toBe(1);
    store.set("es.settings", JSON.stringify({ terrainOpacity: -0.5 }));
    expect(loadSettings().terrainOpacity).toBe(0);
    store.set("es.settings", JSON.stringify({ terrainOpacity: "0.5" }));
    expect(loadSettings().terrainOpacity).toBe(1);
    store.set("es.settings", JSON.stringify({ terrainOpacity: null }));
    expect(loadSettings().terrainOpacity).toBe(1);
  });
});
