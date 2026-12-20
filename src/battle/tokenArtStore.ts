import { useEffect, useState } from "react";
import type { Combatant, TokenArt } from "../types";
import { safeSetItem } from "../4ebuild/lib/storage";

/** 棋子贴图按身份全局保存：同一角色/怪物在任意遭遇地图共用一套贴图与裁剪。 */
const STORAGE_KEY = "es-token-art";

type ArtMap = Record<string, TokenArt>;

const listeners = new Set<() => void>();
let cache: ArtMap | null = null;

function read(): ArtMap {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    cache = raw ? (JSON.parse(raw) as ArtMap) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function emit() {
  for (const fn of listeners) fn();
}

/** 玩家角色按角色名识别，怪物优先用怪物库条目 id（同名不同条目互不干扰）。 */
export function tokenArtKeyOf(c: Pick<Combatant, "kind" | "name" | "id">): string {
  return c.kind === "pc" ? `pc:${c.name}` : `monster:${c.id ?? c.name}`;
}

export function getTokenArt(key: string): TokenArt | undefined {
  return read()[key];
}

export function setTokenArt(key: string, art: TokenArt | undefined) {
  const next: ArtMap = { ...read() };
  if (art) next[key] = art;
  else delete next[key];
  cache = next;
  // 写满时广播失败，由 StorageAlert 提示；本次会话内仍然生效，不阻断操作
  safeSetItem(STORAGE_KEY, JSON.stringify(next), "appearance");
  emit();
}

/** 订阅全局贴图变化；任意地图上的同一棋子在保存后立即刷新。 */
export function useTokenArt(key: string): TokenArt | undefined {
  const [art, setArt] = useState(() => getTokenArt(key));
  useEffect(() => {
    setArt(getTokenArt(key));
    const fn = () => setArt(getTokenArt(key));
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, [key]);
  return art;
}
