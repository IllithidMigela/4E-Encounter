import { fmtMod } from "../engine";
import type { AttackOption } from "../types";
import type { EffectiveStats, Stat } from "./effectiveStats";
import "./statValue.css";

export function StatValue({ stat, signed, base = stat.base }: {stat: Stat; signed?: boolean; base?: number}) {
  const value = base === stat.base ? stat.effective : base + stat.delta;
  const text = signed ? fmtMod(value) : value;
  if (!stat.delta) return <>{text}</>;
  return <span className={stat.delta > 0 ? "es-stat-up" : "es-stat-down"}>
    {text}{stat.delta > 0 ? "↑" : "↓"}
  </span>;
}

export function DamageExpr({ expr, stats }: {expr: string; stats?: EffectiveStats}) {
  return <>{expr}{expr && !!stats?.damage.delta && <> <StatValue stat={stats.damage} signed /></>}</>;
}

export function PowerValues({ power, stats }: {power: AttackOption; stats: EffectiveStats}) {
  return <>
    {power.attack != null && <StatValue stat={stats.attack} base={power.attack} signed />}
    {power.attack != null && power.damageExpr && " / "}
    <DamageExpr expr={power.damageExpr} stats={stats} />
  </>;
}
