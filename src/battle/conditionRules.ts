import { isBloodied } from "../core/rules/hp";
// 状态 → 规则影响 的单一事实表（B2 / P0-6 / P0-9）。
// 纯函数：只读 Combatant，不改状态；App / AttackDialog / 移动入口共用，避免各写一套分支。
import type { AttackOption, Combatant, ConditionKey } from "../types";
import { CONDITION_LABEL } from "../types";
import { coverOf, effectModifier, sameTeam, tokenDistance } from "../engine";

/** 单条状态对规则的硬性影响（缺省 = 无自动影响，仅展示）。 */
export interface ConditionRule {
  /** 完全不能行动（震慑/无助/失去意识/石化/支配） */
  cannotAct?: boolean;
  /** 支配：不能正常行动，但由 DM 决定其动作（提示而非静默） */
  dmAct?: boolean;
  /** 每回合动作数上限（晕眩 = 1） */
  maxActions?: number;
  /** 不能移动（定身/束缚；不能行动的状态另有 effectiveMoveLimit=0 兜底） */
  cannotMove?: boolean;
  /** 自身攻击骰修正（倒地/束缚 -2） */
  attackPenalty?: number;
  /** 对外提供战斗优势（被攻击时攻击方 +2） */
  grantsCA?: boolean;
  /** 不能参与夹击（目盲） */
  blocksFlanking?: boolean;
  /** 仅展示，不自动结算（耳聋） */
  displayOnly?: boolean;
}

/** 状态 → 规则影响表（《万律书》状态表的最小可执行子集）。 */
export const CONDITION_RULES: Record<ConditionKey, ConditionRule> = {
  bloodied: {},
  blinded: { grantsCA: true, blocksFlanking: true },
  dazed: { maxActions: 1, grantsCA: true },
  deafened: { displayOnly: true },
  dominated: { cannotAct: true, dmAct: true },
  dying: { grantsCA: true },
  helpless: { cannotAct: true, grantsCA: true },
  grabbed: { cannotMove: true },
  immobilized: { cannotMove: true },
  marked: {},
  petrified: { cannotAct: true, grantsCA: true },
  prone: { attackPenalty: -2 },
  restrained: { cannotMove: true, attackPenalty: -2, grantsCA: true },
  slowed: {},
  stunned: { cannotAct: true, grantsCA: true },
  surprised: { grantsCA: true },
  unconscious: { cannotAct: true, grantsCA: true },
  weakened: {},
};

function firstRule(c: Pick<Combatant, "conditions">, pick: (r: ConditionRule) => boolean): ConditionKey | null {
  for (const k of c.conditions) {
    const r = CONDITION_RULES[k];
    if (r && pick(r)) return k;
  }
  return null;
}

/** 能否行动：返回 {ok, reason}；reason 用于结算条/日志提示来源状态。 */
export function canAct(c: Pick<Combatant, "conditions">): { ok: boolean; reason?: string } {
  const k = firstRule(c, (r) => r.cannotAct === true);
  if (!k) return { ok: true };
  const label = CONDITION_LABEL[k] ?? k;
  return { ok: false, reason: CONDITION_RULES[k].dmAct ? `处于「${label}」：不能正常行动，需由 DM 选择动作` : `处于「${label}」：不能行动` };
}

/** 能否移动（定身/束缚/不能行动）。 */
export function canMove(c: Pick<Combatant, "conditions">): { ok: boolean; reason?: string } {
  const act = canAct(c);
  if (!act.ok) return act;
  const k = firstRule(c, (r) => r.cannotMove === true);
  if (!k) return { ok: true };
  return { ok: false, reason: `处于「${CONDITION_LABEL[k] ?? k}」：无法移动` };
}

/** 每回合动作数上限：晕眩 = 1；其余 = Infinity（预算系统独立记账）。 */
export function maxActionsPerTurn(c: Pick<Combatant, "conditions">): number {
  for (const k of c.conditions) {
    const n = CONDITION_RULES[k]?.maxActions;
    if (n !== undefined) return n;
  }
  return Infinity;
}

