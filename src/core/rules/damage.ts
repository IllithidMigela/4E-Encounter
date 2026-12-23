/**
 * P1 新内核：伤害结算管线（纯函数，不突变任何状态）。
 *
 * 顺序（由 P0 样本 ad-12/14/19/20/21/24 锁定）：
 *   raw → 抗力 → 易伤 → 虚弱减半 → 虚体减半 → （调用方）临时生命 → 当前生命
 *
 * 关键规则：
 * - 组合伤害：抗力必须覆盖组合中每一种类型才生效，取最低值；缺一种整次无效。
 * - 易伤：沾边即生效（组合中任一类型命中即可）。
 * - 免疫：全免疫或覆盖组合中每一种类型才整次免疫；只免疫部分类型不免整次。
 * - 免疫与抗力是两套独立机制：ignoreResistance 只绕抗力，不绕免疫（ad-23）。
 *
 * 不负责：临时生命吸收、扣当前生命、重伤/濒死同步——那些是 World 的职责，
 * 用这里的 afterMods 再往下算。
 */

export type DamageType =
  | "untyped"
  | "fire"
  | "cold"
  | "lightning"
  | "thunder"
  | "acid"
  | "poison"
  | "necrotic"
  | "radiant"
  | "psychic"
  | "force";

/** 目标侧的防御修正。immunities 允许 "all"（全伤害免疫）。 */
export interface DamageDefenses<T extends string = DamageType> {
  resistances?: Partial<Record<T | "all", number>>;
  vulnerabilities?: Partial<Record<T | "all", number>>;
  immunities?: Array<T | "all">;
  /** 虚体：受到的攻击与持续伤害减半。 */
  insubstantial?: boolean;
}

export interface DamageInput<T extends string = DamageType> {
  amount: number;
  /** 伤害类型数组；空或缺省视为无类型（untyped）。 */
  types?: readonly T[];
  /** 攻击者处于虚弱：仅当本次是攻击伤害时传 true（虚弱只削攻击伤害）。 */
  attackerWeakened?: boolean;
  /** 无视目标抗力（屠龙武器等）：只绕抗力，不绕免疫。 */
  ignoreResistance?: boolean;
  /** 关闭所有修正（原样伤害）。 */
  noMod?: boolean;
}

/** 结算明细，供日志展示修正过程。 */
export interface DamageBreakdown {
  raw: number;
  immune: boolean;
  resisted: number;
  vulnBonus: number;
  halvedWeakened: boolean;
  halvedInsubstantial: boolean;
  /** 所有修正之后、临时生命吸收之前的伤害（≥0）。 */
  afterMods: number;
}

const floorHalf = (n: number) => Math.floor(n / 2);

export function resolveDamage(target: DamageDefenses, input: DamageInput): DamageBreakdown {
  return evaluateDamage(target, {...input, amount: Math.trunc(input.amount)});
}

/** 共享修正管线。演算允许小数期望值，实战内核入口先将原始点数整数化。 */
export function evaluateDamage(target: DamageDefenses<string>, input: DamageInput<string>): DamageBreakdown {
  return calculate(target, input, "legacy");
}

/** 仅供只读对照。DMG-06：同类抗力与易伤同时计算，最后才截为非负。 */
export function evaluateNetDamage(target: DamageDefenses<string>, input: DamageInput<string>): DamageBreakdown {
  return calculate(target, input, "net");
}

function calculate(target: DamageDefenses<string>, input: DamageInput<string>, mode: "legacy" | "net"): DamageBreakdown {
  const raw = Math.max(0, input.amount);
  const modsOn = !input.noMod;
  const types = input.types && input.types.length > 0 ? input.types : ["untyped"];
  const res = target.resistances ?? {};
  const vul = target.vulnerabilities ?? {};
  const imm = target.immunities ?? [];

  const out: DamageBreakdown = {
    raw,
    immune: false,
    resisted: 0,
    vulnBonus: 0,
    halvedWeakened: false,
    halvedInsubstantial: false,
    afterMods: raw,
  };
  if (!modsOn) return out;

  // 1) 免疫短路：全免疫，或覆盖组合中每一种类型。只免疫部分类型不免整次。
  if (imm.includes("all") || types.every((t) => imm.includes(t))) {
    out.immune = true;
    out.afterMods = 0;
    return out;
  }

  // 2) 抗力：每种类型取 max(该类型, all)；必须全覆盖才生效，取最低值。
  if (!input.ignoreResistance) {
    const perType = types.map((t) => Math.max(res[t] ?? 0, res.all ?? 0));
    if (perType.length > 0 && perType.every((v) => v > 0)) {
      out.resisted = mode === "net" ? Math.min(...perType) : Math.min(raw, ...perType);
    }
  }

  // 3) 易伤：沾边即生效，取适用的最高值（不累加）。
  const vulnPerType = types.map((t) => Math.max(vul[t] ?? 0, vul.all ?? 0));
  out.vulnBonus = vulnPerType.length > 0 ? Math.max(0, ...vulnPerType) : 0;

  let dmg = Math.max(0, raw - out.resisted + out.vulnBonus);

  // 4) 虚弱减半（攻击者，仅攻击伤害——调用方保证 origin=attack 才传 true）。
  if (input.attackerWeakened) {
    dmg = floorHalf(dmg);
    out.halvedWeakened = true;
  }
  // 5) 虚体减半（目标）。
  if (target.insubstantial) {
    dmg = floorHalf(dmg);
    out.halvedInsubstantial = true;
  }

  out.afterMods = Math.max(0, dmg);
  return out;
}

/**
 * 临时生命吸收（纯函数）：先扣临时生命，剩余再扣当前生命。
 * 返回新的 tempHp / hp。是否允许 hp 为负由调用方按角色决定（PC 可负，怪物归 0）。
 */
export function applyTempHp(
  cur: { tempHp: number; hp: number },
  afterMods: number,
): { tempHp: number; hp: number; absorbed: number } {
  const absorbed = Math.min(cur.tempHp, afterMods);
  const remaining = afterMods - absorbed;
  return {
    tempHp: cur.tempHp - absorbed,
    hp: cur.hp - remaining,
    absorbed,
  };
}
