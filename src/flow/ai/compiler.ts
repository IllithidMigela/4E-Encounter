/**
 * AI 编译器：自然语言规则 → 工作流片段。
 *
 * 约束：
 * - AI 只能组合已注册的原子指令，不能发明新指令，也不能修改核心规则；
 * - 编译产物必须通过校验与沙盒干跑，无法表达的句子保留原文为 manual 节点；
 * - 按既定决策，编译产物直接生效，事后可在工作流视图中检查、撤回或修正。
 */
import { createWorld, executeWorkflow, expansionCost } from "../runtime";
import type { Op, TraceNode, Workflow } from "../types";

// 未知字段可能是模型添加的生效条件，不能忽略后直接执行。
const OP_FIELDS = {
  roll: ["expr","manual","as"],
  dealDamage: ["target","expr","type","manual","halfAfterMods"],
  heal: ["target","amount"],
  applyCondition: ["target","condition","expires","stack","source","origin"],
  removeCondition: ["target","condition","instanceId"],
  addOngoing: ["target","amount","type","expires"],
  removeOngoing: ["target","instanceId","type"],
  setTempHp: ["target","amount"],
  adjustDefense: ["target","defense","value","expires","origin"],
  adjustAttack: ["target","value","expires","origin"],
  moveForced: ["target","dx","dy"],
  if: ["when","then","else"],
  forEach: ["over","do"],
  manual: ["raw"],
} satisfies { [K in Op["op"]]: (keyof Extract<Op,{op:K}>)[] };
const KNOWN_OPS = new Set(Object.keys(OP_FIELDS));

function checkFields(value: object, allowed: readonly string[], path: string, errors: string[]) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) errors.push(path + "." + key + "：不支持此字段，请改用已支持的指令或交由 DM 裁定");
  }
}
const ANCHOR_KINDS = new Set(["turn", "round", "encounter", "save", "sustain", "permanent"]);
const TRIGGERS = new Set(["onHit", "onMiss", "effect", "turnStart", "turnEnd", "manual"]);

/** 发给模型的指令词汇表与输出契约 */
export const COMPILER_PROMPT = `你是 D&D 4E 规则编译器。把用户给出的规则原文编译成工作流 JSON，只能使用下列原子指令，不得发明新指令。

输出契约：只输出一个 JSON 对象，不要 markdown 代码围栏，不要解释。结构：
{ "name": "威能或特性名", "trigger": "onHit|onMiss|effect|turnStart|turnEnd|manual", "steps": [指令...] }

原子指令：
- {"op":"dealDamage","target":"$target","expr":"1d8+4","type":["cold"]} 伤害，expr 为 NdM+K
- {"op":"heal","target":"$target","amount":5}
- {"op":"applyCondition","target":"$target","condition":"slowed","expires":时点,"origin":"来源名"} 施加状态
- {"op":"removeCondition","target":"$target","condition":"slowed"}
- {"op":"addOngoing","target":"$target","amount":5,"type":["fire"],"expires":时点} 持续伤害，回合开始自动结算
- {"op":"removeOngoing","target":"$target","type":["fire"]} 移除持续伤害；省略 type 则全部移除
- {"op":"setTempHp","target":"$target","amount":5} 临时生命（取较高值）
- {"op":"adjustDefense","target":"$target","defense":"ac|fort|ref|will|all","value":2,"expires":时点,"origin":"来源名"} 防御修正
- {"op":"adjustAttack","target":"$target","value":-2,"expires":时点,"origin":"来源名"} 攻击骰修正
- {"op":"moveForced","target":"$target","dx":1,"dy":0} 强制移动（格）
- {"op":"roll","expr":"1d20"} 掷骰
- {"op":"if","when":{"all":[{"has":"slowed"},{"not":{"has":"prone"}}]},"then":[...],"else":[...]} 状态联动；when 也支持 any/has/not/hpBelow
- {"op":"forEach","over":["$target"],"do":[...]} 多目标
- {"op":"manual","raw":"无法表达的原文句子"} 无法编译的部分必须用它保留原文，不得丢弃

目标引用："$target"=目标，"$source"=施加者，"$active"=当前行动者。

时点 expires：
- {"kind":"turn","owner":"source|target|active","phase":"start|end","offset":0} offset 0=本回合，1=下回合
- {"kind":"round","phase":"start|end","offset":0}
- {"kind":"encounter","phase":"end"}
- {"kind":"save"} 豁免终止
- {"kind":"sustain"} 需要维持
- {"kind":"permanent"}

常用状态：slowed 迟缓、dazed 晕眩、stunned 震慑、prone 倒地、marked 标记、immobilized 定身、restrained 束缚。
原文中的其他状态或限制（如“不能传送”）允许自定义状态条目，condition 用简短英文标识，并在 origin 里写中文名。
你无法修改核心规则；特例只能用上述指令表达。

示例输入：命中：1d8+4 寒冷伤害，目标迟缓（豁免终止）。
示例输出：{"name":"冰霜之爪","trigger":"onHit","steps":[{"op":"dealDamage","target":"$target","expr":"1d8+4","type":["cold"]},{"op":"applyCondition","target":"$target","condition":"slowed","expires":{"kind":"save"},"origin":"冰霜之爪"}]}`;

