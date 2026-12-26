// 批 2-2：触发系统纯函数层（借机双触发源 + 灵气/zone 辅助）
// 借机：移动离开威胁格 / 使用远程/区域威能时被邻接敌人借机。
// 约定：全部纯函数、不突变入参；骰子经参数注入（d20 返回 1..20，damage 返回掷骰点数）。
// 复用 engine 的 reachCells/closeBurstCells/affectedIn/centerOf/parseRange/computeDamage/threatCells/threatReachOf
// 与 resolve 的 applyEffectToCombatant。
import type { AttackOption, BattlePhase, Combatant, ConditionKey, EffectApplyTarget, EffectSpec, PhaseTriggerHit, Zone } from "../types";
import {
  affectedIn,
  auraRadius,
  closeBurstCells,
  computeDamage,
  condUntilOf,
  dealDamageDetailed,
  fmtMod,
  isDead,
  losBlocked,
  parseRange,
  sameTeam,
  threatCells,
  threatReachOf,
  zoneCellsOf,
  zonesAt,
  type DamageOpts,
  type Point,
} from "../engine";
import { applyEffectToCombatant } from "./resolve";
import { auraRules, matchesAuraCondition, readAura, targetPhaseEffects, type AuraSpec } from "./auraSpec";
import { auraStatusTarget, withAuraEffects } from "./auraStatus";
import { DEFENSE_LABEL } from "../types";
import { effectiveStatsOf, isRangeEffect } from "./effectiveStats";
import { maxDamage, parseDiceExpr } from "../dice";

/** 触发检测上下文（不变数据；App 每次调用时从当前状态装配） */
export interface TriggerCtx {
  noDamageMods?:boolean;
  /** 全体参战者（含发起者/移动者） */
  combatants: Combatant[];
  cols: number;
  rows: number;
  obstacles: Set<string>;
}

/** 一次借机触发（谁、用什么威能、在哪一步、停点参考） */
export interface OAProvoker {
  enemyCid: string;
  /** 借机威能（已由 oaPowerOf 选定） */
  power: AttackOption;
  /** 移动触发：离开威胁格的步进下标（path 内，0=第一步进入；停点=该步之前所在格） */
  atIndex: number;
  /** 发动借机时移动者的位置 */
  fromCell: Point;
  /** DM 裁决标注（目盲/被支配等无法自动判定的敌人） */
  dmNote?: string;
}

/** 一次借机结算结果 */
export interface OAResult {
  rolls?: import("../rollHistory").RollEvent[];
  manualDamage?: string;
  provoker: OAProvoker;
  enemyName: string;
  d20: number;
  attackBonus: number;
  /** 旧字段（保留兼容）：4E 被标记不给借机 +2，恒为 0 */
  markedBonus: number;
  /** P0-9：借机者被标记且目标不是标记来源 → 攻击 -2（值=2） */
  markedPenalty?: number;
  total: number;
  hit: boolean;
  crit: boolean;
  fumble: boolean;
  defense: number;
  defenseLabel: string;
  /** 命中后的预览伤害（已按 computeDamage 管线修正；未命中 = 0） */
  damage: number;
  /** 未修正的伤害骰结果（供 applyOaDamage 只走一次目标侧管线） */
  rawDamage?: number;
  weakened?:boolean;
  noDamageMods?:boolean;
  /** 伤害类型（与 rawDamage 配套） */
  damageType?: string;
  /** 命中并结算效果。未命中也消耗动作。 */
  applied: boolean;
}

/** 借机威能选择：优先 kind=immediate 且 trigger 含「借机」条目；回退近战基本攻击；无 → null（DM 裁决）。 */
export function oaPowerOf(c: Pick<Combatant, "attacks">): AttackOption | null {
  const attacks = (c.attacks ?? []).filter(a=>!a.triggerAction && !a.usageReview);
  const imm = attacks.find((a) => a.kind === "immediate" && (a.trigger ?? "").includes("借机") && a.attack !== null);
  if (imm) return imm;
  // 回退：射程最近战、有攻加的威能（视作基本攻击）；射程大的优先
  const melee = attacks
    .filter((a) => (!a.monsterSource || a.kind === "standard") && a.attack !== null && /^近战\d+/.test(a.range ?? ""))
    .sort((a, b) => (reachOf(a) - reachOf(b)));
  return melee[0] ?? null;
}

