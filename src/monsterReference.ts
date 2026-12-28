import {DAMAGE_TYPE_ZH} from "./types.ts";
import type {AttackOption} from "./types.ts";

// 仅核对整项原文，引用的射程与执行计划由正式入口另行验证。
const compact = (s:string) => s.replace(/\s/g,"").normalize("NFKC");

/** 每个动词只解析一次。先拆并列项，再读各项的前置或后置次数。 */
export function readReferences(text:string) {
  const body=compact(text);
  // 条件内的引用不能作为无条件攻击段。已有的移动选招等完整规则另行绑定。
  if (/(?:若|如果|否则|除非)[^。;]*(?:使用|进行|做)/.test(body)) return;
  const split=/对一个目标做一次([^,。;]+?)攻击,且对另一个目标做一次([^,。;]+?)攻击/.exec(body);
  if (split) return {multiRefs:split.slice(1).map(name=>({name,count:1})),multiSplit:true};
  const refs:NonNullable<AttackOption["multiRefs"]>=[];
  const numbers:Record<string,number>={一:1,二:2,两:2,三:3,四:4};
  for (const m of body.matchAll(/(对每个目标)?(?:使用|进行)([^,。;或若]+?)(?=然后|如果|[,。;或若]|$)/g)) {
    const parts=m[2].split("和");
    if (!m[1] && parts.length===1 && !/^(?:[一二两三四]|\d+)次|(?:[一二两三四]|\d+)次$/.test(m[2])) continue;
    for (const item of parts) {
      const part=/^(?:([一二两三四]|\d+)次)?(.+?)(?:([一二两三四]|\d+)次)?$/.exec(item);
      if (!part || (part[1] && part[3])) return;
      const amount=part[1]??part[3]??"一";
      const count=numbers[amount]??Number(amount);
      if (!Number.isSafeInteger(count) || count<1) return;
      refs.push({name:part[2],count});
    }
  }
  if (refs.length) return {multiRefs:refs,multiSplit:undefined};
}

/** 标题齐全后才绑定。部分命中、同名歧义都不能成为可执行的段列表。 */
export function bindReferences(a:AttackOption, attacks:AttackOption[], header:string, owner:string) {
  if (!a.multiRefs || a.attack!==null || a.attackVar) return;
  const refs:NonNullable<AttackOption["multiRefs"]>=[];
  const candidates=attacks.filter(p=>p.attack!==null).map(p=>p.name.replace(/（[^）]*）/g,"").trim()).filter(Boolean);
  for (const ref of a.multiRefs) {
    const names=candidates.filter(name=>compact(name)===ref.name || compact(name)+"攻击"===ref.name);
    if (names.length!==1) {
      delete a.multiRefs;
      delete a.multiSplit;
      a.coverage=a.effectSpecs?.some(s=>s.kind!=="manual")?"partial":"manual";
      a.unparsed=[a.effectText];
      return;
    }
    refs.push({name:names[0],count:ref.count});
  }
  a.multiRefs=refs;
  if (a.effectSpecs?.some(s=>s.kind!=="manual") || plainReference(a,attacks,header)) return;
  const body=compact(a.effectText);
  const simple=/^(?:效果:)?(?:它|(?:该|此)?([^,。;:]+?))?(?:使用|进行)[^,。;:或]+(,每次攻击对不同的目标进行)?。?$/.exec(body);
  if (simple && (!simple[1] || compact(owner).includes(simple[1]))) {
    if (simple[2]) a.multiSplit=true;
    a.coverage=a.usageReview?"manual":"partial";
    a.unparsed=undefined;
    a.effectSpecs=undefined;
  } else {
    a.coverage="manual";
    a.unparsed=[a.effectText];
  }
  if (repeatedHit(a,attacks,header)) a.segmentCoverage="fully";
}

const plain = (p:AttackOption) => p.kind==="standard" && p.freq==="随意" &&
  !p.trigger && !p.triggerAction && !p.usageReview && !p.roundLimit && !p.attackVar &&
  !p.multiCond && !p.multiSplit && !p.segmentRule && !p.second && !p.miss && !p.sustain;

