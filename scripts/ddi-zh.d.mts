// 类型声明：scripts/ddi-zh.mjs（DDI 怪物中文译文应用器，纯 JS）供 TypeScript 测试导入使用
import type { DdiEntry } from "./import-ddi.mjs";

export interface DdiZhUnit {
  kind: string;
  key: string;
  label?: string;
  text: string;
}

export interface DdiZhStore {
  meta: Record<string, unknown>;
  names: Record<string, string>;
  species: Record<string, string>;
  powers: Record<string, string>;
  keywords: Record<string, string>;
  targets: Record<string, string>;
  stats: Record<string, string>;
  prose: Record<string, string>;
}

export interface DdiZhApplyResult {
  name: string;
  missing: Array<{ kind: string; key: string }>;
}

export const DDI_ZH_STORE_PATH: string;

export function loadDdiZhStore(path?: string): DdiZhStore | null;
export function walkDdiHtml(
  html: string,
  visit: (unit: DdiZhUnit) => string | undefined | null,
): string;
export function collectDdiUnits(html: string): {
  units: Record<string, Map<string, number>>;
  seen: Map<string, DdiZhUnit>;
};
export function applyDdiZh(entry: DdiEntry, store: DdiZhStore | null): DdiZhApplyResult;
