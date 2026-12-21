import { basicSituationalBonus } from "./battle/conditionRules";
// D-058 回归：buildCharacterCombatant 的防御计算必须与速览页同口径，
// 即计入装备自动加值（护甲/盾牌）、重甲判定、AC 属性替换等——不再只读 defenseMods 缓存。
import { describe, it, expect } from "vitest";
import { refreshBasicAttacks, buildCharacterCombatant, parseD4eJson, type BuildCharContext, type RawD4e } from "./characterParse";
import { defaultCharacter, emptyCombatMods, resolveClassStats } from "./4ebuild/sheet/character";
import { baseItemId } from "./4ebuild/lib/baseitems";
import type { Entry } from "./4ebuild/data/types";

const emptyCtx: BuildCharContext = {
  classes: [],
  classMap: new Map(),
  raceMap: new Map(),
  featMap: new Map(),
  itemMap: new Map(),
};

function mkChar(overrides: Partial<RawD4e> = {}): RawD4e {
  return { ...(defaultCharacter() as unknown as RawD4e), combatMods: emptyCombatMods("str"), ...overrides };
}

// 10 级角色：½等级 = 5；敏捷 22 → 调整值 +6
const DEX_6 = { str: 10, con: 10, dex: 22, int: 10, wis: 10, cha: 10 };

describe("parseD4eJson 新旧角色卡迁移", () => {
  it.each(["dnd4e-kcc", "4enext"])("%s 最小旧卡也能补齐字段并完成战斗推导", (app) => {
    const parsed = parseD4eJson(JSON.stringify({
      app,
      pages: { character: { name: "旧卡", level: 1, abilities: CON_14 } },
    }));
    expect(parsed.ok).toBe(true);
    expect(parsed.char?.combatMods).toBeDefined();
    const stats = buildCharacterCombatant(parsed.char!, emptyCtx);
    expect(stats.name).toBe("旧卡");
    expect(stats.maxHp).toBe(14);
    expect(stats.hp).toBe(14);
  });
});

describe("buildCharacterCombatant 防御口径（D-058 回归）", () => {
  it("无护甲基线：AC = 10 + 5½等级 + 6敏捷 = 21", () => {
    const stats = buildCharacterCombatant(mkChar({ level: 10, abilities: DEX_6 }), emptyCtx);
    expect(stats.ac).toBe(21);
  });

  it("计入护甲自动加值：穿皮甲（AC+2）→ 23", () => {
    const stats = buildCharacterCombatant(
      mkChar({ level: 10, abilities: DEX_6, baseItems: { 5: baseItemId("armor", "皮甲 Leather") } }),
      emptyCtx,
    );
    expect(stats.ac).toBe(23);
  });

  it("重甲判定：穿板甲（AC+8）时 AC 不加敏捷调整值 → 10+5+0+8 = 23", () => {
    const stats = buildCharacterCombatant(
      mkChar({ level: 10, abilities: DEX_6, baseItems: { 5: baseItemId("armor", "板甲 Plate") } }),
      emptyCtx,
    );
    // 若错误地把敏捷 +6 加进去会得到 29
    expect(stats.ac).toBe(23);
  });
});

// 10 级：½等级 = 5；敏捷 22 → +6；体质 14 → +2
const CON_14 = { str: 10, con: 14, dex: 22, int: 10, wis: 10, cha: 10 };

function testRace(size: string, speed: string): Entry {
  return { id: "race:test", name: "测试种族", category: "race", tags: [], sourceText: "", fields: {}, wiki: {}, size, speed } as unknown as Entry;
}

function ctxWithRace(race: Entry): BuildCharContext {
  return { ...emptyCtx, raceMap: new Map([[race.id, race]]) };
}

