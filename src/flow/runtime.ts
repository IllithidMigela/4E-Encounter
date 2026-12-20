/**
 * FightFlow 最小工作流内核。
 *
 * 只做四件事：
 * 1. 把时点锚点解析成可比较的时点，并列出时点表；
 * 2. 执行工作流（原子指令序列），产出结构化 trace；
 * 3. 按状态实例各自到期（多来源互不影响）；
 * 4. 派生数值求值时应用“特例优于通则”，核心规则只读。
 */
import type {
  ConditionExpr,
  CoreRule,
  DamageBreakdown,
  DefenseKey,
  FlowToken,
  FlowWorld,
  ModifierInstance,
  Op,
  RuleLayer,
  StateInstance,
  TimeAnchor,
  TimePoint,
  TraceNode,
  Workflow,
} from "./types";

/* ---------------- 核心数据：只读 ---------------- */

export const CORE_CONDITIONS: Record<string, { label: string }> = {
  slowed: { label: "迟缓" },
  dazed: { label: "晕眩" },
  stunned: { label: "震慑" },
  prone: { label: "倒地" },
  marked: { label: "标记" },
  immobilized: { label: "定身" },
  restrained: { label: "束缚" },
  weakened: { label: "虚弱" },
  blinded: { label: "目盲" },
  deafened: { label: "耳聋" },
  dominated: { label: "支配" },
  helpless: { label: "无助" },
  petrified: { label: "石化" },
  surprised: { label: "被突袭" },
  unconscious: { label: "失去意识" },
};

/** 核心规则：AI 与 DM 都不能修改或删除，只能在其上叠加特例 */
export const CORE_RULES: CoreRule[] = [
  { id: "slowed.speed", name: "迟缓：速度变为 2", layer: "core", when: { has: "slowed" }, set: { speed: 2 } },
];

/* ---------------- 执行上下文 ---------------- */

export interface ExecCtx {
  source?: string;
  target?: string;
  rng?: () => number;
  noMod?: boolean;
  seq: { node: number; state: number };
}

function ctxOf(source?: string, target?: string, rng?: () => number, noMod?: boolean): ExecCtx {
  return { source, target, rng, noMod, seq: { node: 0, state: 0 } };
}

function node(layer: RuleLayer, op: string, label: string, seq: ExecCtx["seq"]): TraceNode {
  seq.node += 1;
  return { id: `n${seq.node}`, op, layer, label, changes: [], status: "ok", children: [] };
}

function resolveCid(ref: string | undefined, world: FlowWorld, ctx: ExecCtx): string | undefined {
  if (!ref) return undefined;
  if (ref === "$target") return ctx.target;
  if (ref === "$source") return ctx.source;
  if (ref === "$active") return world.activeCid;
  return ref;
}

/* ---------------- 时点 ---------------- */

export function makeTimePoint(world: FlowWorld, round: number, cid: string | undefined, phase: "start" | "end"): TimePoint {
  const idx = cid ? Math.max(0, world.turnOrder.indexOf(cid)) : 0;
  const order = cid ? round * 10000 + idx * 10 + (phase === "end" ? 5 : 0) : round * 10000 + (phase === "end" ? 9999 : -1);
  const name = cid ? (world.tokens[cid]?.name ?? cid) : "本轮";
  return { id: `r${round}:${cid ?? "round"}:${phase}`, round, cid, phase, order, label: `第${round}轮 · ${name} · ${phase === "end" ? "结束" : "开始"}` };
}

/** 列出时点表：从当前轮起，向后 span 轮 */
export function listTimePoints(world: FlowWorld, span = 2): TimePoint[] {
  const out: TimePoint[] = [];
  for (let r = world.round; r < world.round + span; r += 1) {
    out.push(makeTimePoint(world, r, undefined, "start"));
    for (const cid of world.turnOrder) {
      out.push(makeTimePoint(world, r, cid, "start"));
      out.push(makeTimePoint(world, r, cid, "end"));
    }
    out.push(makeTimePoint(world, r, undefined, "end"));
  }
  return out.sort((a, b) => a.order - b.order);
}

export function nowOrder(world: FlowWorld): number {
  const all = listTimePoints(world, 5);
  const found = all.find((p) => p.id === world.now);
  return found ? found.order : world.round * 10000;
}

