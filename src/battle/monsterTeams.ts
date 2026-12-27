// 怪物编队（布置桌面·怪物·怪物编队）：身份键、场上识别、颜色解析与棋子着色同步。
// 纯函数，供 MonsterPanel 与 App 共用；不触碰界面与存储。
import type { Combatant, CombatantStats } from "../types";
import { cardRegeneration } from "../monsterParse";
import type { MonsterTeam } from "../uiPrefs";

/** 编队内身份键：优先条目 id（同名不同书是不同单位），无 id 时退回名称。 */
export function monsterKeyOf(m: { id?: string; name: string }): string {
  return m.id ?? m.name;
}

/** 地图上已放置、且尚未编入任何现存怪物编队的怪物棋子（排除召唤兽）。 */
export function unassignedFieldMonsters(combatants: Combatant[], teams: MonsterTeam[]): Combatant[] {
  const teamIds = new Set(teams.map((t) => t.id));
  return combatants.filter((c) => {
    if (!c.pos || c.kind !== "monster" || c.summoned) return false;
    if (c.team && c.team.startsWith("mt:") && teamIds.has(c.team.slice(3))) return false;
    return true;
  });
}

/**
 * 编队给某怪物的颜色：成员级覆盖 > 队伍级颜色。
 * memberColors 新键为身份键（id ?? 名称），同时兼容旧存档按名称存的键。
 */
export function resolveTeamColor(team: MonsterTeam | undefined, key: string, name?: string): string | undefined {
  if (!team) return undefined;
  const mc = team.memberColors;
  const member = mc?.[key] ?? (name ? mc?.[name] : undefined);
  return member ?? team.color;
}

/** 生成不与现有编队重名的新编队名：`前缀 N`（N 从 1 起，取第一个未占用序号）。 */
export function uniqueTeamName(prefix: string, teams: MonsterTeam[]): string {
  const names = new Set(teams.map((t) => t.name));
  for (let i = 1; ; i++) {
    const name = `${prefix} ${i}`;
    if (!names.has(name)) return name;
  }
}

/** 生成编队 id（时间戳 + 随机后缀，避免连续创建撞号）。 */
export function newTeamId(): string {
  return "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/** 棋子对象上的运行时字段：提取编队成员基础属性时剔除。 */
const RUNTIME_KEYS = [
  "cid",
  "pos",
  "conditions",
  "initResult",
  "color",
  "regeneration",
  "ongoingDamage",
  "actionPoints",
  "actionBudget",
  "secondWindUsed",
  "deathSaveFails",
  "powerUses",
  "manualTurn",
  "apUsedThisRound",
  "effects",
  "condUntil",
  "summonerCid",
  "masterCid",
  "team",
  "rosterHidden",
  "tempHp",
] as const;

/** 从场上棋子提取编队成员用的基础属性：去掉运行时字段，HP 复位为满血、临时 HP 归零。 */
export function statsFromCombatant(c: Combatant): CombatantStats {
  const out: Record<string, unknown> = { ...c };
  for (const k of RUNTIME_KEYS) delete out[k];
  const regen = cardRegeneration(c.attacks);
  if (regen) out.regeneration = regen;
  out.hp = c.maxHp;
  out.tempHp = 0;
  return out as unknown as CombatantStats;
}

/**
 * 把地图上棋子的颜色同步为所属怪物编队的最新配色：
 * 带 `mt:${teamId}` 标记的棋子按「成员色 > 队伍色」着色；队伍没设色则清除棋子颜色。
 * 编队已删除、或未编队的棋子保持原样。无变化时返回原数组（便于 setState 直接跳过）。
 */
export function syncTeamTokenColors(combatants: Combatant[], teams: MonsterTeam[]): Combatant[] {
  const byId = new Map(teams.map((t) => [t.id, t]));
  let changed = false;
  const next = combatants.map((c) => {
    if (!c.team || !c.team.startsWith("mt:")) return c;
    const team = byId.get(c.team.slice(3));
    if (!team) return c;
    const desired = resolveTeamColor(team, monsterKeyOf(c), c.name);
    if (c.color === desired) return c;
    changed = true;
    const copy: Combatant = { ...c };
    if (desired === undefined) delete copy.color;
    else copy.color = desired;
    return copy;
  });
  return changed ? next : combatants;
}