/** 豁免骰修正合计（读取已挂载效果 saveMods）。 */
export function saveModOf(c: Pick<Combatant, "effects">): number {
  return (c.effects ?? []).reduce((s, e) => s + (e.saveMods ?? 0), 0);
}

/** 攻击骰修正合计（读取已挂载效果 atkMods）。 */
export function attackModOf(c: Pick<Combatant, "effects">): number {
  return effectModifier(c,"attack");
}

/** 伤害骰修正合计（读取已挂载效果 dmgMods）。 */
export function damageModOf(c: Pick<Combatant, "effects">): number {
  return effectModifier(c,"damage");
}

/** 万律书第六章「夹击」。只看相邻占格。目标边外的一格必须与对边
 * 正对范围内的格配对；角外的一格只能与对角配对。大型夹击者可任选占格。 */
function flankSides(c:Combatant, target:Combatant, walls?:Set<string>) {
  if (!c.pos || !target.pos || c.hp<=0 || !canAct(c).ok ||
      c.conditions.some(k=>CONDITION_RULES[k]?.blocksFlanking)) return 0;
  if (walls?.size && coverOf(c.pos,c.size,target.pos,target.size,walls).cover==="total") return 0;
  const x=c.pos.x-target.pos.x, y=c.pos.y-target.pos.y;
  const right=x+c.size-1, bottom=y+c.size-1, n=target.size;
  if(x>n || y>n || right< -1 || bottom< -1) return 0;
  const left=x<=-1, top=y<=-1, east=right>=n, south=bottom>=n;
  const inX=x<n && right>=0, inY=y<n && bottom>=0;
  return (left && inY ? 1:0) | (east && inY ? 2:0) |
    (top && inX ? 4:0) | (south && inX ? 8:0) |
    (left && top ? 16:0) | (east && south ? 32:0) |
    (east && top ? 64:0) | (left && south ? 128:0);
}

export function flankingAllyOf(
  attacker:Combatant,target:Combatant,all:Combatant[],
  byCid = new Map(all.map(c=>[c.cid,c])), walls?:Set<string>
):Combatant|null {
  if(sameTeam(attacker,target,byCid)) return null;
  const sides=flankSides(attacker,target,walls);
  if(!sides)return null;
  const opposite=((sides & 0x55)<<1) | ((sides & 0xaa)>>1);
  return all.find(ally=>ally.cid!==attacker.cid && ally.cid!==target.cid &&
    sameTeam(ally,attacker,byCid) && (flankSides(ally,target,walls)&opposite)!==0) ?? null;
}

/** 一条自动攻击骰调整（key 与 AttackDialog 的情境调整按钮对应，便于自动勾选/可取消）。 */
export interface AdjustPart {
  key: string;
  label: string;
  value: number;
}

export function prohibited(c:Pick<Combatant,"effects">,action:import("../types").Prohibition) {
  return !!c.effects?.some(e=>e.prohibit===action);
}

export interface AttackAdjustmentInput {
  attacker: Combatant;
  targets: Combatant[];
  /** 近战/远程/近程/区域（决定倒地目标的战斗优势与隐蔽适用范围） */
  rangeType: "melee" | "ranged" | "close" | "area" | "none";
  /** 每个目标是否被夹击（由 App 用 flankingAllyOf 预先算好） */
  flanking?: Record<string, boolean>;
  /** 每个目标的隐蔽等级（由 App 按迷雾/隐形效果预先算好） */
  conceal?: Record<string, "partial" | "total">;
}

/** 自动攻击骰调整（P0-8/P0-9）：只返回可由数据确定性推导的项；掩护/隐蔽保留 DM 可取消。
 * 多目标时保守处理：只有全部目标都满足才给战斗优势/被标记等全局修正。 */