function reachOf(a: AttackOption): number {
  const m = (a.range ?? "").match(/近战(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

/** 敌人能否自动结算借机：无助/失去意识/震慑/石化/被支配 不能（被支配标注 DM 裁决）；目盲标注 DM 裁决。 */
function opportunityReach(e:Combatant){
  // 普通长兵器、体型和其他近战威能不会自动赋予威胁触及。
  return e.attacks.some(a=>/威胁触及|威胁触及范围|threatening reach/i.test(a.name+" "+(a.trigger??""))) ? threatReachOf(e) : 1;
}
function oaEligible(e: Combatant, dm: string[]): boolean {
  if (e.conditions.includes("dazed") || e.conditions.includes("surprised")) return false;
  if (e.conditions.some((k) => k === "helpless" || k === "unconscious" || k === "stunned" || k === "petrified")) return false;
  if (e.conditions.includes("dominated")) {
    dm.push(`${e.name} 被支配（DM 裁决是否借机）`);
    return false;
  }
  if (e.conditions.includes("blinded")) return false;
  return true;
}

/** 移动者占格集合（占地 size×size，左上角 pos） */
function occupiedCells(m: Pick<Combatant, "pos" | "size">): Set<string> {
  const out = new Set<string>();
  if (!m.pos) return out;
  for (let dy = 0; dy < (m.size ?? 1); dy++) {
    for (let dx = 0; dx < (m.size ?? 1); dx++) out.add(m.pos.x + dx + "," + (m.pos.y + dy));
  }
  return out;
}

/** 某位置（新左上角）的占格是否与威胁格集相交 */
function spaceIntersects(pos: Point, size: number, threat: Set<string>): boolean {
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      if (threat.has(pos.x + dx + "," + (pos.y + dy))) return true;
    }
  }
  return false;
}

/** 离开受威胁的一格就检查，即使目的格依旧邻接。
 * 排除 forced/shift（调用方保证不发：forcedMove 不调本函数，shift 时 oaPlan=[]）。
 * 返回借机触发列表（按步进顺序）。 */
export function detectMoveOA(mover: Combatant, path: Point[], ctx: TriggerCtx): OAProvoker[] {
  if (!mover.pos || path.length === 0) return [];
  const out: OAProvoker[] = [];
  const dm: string[] = [];
  const byCid = new Map(ctx.combatants.map((c) => [c.cid, c]));
  const enemies = ctx.combatants.filter(
    (c) => c.cid !== mover.cid && c.pos && !sameTeam(c, mover, byCid) && c.hp > 0,
  );
  for (const e of enemies) {
    if (!oaEligible(e, dm)) continue;
    const reach = opportunityReach(e);
    const threat = threatCells(e.pos!, e.size, reach, ctx.cols, ctx.rows);
    let prevSpace = mover.pos;
    let prevHit = spaceIntersects(prevSpace, mover.size, threat);
    for (let i = 0; i < path.length; i++) {
      const next = path[i];
      const nextHit = spaceIntersects(next, mover.size, threat);
      if (prevHit && !losBlocked(e.pos!,prevSpace,ctx.obstacles,e.size,mover.size) && (prevSpace.x !== next.x || prevSpace.y !== next.y)) {
        const power = oaPowerOf(e);
        if (power) {
          out.push({ enemyCid: e.cid, power, atIndex: i, fromCell: { ...prevSpace } });
        } else {
          dm.push(`${e.name} 无借机威能（DM 裁决）`);
        }
        break;
      }
      prevSpace = next;
      prevHit = nextHit;
    }
  }
  // 目盲/被支配/无借机威能的 DM 标注：附加到第一个 provoker 上（供结算条提示）
  if (dm.length > 0 && out.length > 0) out[0].dmNote = dm.join("；");
  return out;
}

/** 检测威能借机：usePower 且 parseRange(range).type ∈ {ranged, area} 且敌人威胁格 ∩ 使用者占地 ≠ ∅ ⇒ 触发。
 * 近战/快步/无射程不触发。 */
export function detectPowerOA(actor: Combatant, power: AttackOption, ctx: TriggerCtx): OAProvoker[] {
  if (power.secondaryOf) return []; // 同一威能只在宣告时检查一次借机
  const pr = parseRange(power.range);
  if (pr.type !== "ranged" && pr.type !== "area") return [];
  if (!actor.pos) return [];
  const actorCells = occupiedCells(actor);
  const out: OAProvoker[] = [];
  const dm: string[] = [];
  const byCid = new Map(ctx.combatants.map((c) => [c.cid, c]));
  for (const e of ctx.combatants) {
    if (e.cid === actor.cid || !e.pos || sameTeam(e, actor, byCid) || e.hp <= 0) continue;
    if (!oaEligible(e, dm)) continue;
    const reach = opportunityReach(e);
    const threat = threatCells(e.pos!, e.size, reach, ctx.cols, ctx.rows);
    let adjacent = false;
    for (const k of actorCells) {
      if (threat.has(k)) { adjacent = true; break; }
    }
    if (adjacent && !losBlocked(e.pos,actor.pos,ctx.obstacles,e.size,actor.size)) {
      const p = oaPowerOf(e);
      if (p) out.push({ enemyCid: e.cid, power: p, atIndex: 0, fromCell: { ...actor.pos } });
      else dm.push(`${e.name} 无借机威能（DM 裁决）`);
    }
  }
  if (dm.length > 0 && out.length > 0) out[0].dmNote = dm.join("；");
  return out;
}

/**
 * 同一步的每次借机独立检定。普通命中不终止移动。
 * damage 由调用方注入点数（App 统一掷）；crit 时按威能伤害表达式取最大。 */
export function settleOABatch(
  provokers: OAProvoker[],
  target: Combatant,
  ctx: TriggerCtx,
  roll: { d20: () => number; damage: (expr: string) => number },
): { results: OAResult[]; stopIndex: number | null } {
  const results: OAResult[] = [];
  for (const p of provokers) {
    const enemy = ctx.combatants.find((c) => c.cid === p.enemyCid);
    if (!enemy) continue;
    const d20 = roll.d20();
    const crit = d20 === 20;
    const fumble = d20 === 1;
    // P0-9：被标记 → 攻击非标记来源 -2（旧实现方向相反，已移除目标侧 +2）
    const markerId = enemy.condUntil?.marked?.markerId;
    const markerName = markerId ?? enemy.condUntil?.marked?.source;
    const markedPenalty =
      enemy.conditions.includes("marked") && markerName && target.cid !== markerName && (markerId || target.name !== markerName) ? 2 : 0;
    // P0-8：借机者自身的攻击骰修正（效果型 buff）一并计入
    const attackBonus = effectiveStatsOf(enemy, p.power.attack ?? 0).attack.effective - markedPenalty;
    const total = d20 + attackBonus;
    const defense = effectiveStatsOf(target)[p.power.defense].effective;
    const hit = crit || (!fumble && total >= defense);
    // 伤害：重击取最大；无伤害表达式 → 仍按注入点数（DM 手填）
    const expr = p.power.damageExpr.trim();
    const exprValid = !!expr && !!parseDiceExpr(expr);
    const raw = hit ? (crit && exprValid ? maxDamage(expr) : roll.damage(expr)) : 0;
    const dmgResult =
      raw > 0
        ? computeDamage(target, raw, { noMod:ctx.noDamageMods,type: p.power.damageType, weakened: enemy.conditions.includes("weakened") })
        : null;
    results.push({
      provoker: p,
      enemyName: enemy.name,
      d20,
      attackBonus,
      markedBonus: 0,
      markedPenalty,
      total,
      hit,
      crit,
      fumble,
      defense,
      defenseLabel: p.power.defense.toUpperCase(),
      damage: dmgResult ? dmgResult.actual : 0,
      rawDamage: raw,
      weakened:enemy.conditions.includes("weakened"),noDamageMods:ctx.noDamageMods,
      ...(p.power.damageType ? { damageType: p.power.damageType } : {}),
      applied: false,
    });
  }
  for (const r of results) r.applied = r.hit;
  return { results, stopIndex: null };
}

/** 语义化效果规格 → 可挂载效果（不含强制移动：推拉滑已在地图完成）。
 * 无效果可自动挂载 → null。含 manual 时走弹窗兜底。供触发/灵气/zone 自动结算与 App 共用。
 * source 为施放者名（标记/状态来源，随 condUntil 记录展示）。 */
export function specsToApplyTarget(c: Combatant, specs: EffectSpec[], source?: string,
  turn?: { sourceId?: string; activeId?: string }): EffectApplyTarget | null {
  const out: EffectApplyTarget = { cid: c.cid, conditions: [] };
  let has = false;
  // 批 4e：状态/标记呼出的时长 → condUntil 到期清理条目（at 按「开始/结束」映射，与详情页手动加状态一致）。
  // 条目构造统一走 engine.condUntilOf（单一事实来源：source/dur 任一存在才写，source 归属统一在此记录）。
  const stampCond = (k: ConditionKey, dur?: string, saveOn?: "end" | "start") => {
    const entry = condUntilOf(dur, source, saveOn);
    if (!entry) return;
    out.condUntil = { ...(out.condUntil ?? {}), [k]: entry };
  };
  for (const s of specs) {
    switch (s.kind) {
      case "condition":
      case "prone":
        if (s.condition && !out.conditions.includes(s.condition)) {
          out.conditions.push(s.condition);
          // P0-5：「豁免终止」写入 condUntil.saveOn，由回合边界掷豁免移除
          if (s.untilSourceEnd && !s.saveOn && turn?.sourceId && turn.activeId) {
            (out.condUntil ??= {})[s.condition] = {
              at:"end", source:turn.sourceId, phase:turn.activeId === turn.sourceId ? 2 : 1,
              dur:s.duration, untilSourceEnd:true,
            };
          } else if (s.kind === "condition" && !s.saveOn && (s.untilSourceEnd || (turn && !s.duration))) {
            (out.condUntil ??= {})[s.condition] = {at:"end", manualRemoval:true};
          } else stampCond(s.condition, s.duration, s.saveOn);
          has = true;
        }
        break;
      case "mark":
        if (!out.conditions.includes("marked")) {
          out.conditions.push("marked");
          // 标记来源：4e 需知道被谁标记（source 归属已并入 stampCond，影响状态展示与到期归属）
          stampCond("marked", s.duration);
          has = true;
        }
        break;
      case "ongoing":
        if ((s.value ?? 0) > 0) {
          out.ongoingDamage = { value: s.value!, saveOn: s.saveOn ?? "end", ...(s.type ? { type: s.type } : {}) };
          has = true;
        }
        break;
      case "regeneration":
        if (s.value !== undefined && s.value !== 0) {
          out.regeneration = s.value;
          has = true;
        }
        break;
      case "tempHp":
        if ((s.value ?? 0) > 0) {
          out.tempHp = s.value;
          has = true;
        }
        break;
      case "heal":
        if ((s.value ?? 0) > 0) {
          out.heal = s.value;
          has = true;
        }
        break;
      // 批 4c-1：buff（防御/攻击骰修正）/ grantCA（提供战斗优势）/ hidden（隐形隐蔽）→ 挂载为 ActiveEffect
      case "grantCA":
        out.effects = out.effects ?? [];
        out.effects.push({
          kind: "other",
          label: s.label ?? "提供战斗优势",
          raw: s.raw,
          grantCA: true,
          ...(s.duration || s.saveOn ? { duration: s.duration ?? (s.saveOn ? "豁免终止" : undefined) } : {}),
        });
        has = true;
        break;
      case "buff":
        // 批 5：放宽支持 dmgMods（伤害骰修正）与纯 label 描述性条目（额外伤害/支配盟友等条件性效果，挂载供 DM 参考）
        if (s.defMods || s.atkMods || s.dmgMods !== undefined || s.saveMods !== undefined || s.label) {
          out.effects = out.effects ?? [];
          out.effects.push({
            kind: "buff",
            label: s.label ?? "属性修正",
            ...(source ? {source} : {}),
            raw: s.raw,
            ...(s.defMods ? { defMods: s.defMods } : {}),
            ...(s.atkMods ? { atkMods: s.atkMods } : {}),
            ...(s.dmgMods !== undefined ? { dmgMods: s.dmgMods } : {}),
            ...(s.saveMods !== undefined ? { saveMods: s.saveMods } : {}),
            ...(s.duration || s.saveOn ? { duration: s.duration ?? (s.saveOn ? "豁免终止" : undefined) } : {}),
          });
          has = true;
        }
        break;
      case "transform":
        out.effects = out.effects ?? [];
        out.effects.push({
          kind: "other",
          label: s.label ?? "变形（改变形态）",
          raw: s.raw,
        });
        has = true;
        break;
      case "hidden":
        out.effects = out.effects ?? [];
        out.effects.push({
          kind: "other",
          label: s.label ?? "隐形",
          raw: s.raw,
          ...(s.duration || s.saveOn ? { duration: s.duration ?? (s.saveOn ? "豁免终止" : undefined) } : {}),
        });
        has = true;
        break;
      case "resist":
        // 批 4c-1 生成的无消费 kind：临时抗力。类型为占位「触发类型」（对触发的伤害类型减免，需 DM 依当期伤害类型裁决），
        // 不能静态并入 c.resistances → 挂载为带时长的效果条目供展示 / DM 按可能触发类型应用，避免静默丢弃。
        if ((s.value ?? 0) > 0) {
          out.effects = out.effects ?? [];
          out.effects.push({
            kind: "other",
            label: s.label ?? `抗力（${s.type ?? "触发类型"}）${s.value}`,
            raw: s.raw,
            ...(s.duration || s.saveOn ? { duration: s.duration ?? (s.saveOn ? "豁免终止" : undefined) } : {}),
          });
          has = true;
        }
        break;
      case "removeCondition":
        // 22 行动恢复类（特性常驻在持有者自身上，多作用于施放者自身）：回合结束时移除自身指定状态。
        // 本回合暂无对应回合末自动清除机制 → 挂载为效果条目供 DM 卸载，raw 内注明被清状态与规则来源，避免静默丢弃。
        out.effects = out.effects ?? [];
        out.effects.push({
          kind: "other",
          label: s.label ?? "行动恢复：回合结束移除自身状态",
          raw: s.raw,
          duration: "回合结束",
        });
        has = true;
        break;
      case "push":
      case "pull":
      case "slide":
      case "teleport":
      case "manual":
        break; // 地图/弹窗处理，不在此挂载
      case "auraDamage":
        // 灵气回合触发伤害：即时扣血（触发时点/阵营/重伤条件由 auraDamageTick 判断，不挂载为持久效果）
        if ((s.value ?? 0) > 0) {
          out.damage = s.value;
          if (s.type) out.damageType = s.type;
          if (s.bloodiedValue) out.damageBloodied = s.bloodiedValue;
          has = true;
        }
        break;
    }
  }
  return has ? out : null;
}

// ---------- 批 2b 预留：灵气 / zone 辅助（纯函数，未接线则零副作用） ----------

/** 灵气覆盖格：以持有者整个空间为中心、半径 radius 的填满区域（含自身占地）。
 * P0-11：可选 blocked（障碍）→ 按「持有者占地 → 覆盖格」效果线过滤，墙后格不计入灵气。 */
export function auraCellsOf(
  holder: Combatant,
  power: AttackOption,
  cols: number,
  rows: number,
  blocked?: Set<string>,
): Set<string> {
  const r = auraRadius(power.range);
  if (r === null || !holder.pos) return new Set();
  const cells = closeBurstCells(holder.pos, holder.size, r, cols, rows);
  if (!blocked || blocked.size === 0) return cells;

  const out = new Set<string>();
  for (const k of cells) {
    const [x, y] = k.split(",").map(Number);
    if (!losBlocked(holder.pos, { x, y }, blocked, holder.size)) out.add(k);
  }
  return out;
}

type AuraHit = {
  owner: Combatant; power: AttackOption; target: Combatant;
  eff: EffectApplyTarget | null; passive: boolean; raw: string;
};

/** 范围与事件由调用方确认。这里只绑定阵营、条件和目标，绝不把描述性旧规格当作效果。 */
function auraHit(owner: Combatant, power: AttackOption, target: Combatant, byCid: Map<string,Combatant>,
  spec: Exclude<ReturnType<typeof readAura>, {mode:"phase"}>, current?:string): AuraHit | undefined {
  if (target.hp <= 0 || owner.cid === target.cid) return;
  const hit = {owner, power, target, raw:spec.raw, passive:false};
  if (spec.mode === "manual") return {...hit, eff:null};
  if (spec.target !== "any" && sameTeam(owner,target,byCid) !== (spec.target === "ally")) return;
  const eligible = matchesAuraCondition(spec,target);
  if (eligible === false) return;
  if (eligible == null) return {...hit, eff:null};
  const passive = spec.effect.kind !== "damage" && spec.effect.duration === "inside";
  return {...hit, passive, eff:auraPayload(owner, power, target, spec, current)};
}

export function auraEffectTargets(holder: Combatant, power: AttackOption, target = holder,
  spec: ReturnType<typeof readAura> = readAura(power,holder.name), current?:string): EffectApplyTarget | null {
  if (spec.mode !== "auto" || !matchesAuraCondition(spec,target)) return null;
  return auraPayload(holder,power,target,spec,current);
}

function auraPayload(holder: Combatant, power: AttackOption, target: Combatant, spec: AuraSpec, current?:string): EffectApplyTarget {
  const effect = spec.effect;
  const base: EffectApplyTarget = {cid:target.cid, conditions:[]};
  if (effect.kind === "damage") return {...base, damage:effect.amount, damageType:effect.type};
  if (effect.kind === "condition") return auraStatusTarget(holder,power,target,effect,current);
  const checks = effect.checks.map(k=>k === "attack" ? "攻击骰" : DEFENSE_LABEL[k]).join("、");
  const label = holder.name+"【"+power.name+"】"+checks+fmtMod(effect.value);
  const inside = effect.duration === "inside";
  const duration = inside ? "灵气内" : effect.duration === "ownerEnd" ? "直到持有者回合结束" : "直到目标回合结束";
  return {...base, effects:[{
    kind:"buff", label:label+"（"+duration+"）", source:holder.name+"【"+power.name+"】", raw:spec.raw, duration,
    aura:{ownerCid:holder.cid, powerKey:power.key},
    ...(effect.power ? {bonusType:"power"} : {}),
    ...(effect.checks.includes("attack") ? {atkMods:effect.value}
      : {defMods:Object.fromEntries(effect.checks.map(k=>[k,effect.value]))}),
    ...(!inside ? {manualTimer:{source:holder.cid,owner:effect.duration === "ownerEnd" ? holder.cid : target.cid,
      at:"end",skip:false}} : {}),
  }]};
}

function listeners(spec: ReturnType<typeof readAura>, event: "ownerStart" | "enter") {
  if (spec.mode === "auto") return auraRules(spec).filter(r => r.events.includes(event));
  return spec.mode === "manual" && spec.event === event ? [spec] : [];
}

/** zone 对范围内棋子结算（trigger=enter/start/end 时调用）：
 * auto → applyEffectToCombatant 返回新副本；manual → 返回需 DM 裁决的棋子列表。不突变入参。 */
export function zoneTickEffects(
  z: Zone,
  combatants: Combatant[],
): { auto: Combatant[]; manual: Combatant[] } {
  const cells = zoneCellsOf(z);
  const inside = affectedIn(combatants, cells);
  const auto: Combatant[] = [];
  const manual: Combatant[] = [];
  for (const c of inside) {
    if (z.effect.kind === "auto") {
      auto.push(applyEffectToCombatant(c, { ...z.effect.target, cid: c.cid }));
    } else {
      manual.push(c);
    }
  }
  return { auto, manual };
}

// ---------- 批 2b-1：灵气 / zone 进入检测（纯函数，供落子副作用与回合开始接线） ----------

/** 移动占格差集：从 from 移动到 to 后「新进入」的格（旧占格不再计入）。 */
export function enterCellsOf(from: Point, to: Point, size: number): Set<string> {
  const oldSet = new Set<string>();
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) oldSet.add(from.x + dx + "," + (from.y + dy));
  }
  const out = new Set<string>();
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const k = to.x + dx + "," + (to.y + dy);
      if (!oldSet.has(k)) out.add(k);
    }
  }
  return out;
}