/** 把锚点解析成具体时点；豁免/维持/永久返回 null（不属于时点表） */
export function resolveAnchor(world: FlowWorld, anchor: TimeAnchor, ctx: ExecCtx): TimePoint | null {
  if (anchor.kind === "turn") {
    const cid = anchor.owner === "active" ? world.activeCid : resolveCid(anchor.owner === "source" ? "$source" : "$target", world, ctx);
    if (!cid) return null;
    return makeTimePoint(world, (anchor.baseRound ?? world.round) + anchor.offset, cid, anchor.phase);
  }
  if (anchor.kind === "round") return makeTimePoint(world, (anchor.baseRound ?? world.round) + anchor.offset, undefined, anchor.phase);
  if (anchor.kind === "encounter") return { id: "encounter:end", round: 9999, phase: "end", order: Number.MAX_SAFE_INTEGER, label: "遭遇结束" };
  return null;
}

/** 施加效果时固定相对轮次，避免推进世界后“下回合”跟着漂移 */
function stampAnchor(world: FlowWorld, anchor: TimeAnchor): TimeAnchor {
  if (anchor.kind !== "turn" && anchor.kind !== "round") return anchor;
  return { ...anchor, baseRound: anchor.baseRound ?? world.round };
}

export function describeAnchor(world: FlowWorld, anchor: TimeAnchor, ctx: ExecCtx): string {
  if (anchor.kind === "save") return "豁免终止";
  if (anchor.kind === "sustain") return "维持中";
  if (anchor.kind === "permanent") return "永久";
  const p = resolveAnchor(world, anchor, ctx);
  return p ? `直到 ${p.label}` : "时点未解析";
}

/* ---------------- 状态实例 ---------------- */

function applyState(world: FlowWorld, inst: StateInstance): { added: boolean; removed?: StateInstance } {
  const t = world.tokens[inst.target];
  if (!t) return { added: false };
  if (!world.conditions[inst.condition]) {
    // AI 自定义状态条目：新增条目属于 special 层，不改动核心状态
    world.conditions[inst.condition] = { key: inst.condition, label: inst.condition, layer: "special" };
  }
  const same = t.states.filter((s) => s.condition === inst.condition);
  if (inst.stack === "ignore" && same.length > 0) return { added: false };
  if (inst.stack === "refresh") {
    const prev = same.find((s) => s.source === inst.source);
    if (prev) {
      t.states = t.states.filter((s) => s.id !== prev.id);
      t.states.push(inst);
      return { added: true, removed: prev };
    }
  }
  t.states.push(inst);
  return { added: true };
}

/** 推进时点：先清理已到期实例；若进入某棋子的回合开始，再逐项结算持续伤害。 */
export function advanceTo(world: FlowWorld, pointId: string): { world: FlowWorld; trace: TraceNode[] } {
  const next: FlowWorld = structuredClone(world);
  const targetRound = Number(pointId.match(/^r(\d+):/)?.[1] ?? world.round);
  const points = listTimePoints(world, Math.max(5, targetRound - world.round + 2));
  const point = points.find((p) => p.id === pointId);
  next.now = pointId;
  next.round = point?.round ?? targetRound;
  if (point?.cid) next.activeCid = point.cid;
  const seq = { node: 0, state: 0 };
  const order = point?.order ?? nowOrder(next);
  const traces: TraceNode[] = [];
  for (const t of Object.values(next.tokens)) {
    for (const s of [...t.states]) {
      const ctx = { ...ctxOf(s.source, s.target), seq };
      const p = resolveAnchor(next, s.expires, ctx);
      if (!p || p.order > order) continue; // 豁免/维持/永久不在此清理
      t.states = t.states.filter((x) => x.id !== s.id);
      const n = node("core", "expire", `${condLabel(next, s.condition)}到期：${t.name}`, seq);
      n.detail = `实例 ${s.id} · ${describeAnchor(next, s.expires, ctx)}`;
      n.changes.push({ kind: "stateRemoved", cid: t.cid, text: `${t.name} 失去 ${condLabel(next, s.condition)}`, before: s, after: null });
      traces.push(n);
    }
    for (const m of [...(t.modifiers ?? [])]) {
      const ctx = { ...ctxOf(m.source, m.target), seq };
      const p = resolveAnchor(next, m.expires, ctx);
      if (!p || p.order > order) continue;
      t.modifiers = (t.modifiers ?? []).filter((x) => x.id !== m.id);
      const n = node("core", "expireModifier", `${m.origin ?? "修正"}到期：${t.name}`, seq);
      n.detail = `实例 ${m.id} · ${describeAnchor(next, m.expires, ctx)}`;
      n.changes.push({ kind: "modifier", cid: t.cid, text: `${t.name} 的 ${m.origin ?? "修正"}结束`, before: m, after: null });
      traces.push(n);
    }
    for (const og of [...t.ongoing]) {
      const ctx = { ...ctxOf(og.source, og.target), seq };
      const p = resolveAnchor(next, og.expires, ctx);
      if (!p || p.order > order) continue;
      t.ongoing = t.ongoing.filter((x) => x.id !== og.id);
      const n = node("core", "expireOngoing", `持续伤害到期：${t.name}`, seq);
      n.detail = `实例 ${og.id} · ${describeAnchor(next, og.expires, ctx)}`;
      n.changes.push({ kind: "ongoing", cid: t.cid, text: `${t.name} 的持续 ${og.amount} 伤害结束`, before: og, after: null });
      traces.push(n);
    }
    if (point?.cid === t.cid && point.phase === "start" && world.now !== pointId) {
      for (const og of t.ongoing) {
        const ctx = { ...ctxOf(undefined, t.cid), seq };
        const applied = applyDamage(next, t, og.amount, og.type, ctx);
        const n = node("core", "ongoingDamage", `${t.name} 受到持续 ${og.amount} 点伤害`, seq);
        n.damage = applied.result;
        n.detail = `${og.id} · ${formatDamage(applied.result, og.type)}`;
        pushDamageChanges(n, t, applied);
        traces.push(n);
      }
    }
  }
  return { world: next, trace: traces };
}