describe("buildCharacterCombatant 生命/回复/先攻/速度/体型映射", () => {
  it("生命上限 = 职业起始HP + 体质值 + 每级HP×(等级-1) + hpBonus（无职业时 HP = 体质值）", () => {
    // 无职业：0 + 14 + 0×9 = 14；再加 hpBonus 6 → 20
    const stats = buildCharacterCombatant(mkChar({ level: 10, abilities: CON_14, hpBonus: 6 }), emptyCtx);
    expect(stats.maxHp).toBe(20);
    expect(stats.hp).toBe(20);
  });

  it("重伤 = ⌊生命上限/2⌋；回复值 = ⌊生命上限/4⌋ + surgeValueBonus", () => {
    const stats = buildCharacterCombatant(
      mkChar({ level: 10, abilities: CON_14, hpBonus: 6, surgeValueBonus: 1 }),
      emptyCtx,
    );
    expect(stats.bloodied).toBe(10); // ⌊20/2⌋
    expect(stats.surgeValue).toBe(6); // ⌊20/4⌋ + 1
  });

  it("回复力总次数 = 职业回复力 + 体质调整值 + surgeBonus", () => {
    // 无职业回复力 0；体质 14 → +2；额外 +1 → 3
    const stats = buildCharacterCombatant(mkChar({ level: 10, abilities: CON_14, surgeBonus: 1 }), emptyCtx);
    expect(stats.surges).toBe(3);
    expect(stats.surgesLeft).toBe(3);
  });

  it("hpNow 的当前生命/剩余回复力不会改写对应上限", () => {
    const stats = buildCharacterCombatant(
      mkChar({
        level: 10,
        abilities: CON_14,
        hpBonus: 6,
        surgeBonus: 1,
        hpNow: { max: 7, bloodied: 15, surgeValue: 7, surges: 1 },
      }),
      emptyCtx,
    );
    expect(stats.maxHp).toBe(20);
    expect(stats.hp).toBe(7);
    expect(stats.bloodied).toBe(10);
    expect(stats.surgeValue).toBe(7);
    expect(stats.surges).toBe(3);
    expect(stats.surgesLeft).toBe(1);
  });

  it("当前生命允许为 0，且入战时不超过自动上限", () => {
    expect(buildCharacterCombatant(mkChar({ abilities: CON_14, hpNow: { max: 0 } }), emptyCtx).hp).toBe(0);
    expect(buildCharacterCombatant(mkChar({ abilities: CON_14, hpNow: { max: 99 } }), emptyCtx).hp).toBe(14);
  });

  it("先攻 = 敏捷调整值 + ½等级 + customBonuses.init", () => {
    const stats = buildCharacterCombatant(
      mkChar({ level: 10, abilities: DEX_6, customBonuses: { ...defaultCharacter().customBonuses, init: [{ label: "专长", value: 2 }] } }),
      emptyCtx,
    );
    expect(stats.init).toBe(13); // 6 + 5 + 2
  });

  it("速度取种族速度；无种族词条时兜底为 1", () => {
    const race = testRace("中型", "6");
    expect(buildCharacterCombatant(mkChar({ level: 10, abilities: DEX_6, raceId: race.id }), ctxWithRace(race)).speed).toBe(6);
    expect(buildCharacterCombatant(mkChar({ level: 10, abilities: DEX_6 }), emptyCtx).speed).toBe(1);
  });

  it("体型按种族 size 折算边长：大型 2、巨型 3、超巨型 4", () => {
    const large = testRace("大型", "6");
    const huge = testRace("巨型", "6");
    const gargantuan = testRace("超巨型", "6");
    expect(buildCharacterCombatant(mkChar({ raceId: large.id }), ctxWithRace(large)).size).toBe(2);
    expect(buildCharacterCombatant(mkChar({ raceId: huge.id }), ctxWithRace(huge)).size).toBe(3);
    expect(buildCharacterCombatant(mkChar({ raceId: gargantuan.id }), ctxWithRace(gargantuan)).size).toBe(4);
  });

  it("没有识别到武器时不凭空添加 +2 擅长加值", () => {
    const stats = buildCharacterCombatant(mkChar({ level: 10, abilities: CON_14 }), emptyCtx);
    expect(stats.attacks).toHaveLength(1);
    expect(stats.attacks[0].attack).toBe(5);  // 5 + 0(力量)
    expect(stats.attacks[0].damageExpr).toBe("1d8+0");
  });

  it("从 baseItems 读取新版武器，并应用实际擅长与伤害骰", () => {
    const fighter = {
      id: "class:fighter",
      name: "测试战士",
      category: "class",
      sourceText: "''武器擅长：''军用近战",
    } as unknown as Entry;
    const ctx: BuildCharContext = { ...emptyCtx, classes: [fighter], classMap: new Map([[fighter.id, fighter]]) };
    const stats = buildCharacterCombatant(mkChar({
      level: 10,
      classId: fighter.id,
      abilities: { ...CON_14, str: 18 },
      baseItems: { 0: baseItemId("weapon", "长剑 Longsword") },
      weaponDieSteps: { 0: 1 },
    }), ctx);
    expect(stats.attacks[0]).toMatchObject({ attack: 12, range: "近战1", damageExpr: "1d10+4" }); // 5+4力量+3长剑擅长
  });

  it("按武器槽位和基本攻击标签选择非力量行，清除旧远程占位",()=>{
    const stats=buildCharacterCombatant(mkChar({
      level:10,abilities:CON_14,baseItems:{0:baseItemId("weapon","长剑 Longsword")},
      combatMods:{attacks:[{ability:"str",profSlot:0},{ability:"dex",profSlot:0,profOverride:true,label:"基本攻击"}],
        damages:[{ability:"str"},{ability:"dex",feat:1}]},
    }),emptyCtx);
    expect(stats.attacks).toHaveLength(1);
    const main=stats.attacks[0];
    expect(main).toMatchObject({attack:14,damageExpr:"1d8+7"});
    const custom={...main,key:"user-1"};
    expect(refreshBasicAttacks([{...main,attack:5},{...main,key:"basic-ranged"},custom],stats.attacks)).toEqual([main,custom]);
  });

  it("重投武器同时提供近战和远程基本攻击，远程攻击仍用力量", () => {
    const stats = buildCharacterCombatant(mkChar({
      level: 10,
      abilities: { ...CON_14, str: 18 },
      baseItems: { 0: baseItemId("weapon", "标枪 Javelin") },
    }), emptyCtx);
    expect(stats.attacks[0]).toMatchObject({ attack: 9, damageExpr: "1d6+4" });
    expect(stats.attacks[1]).toMatchObject({ attack: 9, range: "远程10", damageExpr: "1d6+4" });
  });
});