/** 移动后新进入的 zone（trigger=enter 且新占格覆盖其格；不突变入参） */
export function zoneEnterDetect(from: Point, to: Point, size: number, zones: Zone[]): Zone[] {
  const entered = enterCellsOf(from, to, size);
  return zonesAt(zones, entered).filter((z) => z.trigger === "enter");
}

/** 占地从完全在外到至少一格在内，只在跨越边界时触发。 */
export function auraEnterDetect(
  mover: Combatant,
  from: Point,
  to: Point,
  combatants: Combatant[],
  cols: number,
  rows: number,
  blocked?: Set<string>,
  current = mover.cid,
): AuraHit[] {
  const out: AuraHit[] = [];
  const byCid = new Map(combatants.map(c=>[c.cid,c]));
  for (const c of combatants) {
    if (c.cid === mover.cid || !c.pos || c.hp <= 0) continue;
    for (const power of c.attacks ?? []) {
      if (power.kind !== "aura" || auraRadius(power.range) === null) continue;
      const rules = listeners(readAura(power,c.name),"enter");
      if (!rules.length) continue;
      const cells = auraCellsOf(c, power, cols, rows, blocked);
      if (spaceIntersects(from,mover.size,cells) || !spaceIntersects(to,mover.size,cells)) continue;
      for (const rule of rules) {
        const hit = auraHit(c,power,mover,byCid,rule,current);
        if (hit) out.push(hit);
      }
    }
  }
  return out;
}