/** 豁免掷骰：成功则移除该棋子所有“豁免终止”的状态、持续伤害与修正实例 */
export function rollSave(world: FlowWorld, cid: string, manual?: number): { world: FlowWorld; trace: TraceNode; success: boolean } {
  const next: FlowWorld = structuredClone(world);
  const seq = { node: 0, state: 0 };
  const t = next.tokens[cid];
  const value = manual ?? drawFace(20);
  const success = value >= 10;
  const n = node("core", "save", `${t?.name ?? cid} 豁免：${value} ${success ? "成功" : "失败"}`, seq);
  n.rolls = [{ expr: "1d20", value, manual: manual !== undefined }];
  if (success && t) {
    for (const s of t.states.filter((x) => x.expires.kind === "save")) {
      t.states = t.states.filter((x) => x.id !== s.id);
      n.changes.push({ kind: "stateRemoved", cid, text: `${t.name} 失去 ${condLabel(next, s.condition)}`, before: s, after: null });
    }
    for (const og of t.ongoing.filter((x) => x.expires.kind === "save")) {
      t.ongoing = t.ongoing.filter((x) => x.id !== og.id);
      n.changes.push({ kind: "ongoing", cid, text: `${t.name} 的持续 ${og.amount} 伤害结束`, before: og, after: null });
    }
    for (const m of (t.modifiers ?? []).filter((x) => x.expires.kind === "save")) {
      t.modifiers = (t.modifiers ?? []).filter((x) => x.id !== m.id);
      n.changes.push({ kind: "modifier", cid, text: `${t.name} 的 ${m.origin ?? "修正"}结束`, before: m, after: null });
    }
  }
  return { world: next, trace: n, success };
}

function condLabel(world: FlowWorld, key: string): string {
  return world.conditions[key]?.label ?? CORE_CONDITIONS[key]?.label ?? key;
}

/* ---------------- 条件与派生数值 ---------------- */

export function evalCondition(world: FlowWorld, expr: ConditionExpr, ctx: ExecCtx): boolean {
  if ("not" in expr) return !evalCondition(world, expr.not, ctx);
  if ("all" in expr) return expr.all.every((e) => evalCondition(world, e, ctx));
  if ("any" in expr) return expr.any.some((e) => evalCondition(world, e, ctx));
  const cid = resolveCid("target" in expr ? expr.target : undefined, world, ctx) ?? ctx.target;
  const t = cid ? world.tokens[cid] : undefined;
  if (!t) return false;
  if ("has" in expr) return t.states.some((s) => s.condition === expr.has);
  if ("hpBelow" in expr) return t.hp < expr.hpBelow;
  return false;
}

/**
 * 速度求值：基础值 → 核心规则 → 特例覆盖。
 * 返回的 chain 直接用于工作流视图：核心规则节点与特例节点颜色不同。
 */
