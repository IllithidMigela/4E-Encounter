// 数据加载 + 怪物解析（解析逻辑见 ./monsterParse.ts，此处 re-export 保持调用方兼容）
import type { Entry, CreatureClassMap } from "./monsterParse";
import type { AuraReference } from "./battle/statRules";
export * from "./monsterParse";

/** 从 public/data 加载 JSON（构建后为静态文件） */
async function loadJson<T>(file: string): Promise<T[]> {
  const res = await fetch(import.meta.env.BASE_URL + "data/" + file);
  if (!res.ok) throw new Error("加载失败: " + file);
  return (await res.json()) as T[];
}

/** 加载「name -> 对象」型 JSON（总表白名单） */
async function loadJsonObject<T>(file: string): Promise<Record<string, T>> {
  const res = await fetch(import.meta.env.BASE_URL + "data/" + file);
  if (!res.ok) throw new Error("加载失败: " + file);
  return (await res.json()) as Record<string, T>;
}

export interface LibraryData {
  creatures: Entry[];
  classes: Entry[];
  races: Entry[];
  /** 总表怪物分类白名单：按名称覆盖 role/origin/category/species */
  creatureClass: CreatureClassMap;
  auraReferences?: AuraReference[];
  ready: boolean;
  error?: string;
}

export async function loadLibrary(): Promise<LibraryData> {
  try {
    const [creatures, classes, races, creatureClass, auraReferences] = await Promise.all([
      loadJson<Entry>("creature.json"),
      loadJson<Entry>("class.json"),
      loadJson<Entry>("race.json"),
      loadJsonObject<CreatureClassMap[string]>("creature-class.json"),
      // 可选的本地合订本。缺失时不阻断开局，未知灵气半径留待裁决。
      loadJson<AuraReference>("monsters.json").catch(()=>[]),
    ]);
    return { creatures, classes, races, creatureClass, auraReferences:Array.isArray(auraReferences) ? auraReferences : [], ready: true };
  } catch (e) {
    return { creatures: [], classes: [], races: [], creatureClass: {}, ready: false, error: String(e) };
  }
}

/** DDI 怪物英文原文（ddiId → 英文原文 HTML）。数据较大，仅在首次查看时按需加载并缓存 */
let creatureEnPromise: Promise<Record<string, string>> | null = null;
export function loadCreatureEn(): Promise<Record<string, string>> {
  if (!creatureEnPromise) {
    creatureEnPromise = loadJsonObject<string>("creature-en.json").catch((e) => {
      creatureEnPromise = null;
      throw e;
    });
  }
  return creatureEnPromise;
}
