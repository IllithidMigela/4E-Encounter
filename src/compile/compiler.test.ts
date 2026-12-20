import { describe, expect, it } from "vitest";
import type { AttackOption, EffectSpec } from "../types";
import { compileAttack, compileEffectSpec, type CompiledWorkflow } from "./compiler";
import { applyOverrides, insertManualStep, removeStep } from "./manual";

function attack(overrides: Partial<AttackOption> = {}): AttackOption {
  return {
    key: "frost-claw",
    name: "冰霜之爪",
    kind: "standard",
    range: "近战 1",
    target: "一个生物",
    attack: 7,
    defense: "ac",
    damageExpr: "1d8+4",
    effectText: "命中：1d8+4 寒冷伤害，目标迟缓（豁免终止）。",
    damageType: "cold",
    ...overrides,
  };
}

const spec = (s: Partial<EffectSpec> & { kind: EffectSpec["kind"]; raw: string }): EffectSpec => s as EffectSpec;
it("已有伤害不能掩盖未识别的附加效果", () => {
  const wf = compileAttack(attack({effectText:"命中后交换位置"}));
  expect(wf.coverage).toBe("partial");
  expect(wf.steps.map(s => s.op.op)).toEqual(["dealDamage","manual"]);
});

describe("compileEffectSpec", () => {
  it("状态 → applyCondition，豁免终止标记为 save", () => {
    const step = compileEffectSpec(spec({ kind: "condition", raw: "迟缓", condition: "slowed", saveOn: "end" }));
    expect(step.source).toBe("auto");
    expect(step.op).toMatchObject({ op: "applyCondition", target: "$target", condition: "slowed", expires: "save" });
  });

  it("持续伤害 / 临时生命 / 治疗映射成对应指令", () => {
    expect(
      compileEffectSpec(spec({ kind: "ongoing", raw: "持续 5 火焰", value: 5, type: "fire", saveOn: "end" })).op,
    ).toMatchObject({ op: "addOngoing", amount: 5, type: ["fire"], expires: "save" });
    expect(compileEffectSpec(spec({ kind: "tempHp", raw: "临时生命 5", value: 5 })).op).toMatchObject({
      op: "setTempHp",
      amount: 5,
    });
    expect(compileEffectSpec(spec({ kind: "heal", raw: "回复 5", value: 5 })).op).toMatchObject({
      op: "heal",
      amount: 5,
    });
  });

  it("近战自增益走 $source", () => {
    const step = compileEffectSpec(spec({ kind: "buff", raw: "AC +2", defMods: { ac: 2 }, duration: "到回合结束" }));
    expect(step.op).toMatchObject({ op: "adjustDefense", target: "$target", defense: "ac", value: 2 });
    const self = compileEffectSpec(spec({ kind: "tempHp", raw: "自身临时生命", value: 3, beneficiary: "self" }));
    expect(self.op).toMatchObject({ op: "setTempHp", target: "$source" });
  });

  it("表达不了的效果保留原文为 manual", () => {
    const step = compileEffectSpec(spec({ kind: "push", raw: "推开 2 格", value: 2 }));
    expect(step.source).toBe("manual");
    expect(step.op).toEqual({ op: "manual", raw: "推开 2 格" });
  });
});

describe("compileAttack", () => {
  it("伤害 + 效果编译成工作流，每步都有来源标记", () => {
    const wf = compileAttack(
      attack({
        effectSpecs: [
          spec({ kind: "condition", raw: "迟缓", condition: "slowed", saveOn: "end" }),
          spec({ kind: "ongoing", raw: "持续 5 寒冷", value: 5, type: "cold", saveOn: "end" }),
        ],
      }),
    );
    expect(wf.trigger).toBe("onHit");
    expect(wf.steps.map((s) => s.op.op)).toEqual(["dealDamage", "applyCondition", "addOngoing"]);
    expect(wf.steps.every((s) => ["core", "auto", "ai", "manual"].includes(s.source))).toBe(true);
    expect(wf.coverage).toBe("fully");
    expect(wf.unparsed).toEqual([]);
    expect(wf.steps[0].op).toMatchObject({ op: "dealDamage", expr: "1d8+4", type: ["cold"] });
  });

  it("未解析短语保留为 manual 步骤，覆盖率降为 partial", () => {
    const wf = compileAttack(
      attack({ effectSpecs: [spec({ kind: "push", raw: "推开 2 格", value: 2 })], unparsed: ["并使其不能传送"] }),
    );
    expect(wf.coverage).toBe("partial");
    expect(wf.unparsed).toEqual(["并使其不能传送"]);
    expect(wf.steps.filter((s) => s.source === "manual")).toHaveLength(2);
  });

  it("无攻击加值的特性走 effect 触发", () => {
    const wf = compileAttack(attack({ attack: null, damageExpr: "", effectText: "光环：邻近敌人 -2 攻击。" }));
    expect(wf.trigger).toBe("effect");
    expect(wf.steps[0].source).toBe("manual");
    expect(wf.coverage).toBe("manual");
  });
});

describe("人工修正", () => {
  const base = (): CompiledWorkflow =>
    compileAttack(attack({ effectSpecs: [spec({ kind: "tempHp", raw: "临时生命 5", value: 5 })] }));

  it("替换某一步后来源变人工，原始结果不变", () => {
    const original = base();
    const { workflow, original: kept } = applyOverrides(original, [
      { index: 1, op: { op: "setTempHp", target: "$target", amount: 8 }, note: "DM 改成 8" },
    ]);
    expect(workflow.steps[1]).toMatchObject({ source: "manual", text: "DM 改成 8" });
    expect(workflow.steps[1].op).toMatchObject({ amount: 8 });
    expect(original.steps[1].op).toMatchObject({ amount: 5 });
    expect(kept).toBe(original);
  });

  it("插入与删除步骤", () => {
    const inserted = insertManualStep(base(), 0, { op: "manual", raw: "先做一次豁免" }, "补一步");
    expect(inserted.workflow.steps.map((s) => s.op.op)).toEqual(["manual", "dealDamage", "setTempHp"]);
    const removed = removeStep(base(), 0);
    expect(removed.workflow.steps.map((s) => s.op.op)).toEqual(["setTempHp"]);
    expect(removed.original.steps).toHaveLength(2);
  });
});