export interface CompileReport {
  errors: string[];
  executed: number;
  manual: string[];
  warnings: string[];
}

export interface CompileResult {
  ok: boolean;
  workflow?: Workflow;
  errors: string[];
  report?: CompileReport;
  raw?: string;
}

/** 从模型输出中提取 JSON 对象（容忍代码围栏与前后杂文本） */
export function extractJson(raw: string): unknown {
  const cleaned = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error("模型输出不是 JSON");
  }
}

function validCondition(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value) || depth > 24) return false;
  const c = value as Record<string, unknown>;
  const keys = Object.keys(c).filter(k => k !== "target");
  if (keys.length !== 1) return false;
  const key = keys[0], arg = c[key];
  if ("target" in c && (typeof c.target !== "string" || !c.target.trim() || !["has","hpBelow"].includes(key))) return false;
  if (key === "has") return typeof arg === "string" && !!arg.trim();
  if (key === "hpBelow") return Number.isFinite(arg);
  if (key === "not") return validCondition(arg, depth + 1);
  return (key === "all" || key === "any") && Array.isArray(arg) && arg.length > 0 &&
    arg.every(v => validCondition(v, depth + 1));
}

function validateOp(op: Op, path: string, errors: string[], depth = 0) {
  if (depth > 24) {
    errors.push(path + "：指令嵌套超过 24 层");
    return;
  }
  if (!op || typeof op !== "object" || !KNOWN_OPS.has(op.op)) {
    errors.push(`${path}：未知指令 ${JSON.stringify(op)}`);
    return;
  }
  checkFields(op, ["op", ...OP_FIELDS[op.op]], path, errors);
  const anyOp = op as Record<string, unknown>;
  const finite = (key: string) => typeof anyOp[key] === "number" && Number.isFinite(anyOp[key]);
  const validExpires = () => {
    const expires = anyOp.expires as { kind?: string } | undefined;
    if (!expires || typeof expires.kind !== "string" || !ANCHOR_KINDS.has(expires.kind)) return false;
    const e = expires as Record<string, unknown>;
    const fields = e.kind === "turn" ? ["owner","phase","offset","baseRound"] :
      e.kind === "round" ? ["phase","offset","baseRound"] : e.kind === "encounter" ? ["phase"] : [];
    checkFields(e, ["kind", ...fields], path + ".expires", errors);
    if (e.baseRound !== undefined && !Number.isSafeInteger(e.baseRound)) return false;
    if (e.kind === "encounter") return e.phase === "end";
    if (e.kind !== "turn" && e.kind !== "round") return true;
    return (e.phase === "start" || e.phase === "end") && Number.isSafeInteger(e.offset) &&
      Number(e.offset) >= 0 && (e.kind !== "turn" || ["source","target","active"].includes(e.owner as string));
  };
  const text = (v: unknown) => typeof v === "string" && v.trim().length > 0;
  if (!["if","forEach","roll","manual"].includes(op.op) && !text(anyOp.target)) errors.push(path + ".target：需要目标引用");
  for (const key of ["as","source","instanceId","origin"]) {
    if (anyOp[key] !== undefined && !text(anyOp[key])) errors.push(path + "." + key + "：需要非空文本");
  }
  if (op.op === "dealDamage" && op.halfAfterMods !== undefined && typeof op.halfAfterMods !== "boolean")
    errors.push(path + ".halfAfterMods：需要布尔值");
  if (op.op === "applyCondition" && op.stack !== undefined && !["refresh","independent","ignore"].includes(op.stack))
    errors.push(path + ".stack：未知叠加方式");
  if (op.op === "manual" && !text(op.raw)) errors.push(path + ".raw：需要人工裁定原文");
  if (op.op === "heal" && (!finite("amount") || op.amount < 0)) errors.push(path + ".amount：治疗量无效");
  if (op.op === "moveForced" && (!Number.isSafeInteger(op.dx) || !Number.isSafeInteger(op.dy))) errors.push(path + "：位移需要整数 dx、dy");
  if (op.op === "roll" || op.op === "dealDamage") {
    const expr = typeof op.expr === "string" ? op.expr.trim() : "";
    const m = expr.match(/^(\d*)d(\d+)\s*([+-]\s*\d+)?$/i);
    const count = Number(m?.[1] || 1), sides = Number(m?.[2]);
    if (m ? count < 1 || count > 1000 || sides < 1 || !Number.isSafeInteger(count * sides + Math.abs(Number(m[3]?.replace(/\s/g,"") || 0)))
          : !expr || !Number.isFinite(Number(expr))) errors.push(path + ".expr：无效骰式或超过单步 1000 骰");
    if (op.manual !== undefined && !finite("manual")) errors.push(path + ".manual：需要数值");
  }
  if ((op.op === "applyCondition" || op.op === "removeCondition") && !text(op.condition)) errors.push(path + ".condition：需要状态名");
  if ((op.op === "dealDamage" || op.op === "addOngoing") && op.type !== undefined &&
      (!Array.isArray(op.type) || !op.type.every(text))) errors.push(path + ".type：需要伤害类型数组");
  if (op.op === "applyCondition") {
    if (!anyOp.condition) errors.push(`${path}：缺少 condition`);
    if (!anyOp.target) errors.push(`${path}：缺少 target`);
    if (!validExpires()) errors.push(`${path}：expires 时点无效`);
  }
  if (op.op === "dealDamage" && (!anyOp.target || !anyOp.expr)) errors.push(`${path}：dealDamage 需要 target 与 expr`);
  if (op.op === "addOngoing") {
    if (!anyOp.target || !finite("amount")) errors.push(`${path}：addOngoing 需要 target 与数值 amount`);
    if (!validExpires()) errors.push(`${path}：expires 时点无效`);
  }
  if (op.op === "removeOngoing") {
    if (!anyOp.target) errors.push(`${path}：缺少 target`);
    if (anyOp.type !== undefined && (!Array.isArray(anyOp.type) || anyOp.type.some((x) => typeof x !== "string"))) {
      errors.push(`${path}：type 必须是字符串数组`);
    }
  }
  if (op.op === "setTempHp" && (!anyOp.target || !finite("amount"))) errors.push(`${path}：setTempHp 需要 target 与数值 amount`);
  if (op.op === "adjustDefense") {
    if (!anyOp.target || !finite("value")) errors.push(`${path}：adjustDefense 需要 target 与数值 value`);
    if (!new Set(["ac", "fort", "ref", "will", "all"]).has(anyOp.defense as string)) errors.push(`${path}：defense 无效`);
    if (!validExpires()) errors.push(`${path}：expires 时点无效`);
  }
  if (op.op === "adjustAttack") {
    if (!anyOp.target || !finite("value")) errors.push(`${path}：adjustAttack 需要 target 与数值 value`);
    if (!validExpires()) errors.push(`${path}：expires 时点无效`);
  }
  if (op.op === "if") {
    if (!validCondition(anyOp.when)) errors.push(path + ".when：缺少或无效的判断条件");
    if (anyOp.else !== undefined && !Array.isArray(anyOp.else)) errors.push(path + ".else：必须为数组");
    if (!Array.isArray(anyOp.then)) errors.push(`${path}：if 缺少 then`);
    else (anyOp.then as Op[]).forEach((s, i) => validateOp(s, `${path}.then[${i}]`, errors, depth + 1));
    if (Array.isArray(anyOp.else)) (anyOp.else as Op[]).forEach((s, i) => validateOp(s, `${path}.else[${i}]`, errors, depth + 1));
  }
  if (op.op === "forEach") {
    if (Array.isArray(anyOp.over) && !anyOp.over.every(text)) errors.push(path + ".over：需要目标引用数组");
    if (!Array.isArray(anyOp.over) || !Array.isArray(anyOp.do)) errors.push(`${path}：forEach 需要 over 与 do`);
    else (anyOp.do as Op[]).forEach((s, i) => validateOp(s, `${path}.do[${i}]`, errors, depth + 1));
  }
}

