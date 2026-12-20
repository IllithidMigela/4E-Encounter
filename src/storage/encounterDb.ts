// 遭遇存档库（IndexedDB）：一条遭遇一行。
// 遭遇快照体积远超 localStorage 的 5MB 估算配额，改存 IndexedDB；
// localStorage 只保留设置、索引（角色池）与私设包。
// 首次启动把旧的 es-encounter-lib 整库迁移过来，迁移成功后再删除旧键。
import { LIB_KEY, type EncounterMeta } from "../battle/encounterLib";
import { stripSnapshotPortraits } from "../battle/portraitStore";

const DB_NAME = "4enext-encounter-db";
const STORE = "encounters";
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB 不可用"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("打开 IndexedDB 失败"));
  });
  const pending = dbPromise;
  pending.catch(() => { if (dbPromise === pending) dbPromise = null; });
  return pending;
}

function isEncounterMeta(v: unknown): v is EncounterMeta {
  const e = v as EncounterMeta | null;
  return !!e && typeof e.id === "string" && !!e.snapshot && typeof e.snapshot === "object";
}

/** 读取全部遭遇；IndexedDB 不可用时返回空数组（旧 localStorage 数据仍由迁移逻辑兜底显示）。 */
export async function loadAllEncounters(): Promise<EncounterMeta[]> {
  return (await readLibrary()) ?? [];
}

async function readLibrary(): Promise<EncounterMeta[] | null> {
  try {
    const db = await openDb();
    return await new Promise<EncounterMeta[]>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      tx.onabort = () => reject(tx.error ?? new Error("读取中止"));
      const req = tx.objectStore(STORE).getAll();
      tx.oncomplete = () => resolve((req.result as EncounterMeta[]).filter(isEncounterMeta));
      req.onerror = () => reject(req.error ?? new Error("读取遭遇失败"));
    });
  } catch {
    return null;
  }
}

/** 写入/更新一条遭遇；失败返回 false（调用方可用于判断是否保留旧数据）。 */
export async function putEncounter(meta: EncounterMeta): Promise<boolean> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(meta);
      tx.onabort = () => reject(tx.error ?? new Error("事务中止"));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("写入遭遇失败"));
    });
    return true;
  } catch {
    return false;
  }
}

/** 删除一条遭遇。 */
export async function deleteEncounter(id: string): Promise<boolean> {
  // 尚未退役的旧库下次会重新导入同一编号，不能仅删除新库副本。
  if (legacyPending(id)) return false;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(id);
      tx.onabort = () => reject(tx.error ?? new Error("事务中止"));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("删除遭遇失败"));
    });
    return true;
  } catch {
    return false;
  }
}

export function legacyPending(id:string):boolean {
  return readLegacyLib()?.entries.some(entry => entry.id === id) ?? false;
}

/** 读取旧版 localStorage 遭遇库（只解析，不删除）。 */
function readLegacyLib(): {raw: string; entries: EncounterMeta[]; complete: boolean} | null {
  try {
    const raw = localStorage.getItem(LIB_KEY);
    if (!raw) return null;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return null;
    const entries = arr.filter(isEncounterMeta);
    return {raw, entries, complete: entries.length === arr.length && new Set(entries.map(e => e.id)).size === entries.length};
  } catch {
    return null;
  }
}

/**
 * 启动加载：IndexedDB 已有的 + 旧 localStorage 库（首次迁移）。
 * 立绘先搬到 IndexedDB 再写入，快照中不再复制图片字节。
 * 只有全部写入成功才删除旧的 localStorage 键，避免迁移失败丢档。
 */
export async function migrateLegacyEncounterLib(onReadFailure?: () => void): Promise<EncounterMeta[]> {
  const byId = new Map<string, EncounterMeta>();
  const existing = await readLibrary();
  const legacy = readLegacyLib();
  // 读取失败不能视为空库，否则旧记录会覆盖尚未读出的新快照。
  if (!existing) {
    onReadFailure?.();
    return legacy?.entries ?? [];
  }
  for (const meta of existing) byId.set(meta.id, meta);
  if (!legacy || !legacy.entries.length) return [...byId.values()];

  let allWritten = true;
  for (const meta of legacy.entries) {
    if (byId.has(meta.id) && byId.get(meta.id)!.savedAt >= meta.savedAt) continue;
    try {
      const stored = { ...meta, snapshot: await stripSnapshotPortraits(meta.snapshot) };
      byId.set(meta.id, stored);
      if (!await putEncounter(stored)) allWritten = false;
    } catch {
      allWritten = false;
    }
  }

  if (allWritten) {
    try {
      // 混有坏记录或重复编号时完整保留原文，但不再让下次启动重复导入。
      if (!legacy.complete) {
        const backup = LIB_KEY + "-recovery-" + crypto.randomUUID();
        localStorage.setItem(backup, legacy.raw);
        if (localStorage.getItem(backup) !== legacy.raw) return [...byId.values()];
      }
      if (localStorage.getItem(LIB_KEY) === legacy.raw) localStorage.removeItem(LIB_KEY);
    } catch {
      /* ignore */
    }
  }
  return [...byId.values()];
}
