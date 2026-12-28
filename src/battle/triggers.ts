// 批 2-2：触发系统纯函数层（借机双触发源 + zone 辅助）
// 借机：移动离开威胁格 / 使用远程/区域威能时被邻接敌人借机。
// 约定：全部纯函数、不突变入参；骰子经参数注入（d20 返回 1..20，damage 返回掷骰点数）。
// 复用 engine 的 reachCells/closeBurstCells/affectedIn/centerOf/parseRange/computeDamage/threatCells/threatReachOf
// 与 resolve 的 applyEffectToCombatant。
import {chooseHitDamage,type HitContext} from "./hitState";
import type { AttackOption, BattlePhase, Combatant, ConditionKey, EffectApplyTarget, EffectSpec, Zone } from "../types";
import {
  affectedIn,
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
  tokenDistance,
  zoneCellsOf,
  zonesAt,
  type DamageOpts,
  type Point,
} from "../engine";
import { applyEffectToCombatant,packetDetailText } from "./resolve";
import {initialAttackBonus,riderRoll} from "../attackDamagePreview";
import { effectiveStatsOf } from "./effectiveStats";
import { maxDamage, parseDiceExpr } from "../dice";
export { turnResponses } from "./turnResponse";

/** 触发检测上下文（不变数据；App 每次调用时从当前状态装配） */
export interface TriggerCtx {
  mode?:HitContext["mode"];
  fog?:HitContext["fog"];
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
  /** MOV-14 的来源距离，供借机面板与日志复核。 */
  opportunityReach?: number;
  /** DM 裁决标注（目盲/被支配等无法自动判定的敌人） */
  dmNote?: string;
}

/** 一次借机结算结果 */
export interface OAResult {
  damageReason?:string;
  damageExpr?:string;
  coverage?:"partial";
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
  damagePackets?: {raw:number;damageType?:string}[];
  weakened?:boolean;
  noDamageMods?:boolean;
  /** 伤害类型（与 rawDamage 配套） */
  damageType?: string;
  /** 命中并结算效果。未命中也消耗动作。 */
  applied: boolean;
}

/** 借机威能选择：优先 kind=immediate 且 trigger 含「借机」条目；回退近战基本攻击；无 → null（DM 裁决）。 */
export function oaPowerOf(c: Pick<Combatant, "attacks">): AttackOption | null {
  const attacks = (c.attacks ?? []).filter(a=>!a.triggerAction && !a.usageReview &&
    !a.charge && !a.teleports && !a.bonusDamage && !a.requirements?.length && !a.criticalReview);
  const imm = attacks.find((a) => a.kind === "immediate" && (a.trigger ?? "").includes("借机") && a.attack !== null);
  if (imm) return imm;
  // 明示的怪物基本攻击优先。借机条只结算伤害，不能遗漏位移或附效。
  const basic=attacks.find(a=>a.monsterSource && a.basicMode==="melee" && a.kind==="standard" && a.attack!==null);
  if (basic?.damageReplacement) {
    if (basic.shiftBefore || basic.shiftAfter || basic.targetZone || basic.effectSpecs?.length ||
        basic.multiHits || basic.trigger || basic.freq!=="随意" || basic.roundLimit) return null;
    return basic;
  }
  // 兼容旧的无空格近战条目，不将普通威能提升为基本攻击。
  const melee = attacks
    .filter((a) => (!a.monsterSource || a.kind === "standard") && a.attack !== null && !a.shiftBefore &&
      /^近战\d+/.test(a.range ?? ""))
    .sort((a, b) => (reachOf(a) - reachOf(b)));
  return melee[0] ?? null;
}