/** 持有者回合开始，按灵气、目标逐条返回。检定只读取范围内常驻修正。 */
export function auraTurnStartTick(
  holder: Combatant,
  combatants: Combatant[],
  cols: number,
  rows: number,
  blocked?: Set<string>,
): AuraHit[] {
  const hits: AuraHit[] = [];
  if (!holder.pos || holder.hp <= 0) return hits;
  const byCid = new Map(combatants.map((c) => [c.cid, c]));
  for (const power of holder.attacks ?? []) {
    if (power.kind !== "aura" || auraRadius(power.range) === null) continue;
    const rules = listeners(readAura(power,holder.name),"ownerStart");
    if (!rules.length) continue;
    const cells = auraCellsOf(holder,power,cols,rows,blocked);
    for (const target of affectedIn(combatants,cells,holder.cid)) {
      for (const rule of rules) {
        const hit = auraHit(holder,power,target,byCid,rule,holder.cid);
        if (hit) hits.push(hit);
      }
    }
  }
  return hits;
}

/** 范围投影不落盘。定时灵气离开范围后继续计时，但来源死亡或移除时随本次写入清理。
 * 没有归属的旧效果不参与清理。 */
export function withoutExpiredAuras(combatants: Combatant[]) {
  if (!combatants.some(c => c.effects?.some(e => e.aura))) return combatants;
  const owners = new Set(combatants.filter(c => !isDead(c)).map(c => c.cid));
  let changed = false;
  const result = combatants.map(c => {
    if (!c.effects?.some(e => e.aura)) return c;
    const effects = c.effects.filter(e => !e.aura || (!isRangeEffect(e) && owners.has(e.aura.ownerCid)));
    // 普通同名状态可能先豁免或到期。仍在计时的灵气保留自己的可见状态。
    if (effects.length === c.effects.length && !effects.some(e=>{
      const status = e.aura?.status;
      return status && status!=="grantCA" && !c.conditions.includes(status);
    })) return c;
    changed = true;
    return withAuraEffects(c,effects);
  });
  return changed ? result : combatants;
}

