import type { Combatant } from "../types";

/** 仅给已上场、同名同阵营同体型的棋子编号，顺序与先攻无关。 */
export function tokenNumbers(combatants: Combatant[]) {
  const groups = new Map<string, string[]>();
  for (const c of combatants) {
    if (!c.pos) continue;
    const key = JSON.stringify([c.kind, c.name, c.size]);
    const ids = groups.get(key) ?? [];
    ids.push(c.cid);
    groups.set(key, ids);
  }
  const numbers = new Map<string, number>();
  for (const ids of groups.values()) {
    if (ids.length > 1) ids.forEach((id, i) => numbers.set(id, i + 1));
  }
  return numbers;
}
