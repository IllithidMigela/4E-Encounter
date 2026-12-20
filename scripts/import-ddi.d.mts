// 类型声明：scripts/import-ddi.mjs（构建脚本，纯 JS）供 TypeScript 测试导入使用
export interface DdiRow {
  id: string;
  name: string;
  level: number;
  role: string;
  group: string;
  size: string;
  type: string;
  bookRaw: string;
}

export interface DdiEntry {
  id: string;
  name: string;
  nameEn?: string;
  category: string;
  tags: string[];
  source?: string;
  books?: string[];
  ddiId?: string;
  ddiBook?: string;
  sourceText: string;
  level?: string;
  "specialty-role"?: string;
  role?: string;
  size?: string;
  origin?: string;
  "creature-type"?: string;
  xp?: string;
}

export interface ConvertedPower {
  header: {
    name: string;
    icon: string | null;
    kind: string;
    freq: string;
    keywords: string[];
    triggerText: string;
    requirementText: string;
    auraRadius: number | null;
  };
  finalKind: string;
  segs: unknown[];
}

export interface ConvertResult {
  entry: DdiEntry;
  meta: { role: string; tier: string; category: string; origin: string; keywords: string[]; size: string; level: number; [k: string]: unknown };
  stats: Record<string, unknown>;
  powers: ConvertedPower[];
  diag: Record<string, unknown>;
}

export function convertMonster(row: Partial<DdiRow> & { name: string }, html: string): ConvertResult;
export function loadDdi(dir: string): { batch: Record<string, string>; rows: DdiRow[] };
export function splitBooks(raw: string): string[];
export function classifyMeta(row: Partial<DdiRow>): { role: string; tier: string; category: string; origin: string; keywords: string[]; size: string; level: number };
export function parsePowerHeader(innerHtml: string, sectionKind?: string): ConvertedPower["header"] | null;
export function parsePowerBody(bodies: string[]): { kind: string; timing: string; content: string; [k: string]: unknown }[];
export function normMonsterName(raw: unknown): string;
export function stripTrailingParen(raw: unknown): string;
export function sameCr(entry: { level?: string | number; xp?: string | number }, existing: { level?: string | number; xp?: string | number }): boolean;