/** 卡面与检定共享。范围修正随持有者和目标的可撤回位置、生命及墙体重建。 */
export function auraCheckView(combatants: Combatant[], cols: number, rows: number, blocked: Set<string>) {
  combatants = withoutExpiredAuras(combatants);
  const view = new Map<string,Combatant>();
  for (const owner of combatants) {
    if (!owner.attacks?.some(p=>p.kind === "aura")) continue;
    for (const hit of auraTurnStartTick(owner,combatants,cols,rows,blocked)) {
      if (!hit.passive || !hit.eff) continue;
      const target = view.get(hit.target.cid) ?? hit.target;
      view.set(target.cid,applyEffectToCombatant(target,hit.eff));
    }
  }
  return view.size ? combatants.map(c=>view.get(c.cid) ?? c) : combatants;
}

// ---------- 批 7：阶段检查 · 效应触发器接口（灵光 + 反应类威能统一触发） ----------

/** EffectSpec.trigger（start/end/enter）→ 战斗阶段（BattlePhase）映射；enter 由移动时点独立处理，返回 null。 */
export function specTriggerPhase(trigger?: EffectSpec["trigger"]): BattlePhase | null {
  if (trigger === "start") return "turnStart";
  if (trigger === "end") return "turnEnd";
  return null;
}

