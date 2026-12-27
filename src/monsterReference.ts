import {DAMAGE_TYPE_ZH} from "./types.ts";
import type {AttackOption} from "./types.ts";

// 仅核对整项原文，引用的射程与执行计划由正式入口另行验证。
const compact = (s:string) => s.replace(/\s/g,"").normalize("NFKC");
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