export function validateWorkflow(data: unknown): { workflow?: Workflow; errors: string[] } {
  const errors: string[] = [];
  const d = data as Partial<Workflow>;
  if (!d || typeof d !== "object") return { errors: ["输出不是对象"] };
  if (!Array.isArray(d.steps) || d.steps.length === 0) return { errors: ["steps 为空或不是数组"] };
  checkFields(d, ["id","name","trigger","sourceText","steps"], "workflow", errors);
  if (d.trigger !== undefined && !TRIGGERS.has(d.trigger)) errors.push(`未知 trigger：${d.trigger}`);
  if (d.name !== undefined && typeof d.name !== "string") errors.push("name 必须为字符串");
  if (d.sourceText !== undefined && typeof d.sourceText !== "string") errors.push("原文必须为字符串");
  if (d.steps.length > 4096) return {errors:["工作流超过 4096 步，请拆分"]};
  d.steps.forEach((s, i) => validateOp(s, `steps[${i}]`, errors));
  if (!errors.length && !Number.isFinite(expansionCost(d.steps))) errors.push("工作流嵌套过深或展开超过 4096 步，请拆分");
  if (errors.length) return { errors };
  return {
    workflow: {
      id: `ai-${Date.now().toString(36)}`,
      name: d.name ?? "未命名",
      trigger: d.trigger ?? "manual",
      sourceText: d.sourceText,
      steps: d.steps,
    },
    errors: [],
  };
}

