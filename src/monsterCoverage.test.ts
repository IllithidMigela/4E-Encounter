import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseCreature, type Entry } from "./monsterParse";
import { reviewMonsterCoverage } from "./monsterCoverage";
import type { AttackOption } from "./types";
import { planAttack } from "./attackPlan";

const library: Entry[] = JSON.parse(readFileSync("public/data/creature.json", "utf8"));
function original(book: string, card: string, power: string) {
  expect(["MM", "MM2", "MM3"]).toContain(book);
  const entries = library.filter(e => e.source === book && e.name === card && !e.ddiId);
  expect(entries).toHaveLength(1);
  const result = parseCreature(entries[0])!.attacks.find(p => p.name === power);
  expect(result).toBeDefined();
  return result!;
}

it.each([
  ["MM", "蛛化精灵织影者", "暗炎", "【否定与反向语义】不能从隐形或隐蔽获得增益直到该蛛化精灵下回合结束"],
  ["MM3", "亚巨人粗暴者", "跳跃机动", "【否定与反向语义】不再被标记"],
  ["MM3", "高等地元素", "击打", "【否定与反向语义】不能快步直到该高等地元素下回合结束"],
  ["MM2", "镰爪龙兽", "镰爪", "【条件替换伤害】若该镰爪龙兽命中一个倒地的目标，则它改为受到 2d8 + 5 伤害，以及 5 点持续伤害（豁免终止）"],
  ["MM", "巴洛炎魔", "闪电剑（闪电，武器）", "【重击替换表达式】若该巴洛炎魔造成重击则为 3d10 + 71闪电伤害"],
  ["MM", "罗刹妖弓箭手", "基本远程：长弓（武器）", "【双骰择一】进行两次攻击骰并使用任一结果"],
  ["MM", "位移兽首领", "狡猾突袭", "【复合引用】使用一次触手，或使用两次， 分别对不同的生物使用"],
  ["MM3", "恐怖掠夺者", "近战/远程：游击", "【复合引用】进行一次短剑攻击或长弓攻击"],
])("%s %s 的 %s 保留缺失分支原文", (book, card, power, gap) => {
  expect(original(book, card, power)).toMatchObject({ coverage: "partial", unparsed: [gap] });
});

// 以下复核结构证据，不以手写字段代替怪物卡导入或战斗验收。
function review(effectText: string, fields: Partial<AttackOption> = {}, roll?: Parameters<typeof reviewMonsterCoverage>[1]) {
  const p: AttackOption = { key: "test", name: "测试", kind: "standard", range: "近战1", target: "一个生物",
    defense: "ac", attack: 10, damageExpr: "1d8+4", effectText, coverage: "fully", ...fields };
  reviewMonsterCoverage(p, roll);
  return p;
}

it("解除对应的标记和既有恢复禁令不降级，解除别的状态不能代替", () => {
  const raw = "目标不再被标记";
  expect(review(raw, { effectSpecs: [{ kind: "removeCondition", condition: "marked", raw }] }).coverage).toBe("fully");
  expect(review(raw, { effectSpecs: [{ kind: "removeCondition", condition: "prone", raw }] }).coverage).toBe("partial");
  expect(original("MM2", "黏土魔像", "击打")).toMatchObject({ coverage: "fully", effectSpecs: [{ label: "恢复/抗力禁令" }] });
});

it("重伤目标的固定差额已经表达，持有者重伤、换骰和不同差额不能共用", () => {
  const fields = { conditionalBasic: { advAttack: 0, advDamage: 0, bloodiedDamage: 3 } };
  const raw = "命中：1d8+4伤害，对重伤的目标则为 1d8 + 7伤害。";
  expect(review(raw, fields).coverage).toBe("fully");
  for (const other of ["在自身重伤期间则为1d8+7", "对重伤目标则为2d8+7", "对重伤目标则为1d8+8"])
    expect(review("1d8+4伤害，" + other + "伤害。", fields).coverage).toBe("partial");
});

it("重击骰式已完整读取不降级，错误值和不可读取的值不作证据", () => {
  expect(original("MM", "侏儒熵法师", "熵弧")).toMatchObject({ coverage: "fully", critExpr: "2d8+20" });
  const raw = "命中：1d8+4伤害，若重击则为2d8+12伤害。";
  expect(review(raw, { critExpr: "2d8 + 12" }).coverage).toBe("fully");
  for (const critExpr of ["为2d8+12", "2d8+11"])
    expect(review(raw, { critExpr }).coverage).toBe("partial");
});

it("同次检定有两骰任选的证据才放行，取高和两段攻击不等同于任选", () => {
  const raw = "进行两次攻击骰并使用任一结果";
  expect(review(raw, {}, { count: 2, keep: "either" }).coverage).toBe("fully");
  expect(review(raw, {}, { count: 2, keep: "higher" }).coverage).toBe("partial");
  expect(review(raw, { multiHits: 2 }).coverage).toBe("partial");
  expect(review("对同一个目标进行两次攻击", { multiHits: 2 }).coverage).toBe("fully");
});

it("编号候选有各自的检定且能逐段选招时不降级，单支引用和缺项仍须裁决", () => {
  const segmentOptions = ["短剑", "长弓", "爪击"].map(label => ({
    label, raw: label, stats: { label, attackBonus: 7, defense: "ac" as const, damageExpr: "1d6" },
  }));
  const fields = { segmentOptions, multiSplit: true, multiHits: 2, segmentCoverage: "fully" as const, attack: null };
  const text = "进行两段不同攻击，每段使用短剑攻击或长弓攻击或爪击攻击。";
  const p = review(text, fields);
  expect(p.coverage).toBe("fully");
  expect(planAttack(p, [p], 2, [0, 1])).toMatchObject({ segRefs: [{ label: "短剑" }, { label: "长弓" }] });
  expect(review(text, { ...fields, segmentOptions: segmentOptions.slice(1) }).coverage).toBe("partial");
  expect(review(text, { multiRefs: [{ name: "短剑", count: 1 }] }).coverage).toBe("partial");
});

it("同项不同缺口分别保留，复核幂等，原人工和部分档不改写", () => {
  const text = "1d8+4伤害，重击时为2d8+12伤害，且目标不能快步。";
  const p = review(text, { unparsed: ["原记录"] });
  reviewMonsterCoverage(p);
  expect(p.unparsed).toEqual(["原记录", "【否定与反向语义】不能快步", "【重击替换表达式】重击时为2d8+12伤害"]);
  for (const coverage of ["manual", "partial"] as const)
    expect(review(text, { coverage, unparsed: ["原记录"] })).toMatchObject({ coverage, unparsed: ["原记录"] });
});