export function deriveSpeed(world: FlowWorld, cid: string): { value: number; chain: TraceNode[] } {
  const t = world.tokens[cid];
  const seq = { node: 0, state: 0 };
  const ctx: ExecCtx = { target: cid, seq };
  const chain: TraceNode[] = [];
  let value = t?.speed ?? 0;
  const base = node("core", "derive", `基础速度 ${value}`, seq);
  chain.push(base);
  for (const rule of CORE_RULES) {
    if (rule.set.speed === undefined) continue;
    if (rule.when && !evalCondition(world, rule.when, ctx)) continue;
    const coreNode = node("core", "rule", `${rule.name} → ${rule.set.speed}`, seq);
    value = rule.set.speed;
    const special = world.specials.find(
      (s) => s.overrides === rule.id && (!s.scope || s.scope.includes(cid)) && (!s.when || evalCondition(world, s.when, ctx)) && s.set.speed !== undefined,
    );
    if (special) {
      coreNode.detail = "被特例覆盖";
      coreNode.status = "skipped";
      chain.push(coreNode);
      const sp = node("special", "special", `${special.name} → ${special.set.speed}`, seq);
      sp.detail = `特例优于通则：覆盖 ${rule.id}${special.sourceText ? ` · 原文：${special.sourceText}` : ""}`;
      value = special.set.speed as number;
      chain.push(sp);
    } else {
      chain.push(coreNode);
    }
  }
  return { value, chain };
}

/** 防御求值：基础防御 + 各独立修正实例；每个来源都留在求值链中 */
export function deriveDefense(world: FlowWorld, cid: string, defense: DefenseKey): { value: number; chain: TraceNode[] } {
  const t = world.tokens[cid];
  const seq = { node: 0, state: 0 };
  const chain: TraceNode[] = [];
  let value = t?.defenses?.[defense] ?? 0;
  chain.push(node("core", "derive", `基础 ${defense.toUpperCase()} ${value}`, seq));
  for (const m of t?.modifiers ?? []) {
    if (m.kind !== "defense" || (m.defense !== "all" && m.defense !== defense)) continue;
    value += m.value;
    const n = node("special", "modifier", `${m.origin ?? "防御修正"} ${m.value >= 0 ? "+" : ""}${m.value} → ${value}`, seq);
    n.detail = `实例 ${m.id} · ${describeAnchor(world, m.expires, { target: cid, source: m.source, seq })}`;
    chain.push(n);
  }
  return { value, chain };
}

/** 攻击加值求值：调用方给基础加值，本函数只叠加已挂载的攻击修正 */
export function deriveAttackBonus(world: FlowWorld, cid: string, base = 0): { value: number; chain: TraceNode[] } {
  const t = world.tokens[cid];
  const seq = { node: 0, state: 0 };
  const chain: TraceNode[] = [node("core", "derive", `基础攻击加值 ${base}`, seq)];
  let value = base;
  for (const m of t?.modifiers ?? []) {
    if (m.kind !== "attack") continue;
    value += m.value;
    const n = node("special", "modifier", `${m.origin ?? "攻击修正"} ${m.value >= 0 ? "+" : ""}${m.value} → ${value}`, seq);
    n.detail = `实例 ${m.id} · ${describeAnchor(world, m.expires, { target: cid, source: m.source, seq })}`;
    chain.push(n);
  }
  return { value, chain };
}

/* ---------------- 骰子 ---------------- */
import { drawFace } from "../dice";

/** 解析 NdM+K；manual 提供时直接使用手填出目（总值），并在 trace 标记 */
export function rollExpr(expr: string, rng: () => number, manual?: number): { value: number; detail: string; manual: boolean } {
  if (manual !== undefined) return { value: manual, detail: `${expr} = ${manual}（手填）`, manual: true };
  const m = expr.trim().match(/^(\d*)d(\d+)\s*([+-]\s*\d+)?$/i);
  if (!m) {
    const flat = Number(expr);
    return { value: Number.isFinite(flat) ? flat : 0, detail: `${expr}（定值）`, manual: false };
  }
  const count = m[1] ? Number(m[1]) : 1;
  const sides = Number(m[2]);
  const mod = m[3] ? Number(m[3].replace(/\s/g, "")) : 0;
  const dice: number[] = [];
  if (count > 1000 || count < 1 || sides < 1 || !Number.isSafeInteger(count*sides + Math.abs(mod))) {
    return {value:0,detail:"骰式无效或超出上限",manual:false};
  }
  for (let i = 0; i < count; i += 1) dice.push(drawFace(sides,rng));
  const total = dice.reduce((a, b) => a + b, 0) + mod;
  return { value: total, detail: `${expr} = [${dice.join(",")}]${mod ? `${mod > 0 ? "+" : ""}${mod}` : ""} = ${total}`, manual: false };
}