function reachOf(a: AttackOption): number {
  const m = (a.range ?? "").match(/近战\s*(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

/** 扩展借机只选够得着该占地的随意近战基本攻击，不能借用其他威能的距离。 */
function opportunityPower(e:Combatant, reach:number, pos:Point, size:number) {
  if (reach===1) return oaPowerOf(e);
  const distance=tokenDistance(e.pos!,e.size,pos,size);
  return e.attacks.find(a=>{
    const source=a.monsterSource;
    return source && !a.charge && !a.requirements?.length && !a.criticalReview &&
      !a.shiftBefore && !a.shiftAfter && !a.teleports && !a.targetZone && !(a.damageReplacement && a.effectSpecs?.length) &&
      e.rawText?.slice(source.start,source.end).split("</div>",1)[0].includes("{{$:/dnd/images/meleebasic}}") &&
      a.kind==="standard" && a.freq==="随意" && !a.trigger && !a.triggerAction && !a.usageReview && !a.roundLimit &&
      a.attack!=null && Number(/^近战\s*(\d+)$/.exec(a.range)?.[1])>=distance;
  }) ?? null;
}

function opportunity(e:Combatant,reach:number,pos:Point,size:number,atIndex:number,dm:string[]):OAProvoker | undefined {
  const power=opportunityPower(e,reach,pos,size);
  if (!power) {
    dm.push(e.name+" 无可用借机威能，需 DM 裁决");
    return;
  }
  return {enemyCid:e.cid,power,atIndex,fromCell:{...pos},...(reach>1?{opportunityReach:reach}:{})};
}

export function opportunityLabel(p:OAProvoker) {
  return p.opportunityReach ? "威胁触及 "+p.opportunityReach+" 格 · "+p.power.name+" · " : "";
}

/** 敌人能否自动结算借机 */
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
export function spaceIntersects(pos: Point, size: number, threat: Set<string>): boolean {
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
    const reach = threatReachOf(e);
    const threat = threatCells(e.pos!, e.size, reach, ctx.cols, ctx.rows);
    let prevSpace = mover.pos;
    let prevHit = spaceIntersects(prevSpace, mover.size, threat);
    for (let i = 0; i < path.length; i++) {
      const next = path[i];
      const nextHit = spaceIntersects(next, mover.size, threat);
      if (prevHit && !losBlocked(e.pos!,prevSpace,ctx.obstacles,e.size,mover.size) && (prevSpace.x !== next.x || prevSpace.y !== next.y)) {
        const candidate=opportunity(e,reach,prevSpace,mover.size,i,dm);
        if (candidate) {
          out.push(candidate);
          break;
        }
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
  if (power.noOpportunity || power.secondaryOf) return []; // 同一威能只在宣告时检查一次借机
  const provokes=(range:string)=>["ranged","area"].includes(parseRange(range).type);
  if (power.referenceSegments?.length
    ? !power.referenceSegments.some(s=>!s.noOpportunity && provokes(s.range))
    : !provokes(power.range)) return [];
  if (!actor.pos) return [];
  const actorCells = occupiedCells(actor);
  const out: OAProvoker[] = [];
  const dm: string[] = [];
  const byCid = new Map(ctx.combatants.map((c) => [c.cid, c]));
  for (const e of ctx.combatants) {
    if (e.cid === actor.cid || !e.pos || sameTeam(e, actor, byCid) || e.hp <= 0) continue;
    if (!oaEligible(e, dm)) continue;
    const reach = threatReachOf(e);
    const threat = threatCells(e.pos!, e.size, reach, ctx.cols, ctx.rows);
    let adjacent = false;
    for (const k of actorCells) {
      if (threat.has(k)) { adjacent = true; break; }
    }
    if (adjacent && !losBlocked(e.pos,actor.pos,ctx.obstacles,e.size,actor.size)) {
      const candidate=opportunity(e,reach,actor.pos,actor.size,0,dm);
      if (candidate) out.push(candidate);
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
  roll: { d20: () => number; damage: (expr: string) => number; ruling?:boolean },
): { results: OAResult[]; stopIndex: number | null } {
  const results: OAResult[] = [];
  for (const p of provokers) {
    const enemy = ctx.combatants.find((c) => c.cid === p.enemyCid);
    if (!enemy) continue;
    const d20 = roll.d20();
    const natural = d20 === 20;
    const fumble = d20 === 1;
    // P0-9：被标记 → 攻击非标记来源 -2（旧实现方向相反，已移除目标侧 +2）
    const markerId = enemy.condUntil?.marked?.markerId;
    const markerName = markerId ?? enemy.condUntil?.marked?.source;
    const markedPenalty =
      enemy.conditions.includes("marked") && markerName && target.cid !== markerName && (markerId || target.name !== markerName) ? 2 : 0;
    // P0-8：借机者自身的攻击骰修正（效果型 buff）一并计入
    const stats = effectiveStatsOf(enemy,initialAttackBonus(p.power,enemy),{...p.power,opponent:target});
    const attackBonus = stats.attack.effective - markedPenalty;
    const total = d20 + attackBonus;
    const defense = effectiveStatsOf(target,0,{...p.power,opponent:enemy})[p.power.defense].effective;
    const hit = natural || (!fumble && total >= defense);
    const crit = hit && d20 >= (p.power.criticalFrom??20);
    // 伤害：重击取最大；无伤害表达式 → 仍按注入点数（DM 手填）
    const choice=hit ? chooseHitDamage(p.power,enemy,target,{...ctx,mode:ctx.mode??"opportunity"},roll.ruling) : undefined;
    const expr = choice?.expr?.trim()??"";
    const exprValid = !!expr && !!parseDiceExpr(expr);
    const rolled = !hit || choice?.coverage==="partial" ? 0 : crit && exprValid
      ? p.power.rollCritical && p.power.critExpr ? roll.damage(p.power.critExpr) : maxDamage(p.power.critExpr || expr)
      : roll.damage(expr);
    const raw = hit && exprValid ? Math.max(0,rolled+stats.damage.delta) : rolled;
    const extra=hit && !choice?.coverage && riderRoll(p.power,crit,false,expr=>roll.damage(expr));
    const packets=[{raw,damageType:p.power.damageType}];
    if (extra) for (const part of extra.parts??[extra]) packets.push({raw:part.value,damageType:part.type});
    const damage=packets.reduce((sum,part)=>part.raw<=0 ? sum : sum+computeDamage(target,part.raw,
      {noMod:ctx.noDamageMods,type:part.damageType,weakened:enemy.conditions.includes("weakened")}).actual,0);
    results.push({
      provoker: p,
      ...(choice?.reason ? {damageReason:choice.reason,damageExpr:choice.expr,coverage:choice.coverage} : {}),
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
      damage,rawDamage:raw+(extra ? extra.value : 0),
      ...(extra ? {damagePackets:packets} : {}),
      weakened:enemy.conditions.includes("weakened"),noDamageMods:ctx.noDamageMods,
      ...(p.power.damageType ? { damageType: p.power.damageType } : {}),
      applied: false,
    });
  }
  for (const r of results) r.applied = r.hit && r.coverage!=="partial";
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
    if (turn?.sourceId) entry.appliedBy=turn.sourceId;
    out.condUntil = { ...(out.condUntil ?? {}), [k]: entry };
  };
  for (const s of specs) {
    const endOwner=s.untilTargetEnd ? c.cid : s.untilSourceEnd ? turn?.sourceId : undefined;
    const timer=s.grab?.expires;
    const owner=timer?.subject==="source"?turn?.sourceId:undefined;
    const grabDeadline=s.grab ? {
      at:timer?.at??s.saveOn??"end" as const,appliedBy:turn?.sourceId,source:owner,
      escapeDC:s.grab.escapeDC,manualRemoval:!timer && !s.saveOn,
      phase:timer?.at==="end" && (owner??out.cid)===turn?.activeId ? 2 as const : 1 as const,
      dur:[s.duration??(s.saveOn?"与持续伤害共同豁免终止":"直到擒抱结束"),
        s.grab.escapeDC?"挣脱 DC"+s.grab.escapeDC:""].filter(Boolean).join("，"),
    } : undefined;
    switch (s.kind) {
      case "condition":
      case "prone":
        if (s.condition && !out.conditions.includes(s.condition)) {
          out.conditions.push(s.condition);
          // P0-5：「豁免终止」写入 condUntil.saveOn，由回合边界掷豁免移除
          if (grabDeadline && s.condition==="grabbed") {
            (out.condUntil??={}).grabbed={...grabDeadline,saveOn:s.saveOn};
          } else if (s.untilGrabEnd) {
            (out.condUntil??={})[s.condition]={at:"end",appliedBy:turn?.sourceId,
              untilGrabEnd:true,manualRemoval:true,dur:s.duration};
          } else if (s.sharedSave && s.saveOn) {
            (out.condUntil??={})[s.condition]={at:s.saveOn,saveOn:s.saveOn,appliedBy:turn?.sourceId,
              sharedSave:true,saveGroup:JSON.stringify([turn?.sourceId,s.sharedSave]),dur:"共同豁免终止"};
          } else if (s.untilNonAdjacentStart && turn?.sourceId) {
            (out.condUntil??={})[s.condition]={at:"start",appliedBy:turn.sourceId,untilNonAdjacentStart:true,dur:s.duration};
          } else if (endOwner && !s.saveOn && turn?.activeId) {
            (out.condUntil ??= {})[s.condition] = {
              at:"end", source:endOwner, phase:turn.activeId === endOwner ? 2 : 1,
              dur:s.duration, ...(s.untilTargetEnd ? {untilTargetEnd:true,appliedBy:turn.sourceId} : {untilSourceEnd:true}),
            };
          } else if (s.kind === "condition" && !s.saveOn && (s.untilTargetEnd || s.untilSourceEnd || (turn && !s.duration))) {
            (out.condUntil ??= {})[s.condition] = {at:"end", manualRemoval:true};
          } else stampCond(s.condition, s.duration, s.saveOn);
          has = true;
        }
        break;
      case "mark":
        if (!out.conditions.includes("marked")) {
          out.conditions.push("marked");
          // 标记来源：4e 需知道被谁标记（source 归属已并入 stampCond，影响状态展示与到期归属）
          if(s.untilSourceEnd && turn?.sourceId && turn.activeId) {
            (out.condUntil??={}).marked={at:"end",source:turn.sourceId,markerId:turn.sourceId,
              phase:turn.sourceId===turn.activeId?2:1,dur:s.duration,untilSourceEnd:true};
          } else stampCond("marked", s.duration);
          has = true;
        }
        break;
      case "ongoing":
        if ((s.value ?? 0) > 0) {
          out.ongoingDamage = { value: s.value!, saveOn: s.saveOn ?? (grabDeadline || s.untilGrabEnd?"grabEnd":"end"),
            ...(s.type ? { type: s.type } : {}),
            ...(s.untilGrabEnd ? {sourceId:turn?.sourceId} : {}),
            ...(grabDeadline?{grabDeadline:{...grabDeadline,manualRemoval:!timer}}:{}),
            ...(s.linkedCondition ? {linkedCondition:s.linkedCondition,sourceId:turn?.sourceId} : {}),
            ...(s.failures ? {failures:s.failures,sourceId:turn?.sourceId} : {}) };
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
      case "prohibit":
      case "grantCA": {
        const id=turn?.sourceId;
        const timer=s.untilSourceEnd && id ? {source:id,owner:id,at:"end" as const,skip:turn?.activeId===id} : undefined;
        out.effects = out.effects ?? [];
        out.effects.push({
          kind: "other",
          label: s.label ?? "提供战斗优势",
          raw: s.raw,
          ...(s.kind==="prohibit" ? {prohibit:s.prohibit} : {grantCA:true,...(s.sourceOnly ? {advantageFor:id} : {})}),
          ...(timer ? {manualTimer:timer,source:id} : {}),
          ...(s.duration || s.saveOn ? { duration: s.duration ?? (s.saveOn ? "豁免终止" : undefined) } : {}),
        });
        has = true;
        break;
      }
      case "buff":
        // 批 5：放宽支持 dmgMods（伤害骰修正）与纯 label 描述性条目（额外伤害/支配盟友等条件性效果，挂载供 DM 参考）
        if (s.defMods || s.atkMods || s.dmgMods !== undefined || s.saveMods !== undefined || s.label) {
          out.effects = out.effects ?? [];
          out.effects.push({
            kind: "buff",
            label: s.label ?? "属性修正",
            ...(endOwner && turn?.sourceId ? {source:turn.sourceId,
              manualTimer:{source:turn.sourceId,owner:endOwner,at:"end",skip:turn.activeId===endOwner}}
              : source ? {source} : {}),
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
        // 自身形态需先核对选项和费用，不向命中目标挂载。
        if (s.form) break;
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
        // 普通威能中混入的旧伤害标注。正式灵气触发统一由 auraRunner 收集。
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

// ---------- 批 2b-1：zone 进入检测（纯函数，供落子副作用与回合开始接线） ----------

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
    const packets=r.damagePackets??[{raw:r.rawDamage??r.damage,damageType:r.damageType}];
    const details=packets.filter(p=>p.raw>0).map(p=>({...p,damage:dealDamageDetailed(next,p.raw,r.rawDamage!==undefined?
      {...damageOpts,type:p.damageType,weakened:r.weakened??damageOpts?.weakened,noMod:damageOpts?.noMod??r.noDamageMods}
      :{noMod:true}).result}));
    const amount=details.reduce((sum,p)=>sum+p.damage.actual,0);
    if(amount<=0)continue;
    // 与 App 原文案逐字一致：reaction 含【威能名】，oa 不含
    const actionPre = kind === "reaction" ? `被命中反应【${r.provoker.power.name}】` : opportunityLabel(r.provoker)+"借机攻击";
    const detail=r.damagePackets || r.damageType?.includes("+") ? "〔"+packetDetailText(details)+"〕" : "";
    const rollText =
      `${r.enemyName} 对 ${victim.name} ${actionPre}：d20 ${r.d20} ${fmtMod(r.attackBonus)} = ${r.total} vs ${r.defenseLabel} ${r.defense}，命中 ${amount} 点伤害${detail}（HP ${next.hp}/${next.maxHp}）。`;
    hits.push({ amount, enemyName: r.enemyName, provoker: r.provoker, rollText:rollText+(r.damageReason??"") });
  }
  return { next, hits, died: isDead(next) };
}
