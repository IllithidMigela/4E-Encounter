// 立绘去重存储：立绘字节存 IndexedDB，rawChar 只保留引用键。
// 角色池（es.chars）与遭遇快照里都只写 portraitOriginalKey / portraitCroppedKey，
// 同一张角色卡只存一份图片，避免 localStorage 被同一张立绘反复撑满。
import { cacheGetImage, cachePutImage } from "../4ebuild/lib/imageCache";

/** rawChar 中的立绘引用键字段 */
export const PORTRAIT_ORIGINAL_KEY = "portraitOriginalKey";
export const PORTRAIT_CROPPED_KEY = "portraitCroppedKey";

/** 立绘字节缓存（IndexedDB key → data URL），避免同一张立绘在地图上反复读盘 */
const portraitCache = new Map<string, string | null>();

function hasData(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

/** 稳定引用键：角色卡 id 不变时，立绘在 IndexedDB 中的位置也不变。 */
export function portraitKey(id: string, which: "original" | "cropped"): string {
  return `portrait:${id}:${which}`;
}

function keyOf(raw: Record<string, unknown>, field: string): string | null {
  const v = raw[field];
  return typeof v === "string" && v ? v : null;
}

async function readPortrait(key: string): Promise<string | null> {
  if (portraitCache.has(key)) return portraitCache.get(key) ?? null;
  const data = await cacheGetImage(key);
  portraitCache.set(key, data);
  return data;
}

async function writePortrait(key: string, dataUrl: string): Promise<boolean> {
  try {
    await cachePutImage(key, dataUrl);
    portraitCache.set(key, dataUrl);
    return true;
  } catch {
    // IndexedDB 不可用 / 配额不足：调用方会保留 data URL，绝不因为迁移而丢图
    return false;
  }
}

/**
 * 把 rawChar 里的立绘 data URL 搬到 IndexedDB，返回只含引用键的副本。
 * 没有任何 data URL 时原样返回（不产生写盘）。
 * 写入失败时同样原样返回，保证图片不丢。
 */
export async function stripRawPortraits(
  raw: Record<string, unknown>,
  id: string,
): Promise<Record<string, unknown>> {
  const original = raw.portraitOriginal;
  const cropped = raw.portraitCropped;
  const hasOriginal = hasData(original);
  const hasCropped = hasData(cropped);
  if (!hasOriginal && !hasCropped) return raw;

  const originalKey = portraitKey(id, "original");
  const croppedKey = portraitKey(id, "cropped");
  // 同一张立绘在多个遭遇快照里出现时只写一次
  const originalReady = hasOriginal && portraitCache.get(originalKey) === original;
  const croppedReady = hasCropped && portraitCache.get(croppedKey) === cropped;
  const [okOriginal, okCropped] = await Promise.all([
    hasOriginal ? (originalReady ? Promise.resolve(true) : writePortrait(originalKey, original)) : Promise.resolve(true),
    hasCropped ? (croppedReady ? Promise.resolve(true) : writePortrait(croppedKey, cropped)) : Promise.resolve(true),
  ]);
  if (!okOriginal || !okCropped) return raw;

  const next: Record<string, unknown> = { ...raw, portraitOriginal: null, portraitCropped: null };
  if (hasOriginal) next[PORTRAIT_ORIGINAL_KEY] = originalKey;
  if (hasCropped) next[PORTRAIT_CROPPED_KEY] = croppedKey;
  return next;
}

/** 按引用键从 IndexedDB 取回立绘，回填 portraitOriginal / portraitCropped（键保留）。 */
export async function hydrateRawPortraits(raw: Record<string, unknown>): Promise<Record<string, unknown>> {
  const originalKey = keyOf(raw, PORTRAIT_ORIGINAL_KEY);
  const croppedKey = keyOf(raw, PORTRAIT_CROPPED_KEY);
  if (!originalKey && !croppedKey) return raw;

  const [original, cropped] = await Promise.all([
    hasData(raw.portraitOriginal) || !originalKey ? Promise.resolve(null) : readPortrait(originalKey),
    hasData(raw.portraitCropped) || !croppedKey ? Promise.resolve(null) : readPortrait(croppedKey),
  ]);
  if (!original && !cropped) return raw;

  const next: Record<string, unknown> = { ...raw };
  if (original) next.portraitOriginal = original;
  if (cropped) next.portraitCropped = cropped;
  return next;
}

/** 导出角色卡专用：回填立绘并移除引用键，保持 .d4e.json 单文件自带立绘。 */
export async function inflateRawForExport(raw: Record<string, unknown>): Promise<Record<string, unknown>> {
  const full = await hydrateRawPortraits(raw);
  const next: Record<string, unknown> = { ...full };
  delete next[PORTRAIT_ORIGINAL_KEY];
  delete next[PORTRAIT_CROPPED_KEY];
  return next;
}

/** 读取一个角色的最终立绘（优先裁切图，缺省原图）。 */
export async function loadPortraitData(
  raw: Record<string, unknown> | undefined,
): Promise<{ original: string | null; cropped: string | null }> {
  if (!raw) return { original: null, cropped: null };
  const originalKey = keyOf(raw, PORTRAIT_ORIGINAL_KEY);
  const croppedKey = keyOf(raw, PORTRAIT_CROPPED_KEY);
  const original = hasData(raw.portraitOriginal)
    ? raw.portraitOriginal
    : originalKey
      ? await readPortrait(originalKey)
      : null;
  const cropped = hasData(raw.portraitCropped)
    ? raw.portraitCropped
    : croppedKey
      ? await readPortrait(croppedKey)
      : null;
  return { original, cropped };
}

interface SnapshotLike {
  combatants?: unknown;
}

/**
 * 遭遇快照去重：把参战者 rawChar 中的立绘搬到 IndexedDB，快照只保留引用键。
 * 无立绘数据时原样返回。
 */
export async function stripSnapshotPortraits<T extends SnapshotLike>(snapshot: T): Promise<T> {
  const list = snapshot.combatants;
  if (!Array.isArray(list) || list.length === 0) return snapshot;

  let changed = false;
  const combatants = await Promise.all(
    list.map(async (item) => {
      const c = item as { id?: unknown; name?: unknown; rawChar?: Record<string, unknown> };
      if (!c.rawChar) return item;
      const id = typeof c.id === "string" && c.id ? c.id : typeof c.name === "string" ? c.name : "unknown";
      const stripped = await stripRawPortraits(c.rawChar, id);
      if (stripped === c.rawChar) return item;
      changed = true;
      return { ...c, rawChar: stripped };
    }),
  );
  return changed ? ({ ...snapshot, combatants } as T) : snapshot;
}

/** 导出遭遇前回填立绘，保证 .enc.json 在别的设备上也能看到棋子立绘。 */
export async function hydrateSnapshotPortraits<T extends SnapshotLike>(snapshot: T): Promise<T> {
  const list = snapshot.combatants;
  if (!Array.isArray(list) || list.length === 0) return snapshot;

  let changed = false;
  const combatants = await Promise.all(
    list.map(async (item) => {
      const c = item as { rawChar?: Record<string, unknown> };
      if (!c.rawChar) return item;
      const hydrated = await hydrateRawPortraits(c.rawChar);
      if (hydrated === c.rawChar) return item;
      changed = true;
      return { ...c, rawChar: hydrated };
    }),
  );
  return changed ? ({ ...snapshot, combatants } as T) : snapshot;
}

interface CharPoolLike {
  id?: string;
  name: string;
  rawChar?: Record<string, unknown>;
}

/**
 * 启动时迁移角色池：旧存档的立绘 data URL 搬到 IndexedDB。
 * 没有任何变化时返回原数组（调用方可据此跳过 setState）。
 */
export async function migrateCharPoolPortraits<T extends CharPoolLike>(pool: T[]): Promise<T[]> {
  let changed = false;
  const next = await Promise.all(
    pool.map(async (entry) => {
      if (!entry.rawChar) return entry;
      const stripped = await stripRawPortraits(entry.rawChar, entry.id ?? entry.name);
      if (stripped === entry.rawChar) return entry;
      changed = true;
      return { ...entry, rawChar: stripped };
    }),
  );
  return changed ? next : pool;
}
