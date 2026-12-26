import type { AttackOption, DefenseKey } from "./types";
import { parseDiceExpr } from "./dice";

export interface SegStats {
  label?: string;
  attackBonus: number;
  defense: DefenseKey;
  damageExpr: string;
  critExpr?: string;
}
export type PlannedAttack = AttackOption & { segRefs?: SegStats[] };

// UI implementation limits, independent of combat rules. Never truncate a power.
const maxSegments = 1000;
const maxChecks = 10000;
function validCount(n:number) {
  return Number.isSafeInteger(n) && n >= 1 && n <= maxSegments;
}
export function planAttack(attack:AttackOption, attacks:AttackOption[], targets:number):PlannedAttack | string {
  if ("segRefs" in attack) return "资源不能直接指定内部段数据，请使用 multiRefs。";
  const {multiHits, multiRefs} = attack;
  if (multiHits !== undefined && !validCount(multiHits)) return "攻击段数须为 1–1000 的整数。";
  if (multiRefs !== undefined && (!Array.isArray(multiRefs) || multiRefs.length > maxSegments))
    return "引用攻击列表无效或超过 1000 项。";
  const refs = multiRefs ?? [];
  let count = 0;
  for (const ref of refs) {
    if (!ref || typeof ref.name !== "string" || !ref.name.trim() || !validCount(ref.count))
      return "请检查引用威能的名称与攻击次数。";
    count += ref.count;
    if (count > maxSegments) return "引用攻击合计不能超过 1000 段。";
  }
  if (count && multiHits !== undefined && count !== multiHits) return "攻击段数与引用次数不一致。";
  if ((count || multiHits || 1) * targets > maxChecks) return "目标与攻击段数组合超过 10000 次，请减少目标。";
  if (!count) {
    if ((multiHits ?? 1) > 1 && attack.attack === null && !attack.attackVar)
      return "多段威能缺少攻击值或引用攻击。";
    return attack;
  }
  const segRefs:SegStats[] = [];
  let first:AttackOption | undefined;
  let sameRange = true;
  for (const ref of refs) {
    const name = ref.name.trim();
    const candidates = attacks.filter(a => a && a.attack !== null && typeof a.name === "string"
      && a.name.replace(/（[^）]*）/g, "").includes(name));
    const exact = candidates.filter(a=>a.name.replace(/（[^）]*）/g, "").trim() === name);
    const choices = exact.length ? exact : candidates;
    if (choices.length !== 1) return "找不到唯一引用攻击：" + name;
    const found = choices[0];
    if (!Number.isSafeInteger(found.attack) || !["ac","fort","ref","will"].includes(found.defense)
        || typeof found.damageExpr !== "string" || !parseDiceExpr(found.damageExpr)
        || (found.critExpr && (typeof found.critExpr !== "string" || !parseDiceExpr(found.critExpr))))
      return "引用攻击数据无法自动结算：" + name;
    first ??= found;
    if (found.range !== first.range) sameRange = false;
    for(let i=0; i<ref.count; i++) segRefs.push({
      label:found.name, attackBonus:found.attack!, defense:found.defense,
      damageExpr:found.damageExpr, critExpr:found.critExpr
    });
  }
  if (!first) return "引用攻击为空。";
  return {...attack, range:attack.range || (sameRange ? first.range : ""), attack:first.attack, defense:first.defense, damageExpr:first.damageExpr,
    critExpr:first.critExpr, damageType:first.damageType, multiCond:false, multiHits:count, segRefs};
}

/** 借机后只剔除目标，不将空出的攻击段转给其他人。 */
export function splitSlots(previous: readonly {cid:string; segments?: readonly {n:number}[]}[] | undefined, count:number) {
  const slots = new Map<string,number>();
  const used = new Set<number>();
  if (previous) for (const target of previous) {
    const n = target.segments?.[0]?.n;
    if (target.segments?.length !== 1 || n === undefined || !Number.isSafeInteger(n) ||
        n < 1 || n > count || used.has(n) || slots.has(target.cid)) return null;
    used.add(n);
    slots.set(target.cid,n-1);
  }
  return (cid:string, index:number) => previous ? slots.get(cid) ?? count : index;
}
