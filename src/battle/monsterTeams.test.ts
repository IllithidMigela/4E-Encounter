import { describe, it, expect } from "vitest";
import type { Combatant, CombatantStats } from "../types";
import type { MonsterTeam } from "../uiPrefs";
import {
  monsterKeyOf,
  newTeamId,
  resolveTeamColor,
  statsFromCombatant,
  syncTeamTokenColors,
  unassignedFieldMonsters,
  uniqueTeamName,
} from "./monsterTeams";

function token(over: Partial<Combatant>): Combatant {
  const base: CombatantStats = {
    kind: "monster",
    name: "地精勇士",
    id: "MM:goblin-warrior",
    source: "MM",
    level: 1,
    size: 1,
    maxHp: 30,
    bloodied: 15,
    hp: 30,
    tempHp: 0,
    surgeValue: 7,
    ac: 16,
    fort: 13,
    ref: 14,
    will: 11,
    init: 5,
    speed: 5,
    attacks: [],
  };
  return { ...base, cid: "c1", pos: { x: 1, y: 1 }, conditions: [], initResult: null, ...over };
}

function team(id: string, name: string, over: Partial<MonsterTeam> = {}): MonsterTeam {
  return { id, name, stats: [], ...over };
}

describe("monsterKeyOf", () => {
  it("有 id 用 id，无 id 退回名称", () => {
    expect(monsterKeyOf({ id: "Dra372:lich", name: "Lich" })).toBe("Dra372:lich");
    expect(monsterKeyOf({ name: "地精勇士" })).toBe("地精勇士");
  });
});

describe("unassignedFieldMonsters", () => {
  const teams = [team("t1", "红队")];
  it("只挑已放置、非召唤、且未编入现存编队的怪物", () => {
    const placed = token({ cid: "c-placed" });
    const unplaced = token({ cid: "c-unplaced", pos: null });
    const pc = token({ cid: "c-pc", kind: "pc", name: "战士" });
    const summon = token({ cid: "c-summon", summoned: true });
    const inTeam = token({ cid: "c-in", team: "mt:t1" });
    const staleTeam = token({ cid: "c-stale", team: "mt:missing" });
    const plainMonsterTeam = token({ cid: "c-monster-team", team: "monster" });
    const got = unassignedFieldMonsters(
      [placed, unplaced, pc, summon, inTeam, staleTeam, plainMonsterTeam],
      teams,
    ).map((c) => c.cid);
    expect(got).toEqual(["c-placed", "c-stale", "c-monster-team"]);
  });

  it("空白编队不吞掉任何棋子", () => {
    expect(unassignedFieldMonsters([token({ cid: "a" })], []).map((c) => c.cid)).toEqual(["a"]);
  });
});

describe("resolveTeamColor", () => {
  it("成员色覆盖队伍色，旧存档按名称的键也能命中", () => {
    const t = team("t1", "A", { color: "#111111", memberColors: { "id:1": "#222222", "旧名称": "#333333" } });
    expect(resolveTeamColor(t, "id:1", "新名称")).toBe("#222222");
    expect(resolveTeamColor(t, "id:2", "旧名称")).toBe("#333333");
    expect(resolveTeamColor(t, "id:3", "其他")).toBe("#111111");
    expect(resolveTeamColor(undefined, "id:1")).toBeUndefined();
  });
});

describe("uniqueTeamName / newTeamId", () => {
  it("跳过已占用序号取第一个空位", () => {
    expect(uniqueTeamName("场上编队", [])).toBe("场上编队 1");
    expect(uniqueTeamName("场上编队", [team("t1", "场上编队 2"), team("t2", "场上编队 1")])).toBe("场上编队 3");
  });
  it("id 不重复", () => {
    const ids = new Set(Array.from({ length: 20 }, () => newTeamId()));
    expect(ids.size).toBe(20);
  });
});

describe("statsFromCombatant", () => {
  it("剔除运行时字段并复位 HP/临时 HP", () => {
    const c = token({
      hp: 3,
      tempHp: 7,
      color: "#ff0000",
      team: "mt:t1",
      conditions: ["prone"],
      initResult: 18,
      pos: { x: 2, y: 3 },
      ongoingDamage: [{ type: "fire", value: 5, saveOn: "end" }],
    });
    const s = statsFromCombatant(c) as CombatantStats & Partial<Combatant>;
    expect(s.name).toBe("地精勇士");
    expect(s.maxHp).toBe(30);
    expect(s.hp).toBe(30);
    expect(s.tempHp).toBe(0);
    for (const k of ["cid", "pos", "conditions", "initResult", "color", "team", "ongoingDamage"] as const) {
      expect(s[k]).toBeUndefined();
    }
  });
});

describe("syncTeamTokenColors", () => {
  it("编队成员按 成员色 > 队伍色 着色；取消颜色后清除棋子颜色", () => {
    const t = team("t1", "A", { color: "#e5484d", memberColors: { "MM:goblin-warrior": "#168fd4" } });
    const tokens = [
      token({ cid: "g", team: "mt:t1" }),
      token({ cid: "o", id: "MM:orc", name: "兽人", team: "mt:t1" }),
    ];
    const out = syncTeamTokenColors(tokens, [t]);
    expect(out[0].color).toBe("#168fd4");
    expect(out[1].color).toBe("#e5484d");

    const cleared = syncTeamTokenColors(out, [{ ...t, color: undefined, memberColors: {} }]);
    expect(cleared[0].color).toBeUndefined();
    expect("color" in cleared[0]).toBe(false);
    expect(cleared[1].color).toBeUndefined();
  });

  it("不动未编队、已删除编队与角色队伍棋子；无变化返回原数组", () => {
    const tokens = [
      token({ cid: "free" }),
      token({ cid: "gone", team: "mt:deleted" }),
      token({ cid: "pt", kind: "pc", name: "战士", team: "pt:p1", color: "#abc" }),
    ];
    expect(syncTeamTokenColors(tokens, [])).toBe(tokens);
    const out = syncTeamTokenColors(tokens, [team("t1", "A", { color: "#fff" })]);
    expect(out).toBe(tokens);
    expect(out[0].color).toBeUndefined();
    expect(out[1].color).toBeUndefined();
    expect(out[2].color).toBe("#abc");
  });

  it("同一队伍配色两次同步：第二次引用不变（避免重复渲染）", () => {
    const t = team("t1", "A", { color: "#e5484d" });
    const once = syncTeamTokenColors([token({ cid: "g", team: "mt:t1" })], [t]);
    expect(once[0].color).toBe("#e5484d");
    expect(syncTeamTokenColors(once, [t])).toBe(once);
  });
});
