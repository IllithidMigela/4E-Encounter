import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { LIB_KEY, encounterSizeOf, formatBytes, type EncounterMeta } from "../battle/encounterLib";
import { PORTRAIT_CROPPED_KEY, portraitKey } from "../battle/portraitStore";
import { deleteEncounter, loadAllEncounters, migrateLegacyEncounterLib, putEncounter } from "./encounterDb";

// Node 测试环境没有 localStorage：用内存实现兜底，验证旧库迁移逻辑。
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

function meta(id: string, patch: Partial<EncounterMeta> = {}): EncounterMeta {
  return {
    id,
    savedAt: new Date(2026, 0, 1).toISOString(),
    name: "遭遇-" + id,
    snapshot: {
      version: 1,
      map: { cols: 4, rows: 4 },
      obstacles: [],
      difficult: [],
      fog: {},
      water: [],
      chasm: [],
      trap: [],
      parties: [],
      combatants: [],
      turnOrder: [],
      turnIndex: 0,
      round: 1,
    },
    ...patch,
  };
}

describe("遭遇存档库（IndexedDB）", () => {
  beforeEach(() => {
    store.clear();
  });

  it("按条写入、读取与删除", async () => {
    const entry = meta("db-basic-1");
    expect(await putEncounter(entry)).toBe(true);

    const all = await loadAllEncounters();
    expect(all.some((e) => e.id === entry.id && e.name === entry.name)).toBe(true);

    await deleteEncounter(entry.id);
    expect((await loadAllEncounters()).some((e) => e.id === entry.id)).toBe(false);
  });

  it("首次启动迁移 localStorage 旧库：立绘搬到 IndexedDB、快照只留引用，成功后删除旧键", async () => {
    const legacy = meta("legacy-1", {
      snapshot: {
        ...meta("x").snapshot,
        combatants: [
          {
            cid: "c1",
            id: "char-legacy-1",
            kind: "pc",
            name: "甲",
            rawChar: { name: "甲", portraitCropped: "data:image/png;base64,EEEE" },
          },
        ] as unknown as EncounterMeta["snapshot"]["combatants"],
      },
    });
    store.set(LIB_KEY, JSON.stringify([legacy]));

    const lib = await migrateLegacyEncounterLib();
    const migrated = lib.find((e) => e.id === "legacy-1");
    expect(migrated).toBeTruthy();
    expect(store.has(LIB_KEY)).toBe(false);
    expect(migrated!.snapshot.combatants[0].rawChar?.portraitCropped).toBeNull();
    expect(migrated!.snapshot.combatants[0].rawChar?.[PORTRAIT_CROPPED_KEY]).toBe(
      portraitKey("char-legacy-1", "cropped"),
    );

    const persisted = (await loadAllEncounters()).find((e) => e.id === "legacy-1");
    expect(persisted).toBeTruthy();
  });

  it("单条占用按 JSON 字节计算，并格式化为可读单位", () => {
    const entry = meta("size-1");
    expect(encounterSizeOf(entry)).toBeGreaterThan(0);
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(2 * 1024 * 1024)).toBe("2.0 MB");
  });
});

it("第51条不可克隆时保留全部旧档，重试后可读回51条", async () => {
  const items = Array.from({length:50}, (_,i)=>meta("bulk-"+i));
  for (const item of items) expect(await putEncounter(item)).toBe(true);
  const next = meta("bulk-50");
  expect(await putEncounter({...next, snapshot:{...next.snapshot, ...{bad:()=>0}}})).toBe(false);
  const ids = async () => (await loadAllEncounters()).filter(x=>x.id.startsWith("bulk-")).map(x=>x.id).sort();
  expect(await ids()).toEqual(items.map(x=>x.id).sort());
  expect(await putEncounter(next)).toBe(true);
  expect(await ids()).toEqual([...items,next].map(x=>x.id).sort());
  for (const item of [...items,next]) expect(await deleteEncounter(item.id)).toBe(true);
});

it("旧库混有坏记录时迁移可读条目并保留原始数据", async () => {
  const raw = JSON.stringify([null,meta("mixed-good"),{id:"bad"}]);
  store.set(LIB_KEY,raw);
  await migrateLegacyEncounterLib();
  expect((await loadAllEncounters()).some(e=>e.id==="mixed-good")).toBe(true);
  expect(store.has(LIB_KEY)).toBe(false);
  expect([...store.entries()].some(([k,v]) => k.startsWith(LIB_KEY+"-recovery-") && v===raw)).toBe(true);
  await deleteEncounter("mixed-good");
  expect((await migrateLegacyEncounterLib()).some(e=>e.id==="mixed-good")).toBe(false);
  store.clear();
});

it("旧库原文备份写入失败时不得移除原始键", async () => {
  const raw = JSON.stringify([null, meta("backup-full")]);
  store.set(LIB_KEY,raw);
  const original = fakeStorage.setItem;
  try {
    fakeStorage.setItem = () => { throw Error("quota"); };
    await migrateLegacyEncounterLib();
    expect(store.get(LIB_KEY)).toBe(raw);
    expect(await deleteEncounter("backup-full")).toBe(false);
    expect((await loadAllEncounters()).some(e=>e.id==="backup-full")).toBe(true);
    fakeStorage.setItem = original;
    await migrateLegacyEncounterLib();
    expect(await deleteEncounter("backup-full")).toBe(true);
    expect((await migrateLegacyEncounterLib()).some(e=>e.id==="backup-full")).toBe(false);
  } finally {
    fakeStorage.setItem = original;
    store.clear();
    await deleteEncounter("backup-full");
  }
});

it("读取数据库失败时旧档不能覆盖新快照",async()=>{
  const id="read-failed";
  const latest=meta(id,{name:"已更新",savedAt:"2026-12-19T00:00:00Z"});
  await putEncounter(latest);
  const raw=JSON.stringify([meta(id)]);
  store.set(LIB_KEY,raw);
  const getAll=IDBObjectStore.prototype.getAll;
  try {
    IDBObjectStore.prototype.getAll=()=>{throw Error("读取中止")};
    let failures=0;
    await migrateLegacyEncounterLib(()=>failures++);
    expect(failures).toBe(1);
    expect(store.get(LIB_KEY)).toBe(raw);
  } finally {
    IDBObjectStore.prototype.getAll=getAll;
    store.clear();
  }
  expect((await loadAllEncounters()).find(e=>e.id===id)?.name).toBe("已更新");
  await deleteEncounter(id);
});
