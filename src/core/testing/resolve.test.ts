import { describe, it, expect } from "vitest";
import { ALL_FIXTURES } from "./fixtures";
import { resolveFixture } from "./resolve";
import { runScenario } from "./runScenario";

const byId = (id: string) => {
  const f = ALL_FIXTURES.find((x) => x.id === id);
  if (!f) throw new Error(`找不到样本 ${id}`);
  return f;
};

// P1 首批接入：damage / heal / effect（临时生命）。这些样本的所有可评估断言都应通过。
const SHOULD_PASS = [
  // 伤害管线（attack-damage 组的伤害样本，动作 kind=damage）
  "ad-09", "ad-10", "ad-11", "ad-12", "ad-13", "ad-14", "ad-15", "ad-16", "ad-17",
  "ad-19", "ad-20", "ad-21", "ad-22", "ad-24",
  // 临时生命取最高（effect）
  "ad-18",
  // 濒死 / 治疗
  "fm-10", "fm-11", "fm-12", "fm-14", "fm-15", "fm-16",
  // 先攻
  "in-01", "in-02",
  // 视线与隐蔽
  "vi-01", "vi-02", "vi-03",
  // 行动经济（P2）
  "ae-01", "ae-02", "ae-03", "ae-04", "ae-05", "ae-06",
  "ae-07", "ae-08", "ae-09", "ae-10", "ae-11",
  // 突袭轮（P2）
  "sr-02", "sr-04", "sr-05", "sr-06", "sr-07",
  // 移动 / 被迫移动 / 借机（P3a）
  "oa-01", "oa-02", "oa-04", "oa-08",
  "fm-01", "fm-02", "fm-03", "fm-04", "fm-05", "fm-06", "fm-07", "fm-09",
  "zn-01",
  // 攻击判定（P3b 先接入命中/失手/重击）
  "ad-01", "ad-02", "ad-03", "ad-04", "ad-05", "ad-06", "ad-07", "ad-08",
  // 突袭者提供战斗优势
  "sr-03",
  // 借机：贴脸射箭
  "oa-03",
  // 状态（P3b）
  "cd-01", "cd-02", "cd-03", "cd-04", "cd-05", "cd-06", "cd-07",
  "cd-08", "cd-09", "cd-10", "cd-11", "cd-12", "cd-13",
  // 持续伤害 / 再生（P3b）
  "od-01", "od-02", "od-03", "od-04", "od-05", "od-06", "od-07", "od-08", "od-09", "od-11",
  // 死亡豁免 / 妨害地形豁免
  "fm-13", "fm-08",
  // 区域（P3c）
  "zn-02", "zn-03", "zn-04", "zn-05", "zn-06", "zn-07",
  // 灵气（P3c）
  "au-02", "au-05", "au-06", "au-08",
];

// 尚未结算的动作类型：不报错、implemented=false。
const NOT_IMPLEMENTED = [
  // 依赖节点顺序 / 面板动作，尚未接入
  "sr-01", "sr-08",
  // 区域/冲击的散文样本仍是 custom，未做自动化
  "zn-08", "zn-09", "od-10",
];

describe("P1 resolveFixture — 已接入动作应通过", () => {
  for (const id of SHOULD_PASS) {
    it(`${id} 解析通过`, () => {
      const r = resolveFixture(byId(id));
      expect(r.implemented, `${id} 应被结算`).toBe(true);
      expect(r.checked, `${id} 应评估了断言`).toBeGreaterThan(0);
      if (r.failures.length) {
        // 让失败信息可读
        expect.fail(`${id} 失败：\n${r.failures.join("\n")}\nlog:\n${r.log.join("\n")}`);
      }
      expect(r.pass, `${id} 应通过`).toBe(true);
    });
  }
});

describe("P1 resolveFixture — 未接入动作不报错", () => {
  for (const id of NOT_IMPLEMENTED) {
    it(`${id} 暂未结算但不抛错`, () => {
      const f = byId(id);
      const r = resolveFixture(f);
      expect(r.implemented).toBe(false);
      // 不抛错即通过；可评估断言若存在也不应产生失败（因为未结算，没有状态变化）
    });
  }
});

describe("runScenario 接线", () => {
  it("已接入样本返回 pass", () => {
    const res = runScenario(byId("ad-24"));
    expect(res.pass).toBe(true);
    expect(res.implemented).toBe(true);
  });
  it("未接入样本 implemented=false", () => {
    const res = runScenario(byId("sr-08"));
    expect(res.implemented).toBe(false);
    expect(res.pass).toBe(false);
  });
});