/* ---------------- 伤害管线 ---------------- */

/** 4E 伤害修正：免疫 → 抗力/易伤（不叠加）→ 来源虚弱/目标虚体 → 临时生命。 */
export function computeFlowDamage(world: FlowWorld, target: FlowToken, amount: number, type: string[] | undefined, ctx: ExecCtx, halfAfterMods=false): DamageBreakdown {
  const raw = Math.max(0, amount);
  const out: DamageBreakdown = { raw, immune: false, resisted: 0, vulnBonus: 0, weakenedHalf: false, insubHalf: false, actual: raw, absorbed: 0 };
  if (ctx.noMod) {if(halfAfterMods){out.actual=Math.floor(raw/2);out.halfAfterMods=true;}return out;}
  const types = (type ?? []).filter(Boolean);
  const immunities = target.immunities ?? [];
  if (immunities.some((x) => x === "all" || x === "全部" || x === "所有") || types.some((x) => immunities.includes(x))) {
    out.immune = true;
    out.actual = 0;
    return out;
  }
  const allRes = target.resistances?.all ?? 0;
  // 多类型伤害：抗力须覆盖全部类型，取最低；任一类型易伤即可生效，取最高。
  const res = types.length > 0 ? Math.min(...types.map((x) => Math.max(target.resistances?.[x] ?? 0, allRes))) : allRes;
  const vul = Math.max(target.vulnerabilities?.all ?? 0, ...types.map((x) => target.vulnerabilities?.[x] ?? 0));
  out.resisted = Math.min(raw, Math.max(0, res));
  out.vulnBonus = Math.max(0, vul);
  let dmg = raw - out.resisted + out.vulnBonus;
  const source = ctx.source ? world.tokens[ctx.source] : undefined;
  if (source?.states.some((s) => s.condition === "weakened")) {
    dmg = Math.floor(dmg / 2);
    out.weakenedHalf = true;
  }
  if (target.insubstantial) {
    dmg = Math.floor(dmg / 2);
    out.insubHalf = true;
  }
  if(halfAfterMods){dmg=Math.floor(dmg/2);out.halfAfterMods=true;}
  out.actual = Math.max(0, dmg);
  return out;
}

interface AppliedDamage {
  result: DamageBreakdown;
  before: number;
  after: number;
  tempBefore: number;
  dealt: number;
}

function applyDamage(world: FlowWorld, target: FlowToken, amount: number, type: string[] | undefined, ctx: ExecCtx, halfAfterMods=false): AppliedDamage {
  const result = computeFlowDamage(world, target, amount, type, ctx,halfAfterMods);
  const before = target.hp;
  const tempBefore = target.tempHp ?? 0;
  let dealt = result.actual;
  if (tempBefore > 0 && dealt > 0) {
    result.absorbed = Math.min(tempBefore, dealt);
    target.tempHp = tempBefore - result.absorbed;
    dealt -= result.absorbed;
  }
  target.hp -= dealt;
  if (target.kind !== "pc") target.hp = Math.max(0, target.hp);
  return { result, before, after: target.hp, tempBefore, dealt };
}

function formatDamage(r: DamageBreakdown, type?: string[]): string {
  const bits = [`${r.raw}${type?.length ? ` ${type.join("/")}` : ""}`];
  if (r.immune) bits.push("免疫");
  if (r.resisted) bits.push(`抗力 -${r.resisted}`);
  if (r.vulnBonus) bits.push(`易伤 +${r.vulnBonus}`);
  if(r.halfAfterMods)bits.push("失手半伤");
  if (r.weakenedHalf) bits.push("虚弱减半");
  if (r.insubHalf) bits.push("虚体减半");
  if (r.absorbed) bits.push(`临时生命吸收 ${r.absorbed}`);
  bits.push(`实扣 ${r.actual}`);
  return bits.join(" → ");
}