function repeatReference(a:AttackOption, attacks:AttackOption[], header:string) {
  if (a.attack!==null || a.multiRefs?.length!==1 || !plain(a) ||
      a.effectSpecs?.some(s=>s.kind!=="manual")) return;
  const {name,count} = a.multiRefs[0];
  const times = ["","","两","三","四"][count] ?? (count>=2 && count<=1000 ? String(count) : undefined);
  const text = compact(a.effectText);
  const clause = text.match(/^(?:效果:)?[^,:;。()]{0,16}?(使用|进行)([^,:;。()]+)。?$/);
  if (!times || !clause || /对|且|并|或|和|然后|要求|重伤|仅|必须|只能|每|前提|当.+时|若|如果|可以|选择/.test(text+header)) return;
  const amounts = [times+"次",count+"次"];
  const countFirst = amounts.some(n=>clause[2]===n+name || clause[2]===n+name+"攻击");
  if (!countFirst && !(clause[1]==="使用" && amounts.some(n=>clause[2]===name+n))) return;

  const found = attacks.filter(p=>p.attack!=null && p.name.replace(/（[^）]*）/g,"").trim()===name);
  if (found.length!==1) return;
  const child = found[0];
  if (!plain(child) || child.multiHits || child.multiRefs || child.target!=="一个生物") return;
  return {child,countFirst,count};
}

// 只开放逐项核对过的单目标命中内容。其它触发、条件和后续攻击仍需整项裁决。
export function repeatedHit(a:AttackOption, attacks:AttackOption[], header:string) {
  const ref=repeatReference(a,attacks,header);
  if (!ref) return false;
  const {child}=ref;
  const line=compact(child.effectText).match(/^攻击:((?:近战|远程)\d+)\(一个生物\);?\+(\d+)vs\.?(AC|反射|强韧|意志)命中:(.+?)。?$/);
  if (!line || compact(child.range)!==line[1] || child.attack!==Number(line[2]) ||
      ({AC:"ac",反射:"ref",强韧:"fort",意志:"will"} as Record<string,string>)[line[3]]!==child.defense) return false;
  const raw=line[4].match(/^(\d+d\d+(?:[+-]\d+)?)点?([\u4e00-\u9fa5]{0,2}?)伤害(?:\(重击(?:时则为|为|则)(\d+d\d+(?:[+-]\d+)?)点?伤害\))?(?:,以及(.+))?$/);
  if (!raw || compact(child.damageExpr)!==raw[1] || child.critExpr!==raw[3]) return false;
  const type=raw[2] ? DAMAGE_TYPE_ZH[raw[2]] : undefined;
  if ((raw[2] && !type) || type!==child.damageType) return false;
  const specs=child.effectSpecs??[];
  if (!raw[4]) return !specs.length;
  if (specs.length!==1 || specs[0].when!=="hit" || specs[0].saveOn!=="end") return false;
  const ongoing=raw[4].match(/^(\d+)点?持续([\u4e00-\u9fa5]{0,2})伤害\(豁免终止\)$/);
  if (ongoing) return specs[0].kind==="ongoing" && specs[0].value===Number(ongoing[1]) &&
    (!ongoing[2] || !!DAMAGE_TYPE_ZH[ongoing[2]]) && specs[0].type===DAMAGE_TYPE_ZH[ongoing[2]];
  return /^目标[\u4e00-\u9fa5]{2,4}\(豁免终止\)$/.test(raw[4]) && specs[0].kind==="condition" && !!specs[0].condition;
}

export function plainReference(a:AttackOption, attacks:AttackOption[], header:string) {
  const ref=repeatReference(a,attacks,header);
  if (!ref) return;
  const {child,countFirst,count}=ref;
  if (child.effectSpecs?.length ||
      child.damageType || child.critExpr || child.target!=="一个生物" || child.defense!=="ac") return;
  const raw = compact(child.effectText).match(/^攻击:(近战\d+)\(一个生物\);?\+(\d+)vs\.?AC命中:(\d+d\d+(?:[+-]\d+)?)(?:的)?伤害。?$/i);
  if (!raw || compact(child.range)!==raw[1] || child.attack!==Number(raw[2]) ||
      compact(child.damageExpr)!==raw[3]) return;

  return {child,countFirst,count};
}
