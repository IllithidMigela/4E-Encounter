/**
 * 待决点（P3a 最小模型）。
 *
 * 引擎遇到“必须由人决定”的时刻（例如借机攻击是否使用、两个触发谁先），
 * 不替用户做主，而是产出一个待决点；界面把它显示出来，用户选择后流程继续。
 * 待决点本身不改变世界，只描述“停在哪里、等谁、做什么决定”。
 */
export interface PendingPoint {
  /** 稳定的机器码，样本与测试用它断言。 */
  code: string;
  /** 给人看的说明。 */
  label?: string;
  /** 需要做决定的人（例如被借机攻击的一方）。 */
  actor?: string;
  /** 触发者（例如离开邻格的移动者）。 */
  target?: string;
}

export function makePending(code: string, extra: Omit<PendingPoint, "code"> = {}): PendingPoint {
  return { code, ...extra };
}