function pushDamageChanges(n: TraceNode, target: FlowToken, applied: AppliedDamage) {
  if (applied.result.absorbed > 0) {
    n.changes.push({ kind: "tempHp", cid: target.cid, text: `${target.name} 临时生命 ${applied.tempBefore} → ${target.tempHp ?? 0}`, before: applied.tempBefore, after: target.tempHp ?? 0 });
  }
  n.changes.push({ kind: "hp", cid: target.cid, text: `${target.name} HP ${applied.before} → ${applied.after}`, before: applied.before, after: applied.after });
}

/* ---------------- 工作流执行 ---------------- */

// 按最坏分支估算，超限时不消耗骰子或写入部分状态。
export function expansionCost(steps: Op[], depth = 0): number {
  if (depth > 24) return Infinity;
  let cost = 0;
  for (const op of steps) {
    cost++;
    if (op.op === "if") cost += Math.max(expansionCost(op.then,depth+1),expansionCost(op.else ?? [],depth+1));
    if (op.op === "forEach") cost += Math.max(1,op.over.length)*(1+expansionCost(op.do,depth+1));
    if (cost > 4096) return Infinity;
  }
  return cost;
}

export function executeWorkflow(
  world: FlowWorld,
  wf: Workflow,
  opts: { source?: string; target?: string; rng?: () => number; noMod?: boolean },
): { world: FlowWorld; trace: TraceNode[] } {
  const next: FlowWorld = structuredClone(world);
  const ctx = ctxOf(opts.source, opts.target, opts.rng, opts.noMod);
  if (!Number.isFinite(expansionCost(wf.steps))) {
    const warning = node("special","manual","工作流超出执行上限",ctx.seq);
    warning.status = "manual";
    warning.detail = "嵌套超过 24 层或预计展开超过 4096 步。未执行，请拆分或由 DM 裁定。";
    return {world:next,trace:[warning]};
  }
  const trace = runSteps(next, wf.steps, ctx);
  return { world: next, trace };
}

function runSteps(world: FlowWorld, steps: Op[], ctx: ExecCtx): TraceNode[] {
  const out: TraceNode[] = [];
  for (const step of steps) out.push(runOp(world, step, ctx));
  return out;
}

