/**
 * 规则编译（P6，不接 AI）。
 *
 * 输入是资料库里已经解析好的 AttackOption / EffectSpec，输出是可执行的工作流草稿。
 * 每一步都带来源标记：核心规则 / 自动映射 / AI 补漏 / 人工修正。
 * 自动映射表达不了的句子一律保留原文为 manual，不静默丢弃。
 */
import type { AttackOption, EffectSpec } from "../types";
import type { CoreOp } from "../core/ops/types";
import type { DamageType } from "../core/rules/damage";

/** 来源标记（核心需求：每步带来源）。 */
export type SourceTag = "core" | "auto" | "ai" | "manual";

export const SOURCE_LABEL: Record<SourceTag, string> = {
  core: "核心规则",
  auto: "自动映射",
  ai: "AI 补漏",
  manual: "人工修正",
};

export interface CompiledStep {
  op: CoreOp;
  source: SourceTag;
  /** 原始短语，便于人工核对。 */
  text?: string;
}

export type CompiledTrigger = "onHit" | "onMiss" | "effect" | "manual";

export interface CompiledWorkflow {
  id: string;
  name: string;
  trigger: CompiledTrigger;
  steps: CompiledStep[];
  sourceText?: string;
  coverage: "fully" | "partial" | "manual";
  /** 自动映射无法表达的原文（必须保留）。 */
  unparsed: string[];
}

const DAMAGE_TYPES = new Set<DamageType>([
  "untyped",
  "acid",
  "cold",
  "fire",
  "force",
  "lightning",
  "thunder",
  "radiant",
  "necrotic",
  "poison",
  "psychic",
]);

/** 资料层的 physical 在内核里按无类型处理（4E 物理伤害不吃能量抗力）。 */
function damageTypeOf(type: string | undefined): DamageType | undefined {
  if (type === "physical") return "untyped";
  return type && DAMAGE_TYPES.has(type as DamageType) ? (type as DamageType) : undefined;
}

function damageTypesOf(type: string | undefined): DamageType[] | undefined {
  const t = damageTypeOf(type);
  return t ? [t] : undefined;
}

function targetOf(spec: EffectSpec): string {
  return spec.beneficiary === "self" ? "$source" : "$target";
}

function expiryOf(spec: EffectSpec): string | undefined {
  if (spec.saveOn) return "save";
  if (spec.duration) return "turn-end";
  return undefined;
}

function manualStep(raw: string, text?: string): CompiledStep {
  return { op: { op: "manual", raw }, source: "manual", text: text ?? raw };
}

/**
 * 单个效果规格 → 一条指令。
 * 表达不了的（推/拉/滑方向不明、区域/灵气、隐形、变形等）保留原文为 manual。
 */
export function compileEffectSpec(spec: EffectSpec): CompiledStep {
  const target = targetOf(spec);
  const expires = expiryOf(spec);
  const text = spec.raw;

  switch (spec.kind) {
    case "condition":
      return {
        op: {
          op: "applyCondition",
          target,
          condition: spec.condition ?? "special",
          expires,
          source: "$source",
        },
        source: "auto",
        text,
      };
    case "ongoing":
      return {
        op: {
          op: "addOngoing",
          target,
          amount: spec.value ?? 0,
          type: damageTypesOf(spec.type),
          expires,
        },
        source: "auto",
        text,
      };
    case "tempHp":
      return { op: { op: "setTempHp", target, amount: spec.value ?? 0 }, source: "auto", text };
    case "heal":
      return { op: { op: "heal", target, amount: spec.value ?? 0 }, source: "auto", text };
    case "prone":
      return {
        op: { op: "applyCondition", target, condition: "prone", expires, source: "$source" },
        source: "auto",
        text,
      };
    case "mark":
      return {
        op: { op: "applyCondition", target, condition: "marked", expires, source: "$source" },
        source: "auto",
        text,
      };
    case "removeCondition":
      return {
        op: { op: "removeCondition", target, condition: spec.condition ?? "" },
        source: "auto",
        text,
      };
    case "buff": {
      if (spec.defMods && Object.keys(spec.defMods).length > 0) {
        const [defense, value] = Object.entries(spec.defMods)[0];
        return {
          op: { op: "adjustDefense", target, defense, value, expires: expires ?? "turn-end" },
          source: "auto",
          text,
        };
      }
      if (typeof spec.atkMods === "number") {
        return {
          op: { op: "adjustAttack", target, value: spec.atkMods, expires: expires ?? "turn-end" },
          source: "auto",
          text,
        };
      }
      return manualStep(text, text);
    }
    default:
      // push/pull/slide（缺方向）、grantCA、resist、hidden、transform、zone、move、
      // teleport、aura*、manual 等一律保留原文，等人工修正。
      return manualStep(text, text);
  }
}

/** 把一条攻击/特性编译成工作流草稿。 */
export function compileAttack(attack: AttackOption, id = `wf-${attack.key}`): CompiledWorkflow {
  const steps: CompiledStep[] = [];
  const unparsed: string[] = [];

  if (attack.damageExpr && attack.attack !== null) {
    steps.push({
      op: {
        op: "dealDamage",
        target: "$target",
        expr: attack.damageExpr,
        type: damageTypesOf(attack.damageType),
      },
      source: "auto",
      text: `${attack.damageExpr}${attack.damageType ? ` ${attack.damageType}` : ""}`,
    });
  }

  for (const spec of attack.effectSpecs ?? []) {
    steps.push(compileEffectSpec(spec));
  }

  for (const raw of attack.unparsed ?? []) {
    unparsed.push(raw);
    steps.push(manualStep(raw));
  }

  // 已识别伤害不代表附加文字也已解析。保留人工核对项，不重复结算伤害。
  const rawText = attack.effectText?.trim();
  if (rawText && !attack.effectSpecs?.length && !unparsed.length) {
    const remainder = attack.damageExpr && steps.length
      ? rawText.replace(attack.damageExpr, "").replace(attack.damageType || "", "")
      : rawText;
    if (!steps.length || remainder.replace(/^(?:命中|伤害)[：:]/, "").replace(/伤害|[。.,，\\s]/g, "")) {
      unparsed.push(rawText);
      steps.push(manualStep(rawText, steps.length ? "核对伤害以外的效果：" + rawText : rawText));
    }
  }

  const hasManual = steps.some((s) => s.source === "manual");
  const allManual = steps.every((s) => s.source === "manual");
  const coverage: CompiledWorkflow["coverage"] = allManual ? "manual" : hasManual || unparsed.length > 0 ? "partial" : "fully";

  return {
    id,
    name: attack.name,
    trigger: attack.attack === null || attack.kind === "trait" || attack.kind === "aura" ? "effect" : "onHit",
    steps,
    sourceText: attack.effectText || undefined,
    coverage,
    unparsed,
  };
}