/** 反应威能触发阶段分类：从「触发：」原文判定——
 * 含「借机」→ oa（由借机系统承接）；含「命中」→ hit（被命中反应，自动结算）；
 * 含「开始其回合/开始回合」→ turnStart；含「结束其回合/结束回合」→ turnEnd；
 * 其余（「攻击你」中断类、「受到X伤害」类、无时点）→ null（DM 裁决，避免错误时点）。 */
export function immediateTriggerPhase(power: AttackOption): BattlePhase | "oa" | null {
  // 仅有触发关键词不能证明时点、对象和使用条件已满足。
  if (power.triggerAction) return null;
  const t = power.trigger ?? "";
  if (/借机/.test(t)) return "oa";
  if (/命中/.test(t)) return "hit";
  if (/开始其回合|开始回合/.test(t)) return "turnStart";
  if (/结束其回合|结束回合/.test(t)) return "turnEnd";
  return null;
}

/** 两棋子占格间的最小切比雪夫距离（1=邻接；任一无位置 → Infinity） */
function spaceDist(a: Combatant, b: Combatant): number {
  if (!a.pos || !b.pos) return Infinity;
  let min = Infinity;
  for (let dy = 0; dy < (a.size ?? 1); dy++) {
    for (let dx = 0; dx < (a.size ?? 1); dx++) {
      for (let py = 0; py < (b.size ?? 1); py++) {
        for (let px = 0; px < (b.size ?? 1); px++) {
          const d = Math.max(Math.abs(a.pos.x + dx - (b.pos.x + px)), Math.abs(a.pos.y + dy - (b.pos.y + py)));
          if (d < min) min = d;
        }
      }
    }
  }
  return min;
}

/** 反应威能触发的位置条件轻量判定：触发原文含「邻近」→ 邻接；含「离此X格内」→ 距离 ≤ X；否则放行。 */
export function immediateRangeOk(triggerText: string, owner: Combatant, target: Combatant): boolean {
  if (/邻近/.test(triggerText)) return spaceDist(owner, target) <= 1;
  const m = triggerText.match(/离此[^，。；]{0,6}?(\d+)格内/);
  if (m) return spaceDist(owner, target) <= parseInt(m[1], 10);
  return true;
}

/**
 * 阶段检查（核心接口）：target 处于战斗阶段 phase（回合开始/回合结束/被命中）时，
 * 收集当前影响它的全部效应触发：
 * 1. 灵气回合触发——遍历所有持有者灵气（spec.trigger 与 phase 匹配、灵气格覆盖、阵营/重伤条件通过），
 *    返回**数组**（同一时点多个持有者的全部命中载荷，修复多重灵气叠加只结算一者的缺陷）。
 * 2. 反应威能（immediate）——`immediateTriggerPhase(power) === phase` 且位置条件满足（供回合边界类触发提示 DM 裁决）。
 * auraCondition 中 ownerTrigger（持有者回合开始侧）在此跳过，由 ownerTriggerCheck 承接。
 * 不突变入参；伤害/治疗/状态挂载由调用方 apply。 */