function collectTrace(nodes: TraceNode[], report: CompileReport) {
  for (const n of nodes) {
    report.executed += 1;
    if (n.op === "manual" || n.status === "manual") report.manual.push(n.detail ?? n.label);
    if (n.status === "skipped") report.warnings.push(`已跳过：${n.label}`);
    collectTrace(n.children, report);
  }
}

/** 沙盒干跑：只用于暴露未解析目标与 manual 片段，不影响真实战斗 */
export function dryRun(wf: Workflow): CompileReport {
  const report: CompileReport = { executed: 0, manual: [], warnings: [], errors: [] };
  try {
    const r = executeWorkflow(createWorld(), wf, { source: "pc1", target: "m1", rng: () => 0.5 });
    collectTrace(r.trace, report);
  } catch (e) {
    report.errors.push(`干跑异常：${String(e instanceof Error ? e.message : e)}`);
  }
  return report;
}

/** 编译入口：调用本地代理（/api/llm/chat）→ 提取 JSON → 校验 → 干跑 */
export async function compileRuleText(text: string): Promise<CompileResult> {
  let raw = "";
  try {
    const res = await fetch("/api/llm/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        json: true,
        messages: [
          { role: "system", content: COMPILER_PROMPT },
          { role: "user", content: text },
        ],
      }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, errors: [data.error ?? `请求失败 ${res.status}`] };
    raw = data.choices?.[0]?.message?.content ?? "";
    if (!raw) return { ok: false, errors: ["模型未返回内容"] };
  } catch (e) {
    return { ok: false, errors: [`编译请求失败：${String(e instanceof Error ? e.message : e)}（请检查「模型设置」里的 baseURL 是否可达）`] };
  }
  try {
    const parsed = extractJson(raw);
    return {...checkWorkflow(parsed),raw};
  } catch (e) {
    return { ok: false, errors: [String(e instanceof Error ? e.message : e)], raw };
  }
}

/** 模型、缓存和人工输入均按当前解释器规则复验。 */
export function checkWorkflow(input:unknown):CompileResult {
  try {
    const {workflow,errors}=validateWorkflow(input);
    if (!workflow) return {ok:false,errors};
    const report=dryRun(workflow);
    if(report.errors.length)return {ok:false,errors:report.errors,report};
    return {ok:true,workflow,report,errors:[]};
  } catch {
    return {ok:false,errors:["无法读取工作流，请检查输入结构"]};
  }
}
