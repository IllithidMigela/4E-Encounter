import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import {
  hydrateRawPortraits,
  inflateRawForExport,
  loadPortraitData,
  migrateCharPoolPortraits,
  PORTRAIT_CROPPED_KEY,
  PORTRAIT_ORIGINAL_KEY,
  portraitKey,
  stripRawPortraits,
  stripSnapshotPortraits,
} from "./portraitStore";

describe("立绘去重存储", () => {
  it("data URL 搬到 IndexedDB，rawChar 只留引用键，并能按需读回", async () => {
    const raw = {
      name: "测试角色",
      portraitOriginal: "data:image/png;base64,AAAA",
      portraitCropped: "data:image/png;base64,BBBB",
    };
    const stripped = await stripRawPortraits(raw, "char-portrait-1");

    expect(stripped).not.toBe(raw);
    expect(stripped.portraitOriginal).toBeNull();
    expect(stripped.portraitCropped).toBeNull();
    expect(stripped[PORTRAIT_ORIGINAL_KEY]).toBe(portraitKey("char-portrait-1", "original"));
    expect(stripped[PORTRAIT_CROPPED_KEY]).toBe(portraitKey("char-portrait-1", "cropped"));

    // 导出用回填
    const hydrated = await hydrateRawPortraits(stripped);
    expect(hydrated.portraitOriginal).toBe(raw.portraitOriginal);
    expect(hydrated.portraitCropped).toBe(raw.portraitCropped);

    // 棋子渲染用：优先裁切图
    const loaded = await loadPortraitData(stripped);
    expect(loaded.cropped).toBe(raw.portraitCropped);
    expect(loaded.original).toBe(raw.portraitOriginal);
  });

  it("没有立绘数据时原样返回，不产生写盘", async () => {
    const raw = { name: "无图角色", portraitOriginal: null };
    expect(await stripRawPortraits(raw, "char-no-portrait")).toBe(raw);
    expect(await hydrateRawPortraits(raw)).toBe(raw);

    const pool = [{ name: "无图角色", rawChar: raw }];
    expect(await migrateCharPoolPortraits(pool)).toBe(pool);
  });

  it("导出角色卡时移除引用键，保持单文件格式干净", async () => {
    const raw = { name: "导出角色", portraitCropped: "data:image/png;base64,CCCC" };
    const stripped = await stripRawPortraits(raw, "char-export-1");
    const exported = await inflateRawForExport(stripped);

    expect(exported.portraitCropped).toBe(raw.portraitCropped);
    expect(exported[PORTRAIT_CROPPED_KEY]).toBeUndefined();
    expect(exported[PORTRAIT_ORIGINAL_KEY]).toBeUndefined();
  });

  it("遭遇快照去重：参战者立绘只留引用，不影响其他字段", async () => {
    const snapshot = {
      version: 1,
      combatants: [
        {
          cid: "c1",
          id: "char-snap-1",
          name: "甲",
          rawChar: { name: "甲", portraitCropped: "data:image/png;base64,DDDD" },
        },
        { cid: "c2", name: "哥布林" },
      ],
    };
    const out = await stripSnapshotPortraits(snapshot);

    expect(out).not.toBe(snapshot);
    const raw = out.combatants[0].rawChar as Record<string, unknown>;
    expect(raw.portraitCropped).toBeNull();
    expect(raw[PORTRAIT_CROPPED_KEY]).toBe(portraitKey("char-snap-1", "cropped"));
    expect(out.combatants[1]).toBe(snapshot.combatants[1]);
    expect(out.version).toBe(1);
  });
});