export function phaseTriggerCheck(
  phase: BattlePhase,
  target: Combatant,
  combatants: Combatant[],
  cols: number,
  rows: number,
  blocked?: Set<string>,
  onUnknownTarget?: (owner:Combatant, power:AttackOption)=>void,
): PhaseTriggerHit[] {
  const out: PhaseTriggerHit[] = [];
  if (!target.pos || target.hp <= 0) return out;
  const byCid = new Map(combatants.map((c) => [c.cid, c]));
  for (const h of combatants) {
    if (h.cid === target.cid || !h.pos || h.hp <= 0) continue;
    // --- 灵气回合触发 ---
    for (const power of h.attacks ?? []) {
      if (power.kind !== "aura" || auraRadius(power.range) === null) continue;
      // 旧存档可能仍有从复合句截出的局部伤害，不允许绕过整句裁决。
      const reading = readAura(power,h.name);
      if (reading.mode === "manual") continue;
      let unknown = false;
      const specs = reading.mode === "auto" ? targetPhaseEffects(reading,target,rule=>{
        if (phase === "hit" || !rule.events.includes(phase === "turnStart" ? "targetStart" : "targetEnd")) return;
        if (rule.target === "any" || sameTeam(target,h,byCid) === (rule.target === "ally")) unknown = true;
      }) : power.effectSpecs;
      if (!unknown && !specs?.length) continue;
      const cells = auraCellsOf(h, power, cols, rows, blocked);
      if (affectedIn([target], cells, h.cid).length === 0) continue; // target 的占格与灵气格相交
      if (unknown) onUnknownTarget?.(h,power);
      if (!specs?.length) continue;
      const bloodied = h.hp > 0 && h.hp <= h.bloodied;
      for (const spec of specs) {
        if (spec.kind !== "auraDamage" && spec.kind !== "auraHeal" && spec.kind !== "auraOngoing" && spec.kind !== "auraCondition") continue;
        if (spec.ownerTrigger) continue; // 持有者侧检查承接
        if (specTriggerPhase(spec.trigger) !== phase) continue;
        if (spec.faction === "enemy" && sameTeam(target, h, byCid)) continue; // 「敌人」排除同队
        if (spec.faction === "ally" && !sameTeam(target, h, byCid)) continue; // 「盟友」排除异队
        if (spec.bloodiedOnly && !bloodied) continue; // 前置「在该X重伤期间」持有者须重伤
        switch (spec.kind) {
          case "auraDamage": {
            const dmg = spec.bloodiedValue && bloodied ? spec.bloodiedValue : (spec.value ?? 0);
            if (dmg <= 0) continue;
            out.push({ kind: "auraDamage", owner: h, power, spec, target, dmg, ...(spec.type ? { type: spec.type } : {}), bloodied });
            break;
          }
          case "auraHeal": {
            if (spec.targetBloodied && !(target.hp > 0 && target.hp <= target.bloodied)) continue; // 目标须重伤
            const heal = spec.value ?? 0;
            if (heal <= 0) continue;
            out.push({ kind: "auraHeal", owner: h, power, spec, target, heal, targetBloodied: !!spec.targetBloodied });
            break;
          }
          case "auraOngoing": {
            const value = spec.value ?? 0;
            if (value <= 0) continue;
            out.push({
              kind: "auraOngoing",
              owner: h,
              power,
              spec,
              target,
              value,
              ...(spec.type ? { type: spec.type } : {}),
              saveOn: spec.saveOn ?? "end",
              bloodied,
            });
            break;
          }
          case "auraCondition": {
            const status = spec.grantCA ? "grantCA" : spec.condition;
            if (!status) continue;
            const end = spec.expires === "end";
            const auraEffect = reading.mode === "auto" ? auraStatusTarget(h,power,target,{
              kind:"condition", status, duration:spec.expiryOwner ? (end ? "ownerEnd" : "ownerStart")
                : (end ? "targetEnd" : "targetStart"),
            },target.cid) : undefined;
            out.push({
              kind: "auraCondition",
              auraEffect,
              owner: h,
              power,
              spec,
              target,
              condition: spec.condition,
              expires: spec.expires ?? "start",
              expiryOwner: spec.expiryOwner === true,
              ...(spec.note ? { note: spec.note } : {}),
            });
            break;
          }
        }
      }
    }
    // --- 反应威能（immediate；命中类由 hitReactionDetect 经借机结算条自动结算，此处承接回合边界类供 DM 裁决提示） ---
    for (const power of h.attacks ?? []) {
      if (power.kind !== "immediate") continue;
      if (immediateTriggerPhase(power) !== phase) continue;
      if (!immediateRangeOk(power.trigger ?? "", h, target)) continue;
      if (/敌人/.test(power.trigger ?? "") && sameTeam(target, h, byCid)) continue;
      if (/盟友/.test(power.trigger ?? "") && !sameTeam(target, h, byCid)) continue;
      out.push({ kind: "immediate", owner: h, power, target });
    }
  }
  return out;
}

