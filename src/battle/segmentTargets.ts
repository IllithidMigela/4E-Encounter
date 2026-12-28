import { validCount } from "../attackPlan";
import { parseRange, parseTargetSpec, tokenDistance, type Point } from "../engine";
import type { AttackOption } from "../types";

type Rule = NonNullable<AttackOption["segmentRule"]>;

// 手工标注，仅绑定核对过的完整正文。没有标注时不从文字推断规则。
const annotations = new Map<string, Rule>([
  ["效果：该泰坦使用两次击打。", {}],
  ["该战弩手进行两次矢攻击，每次攻击对不同的目标进行。这些目标互相之间必须在 5格内。", {distinct:true, maxDistance:5}],
  ["效果：该火巨人炎舞者进行两次螺旋矛攻击，每次攻击对不同的目标进行。", {distinct:true}],
]);

export function segmentRule(attack: AttackOption): Rule {
  const annotation = attack.monsterSource && annotations.get(attack.effectText);
  const rule = attack.segmentRule ?? annotation ?? {};
  return attack.multiSplit ? {...rule, distinct:true} : rule;
}

/** 条件多重、范围内逐个攻击仍按原目标词条选择。 */
export function aimTargetSpec(attack: AttackOption): ReturnType<typeof parseTargetSpec> & {perSegment?:boolean} {
  const spec = parseTargetSpec(attack.target);
  const n = attack.multiHits ?? 1;
  if (attack.charge || n < 2 || !validCount(n) || attack.multiCond || spec.forced) return spec;
  const type = parseRange(attack.range).type;
  if (type !== "melee" && type !== "ranged") return spec;
  return {...spec, min:segmentRule(attack).distinct ? n : 1, max:n, perSegment:true};
}

type Token = {pos:Point | null; size:number};

export function segmentRange(attack:AttackOption,index:number) {
  return attack.referenceSegments?.[index]?.range ?? attack.range;
}

/** 同一目标承接多段时，须同时满足每一段射程。 */
export function targetRange(attack:AttackOption,ids:readonly string[]|undefined,cid:string) {
  if (!attack.referenceSegments || !ids) return attack.range;
  let shortest: string | undefined;
  ids.forEach((id,i)=>{
    if (id!==cid) return;
    const range=segmentRange(attack,i);
    if (!shortest || parseRange(range).dist<parseRange(shortest).dist) shortest=range;
  });
  return shortest ?? attack.range;
}

/** 每次增选都核对所有已选段。目标间距按占地之间的最近格计算。 */
export function segmentViolation(rule: Rule, ids: readonly string[], find: (id:string)=>Token | undefined) {
  const {distinct, maxDistance} = rule;
  if (distinct && new Set(ids).size !== ids.length) return "原文要求不同目标，请另选目标。";
  if (maxDistance !== undefined && (!Number.isSafeInteger(maxDistance) || maxDistance < 0))
    return "目标间距限制无效，请 DM 核对原文。";
  const tokens = ids.map(find);
  for (const [i,a] of tokens.entries()) {
    if (!a?.pos) return "目标已离场，请重新选择。";
    if (maxDistance === undefined) continue;
    for (let j=0; j<i; j++) {
      const b = tokens[j]!;
      const distance = tokenDistance(a.pos,a.size,b.pos!,b.size);
      if (distance > maxDistance) return "两目标相距 "+distance+" 格，超过 "+maxDistance+" 格，请另选目标。";
    }
  }
  return null;
}
