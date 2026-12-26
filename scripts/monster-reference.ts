// 仅供清单排除已核的纯引用，不生成攻击数据，也不改变战斗入口的裁决。
import {planAttack} from "../src/attackPlan";
import {powerEntry} from "../src/battle/powerEntry";
import type {AttackOption} from "../src/types";

const compact = (s:string) => s.replace(/\s/g,"").normalize("NFKC");
const plain = (p:AttackOption) => p.kind==="standard" && p.freq==="随意" &&
  !p.trigger && !p.triggerAction && !p.usageReview && !p.roundLimit && !p.attackVar &&
  !p.multiCond && !p.multiSplit && !p.segmentRule && !p.second && !p.miss && !p.sustain;

export function pureReference(a:AttackOption, attacks:AttackOption[], header:string) {
  if (a.attack!==null || a.multiRefs?.length!==1 || !plain(a) ||
      a.effectSpecs?.some(s=>s.kind!=="manual")) return;
  const {name,count} = a.multiRefs[0];
  const times = ["","","两","三","四"][count];
  const text = compact(a.effectText);
  const clause = text.match(/^(?:效果:)?[^,:;。()]{0,16}?(使用|进行)([^,:;。()]+)。?$/);
  if (!times || !clause || /对|且|并|或|和|然后|要求|重伤|仅|必须|只能|每|前提|当.+时|若|如果|可以|选择/.test(text+header)) return;
  const amounts = [times+"次",count+"次"];
  const countFirst = amounts.some(n=>clause[2]===n+name || clause[2]===n+name+"攻击");
  if (!countFirst && !(clause[1]==="使用" && amounts.some(n=>clause[2]===name+n))) return;

  const found = attacks.filter(p=>p.attack!=null && p.name.replace(/（[^）]*）/g,"").trim()===name);
  if (found.length!==1) return;
  const child = found[0];
  if (!plain(child) || child.multiHits || child.multiRefs || child.effectSpecs?.length ||
      child.damageType || child.critExpr || child.target!=="一个生物" || child.defense!=="ac") return;
  const raw = compact(child.effectText).match(/^攻击:(近战\d+)\(一个生物\);?\+(\d+)vs\.?AC命中:(\d+d\d+(?:[+-]\d+)?)(?:的)?伤害。?$/i);
  if (!raw || compact(child.range)!==raw[1] || child.attack!==Number(raw[2]) ||
      compact(child.damageExpr)!==raw[3]) return;

  const entry = powerEntry(a,attacks);
  if (entry.kind!=="reference" || entry.attack.range!==child.range || entry.attack.multiHits!==count) return;
  const plan = planAttack(entry.attack,attacks,1);
  if (typeof plan==="string" || plan.segRefs?.length!==count ||
      !plan.segRefs.every(s=>s.label===child.name && s.attackBonus===child.attack &&
        s.defense===child.defense && s.damageExpr===child.damageExpr)) return;
  return {child,countFirst};
}