describe("buildCharacterCombatant 混职职业口径", () => {
  it("保留固定回复力与玩家选择的防御加值", () => {
    const leader = {
      id: "class:leader",
      name: "测试主职",
      category: "class",
      sourceText: "起始HP：12\n每级增加HP：5\n每日回复力：''6 + 体质调整值\n防御加值：''+1强韧",
    } as unknown as Entry;
    const vampire = {
      id: "class:vampire-hybrid",
      name: "混职吸血鬼",
      category: "class",
      hybrid: "是",
      sourceText: "每日回复力：''你都只有2次恢复力\n防御加值：''+1强韧或意志",
    } as unknown as Entry;
    const ctx: BuildCharContext = {
      ...emptyCtx,
      classes: [leader, vampire],
      classMap: new Map([[leader.id, leader], [vampire.id, vampire]]),
    };
    const char = mkChar({
      classId: leader.id,
      classId2: vampire.id,
      hybrid: true,
      hybridDefenseChoices: { [vampire.id]: "will" },
      abilities: CON_14,
    });
    expect(resolveClassStats(char as never, leader, vampire)).toMatchObject({ fort: 1, will: 1, surges: 2 });
    const stats = buildCharacterCombatant(char, ctx);

    expect(stats.maxHp).toBe(26);
    expect(stats.surges).toBe(2);
    expect(stats.surgesLeft).toBe(2);
    expect(stats.fort).toBe(13); // 10 + 体质调整值2 + 主职1
    expect(stats.will).toBe(11); // 玩家选择加到意志，而非默认强韧
  });
});

describe("替换当前角色卡", () => {
  it.each(["4enext", "dnd4e-kcc"])("识别 %s 导出卡，忽略其他存档的立绘键", app => {
    const character = { ...defaultCharacter(), name: "新角色", level: 10, portraitOriginalKey: "旧引用" };
    const result = parseD4eJson(JSON.stringify({ app, pages: { character } }), true);
    expect(result.char).toMatchObject({ name: "新角色", level: 10 });
    expect(result.char).not.toHaveProperty("portraitOriginalKey");
  });

  it("拒绝空卡、无效等级和非角色存档", () => {
    for (const character of [{}, {name:" ",level:5}, {name:"角色",level:0}, {name:"角色",level:31}]) {
      expect(parseD4eJson(JSON.stringify({app:"4enext",pages:{character}}), true).ok).toBe(false);
    }
    expect(parseD4eJson("{}", true).ok).toBe(false);
  });
});

it("刺链主手按目标分别处理战斗优势和重伤",()=>{
  const extra={advAttack:1,advDamage:1,bloodiedDamage:2};
  const target={hp:51,maxHp:100,bloodied:50};
  expect(basicSituationalBonus(extra,false,target)).toEqual({attack:0,damage:0});
  expect(basicSituationalBonus(extra,true,target)).toEqual({attack:1,damage:1});
  expect(basicSituationalBonus(extra,false,{...target,hp:50})).toEqual({attack:0,damage:2});
  expect(basicSituationalBonus(extra,true,{...target,hp:50})).toEqual({attack:1,damage:3});
});
