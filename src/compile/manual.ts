/**
 * 人工修正（P6）：在自动编译结果上改某一步，或插入新步骤。
 * 修正后的工作流用于战斗；原始编译结果作为 original 保留，随时可追溯。
 */
import type { CoreOp } from "../core/ops/types";
import type { CompiledStep, CompiledWorkflow } from "./compiler";

export interface ManualOverride {
  /** 被替换的步骤下标。 */
  index: number;
  op: CoreOp;
  note?: string;
}

export interface ManualResult {
  workflow: CompiledWorkflow;
  /** 修正前的原始编译结果，保持原样。 */
  original: CompiledWorkflow;
}

function withSteps(workflow: CompiledWorkflow, steps: CompiledStep[]): CompiledWorkflow {
  return {
    ...workflow,
    steps,
    coverage: !steps.length ? "manual" :
      workflow.unparsed.length || steps.some((s) => s.source === "manual" || s.op.op === "manual") ? "partial" : "fully",
  };
}

/** 替换指定步骤；来源标记改为“人工修正”。 */
export function applyOverrides(workflow: CompiledWorkflow, overrides: readonly ManualOverride[]): ManualResult {
  const steps = workflow.steps.map((s) => ({ ...s }));
  for (const override of overrides) {
    if (override.index < 0 || override.index >= steps.length) continue;
    steps[override.index] = {
      op: override.op,
      source: "manual",
      text: override.note ?? steps[override.index].text,
    };
  }
  return { workflow: withSteps(workflow, steps), original: workflow };
}

/** 在指定位置插入一条人工步骤。 */
export function insertManualStep(
  workflow: CompiledWorkflow,
  index: number,
  op: CoreOp,
  note?: string,
): ManualResult {
  const steps = workflow.steps.map((s) => ({ ...s }));
  const at = Math.max(0, Math.min(index, steps.length));
  steps.splice(at, 0, { op, source: "manual", text: note });
  return { workflow: withSteps(workflow, steps), original: workflow };
}

/** 删除某一步（用于丢掉误映射）。 */
export function removeStep(workflow: CompiledWorkflow, index: number): ManualResult {
  const steps = workflow.steps.map((s) => ({ ...s }));
  if (index >= 0 && index < steps.length) steps.splice(index, 1);
  return { workflow: withSteps(workflow, steps), original: workflow };
}
