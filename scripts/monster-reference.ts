// 仅供清单排除已核的纯引用，不生成攻击数据，也不改变战斗入口的裁决。
import {planAttack} from "../src/attackPlan";
import {powerEntry} from "../src/battle/powerEntry";
import type {AttackOption} from "../src/types";

import {plainReference} from "../src/monsterReference";

export function pureReference(a:AttackOption, attacks:AttackOption[], header:string) {
  const parsed=plainReference(a,attacks,header);
  if (!parsed) return;
  const {child,countFirst,count}=parsed;
  const entry = powerEntry(a,attacks);
  if (entry.kind!=="reference" || entry.attack.range!==child.range || entry.attack.multiHits!==count) return;
  const plan = planAttack(entry.attack,attacks,1);
  if (typeof plan==="string" || plan.segRefs?.length!==count ||
      !plan.segRefs.every(s=>s.label===child.name && s.attackBonus===child.attack &&
        s.defense===child.defense && s.damageExpr===child.damageExpr)) return;
  return {child,countFirst};
}
