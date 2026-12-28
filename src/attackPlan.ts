import type { AttackOption, DefenseKey } from "./types";
import { parseDiceExpr } from "./dice";

export interface SegStats {
  label?: string;
  range?: string;
  noOpportunity?: boolean;
  attackBonus: number;
  bloodiedAttack?: number;
  defense: DefenseKey;
  damageExpr: string;
  critExpr?: string;
  rollCritical?: boolean;
  criticalFrom?: number;
  damageReplacement?: AttackOption["damageReplacement"];
  additionalDamage?: AttackOption["additionalDamage"];
  damageType?: string;
  effectSpecs?: AttackOption["effectSpecs"];
}
export type PlannedAttack = AttackOption & { segRefs?: SegStats[] };

// UI implementation limits, independent of combat rules. Never truncate a power.
const maxSegments = 1000;
const maxChecks = 10000;
export function validCount(n:number) {
  return Number.isSafeInteger(n) && n >= 1 && n <= maxSegments;
}
export function planAttack(attack:AttackOption, attacks:AttackOption[], targets:number, selected?:readonly number[]):PlannedAttack | string {
  if ("segRefs" in attack) return "资源不能直接指定内部段数据，请使用 multiRefs。";
  const {multiHits, multiRefs} = attack;
  if (multiHits !== undefined && !validCount(multiHits)) return "攻击段数须为 1–1000 的整数。";
  if (multiRefs !== undefined && (!Array.isArray(multiRefs) || multiRefs.length > maxSegments))
    return "引用攻击列表无效或超过 1000 项。";
  if (attack.segmentOptions) {
    const options=attack.segmentOptions;
    if (!Array.isArray(options) || !multiHits || multiHits<2 || multiRefs || multiHits>options.length ||
        options.length>maxSegments || !attack.multiSplit || multiHits*targets>maxChecks)
      return "候选攻击数量或目标限制无效。";
    if (!selected || selected.length!==multiHits || new Set(selected).size!==multiHits)
      return "请为各段选择不同的攻击。";
    if (targets!==multiHits) return "请为每一段选择不同目标。";
    const segRefs:SegStats[]=[];
    for (const i of selected) {
      const s=Number.isSafeInteger(i) && options[i]?.stats;
      if (!s || !Number.isSafeInteger(s.attackBonus) || !["ac","ref","fort","will"].includes(s.defense)
          || typeof s.damageExpr!=="string" || (s.damageExpr ? !parseDiceExpr(s.damageExpr) : !s.effectSpecs?.length)
          || s.effectSpecs?.some(e=>!["condition","ongoing","slide"].includes(e.kind)))
        return "该选项需要 DM 按原文裁决。";
      segRefs.push(s);
    }
    if (segRefs.flatMap(s=>s.effectSpecs??[]).filter(e=>e.kind==="slide").length>1)
      return "多次滑移需要 DM 按顺序裁决。";
    const first=segRefs[0];
    return {...attack,segRefs,attack:first.attackBonus,defense:first.defense,
      damageExpr:segRefs.find(s=>s.damageExpr)?.damageExpr??"",damageType:undefined};
  }
  const refs = multiRefs ?? [];
  let count = 0;
  for (const ref of refs) {
    if (!ref || typeof ref.name !== "string" || !ref.name.trim() || !validCount(ref.count) ||
        (ref.noOpportunity !== undefined && ref.noOpportunity !== true))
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
  const segRefs:(SegStats & {range:string})[] = [];
  const requirements=[...attack.requirements??[]];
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
    if (found.shiftBefore || found.shiftAfter || found.teleports || found.targetZone || found.fixedMissDamage || (found.damageReplacement && found.halfDamageOnMiss) ||
        (found.charge && (attack.charge?.powerKey!==found.key || count!==1)) || found.otherDamage || found.criticalReview)
      return "引用攻击另有移动、选目标或伤害裁决，请核对原文。";
    for (const r of found.requirements??[])
      if (!requirements.some(x=>x.kind===r.kind && x.name===r.name)) requirements.push(r);
    if (!Number.isSafeInteger(found.attack) || !["ac","fort","ref","will"].includes(found.defense)
        || typeof found.damageExpr !== "string" || !parseDiceExpr(found.damageExpr)
        || (found.critExpr && (typeof found.critExpr !== "string" || !parseDiceExpr(found.critExpr))))
      return "引用攻击数据无法自动结算：" + name;
    first ??= found;
    if (found.range !== first.range) sameRange = false;
    for(let i=0; i<ref.count; i++) segRefs.push({
      range:found.range, ...(ref.noOpportunity || found.noOpportunity ? {noOpportunity:true} : {}),
      label:found.name, attackBonus:found.attack!, bloodiedAttack:found.bloodiedAttack, defense:found.defense,
      damageExpr:found.damageExpr, critExpr:found.critExpr, rollCritical:found.rollCritical, criticalFrom:found.criticalFrom, damageReplacement:found.damageReplacement,
      damageType:found.damageType, additionalDamage:found.additionalDamage, effectSpecs:found.effectSpecs
    });
  }
  if (!first) return "引用攻击为空。";
  const referenceSegments=attack.monsterSource && (!sameRange || segRefs.some(s=>s.noOpportunity))
    ? segRefs.map(({range,noOpportunity})=>({range,noOpportunity})) : undefined;
  return {...attack, referenceSegments, ...(requirements.length?{requirements}:{}), range:attack.range || (sameRange ? first.range : ""), attack:first.attack, defense:first.defense, damageExpr:first.damageExpr,
    critExpr:first.critExpr, damageType:segRefs.every(s=>s.damageType===first.damageType)?first.damageType:undefined, multiCond:false, multiHits:count, segRefs};
}

/** 给每个目标分配原始段下标。复核只删失效目标，不把空出的段转给他人。 */
export function assignedSlots(ids: readonly string[], count:number, order:readonly string[],
  previous?: readonly {cid:string; segments?:readonly {n:number}[]}[]) {
  if (order.length !== count || !validCount(count)) return null;
  const slots = new Map(ids.map(cid=>[cid,[] as number[]]));
  if (slots.size !== ids.length || !ids.length) return null;
  for (const [index,cid] of order.entries()) {
    const row = slots.get(cid);
    if (!row && !previous) return null;
    row?.push(index);
  }
  for (const row of slots.values()) if (!row.length) return null;
  if (previous) {
    if (previous.length !== ids.length || new Set(previous.map(t=>t.cid)).size !== ids.length) return null;
    for (const t of previous) {
      const row = slots.get(t.cid);
      if (!row || !t.segments || row.length !== t.segments.length ||
        t.segments.some((s,i)=>s.n !== row[i]+1)) return null;
    }
  }
  return slots;
}

/** 每个已分配段只生成一个预掷位置，按原始段序读取，跳过已失效的段。 */
export function segmentDice(slots: ReadonlyMap<string,readonly number[]>) {
  return Array.from(slots).flatMap(([cid,indices])=>indices.map(index=>({cid,index})))
    .sort((a,b)=>a.index-b.index);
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