function runOp(world: FlowWorld, step: Op, ctx: ExecCtx): TraceNode {
  if ("target" in step) {
    const id = resolveCid(step.target,world,ctx);
    if (!id || !Object.hasOwn(world.tokens,id)) {
      const missing = node("special",step.op,"目标失效",ctx.seq);
      missing.status="manual";
      missing.detail="目标未解析："+step.target+"，未掷骰或修改状态。";
      return missing;
    }
  }
  const rng = ctx.rng ?? Math.random;
  switch (step.op) {
    case "roll": {
      const r = rollExpr(step.expr, rng, step.manual);
      const n = node("core", "roll", `掷骰 ${r.detail}`, ctx.seq);
      n.rolls = [{ expr: step.expr, value: r.value, manual: r.manual }];
      return n;
    }
    case "dealDamage": {
      const cid = resolveCid(step.target, world, ctx);
      const t = cid ? world.tokens[cid] : undefined;
      const r = rollExpr(step.expr, rng, step.manual);
      const n = node("core", "damage", `${t?.name ?? step.target} 受到 ${r.value} 点伤害`, ctx.seq);
      n.rolls = [{ expr: step.expr, value: r.value, manual: r.manual }];
      if (t && cid) {
        const applied = applyDamage(world, t, r.value, step.type, ctx,step.halfAfterMods);
        n.damage = applied.result;
        n.label = `${t.name}：${r.value} → 实扣 ${applied.result.actual} 点伤害`;
        n.detail = formatDamage(applied.result, step.type);
        pushDamageChanges(n, t, applied);
      } else {
        n.status = "manual";
        n.detail = `目标未解析：${step.target}`;
      }
      return n;
    }
    case "heal": {
      const cid = resolveCid(step.target, world, ctx);
      const t = cid ? world.tokens[cid] : undefined;
      const n = node("core", "heal", `${t?.name ?? step.target} 恢复 ${step.amount} 点`, ctx.seq);
      if (t && cid) {
        const before = t.hp;
        // 濒死（负血）受治疗从 0 起算
        t.hp = Math.min(t.maxHp, Math.max(0, t.hp) + step.amount);
        n.changes.push({ kind: "hp", cid, text: `${t.name} HP ${before} → ${t.hp}`, before, after: t.hp });
      }
      return n;
    }
    case "applyCondition": {
      const cid = resolveCid(step.target, world, ctx);
      const t = cid ? world.tokens[cid] : undefined;
      const source = resolveCid(step.source ?? "$source", world, ctx);
      const inst: StateInstance = {
        id: "",
        condition: step.condition,
        target: cid ?? step.target,
        source,
        origin: step.origin,
        appliedAt: world.now,
        expires: stampAnchor(world, step.expires),
        stack: step.stack ?? "refresh",
      };
      const n = node("core", "condition", `${t?.name ?? step.target} 获得 ${condLabel(world, step.condition)}`, ctx.seq);
      if (t && cid) {
        world.seq += 1;
        inst.id = `st${world.seq}`;
        const res = applyState(world, inst);
        n.detail = `实例 ${inst.id} · ${describeAnchor(world, inst.expires, ctx)}${inst.source ? ` · 来源 ${world.tokens[inst.source]?.name ?? inst.source}` : ""}`;
        if (res.added) {
          n.changes.push({ kind: "stateAdded", cid, text: `${t.name} 获得 ${condLabel(world, step.condition)}（${describeAnchor(world, inst.expires, ctx)}）`, before: res.removed ?? null, after: inst });
        } else {
          n.status = "skipped";
          n.detail = "已有同状态，按 stack=ignore 跳过";
        }
      } else {
        n.status = "manual";
        n.detail = `目标未解析：${step.target}`;
      }
      return n;
    }
    case "removeCondition": {
      const cid = resolveCid(step.target, world, ctx);
      const t = cid ? world.tokens[cid] : undefined;
      const n = node("core", "removeCondition", `${t?.name ?? step.target} 移除 ${condLabel(world, step.condition)}`, ctx.seq);
      if (t && cid) {
        const removed = t.states.filter((s) => (step.instanceId ? s.id === step.instanceId : s.condition === step.condition));
        t.states = t.states.filter((s) => !removed.includes(s));
        for (const s of removed) n.changes.push({ kind: "stateRemoved", cid, text: `${t.name} 失去 ${condLabel(world, s.condition)}`, before: s, after: null });
      }
      return n;
    }
    case "addOngoing": {
      const cid = resolveCid(step.target, world, ctx);
      const t = cid ? world.tokens[cid] : undefined;
      const n = node("core", "ongoing", `${t?.name ?? step.target} 获得持续 ${step.amount} 伤害`, ctx.seq);
      if (t && cid) {
        world.seq += 1;
        const inst = { id: `og${world.seq}`, amount: step.amount, type: step.type ?? [], target: cid, source: resolveCid("$source", world, ctx), expires: stampAnchor(world, step.expires) };
        const typeKey = [...inst.type].sort().join("/");
        const prev = t.ongoing.find((x) => [...x.type].sort().join("/") === typeKey);
        if (prev && prev.amount >= inst.amount) {
          n.status = "skipped";
          n.detail = `同类型持续伤害不叠加，保留较高值 ${prev.amount}`;
        } else {
          if (prev) t.ongoing = t.ongoing.filter((x) => x.id !== prev.id);
          t.ongoing.push(inst);
          n.detail = describeAnchor(world, inst.expires, ctx);
          n.changes.push({ kind: "ongoing", cid, text: `${t.name} 持续伤害 ${step.amount}`, before: prev ?? null, after: inst });
        }
      }
      return n;
    }
    case "removeOngoing": {
      const cid = resolveCid(step.target, world, ctx);
      const t = cid ? world.tokens[cid] : undefined;
      const n = node("core", "removeOngoing", `${t?.name ?? step.target} 移除持续伤害`, ctx.seq);
      if (t && cid) {
        const removed = t.ongoing.filter((x) => step.instanceId ? x.id === step.instanceId : !step.type?.length || step.type.some((type) => x.type.includes(type)));
        const ids = new Set(removed.map((x) => x.id));
        t.ongoing = t.ongoing.filter((x) => !ids.has(x.id));
        for (const og of removed) n.changes.push({ kind: "ongoing", cid, text: `${t.name} 的持续 ${og.amount} 伤害结束`, before: og, after: null });
      }
      return n;
    }
    case "setTempHp": {
      const cid = resolveCid(step.target, world, ctx);
      const t = cid ? world.tokens[cid] : undefined;
      const n = node("core", "tempHp", `${t?.name ?? step.target} 获得临时生命 ${step.amount}`, ctx.seq);
      if (t && cid) {
        const before = t.tempHp ?? 0;
        t.tempHp = Math.max(before, step.amount);
        n.detail = "临时生命不叠加，取较高值";
        n.changes.push({ kind: "tempHp", cid, text: `${t.name} 临时生命 ${before} → ${t.tempHp}`, before, after: t.tempHp });
      }
      return n;
    }
    case "adjustDefense":
    case "adjustAttack": {
      const cid = resolveCid(step.target, world, ctx);
      const t = cid ? world.tokens[cid] : undefined;
      const origin = step.origin ?? (step.op === "adjustDefense" ? "防御修正" : "攻击修正");
      const n = node("special", step.op, `${t?.name ?? step.target} ${origin} ${step.value >= 0 ? "+" : ""}${step.value}`, ctx.seq);
      if (t && cid) {
        world.seq += 1;
        const inst: ModifierInstance = {
          id: `md${world.seq}`,
          kind: step.op === "adjustDefense" ? "defense" : "attack",
          defense: step.op === "adjustDefense" ? step.defense : undefined,
          value: step.value,
          target: cid,
          source: resolveCid("$source", world, ctx),
          origin,
          appliedAt: world.now,
          expires: stampAnchor(world, step.expires),
        };
        t.modifiers = [...(t.modifiers ?? []), inst];
        n.detail = `实例 ${inst.id} · ${describeAnchor(world, inst.expires, ctx)}`;
        n.changes.push({ kind: "modifier", cid, text: `${t.name} 获得${origin} ${step.value}`, before: null, after: inst });
      }
      return n;
    }
    case "moveForced": {
      const cid = resolveCid(step.target, world, ctx);
      const t = cid ? world.tokens[cid] : undefined;
      const n = node("core", "move", `${t?.name ?? step.target} 强制移动 (${step.dx},${step.dy})`, ctx.seq);
      if (t && cid) {
        const before = { x: t.x, y: t.y };
        t.x += step.dx;
        t.y += step.dy;
        n.changes.push({ kind: "position", cid, text: `${t.name} (${before.x},${before.y}) → (${t.x},${t.y})`, before, after: { x: t.x, y: t.y } });
      }
      return n;
    }
    case "if": {
      const pass = evalCondition(world, step.when, ctx);
      const n = node("core", "if", `条件判断：${pass ? "成立" : "不成立"}`, ctx.seq);
      n.children = runSteps(world, pass ? step.then : (step.else ?? []), ctx);
      if (!pass && !step.else) n.status = "skipped";
      return n;
    }
    case "forEach": {
      const n = node("core", "forEach", `遍历 ${step.over.length} 个目标`, ctx.seq);
      for (const ref of step.over) {
        const cid = resolveCid(ref, world, ctx);
        if (!cid || !Object.hasOwn(world.tokens,cid)) {
          const missing = node("special","manual","遍历目标失效",ctx.seq);
          missing.status="manual";
          missing.detail="目标未解析："+ref;
          n.children.push(missing);
          continue;
        }
        const sub = runSteps(world, step.do, { ...ctx, target: cid });
        for (const s of sub) s.label = `[${world.tokens[cid ?? ""]?.name ?? ref}] ${s.label}`;
        n.children.push(...sub);
      }
      return n;
    }
    case "manual": {
      const n = node("special", "manual", "需 DM 裁决", ctx.seq);
      n.status = "manual";
      n.detail = step.raw;
      return n;
    }
  }
}

/* ---------------- 演示世界 ---------------- */

export function createWorld(): FlowWorld {
  return {
    round: 1,
    activeCid: "pc1",
    turnOrder: ["pc1", "m1", "m2"],
    now: "r1:pc1:start",
    seq: 0,
    conditions: Object.fromEntries(Object.entries(CORE_CONDITIONS).map(([k, v]) => [k, { key: k, label: v.label, layer: "core" as const }])),
    specials: [],
    tokens: {
      pc1: { cid: "pc1", name: "战士", hp: 40, maxHp: 40, speed: 6, x: 0, y: 0, states: [], ongoing: [] },
      m1: { cid: "m1", name: "冰原狼", hp: 30, maxHp: 30, speed: 6, x: 2, y: 0, states: [], ongoing: [] },
      m2: { cid: "m2", name: "地精", hp: 24, maxHp: 24, speed: 6, x: 3, y: 1, states: [], ongoing: [] },
    },
  };
}