/** 持有者回合开始侧检查（批 7/17b-6）：holder 的灵气中 ownerTrigger 的 auraCondition 效果，
 * 对灵气内满足阵营的存活目标各返回一条触发（「任何在该X回合开始时位于该灵气内的敌人被标记…」）。
 * 不突变入参；状态与到期信息由调用方 applyAuraCondition 应用（source=holder，phase=1：下回合边界到期）。 */
export function ownerTriggerCheck(
  holder: Combatant,
  combatants: Combatant[],
  cols: number,
  rows: number,
  blocked?: Set<string>,
): PhaseTriggerHit[] {
  const out: PhaseTriggerHit[] = [];
  if (!holder.pos || holder.hp <= 0) return out;
  for (const power of holder.attacks ?? []) {
    if (power.kind !== "aura" || auraRadius(power.range) === null) continue;
    const specs = (power.effectSpecs ?? []).filter((s) => s.kind === "auraCondition" && s.ownerTrigger);
    if (specs.length === 0 || readAura(power,holder.name).mode !== "phase") continue;
    const cells = auraCellsOf(holder, power, cols, rows, blocked);
    const byCid = new Map(combatants.map((c) => [c.cid, c]));
    const inside = affectedIn(combatants, cells, holder.cid).filter((c) => {
      if (c.hp <= 0) return false;
      for (const spec of specs) {
        if (spec.faction === "enemy" && sameTeam(c, holder, byCid)) return false;
        if (spec.faction === "ally" && !sameTeam(c, holder, byCid)) return false;
      }
      return true;
    });
    for (const t of inside) {
      for (const spec of specs) {
        if (!spec.condition) continue;
        out.push({
          kind: "auraCondition",
          owner: holder,
          power,
          spec,
          target: t,
          condition: spec.condition,
          expires: spec.expires ?? "start",
          expiryOwner: spec.expiryOwner === true,
          ...(spec.note ? { note: spec.note } : {}),
        });
      }
    }
  }
  return out;
}

/** 被命中反应检测（批 7）：victim 被命中后，收集其 immediate「被命中」威能（自带攻击线）。
 * 返回 OAProvoker 结构以复用 settleOABatch 统一掷骰（enemyCid=victim.cid=反应者、atIndex=0）；
 * 近战威能要求 attacker 位于威胁格内，否则 DM 标注；不突变入参。 */
export function hitReactionDetect(victim: Combatant, attacker: Combatant, ctx: TriggerCtx): OAProvoker[] {
  const out: OAProvoker[] = [];
  const dm: string[] = [];
  if (!victim.pos || !attacker.pos || victim.hp <= 0) return out;
  if (!oaEligible(victim, dm)) return out;
  const powers = (victim.attacks ?? []).filter(
    (a) => a.kind === "immediate" && a.attack !== null && immediateTriggerPhase(a) === "hit",
  );
  for (const p of powers) {
    const reach = reachOf(p);
    if (reach > 0) {
      const threat = threatCells(victim.pos, victim.size, reach, ctx.cols, ctx.rows);
      if (!spaceIntersects(attacker.pos, attacker.size, threat)) {
        dm.push(`${victim.name} 的【${p.name}】超出射程（DM 裁决）`);
        continue;
      }
    }
    out.push({ enemyCid: victim.cid, power: p, atIndex: 0, fromCell: { ...victim.pos } });
  }
  if (dm.length > 0 && out.length > 0) out[0].dmNote = dm.join("；");
  return out;
}

/** 借机/被命中反应伤害的纯结算（阶段 0 重构，抽自 App.applyOaTo）：对 victim 逐一应用「实际生效」的借机伤害，
 * 累积到新副本并做死亡判定，返回逐项命中信息供 App 写日志/发 battleBus 事件。不触达 React 状态 / 事件 / 日志。
 * - hits：各命中的 {amount, enemyName, provoker, rollText(完整命中描述)}；
 * - died：结算后是否死亡（怪物/召唤兽由 App 决定离场与级联）。 */
export function applyOaDamage(victim: Combatant, results: OAResult[], kind: "oa" | "reaction", damageOpts?: DamageOpts): {
  next: Combatant;
  hits: { amount: number; enemyName: string; provoker: OAProvoker; rollText: string }[];
  died: boolean;
} {
  let next = { ...victim };
  const hits: { amount: number; enemyName: string; provoker: OAProvoker; rollText: string }[] = [];
  for (const r of results) {
    if (!r.applied || (r.rawDamage??r.damage) <= 0) continue;
    // 只走一次目标侧管线：rawDamage 未修正 + 类型；无 rawDamage（旧数据）回退到已修正的 damage
    const {result}=dealDamageDetailed(next,r.rawDamage??r.damage,r.rawDamage!==undefined?
      {...damageOpts,type:r.damageType,weakened:r.weakened??damageOpts?.weakened,noMod:damageOpts?.noMod??r.noDamageMods}
      :{noMod:true});
    if(result.actual<=0)continue;
    // 与 App 原文案逐字一致：reaction 含【威能名】，oa 不含
    const actionPre = kind === "reaction" ? `被命中反应【${r.provoker.power.name}】` : `借机攻击`;
    const rollText =
      `${r.enemyName} 对 ${victim.name} ${actionPre}：d20 ${r.d20} ${fmtMod(r.attackBonus)} = ${r.total} vs ${r.defenseLabel} ${r.defense}，命中 ${result.actual} 点伤害（HP ${next.hp}/${next.maxHp}）。`;
    hits.push({ amount: result.actual, enemyName: r.enemyName, provoker: r.provoker, rollText });
  }
  return { next, hits, died: isDead(next) };
}
