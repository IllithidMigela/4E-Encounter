// 战斗数据栏·右键修改先攻：改掉某位参战者的先攻总值后，按规则重排先攻轮序。
// 规则与投掷先攻一致：总值降序 → 先攻修正降序 → 仍相同则保持原有相对顺序（稳定）。

/**
 * 修改 cid 的先攻总值后返回新的轮序。
 * 只重排已在轮序中的棋子；未掷先攻（order 不含 cid）时原样返回。
 */
export function reorderInitiative(
  order: readonly string[],
  totalOf: (cid: string) => number,
  modOf: (cid: string) => number,
  cid: string,
  newTotal: number,
): string[] {
  if (!order.includes(cid)) return [...order];
  return order
    .map((id, i) => ({
      id,
      total: id === cid ? newTotal : totalOf(id),
      mod: modOf(id),
      i,
    }))
    .sort((a, b) => b.total - a.total || b.mod - a.mod || a.i - b.i)
    .map((x) => x.id);
}

/** 重排后保持当前行动者不变：返回其在新轮序中的位置；找不到时回退原下标。 */
export function followActive(order: readonly string[], activeCid: string | undefined, fallback: number): number {
  if (!activeCid) return fallback;
  const i = order.indexOf(activeCid);
  return i >= 0 ? i : fallback;
}
