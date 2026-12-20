import type { DamageType } from "../rules/damage";

/**
 * 14 个内核指令（执行方案 3.1：从 flow/types.ts 移植语义，类型重新定义）。
 * P1 只登记全部 14 种；其中不依赖回合/触发的 5 种可直接执行，其余在 P2/P3 接入。
 * target 用永久物 id（字符串）；expr 是数值表达式文本，配合 manual 预掷值使用。
 */
export type CoreOp =
  | { op: "roll"; expr: string; manual?: number; as?: string }
  | {
      op: "dealDamage";
      target: string;
      expr: string;
      type?: DamageType[];
      manual?: number;
      ignoreResistance?: boolean;
    }
  | { op: "heal"; target: string; amount: number }
  | { op: "applyCondition"; target: string; condition: string; expires?: string; source?: string }
  | { op: "removeCondition"; target: string; condition: string; instanceId?: string }
  | { op: "addOngoing"; target: string; amount: number; type?: DamageType[]; expires?: string }
  | { op: "removeOngoing"; target: string; instanceId?: string; type?: DamageType[] }
  | { op: "setTempHp"; target: string; amount: number }
  | { op: "adjustDefense"; target: string; defense: string; value: number; expires?: string }
  | { op: "adjustAttack"; target: string; value: number; expires?: string }
  | { op: "moveForced"; target: string; dx: number; dy: number }
  | { op: "if"; when: string; then: CoreOp[]; else?: CoreOp[] }
  | { op: "forEach"; over: string[]; do: CoreOp[] }
  | { op: "manual"; raw: string };

export type OpKind = CoreOp["op"];

export const OP_KINDS: OpKind[] = [
  "roll",
  "dealDamage",
  "heal",
  "applyCondition",
  "removeCondition",
  "addOngoing",
  "removeOngoing",
  "setTempHp",
  "adjustDefense",
  "adjustAttack",
  "moveForced",
  "if",
  "forEach",
  "manual",
];
