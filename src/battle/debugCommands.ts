// B5 调试指令窗口的解析层（纯函数）：只解析指令文本，不碰规则/状态。
// 目的仅是避免 DM 重复布置验收场景；真正注入由 App 的 DebugConsole 执行。
import type { ConditionKey } from "../types";
import { ALL_CONDITIONS, CONDITION_LABEL } from "../types";

/** 地形指令可注入的图层 */
export type DebugTerrainTool = "wall" | "difficult" | "water" | "chasm" | "fog" | "lightFog" | "heavyFog" | "dark";

export type DebugCommand =
  | { kind: "add"; name: string; count: number }
  | { kind: "place"; name: string; x: number; y: number }
  | { kind: "hp"; name: string; value: number; relative: boolean }
  | { kind: "temp"; name: string; value: number }
  | { kind: "cond"; name: string; condition: ConditionKey; on: boolean | null }
  | { kind: "terrain"; tool: DebugTerrainTool; cell: { x: number; y: number }; on: boolean | null }
  | { kind: "init" }
  | { kind: "turn" }
  | { kind: "save"; name?: string }
  | { kind: "load"; name?: string }
  | { kind: "help" }
  | { kind: "error"; message: string };

const TERRAIN_ALIAS: Record<string, DebugTerrainTool> = {
  wall: "wall",
  墙: "wall",
  difficult: "difficult",
  困难: "difficult",
  water: "water",
  水域: "water",
  chasm: "chasm",
  深渊: "chasm",
  fog: "fog",
  迷雾: "fog",
  lightfog: "lightFog",
  heavyfog: "heavyFog",
  dark: "dark",
  黑暗: "dark",
};

/** 状态名 → 标准键（支持英文键与中文名） */
function conditionOf(raw: string): ConditionKey | null {
  const t = raw.trim();
  if ((ALL_CONDITIONS as string[]).includes(t)) return t as ConditionKey;
  const hit = (Object.keys(CONDITION_LABEL) as ConditionKey[]).find((k) => CONDITION_LABEL[k] === t);
  return hit ?? null;
}

function boolOf(raw: string | undefined): boolean | null {
  if (!raw) return null;
  const t = raw.trim().toLowerCase();
  if (["on", "true", "1", "开", "是"].includes(t)) return true;
  if (["off", "false", "0", "关", "否"].includes(t)) return false;
  return null;
}

function cellOf(raw: string | undefined): { x: number; y: number } | null {
  const m = (raw ?? "").match(/^(\d+),(\d+)$/);
  if (!m) return null;
  return { x: parseInt(m[1], 10), y: parseInt(m[2], 10) };
}

const HELP = [
  "add <名称> [数量]       — 从怪物库加入参战者（未放置）",
  "place <名称> <x> <y>    — 放置到指定格（从 0 开始）",
  "hp <名称> <值|+N|-N>    — 设置/增减生命",
  "temp <名称> <N>         — 设置临时生命",
  "cond <名称> <状态> [on|off] — 状态开关（中英文名均可，缺省=切换）",
  "terrain <wall|difficult|water|chasm|fog|lightFog|heavyFog|dark> <x,y> [on|off] — 地形开关",
  "init                    — 投掷先攻",
  "turn                    — 结束当前回合",
  "save [名称] / load [名称] — 调试快照（本机 localStorage）",
  "help                    — 本清单",
];

/** 解析一行调试指令；无法识别时返回 {kind:"error"}（由调用方在日志提示）。 */
export function parseDebugCommand(line: string): DebugCommand {
  const s = (line ?? "").trim();
  if (!s) return { kind: "error", message: "" };
  const tokens = s.split(/\s+/);
  const cmd = tokens[0].toLowerCase();
  const rest = tokens.slice(1);

  switch (cmd) {
    case "add": {
      if (rest.length === 0) return { kind: "error", message: "用法：add <名称> [数量]" };
      const last = parseInt(rest[rest.length - 1], 10);
      if (rest.length >= 2 && !isNaN(last) && String(last) === rest[rest.length - 1]) {
        return { kind: "add", name: rest.slice(0, -1).join(" "), count: Math.max(1, last) };
      }
      return { kind: "add", name: rest.join(" "), count: 1 };
    }
    case "place": {
      if (rest.length < 3) return { kind: "error", message: "用法：place <名称> <x> <y>" };
      const x = parseInt(rest[rest.length - 2], 10);
      const y = parseInt(rest[rest.length - 1], 10);
      if (isNaN(x) || isNaN(y)) return { kind: "error", message: "坐标必须是整数（从 0 开始）" };
      return { kind: "place", name: rest.slice(0, -2).join(" "), x, y };
    }
    case "hp": {
      if (rest.length < 2) return { kind: "error", message: "用法：hp <名称> <值|+N|-N>" };
      const raw = rest[rest.length - 1];
      const v = parseInt(raw, 10);
      if (isNaN(v)) return { kind: "error", message: "生命值必须是整数" };
      const relative = /^[+-]/.test(raw);
      return { kind: "hp", name: rest.slice(0, -1).join(" "), value: v, relative };
    }
    case "temp": {
      if (rest.length < 2) return { kind: "error", message: "用法：temp <名称> <N>" };
      const v = parseInt(rest[rest.length - 1], 10);
      if (isNaN(v)) return { kind: "error", message: "临时生命必须是整数" };
      return { kind: "temp", name: rest.slice(0, -1).join(" "), value: v };
    }
    case "cond": {
      if (rest.length < 2) return { kind: "error", message: "用法：cond <名称> <状态> [on|off]" };
      const tail = rest[rest.length - 1];
      const hasToggle = boolOf(tail) !== null && rest.length >= 3;
      const condRaw = hasToggle ? rest[rest.length - 2] : tail;
      const cond = conditionOf(condRaw);
      if (!cond) return { kind: "error", message: `未知状态：${condRaw}` };
      const name = (hasToggle ? rest.slice(0, -2) : rest.slice(0, -1)).join(" ");
      return { kind: "cond", name, condition: cond, on: hasToggle ? boolOf(tail) : null };
    }
    case "terrain": {
      if (rest.length < 2) return { kind: "error", message: "用法：terrain <类型> <x,y> [on|off]" };
      const tool = TERRAIN_ALIAS[rest[0].toLowerCase()] ?? TERRAIN_ALIAS[rest[0]];
      if (!tool) return { kind: "error", message: `未知地形类型：${rest[0]}` };
      const cell = cellOf(rest[1]);
      if (!cell) return { kind: "error", message: "格子格式应为 x,y（从 0 开始）" };
      return { kind: "terrain", tool, cell, on: boolOf(rest[2]) };
    }
    case "init":
      return { kind: "init" };
    case "turn":
      return { kind: "turn" };
    case "save":
      return { kind: "save", ...(rest.length > 0 ? { name: rest.join(" ") } : {}) };
    case "load":
      return { kind: "load", ...(rest.length > 0 ? { name: rest.join(" ") } : {}) };
    case "help":
      return { kind: "help" };
    default:
      return { kind: "error", message: `未知指令：${cmd}（输入 help 查看清单）` };
  }
}

/** 调试指令帮助文本（供 UI 展示） */
export function debugHelpText(): string[] {
  return [...HELP];
}