export function attackAdjustmentsOf(input: AttackAdjustmentInput): { parts: AdjustPart[]; total: number } {
  const { attacker, targets, rangeType } = input;
  const parts: AdjustPart[] = [];
  if (targets.length === 0) return { parts, total: 0 };

  // 攻击者自身状态
  if (attacker.conditions.includes("prone")) parts.push({ key: "prone", label: "攻击者倒地 -2", value: -2 });
  if (attacker.conditions.includes("restrained")) parts.push({ key: "restrained", label: "攻击者束缚 -2", value: -2 });
  if ((attacker.effects ?? []).some((e) => e.runSpeed === true)) parts.push({ key: "running", label: "攻击者奔跑 -5", value: -5 });

  // 被标记：攻击非标记来源 -2（标记来源记录在 condUntil.marked.source）。
  // 手动勾选未记录来源时按「非来源」保守处理，DM 可在结算条取消该调整。
  const markerId = attacker.condUntil?.marked?.markerId;
  const markerName = markerId ?? attacker.condUntil?.marked?.source;
  if (attacker.conditions.includes("marked")) {
    if (!markerName) {
      parts.push({ key: "marked", label: "被标记（来源未知，按非来源）-2", value: -2 });
    } else if (targets.every((t) => markerId ? t.cid !== markerId : t.name !== markerName && t.cid !== markerName)) {
      parts.push({ key: "marked", label: `被标记（非 ${markerName}）-2`, value: -2 });
    }
  }

  // 战斗优势：目标状态 / 提供战斗优势的效果 / 近战对倒地 / 夹击
  const caReasons: string[] = [];
  const allCA = targets.every((t) => {
    const src = t.conditions.find((k) => CONDITION_RULES[k]?.grantsCA === true);
    if (src) {
      caReasons.push(`${t.name} ${CONDITION_LABEL[src]}`);
      return true;
    }
    if ((rangeType === "melee") && t.conditions.includes("prone")) {
      caReasons.push(`${t.name} 倒地`);
      return true;
    }
    if (input.flanking?.[t.cid]) {
      caReasons.push(`${t.name} 被夹击`);
      return true;
    }
    if ((t.effects ?? []).some((e) => e.grantCA === true && (!e.advantageFor || e.advantageFor===attacker.cid))) {
      caReasons.push(`${t.name} 提供战斗优势`);
      return true;
    }
    return false;
  });
  if (allCA) parts.push({ key: "combatAdv", label: `战斗优势（${Array.from(new Set(caReasons)).join("、")}）`, value: 2 });

  // 《万律书》倒地：只对不邻近的远程攻击提高防御。面板等效为一次攻击减值。
  if (rangeType === "ranged" && attacker.pos && targets.every(t=>t.conditions.includes("prone") &&
      t.pos && tokenDistance(attacker.pos!,attacker.size,t.pos,t.size)>1)) {
    parts.push({ key: "targetProne", label: "目标倒地（远程）-2", value: -2 });
  }

  // 隐蔽（迷雾/隐形）：只适用于近战与远程攻击；按最严重目标取一档（DM 可取消）
  if (rangeType === "melee" || rangeType === "ranged") {
    const levels = targets.map((t) => prohibited(t,"concealment") ? undefined : input.conceal?.[t.cid]).filter(Boolean) as ("partial" | "total")[];
    if (levels.includes("total")) parts.push({ key: "totalConceal", label: "目标全隐蔽 -5", value: -5 });
    else if (levels.includes("partial")) parts.push({ key: "conceal", label: "目标部分隐蔽 -2", value: -2 });
  }

  return { parts, total: parts.reduce((s, p) => s + p.value, 0) };
}

/** 角色卡的条件加值独立于通用战斗优势，手填最终伤害时不再叠加。 */
export function basicSituationalBonus(extra:AttackOption["conditionalBasic"], advantage:boolean,
  target:Pick<Combatant,"hp"|"maxHp"|"bloodied"|"tier"> & Partial<Pick<Combatant,"kind">>) {
  return {
    attack:advantage ? extra?.advAttack??0 : 0,
    damage:(advantage ? extra?.advDamage??0 : 0) +
      (target.maxHp>1 && isBloodied(target) ? extra?.bloodiedDamage??0 : 0)
  };
}
