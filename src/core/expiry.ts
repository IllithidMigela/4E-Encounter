import type { TimePoint } from "./time";
import { compareTime } from "./time";

/**
 * 消失条件 Expiry（执行方案 4.2 / 第十一节第 12 条）。
 *
 * 设计约束：
 * - 普通状态只有「到某个时点」或「某次豁免成功」**二选一**——用判别联合保证不会
 *   两个字段偷偷并存。
 * - 极少数复合持续（任一满足即结束）用显式的 `anyOf`，其 conditions 只允许
 *   time / save 两种、不允许嵌套 anyOf（工厂里校验），结束时记录是哪条触发的。
 * - `permanent` 表示不自动消失（如墙、陷阱），只能手动移除。
 */

export type SavePhase = "start" | "end";

export interface TimeExpiry {
  readonly kind: "time";
  readonly at: TimePoint;
}
export interface SaveExpiry {
  readonly kind: "save";
  readonly phase: SavePhase;
  /** 豁免成功的门槛（4E 默认 10）。 */
  readonly dc: number;
  /** 可选：只在豁免对抗此关键词时才结算（如“死亡豁免”）。 */
  readonly against?: string;
}
export interface AnyOfExpiry {
  readonly kind: "anyOf";
  readonly conditions: ReadonlyArray<TimeExpiry | SaveExpiry>;
}
export interface PermanentExpiry {
  readonly kind: "permanent";
}

export type Expiry = TimeExpiry | SaveExpiry | AnyOfExpiry | PermanentExpiry;

export function expireAt(at: TimePoint): TimeExpiry {
  return { kind: "time", at };
}
export function expireOnSave(phase: SavePhase, dc = 10, against?: string): SaveExpiry {
  return { kind: "save", phase, dc, against };
}
export function neverExpire(): PermanentExpiry {
  return { kind: "permanent" };
}
/** 任一条件满足即结束；条件不允许嵌套 anyOf（类型已保证只能是 time / save）。 */
export function expireAnyOf(conditions: ReadonlyArray<TimeExpiry | SaveExpiry>): AnyOfExpiry {
  if (conditions.length < 2) {
    throw new Error("anyOf 至少需要两个条件；单条件请直接用 expireAt / expireOnSave");
  }
  return { kind: "anyOf", conditions };
}

/** 推进到 now 时，是否因时间条件到期。 */
export function expiredByTime(expiry: Expiry, now: TimePoint): boolean {
  switch (expiry.kind) {
    case "time":
      return compareTime(now, expiry.at) >= 0;
    case "anyOf":
      return expiry.conditions.some((c) => c.kind === "time" && compareTime(now, c.at) >= 0);
    default:
      return false;
  }
}

/**
 * 一次豁免掷骰是否会触发结束。
 * @param against 本次豁免的对抗关键词；若 expiry 指定了 against，必须匹配。
 * @returns 触发结束的那条条件（用于记录“哪条先触发”），无则 null。
 */
export function saveTriggersExpiry(
  expiry: Expiry,
  phase: SavePhase,
  roll: number,
  against?: string,
): TimeExpiry | SaveExpiry | null {
  const check = (c: TimeExpiry | SaveExpiry): boolean =>
    c.kind === "save" &&
    c.phase === phase &&
    roll >= c.dc &&
    (c.against === undefined || c.against === against);

  if (expiry.kind === "save") return check(expiry) ? expiry : null;
  if (expiry.kind === "anyOf") return expiry.conditions.find(check) ?? null;
  return null;
}

export function isPermanent(expiry: Expiry): boolean {
  return expiry.kind === "permanent";
}
