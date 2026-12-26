// DDI 中文资料库怪物导入脚本
// 输入：本地 DDI 资料库 4e_database_files/zh/monster（data*.js 富文本 + _listing.js 列表）
//       以及 en/monster（英文原始正文，与中文库结构逐行一致）。
//       正文优先采用英文原文（DDI 中文库为逐词机翻，中英混杂；英文原文经本脚本结构化后仅剩「名称/正文句子」待译），
//       再按 scripts/ddi-zh.json 译文库把剩余英文替换为中文（见 scripts/ddi-zh.mjs）。
// 输出：把 DDI 怪物转换为本工程统一的 wiki 属性块格式（sourceText），以「(书名, 怪物名)」为身份合并进
//       public/data/creature.json，并写出 public/data/ddi-import-report.md。
//
// 约定：
// - 怪物身份 = DDI 记录（同名不同书是不同单位）。id 形如「Name [Book]」，books 记录该怪物所属的全部书目。
// - 已存在于现有怪物库的 DDI 记录不重复导入（以既有条目为准）：按英文名归一化（忽略大小写/空格/标点/弯引号）判重，
//   并比对去掉尾部括号附注的名称（等级与 XP 一致才视为同一只，保留不同等级的括号版本）；跳过的记录只记入报告。
// - 仅做结构转换与标签归一，不臆造规则；无法自动识别的文本原样保留，由引擎标为「需裁决」。
//
// 用法：node scripts/import-ddi.mjs            正常导入（写 creature.json + 报告）
//       node scripts/import-ddi.mjs --dry      只做解析统计，不写文件
// 数据源可用环境变量 FOUR_E_DDI_DIR 覆盖（指向 4e_database_files 目录）。

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { parseCreature } from "../src/monsterParse.ts";
import { loadDdiZhStore, applyDdiZh } from "./ddi-zh.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = join(__dirname, "..");
const destFile = join(root, "public", "data", "creature.json");
/** 英文原文索引（ddiId → en 原始 HTML 正文），供怪物面板「查看英文原文」按需加载 */
const enFile = join(root, "public", "data", "creature-en.json");
const reportFile = join(root, "public", "data", "ddi-import-report.md");
const ddiDir = process.env.FOUR_E_DDI_DIR
  ? resolve(process.env.FOUR_E_DDI_DIR)
  : existsSync(join(root, "..", "DDI", "zh", "monster"))
    ? join(root, "..", "DDI")
    : resolve(root, "..", "..", "..", "【2】书", "DDI", "4e_database_files");
const zhMonsterDir = join(ddiDir, "zh", "monster");
const enMonsterDir = join(ddiDir, "en", "monster");

// ---------- 词表 ----------

const ORIGINS = ["自然界", "妖精界", "元素界", "星界", "暗影界", "异界", "精界", "虚空"];
const ORIGIN_NORMALIZE = { 妖精界: "精界", 精界: "精界" };
const CATEGORIES = ["类人生物", "野兽", "魔法兽", "活化生物"];

/** 书目标识：DDI 的 SourceBook 用逗号分隔多本书 */
const BOOK_CODE_ALIAS = {
  // 现有怪物库的杂志来源用 source=「Dragon」+ magazine=「#393」表示，统一成 DDI 的 Dra393 / Dun393
};

const TIER_BY_GROUP = {
  普通: "",
  精英: "精英",
  杂兵: "杂兵",
  独战: "强者",
  Conjured: "召唤生物",
  杂兵头目: "杂兵",
};

const ROLE_FIX = {
  "No role": "",
  "No Role": "",
  控制者: "控制",
};

// ---------- 基础文本工具 ----------

function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ""; }
    })
    .replace(/&#(\d+);/g, (_m, d) => {
      try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ""; }
    });
}

/** HTML → 纯文本（<br> 变换行；压缩空白） */
function htmlToText(html) {
  const s = String(html ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(s)
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
    .join("\n")
    .trim();
}

/** HTML → 单行纯文本（不保留换行） */
function cleanInline(html) {
  return htmlToText(html).replace(/\s+/g, " ").trim();
}

/** 输出到 wiki HTML 的文本转义（防破坏结构） */
function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/''/g, "’");
}

function toInt(s) {
  const m = String(s ?? "").replace(/,/g, "").match(/[+-]?\d+/);
  return m ? parseInt(m[0], 10) : null;
}

function fmtMod(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "";
  return n >= 0 ? `+${n}` : String(n);
}

// ---------- 资料库读取 ----------

function runJsonp(file, fnName) {
  let args = null;
  const sandbox = { od: { reader: { [fnName]: (...a) => { args = a; } } } };
  vm.runInNewContext(readFileSync(file, "utf8"), sandbox, { timeout: 10000 });
  return args;
}

function loadDdi(dir) {
  const batch = {};
  const files = readdirSync(dir).filter((x) => /^data\d+\.js$/.test(x));
  for (const f of files) {
    const a = runJsonp(join(dir, f), "jsonp_batch_data");
    Object.assign(batch, a[2]);
  }
  const listingArgs = runJsonp(join(dir, "_listing.js"), "jsonp_data_listing");
  const rows = listingArgs[3].map((r) => ({
    id: r[0],
    name: String(r[1] ?? "").trim(),
    level: Number(r[2]),
    role: String(r[3] ?? "").trim(),
    group: String(r[4] ?? "").trim(),
    size: String(r[5] ?? "").trim(),
    type: String(r[6] ?? "").trim(),
    bookRaw: String(r[7] ?? "").trim(),
  }));
  return { batch, rows };
}

/** 把 SourceBook 字符串拆成书目标识数组（去重保序） */
function splitBooks(raw) {
  const out = [];
  for (const b of String(raw ?? "").split(/[,，]/).map((s) => s.trim()).filter(Boolean)) {
    if (!out.includes(b)) out.push(b);
  }
  return out;
}

/**
 * 英文怪物名归一化（判重用）：统一弯引号/破折号，忽略大小写、空格、标点、括号。
 * 用于识别 DDI 与既有库中仅标点/空格/弯引号不同的同名怪物（如 “Allabar, Opener of the Way” 与 “Allabar,Openerofthe Way”）。
 */
export function normMonsterName(raw) {
  return String(raw ?? "")
    .replace(/[’‘`´]/g, "'")
    .replace(/[‐‑‒–—−]/g, "-")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/** 去掉英文名末尾的括号附注，如 “Wood Woad (Dungeon 185)” → “Wood Woad” */
export function stripTrailingParen(raw) {
  return String(raw ?? "").replace(/\s*\([^()]*\)\s*$/, "").trim();
}

/** 同一怪物判定：等级与 XP 相同（DDI 的 level/xp 为字符串或数字，统一转字符串比较） */
export function sameCr(entry, existing) {
  return String(entry.level ?? "") === String(existing.level ?? "") && String(entry.xp ?? "") === String(existing.xp ?? "");
}

// ---------- 元数据（来自 _listing.js） ----------

function classifyMeta(row) {
  const terms = row.type.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  const originRaw = terms.find((t) => ORIGINS.includes(t)) ?? "";
  const origin = ORIGIN_NORMALIZE[originRaw] ?? originRaw;
  const categories = terms.filter((t) => CATEGORIES.includes(t));
  const category = categories[0] ?? "";
  const keywords = terms.filter((t) => !ORIGINS.includes(t) && !CATEGORIES.includes(t));

  // 体型（「小型, 中型」这类取第一个）
  const size = (row.size.split(/[,，]/)[0] || "").trim();

  // 职能/类型：首领 → 头目标记；独战 → 强者（与现有「强者」经验倍率一致）
  const roleParts = row.role.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  let leader = false;
  const roles = [];
  for (const p of roleParts) {
    if (/^(首领|头目|Leader)$/i.test(p)) { leader = true; continue; }
    const fixed = ROLE_FIX[p] ?? p;
    if (fixed && !/^No\s*role$/i.test(fixed)) roles.push(fixed);
  }
  let role = roles[0] ?? "";
  if (role === "控制者") role = "控制";
  if (leader && role) role = `${role}（头目）`;
  else if (leader) role = "头目";

  let tier = TIER_BY_GROUP[row.group] ?? "";
  if (row.group === "Conjured") {
    role = role || "召唤生物";
  }

  return { size, origin, category, keywords, role, tier, level: row.level };
}

/** wiki 副标题：体型 界域 类别（关键词，…） */
function buildSubtitle(meta) {
  const parts = [meta.size, meta.origin, meta.category].filter(Boolean);
  let s = parts.join(" ");
  if (meta.keywords.length) s += `（${meta.keywords.join("，")}）`;
  return s.trim();
}

// ---------- 文档分词（h2 / p） ----------

function classOf(attrs) {
  const m = String(attrs ?? "").match(/class\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim();
}

function tokenize(html) {
  const marks = [];
  const re = /<(h2|p)\b([^>]*)>/gi;
  let m;
  while ((m = re.exec(html))) {
    marks.push({ tag: m[1].toLowerCase(), cls: classOf(m[2]), start: m.index, bodyStart: m.index + m[0].length });
  }
  const tokens = [];
  for (let i = 0; i < marks.length; i++) {
    const cur = marks[i];
    const end = i + 1 < marks.length ? marks[i + 1].start : html.length;
    let inner = html.slice(cur.bodyStart, end);
    inner = inner.replace(new RegExp(`</${cur.tag}>\\s*$`, "i"), "");
    tokens.push({ tag: cur.tag, cls: cur.cls, inner });
  }
  return tokens;
}

/** 一行 HTML 按 <b> 标签切成 {label, text} 片段 */
function boldChunks(lineHtml) {
  const s = String(lineHtml ?? "")
    .replace(/<b\s*>/gi, "<b>")
    .replace(/<\/b\s*>/gi, "</b>")
    .replace(/<i\s*>/gi, "")
    .replace(/<\/i\s*>/gi, "");
  const out = [];
  const re = /<b>([\s\S]*?)<\/b>/gi;
  let pos = 0;
  let m;
  while ((m = re.exec(s))) {
    const pre = cleanInline(s.slice(pos, m.index));
    if (pre) out.push({ label: null, text: pre });
    const label = cleanInline(m[1]);
    const next = s.indexOf("<b>", re.lastIndex);
    const end = next === -1 ? s.length : next;
    const text = cleanInline(s.slice(re.lastIndex, end));
    out.push({ label, text });
    pos = end;
    re.lastIndex = end;
  }
  const tail = cleanInline(s.slice(pos));
  if (tail) out.push({ label: null, text: tail });
  return out;
}

// ---------- 属性区解析 ----------

const FOOTER_LABELS = {
  alignment: "阵营",
  阵营: "阵营",
  languages: "语言",
  language: "语言",
  语言: "语言",
  skills: "技能",
  skill: "技能",
  技能: "技能",
  str: "力量",
  strength: "力量",
  力量: "力量",
  dex: "敏捷",
  dexterity: "敏捷",
  敏捷: "敏捷",
  wis: "感知",
  wisdom: "感知",
  感知: "感知",
  con: "体质",
  constitution: "体质",
  体质: "体质",
  int: "智力",
  intelligence: "智力",
  智力: "智力",
  cha: "魅力",
  charisma: "魅力",
  魅力: "魅力",
  equipment: "装备",
  gear: "装备",
  装备: "装备",
};

function labelKey(label) {
  return String(label ?? "").replace(/\s+/g, "").toLowerCase();
}

function isFooterLabel(label) {
  const k = labelKey(label);
  if (!k) return false;
  if (FOOTER_LABELS[k]) return true;
  return Object.keys(FOOTER_LABELS).some((x) => k === x);
}

function normFooterLabel(label) {
  const k = labelKey(label);
  return FOOTER_LABELS[k] ?? String(label ?? "").trim();
}

/** 把 DDI 速度行的额外部分翻成中文移动方式（供 parseCreature 识别 飞行/游泳/攀爬） */
function zhSpeedExtra(extra) {
  if (!extra) return "";
  return extra
    .replace(/\b(?:fly|flying)\s*(\d+)?/gi, (_m, d) => (d ? `飞行${d}` : "飞行"))
    .replace(/\b(?:climb|climbing)\s*(\d+)?/gi, (_m, d) => (d ? `攀爬${d}` : "攀爬"))
    .replace(/\b(?:swim|swimming)\s*(\d+)?/gi, (_m, d) => (d ? `游泳${d}` : "游泳"))
    .replace(/\b(?:burrow|burrowing)\s*(\d+)?/gi, (_m, d) => (d ? `掘地${d}` : "掘地"))
    .replace(/\b(?:teleport|teleporting)\s*(\d+)?/gi, (_m, d) => (d ? `传送${d}` : "传送"))
    .replace(
      /\b(?:hover|clumsy|tunneling|aquatic|forest\s*walk|ice\s*walk|earth\s*walk|spider\s*climb|wall\s*walk|see\s*also\s+[^,;()]*)\b/gi,
      "",
    )
    .replace(/看见\s*同样\s*[^,;()]*/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[，,;；\s]+|[，,;；\s]+$/g, "");
}

function createStats() {
  return {
    hp: null, bloodied: null, init: null,
    ac: null, fort: null, ref: null, will: null,
    perception: null, senses: [],
    speed: null, speedExtra: "",
    saving: "", ap: null,
    resist: "", vuln: "", immune: "", surge: "",
    hpNote: "",
    traits: [],       // 属性区里的被动能力/灵气 {name,text}
    footer: [],       // {label,text}
    unknown: [],      // 未能归类的片段（仅调试）
  };
}

function pushSense(stats, text) {
  const t = text.trim();
  if (t && !stats.senses.includes(t)) stats.senses.push(t);
}

function handleStatChunk(chunk, stats) {
  const rawLabel = chunk.label;
  const text = (chunk.text ?? "").trim();
  if (rawLabel == null) {
    if (!text) return;
    // 无标签片段：多为表格右侧栏的「昏暗视觉」等感官词或残留值
    if (/(视觉|vision|感知|tremorsense|blindsight|low-light|darkvision)/i.test(text)) {
      pushSense(stats, text);
    } else if (/\d/.test(text) && stats.unknown.length < 6) {
      stats.unknown.push({ label: null, text });
    }
    return;
  }
  const k = labelKey(rawLabel);
  const lab = String(rawLabel).trim();

  // —— 先攻 ——
  if (/^(先攻|initiative|init)$/.test(k)) {
    const n = toInt(text);
    if (n !== null && /^[+-]?\d/.test(text.trim())) stats.init = n;
    return;
  }
  // —— HP / 重伤 ——
  if (/^(hp|生命值|hitpoints?)$/.test(k)) {
    const m = text.match(/(\d[\d,]*)/);
    if (m) stats.hp = parseInt(m[1].replace(/,/g, ""), 10);
    if (/失手/.test(text) && /杂兵/.test(text)) stats.hpNote = "失手攻击无法伤害杂兵";
    return;
  }
  if (/^(重伤|bloodied)$/.test(k)) {
    const m = text.match(/(\d[\d,]*)/);
    if (m) stats.bloodied = parseInt(m[1].replace(/,/g, ""), 10);
    return;
  }
  // —— 防御 ——
  if (k === "ac" || k === "护甲") { const n = toInt(text); if (n !== null) stats.ac = n; return; }
  if (/^(强韧|fortitude|fort)$/.test(k)) { const n = toInt(text); if (n !== null) stats.fort = n; return; }
  if (/^(反射|reflex|ref)$/.test(k)) { const n = toInt(text); if (n !== null) stats.ref = n; return; }
  if (/^(意志|will)$/.test(k)) { const n = toInt(text); if (n !== null) stats.will = n; return; }
  // —— 感官 ——
  if (/^(senses?|感官)$/.test(k)) {
    let rest = text;
    const pm = text.match(/(?:侦查|perception)\s*[:：]?\s*([+-]?\d+)/i);
    if (pm) {
      stats.perception = parseInt(pm[1], 10);
      rest = text.replace(pm[0], "");
    }
    rest = rest.replace(/^[;；,，\s]+|[;；,，\s]+$/g, "").trim();
    if (rest) pushSense(stats, rest);
    return;
  }
  if (/^(侦查|perception)$/.test(k)) {
    const pm = text.match(/([+-]?\d+)/);
    if (pm) stats.perception = parseInt(pm[1], 10);
    const rest = text.replace(/[+-]?\d+/, "").trim();
    if (rest) pushSense(stats, rest);
    return;
  }
  // —— 速度 ——
  if (/^(速度|speed)$/.test(k)) {
    const m = text.match(/(\d+)/);
    {
      // 速度行尾误粘的感官词（如 T 格式右侧栏「Darkvision」）→ 归入感官
      for (const sm of text.matchAll(/(Darkvision|Low-light vision|昏暗视觉|微光视觉|黑暗视觉|Tremorsense|Blindsight|Truesight|震动感知|盲视|真实视觉)/gi)) {
        pushSense(stats, sm[1]);
      }
    }
    if (m) {
      // 常见写法「6, fly 6」「2 (clumsy), fly 6」
      const before = text.slice(0, m.index).trim();
      const after = text.slice(m.index + m[0].length)
        .replace(/\(?altitude limit\s*\d+\)?/gi, "")
        .replace(/(Darkvision|Low-light vision|昏暗视觉|微光视觉|黑暗视觉|Tremorsense|Blindsight|Truesight|震动感知|盲视|真实视觉)/gi, "");
      const walkCandidate = before.replace(/[^0-9]/g, "");
      if (walkCandidate) {
        stats.speed = stats.speed ?? parseInt(walkCandidate, 10);
        stats.speedExtra = (stats.speedExtra + " " + after).replace(/\s+/g, " ").trim();
      } else {
        stats.speed = parseInt(m[1], 10);
        stats.speedExtra = (stats.speedExtra + " " + after).replace(/\s+/g, " ").trim();
      }
    } else {
      // 「速度 —」等：仅保留附加移动方式
      stats.speedExtra = (stats.speedExtra + " " + text).replace(/\s+/g, " ").trim();
    }
    return;
  }
  // —— 豁免 / 行动点 ——
  if (/^(豁免检定|豁免|savingthrows?|savingthrow|saves?)$/.test(k)) {
    stats.saving = text.replace(/[;；,，。\s]+$/g, "");
    return;
  }
  if (/^(行动点|动作点|动作points?|actionpoints?|ap)$/.test(k)) {
    const n = toInt(text);
    if (n !== null) stats.ap = n;
    return;
  }
  // —— 抗性 / 易伤 / 免疫 ——
  if (/^(抗力|resist|resistance)$/.test(k)) {
    stats.resist = (stats.resist ? stats.resist + "；" : "") + text.replace(/[;；]\s*$/, "").trim();
    return;
  }
  if (/^(易伤|vulnerable|vulnerability)$/.test(k)) {
    stats.vuln = (stats.vuln ? stats.vuln + "；" : "") + text.replace(/[;；]\s*$/, "").trim();
    return;
  }
  if (/^(免疫|immune|immunity|immunities)$/.test(k)) {
    stats.immune = (stats.immune ? stats.immune + "；" : "") + text.replace(/[;；]\s*$/, "").trim();
    return;
  }
  if (/^(医疗surges?|surges?|surgevalue|回复力)$/.test(k)) {
    stats.surge = (stats.surge ? stats.surge + "；" : "") + `${lab} ${text}`.trim();
    return;
  }
  // —— 页脚属性 ——
  if (isFooterLabel(lab)) {
    stats.footer.push({ label: normFooterLabel(lab), text });
    return;
  }
  // —— 其他带标签的能力行（灵气/特性/再生……） ——
  if (/回归|再生|regeneration/.test(k) && !/灵气/.test(text)) {
    stats.traits.push({ name: lab, text });
    return;
  }
  if (/灵气|aura/i.test(text) || /^(灵气|aura)/i.test(text)) {
    stats.traits.push({ name: lab, text });
    return;
  }
  stats.traits.push({ name: lab, text });
}

// ---------- 动作/频率/威力头解析 ----------

const ICON_CHARS = "⚔➶ᗕ☼⊗⇤➹◎⊕";
const ICON_TO_WIKI = {
  "⚔": "melee",
  "➶": "range",
  "ᗕ": "close",
  "☼": "aura",
  "⊗": "area",
  "⇤": "close",
  "➹": "range",
  "◎": "rangebasic",
  "⊕": "meleebasic",
};
const BASIC_ICON = {
  melee: "meleebasic",
  range: "rangebasic",
};

const SECTION_KIND = [
  [/traits?|特性/i, "trait"],
  [/标准|standard/i, "standard"],
  [/次要|minor/i, "minor"],
  [/移动|move/i, "move"],
  [/自由|free/i, "free"],
  [/trigger|触发|直觉|immediate|opportunity/i, "immediate"],
];

function mapSectionKind(text) {
  const t = cleanInline(text);
  for (const [re, kind] of SECTION_KIND) if (re.test(t)) return kind;
  return "trait";
}

const RE_ACTION = [
  [/immediate|interrupt|reaction|opportunity|triggered|直觉|即时|借机|触发/i, "immediate"],
  [/标准|\bstandard\b/i, "standard"],
  [/次要|\bminor\b/i, "minor"],
  [/移动|\bmove\b/i, "move"],
  [/自由|\bfree\b/i, "free"],
  [/无动作|no\s*action/i, "none"],
];

function detectAction(tok) {
  for (const [re, kind] of RE_ACTION) if (re.test(tok)) return kind;
  return null;
}

function timingFromToken(tok) {
  const t = tok.toLowerCase();
  if (/immediate\s*interrupt|interrupt|直觉打断|即时中断/.test(t)) return "直觉打断";
  if (/immediate\s*reaction|reaction|直觉反应|即时反应/.test(t)) return "直觉反应";
  if (/opportunity|借机/.test(t)) return "借机动作";
  if (/triggered|触发/.test(t)) return "触发";
  return "";
}

function normalizeRechargeToken(tokens) {
  const joined = tokens.join(" ");
  const dice = (joined.match(/[⚀⚁⚂⚃⚄⚅]/g) ?? []).join("");
  if (dice) return `充能 ${dice}`;
  const digits = joined.match(/充能\s*(\d+(?:\s*\d+)*)|recharge\s*(\d+(?:\s*\d+)*)/i);
  if (digits) return `充能 ${digits[1] ?? digits[2]}`;
  return "充能";
}

function normalizeAuraToken(tok, extraNumber) {
  const m = String(tok).match(/(?:灵气|aura)\s*(\d+)/i);
  const n = m?.[1] ?? extraNumber;
  return n ? `灵气${n}` : "灵气";
}

/**
 * 解析一个威力标题块（<p class='flavor alt'> 内容）。
 * 返回 { name, icon, actionKind, freq, keywords, triggerText, requirementText, timing, auraRadius, isPassive }
 */
function parsePowerHeader(innerHtml, sectionKind) {
  let s = String(innerHtml ?? "").trim();

  // 1) 开头图标
  let iconKey = null;
  let m = s.match(new RegExp(`^[（(]\\s*([${ICON_CHARS}])\\s*[)）]\\s*`));
  if (m) {
    iconKey = ICON_TO_WIKI[m[1]] ?? null;
    if (iconKey && BASIC_ICON[iconKey]) iconKey = BASIC_ICON[iconKey];
    s = s.slice(m[0].length);
  } else {
    m = s.match(new RegExp(`^([${ICON_CHARS}])\\s*`));
    if (m) {
      iconKey = ICON_TO_WIKI[m[1]] ?? null;
      s = s.slice(m[0].length);
    }
  }

  // 2) 名称（首个 <b>）
  let name = "";
  let rest = "";
  const bm = s.match(/<b>\s*([\s\S]*?)\s*<\/b>/i);
  if (bm) {
    name = cleanInline(bm[1]);
    rest = s.slice(bm.index + bm[0].length);
  } else {
    const idx = s.search(/[（(✦]/);
    if (idx === -1) {
      name = cleanInline(s);
      rest = "";
    } else {
      name = cleanInline(s.slice(0, idx));
      rest = s.slice(idx);
    }
  }
  name = name.replace(/\s+/g, " ").trim();
  if (!name) return null;

  const restText = cleanInline(rest);

  // 3) 括号内信息 + ✦ 之后信息
  const parenTokens = [];
  for (const pm of restText.matchAll(/[（(]([^（）()]*)[)）]/g)) {
    for (const piece of pm[1].split(/[;,；，]/)) {
      if (piece.trim()) parenTokens.push(piece.trim());
    }
  }
  const restNoParen = restText.replace(/[（(][^（）()]*[)）]/g, " ");
  const starParts = restNoParen
    .split("✦")
    .map((x) => x.trim())
    .filter(Boolean);
  const starTokens = [];
  for (const part of starParts) {
    for (const piece of part.split(/[;；,，]/)) {
      if (piece.trim()) starTokens.push(piece.trim());
    }
  }

  // 4) 归类 token
  let actionKind = null;
  let timing = "";
  let atWill = false, encounter = false, daily = false, recharge = false;
  let perRound = null, perEncounter = null, perDay = null;
  let auraTok = null;
  let auraNumber = null;
  const conditions = [];
  const requirements = [];
  const keywords = [];

  for (const tok of [...parenTokens, ...starTokens]) {
    const t = tok.trim();
    if (!t) continue;
    const act = detectAction(t);
    if (act && !actionKind) {
      actionKind = act;
      const tm = timingFromToken(t);
      if (tm) timing = tm;
    }
    // 频率/次数/灵气：一个 token 可能同时带动作+次数（如「次要 1/round」）
    if (/(\d+)\s*\/\s*round|每轮/i.test(t)) {
      const n = parseInt((t.match(/(\d+)\s*\/\s*round/) ?? [])[1] ?? "1", 10);
      perRound = Math.max(perRound ?? 1, n);
    }
    if (/(\d+)\s*\/\s*encounter|每遭遇/i.test(t)) {
      const n = parseInt((t.match(/(\d+)\s*\/\s*encounter/) ?? [])[1] ?? "1", 10);
      perEncounter = Math.max(perEncounter ?? 1, n);
    }
    if (/(\d+)\s*\/\s*day|每日/i.test(t) && /\d+\s*\/\s*day/i.test(t)) {
      const n = parseInt((t.match(/(\d+)\s*\/\s*day/) ?? [])[1] ?? "1", 10);
      perDay = Math.max(perDay ?? 1, n);
    }
    if (/充能|recharge/i.test(t)) recharge = true;
    if (/\baura\b|^灵气/i.test(t)) {
      auraTok = t;
      const am = t.match(/(?:灵气|aura)\s*(\d+)/i);
      if (am) auraNumber = parseInt(am[1], 10);
    }
    if (/(?:^|\b)(?:when|whenever|while|if)\b|^当|^如果/i.test(t)) conditions.push(t);
    if (/^requires?\b|^requirements?\b|^需求|^要求/i.test(t)) requirements.push(t);
    if (/\bat[- ]will\b|随意/i.test(t)) atWill = true;
    if (/\bencounter\b|遭遇/i.test(t)) encounter = true;
    if (/\bdaily\b|每日/i.test(t)) daily = true;

    // 未归类为动作/频率/条件的 → 关键词
    const isCond = /(?:^|\b)(?:when|whenever|while|if)\b|^当|^如果/i.test(t);
    const isReq = /^requires?\b|^requirements?\b|^需求|^要求/i.test(t);
    const isFreq = /at[- ]will|随意|\bencounter\b|遭遇|\bdaily\b|每日|充能|recharge|round|\/day/i.test(t);
    const isAura = /\baura\b|^灵气/i.test(t);
    const isActionOnly = act && !isFreq && !isAura && !isCond && !isReq && /^(标准|次要|移动|自由|无动作|standard|move|minor|free|no action|immediate|interrupt|reaction|opportunity|triggered|直觉|即时|借机|触发|直觉反应|直觉打断|即时反应|即时中断|借机动作)[\s\d/]*$/i.test(t);
    if (!isCond && !isReq && !isFreq && !isAura && !isActionOnly) keywords.push(t);
    // 同时带动作与频率的 token（「标准, 随意」已在括号拆分；「次要 1/round」）不把动作词当关键词
    if (act && isFreq && !isCond && !isReq && !isAura) {
      const cleaned = t.replace(/(标准动作|标准|standard|次要动作|次要|minor|移动动作|移动|move|自由动作|自由|free|immediate\s*(reaction|interrupt)?|opportunity(\s*action)?|triggered|reaction|interrupt|借机动作|借机|直觉打断|直觉反应|即时中断|即时反应|触发动作|触发)/gi, "").replace(/(\d+)\s*\/\s*round|at[- ]will|随意|encounter|遭遇|daily|每日|recharge|充能|[;；,，]/gi, "").trim();
      if (cleaned && !keywords.includes(cleaned)) keywords.push(cleaned);
    }
  }

  // 5) 频率归一
  let freq = "";
  if (perEncounter) freq = perEncounter > 1 ? `每遭遇${perEncounter}次` : "遭遇";
  else if (daily || perDay) freq = "每日";
  else if (recharge) freq = normalizeRechargeToken([...parenTokens, ...starTokens]);
  else if (perRound) freq = perRound === 1 ? "每轮一次" : `每轮${perRound}次`;
  else if (encounter) freq = "遭遇";
  else if (atWill) freq = "随意";
  else if (auraTok) {
    freq = normalizeAuraToken(auraTok, auraNumber);
  }

  // 灵气：图标或频率是灵气
  let isAura = iconKey === "aura" || /^灵气/.test(freq);
  if (isAura && !/^灵气/.test(freq)) freq = normalizeAuraToken(auraTok ?? "灵气", auraNumber);

  // 6) 动作类别
  let kind;
  if (isAura) kind = "aura";
  else if (actionKind) kind = actionKind === "none" ? "trait" : actionKind;
  else if (sectionKind && sectionKind !== "auto") kind = sectionKind;
  else kind = "trait";

  // 7) 触发/需求
  let triggerText = "";
  let requirementText = "";
  if (conditions.length) {
    const cond = conditions.join("；").replace(/^[;；\s]+/, "");
    triggerText = timing ? `${cond}（${timing}）` : cond;
  } else if (timing && kind === "immediate") {
    triggerText = `（${timing}）`;
  }
  if (requirements.length) {
    requirementText = requirements
      .join("；")
      .replace(/^requires?\s*[:：]?\s*/i, "")
      .replace(/^requirements?\s*[:：]?\s*/i, "")
      .trim();
  }

  return {
    name,
    icon: iconKey,
    kind,
    freq,
    keywords: dedupe(keywords.map((k) => k.trim()).filter(Boolean)),
    triggerText,
    requirementText,
    auraRadius: auraNumber,
    isPassive: !actionKind && !freq && !iconKey,
  };
}

function dedupe(arr) {
  return [...new Set(arr)];
}

// ---------- 威力正文解析 ----------

const SEG_LABELS = [
  [/^(次要\s*攻击|次要攻击|secondary\s*attack|second\s*attack)$/i, "secondary"],
  [/^(攻击|attack)$/i, "attack"],
  [/^(命中|hit)$/i, "hit"],
  [/^(失手|未命中|miss)$/i, "miss"],
  [/^(效果|effect)$/i, "effect"],
  [/^(触发|trigger)$/i, "trigger"],
  [/^(需求|要求|requirement|requirements)$/i, "requirement"],
  [/^(维持.*|sustain.*)$/i, "sustain"],
  [/^(后续|aftereffect)$/i, "aftereffect"],
  [/^(特殊|special)$/i, "special"],
  [/^(第一|第一次|first)\s*(?:failed\s*saving\s*throw|豁免.*)$/i, "saveFail1"],
  [/^(第二|第二次|second)\s*(?:failed\s*saving\s*throw|豁免.*)$/i, "saveFail2"],
  [/^(每个|每次|every|each)\s*(?:failed\s*saving\s*throw|豁免.*)$/i, "saveFailN"],
];

function matchSegLabel(text) {
  for (const [re, key] of SEG_LABELS) {
    // 标签后可以跟（时机）/ (timing)。SEG_LABELS 的 pattern 带 ^...$ 锚点，拼进前缀匹配前要去掉
    // 去掉锚点，并把内部捕获组改为非捕获组，保证 m[1] 始终是「（时机）」
    const core = re.source.replace(/^\^/, "").replace(/\$$/, "").replace(/\((?!\?)/g, "(?:");
    const m = text.match(new RegExp(`^${core}\\s*(?:[（(]([^）)]*)[)）])?\\s*(?:[:：]\\s*)?`, "i"));
    if (m && m[0].length > 0) {
      const rest = text.slice(m[0].length).trim();
      // 纯标签才认（避免「效果区域内的生物…」被当标签）：标签后必须有冒号或整行就是标签，或括号时机
      const hasColon = /[:：]/.test(m[0]);
      if (!hasColon && rest && !/^[（(]/.test(text)) {
        // 例如「效果区域内的…」——只有标签本身紧跟空白且后文像正文时不当作显式分段
        continue;
      }
      return { key, timing: (m[1] ?? "").trim(), rest };
    }
  }
  return null;
}

function normDefense(d) {
  const s = String(d ?? "").trim().toLowerCase();
  if (s === "ac") return "AC";
  if (/强韧|fortitude|fort/.test(s)) return "强韧";
  if (/反射|reflex/.test(s)) return "反射";
  if (/意志|will/.test(s)) return "意志";
  return String(d ?? "").trim();
}

/** 射程文本归一（→ 本工程引擎可识别的写法，如 近战1 / 远程10/20 / 近程爆发5 / 区域10爆发1） */
function canonicalRange(raw) {
  let s = String(raw ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\breach\b/gi, "近战")
    .replace(/\bmelee\b/gi, "近战")
    .replace(/\branged\b/gi, "远程")
    .replace(/\bclose\b/gi, "近程")
    .replace(/\barea\b/gi, "区域")
    .replace(/\baura\b/gi, "灵气")
    .replace(/\bburst\b/gi, "爆发")
    .replace(/\bblast\b/gi, "冲击")
    .replace(/\bwall\b/gi, "墙")
    .replace(/\bwithin\b/gi, "内")
    .trim();

  // 区域 爆发 墙 N 内 M
  let m = s.match(/区域\s*爆发\s*墙\s*(\d+)\s*(?:内)?\s*(\d+)/);
  if (m) return `区域${m[2]}墙${m[1]}`;
  // 区域 爆发 N 内 M
  m = s.match(/区域\s*爆发\s*(\d+)\s*(?:内)?\s*(\d+)/);
  if (m) return `区域${m[2]}爆发${m[1]}`;
  // 区域爆发 + 范围 写法兜底
  m = s.match(/区域\s*(\d+)\s*内?\s*爆发\s*(\d+)/);
  if (m) return `区域${m[1]}爆发${m[2]}`;

  const multi = /或|\bor\b/i.test(s);
  const normOne = (part) => {
    let t = part.trim().replace(/^[,，;；\s]+|[,，;；\s]+$/g, "");
    let mm = t.match(/近程\s*爆发\s*(\d+)/);
    if (mm) return `近程爆发${mm[1]}`;
    mm = t.match(/近程\s*冲击\s*(\d+)/);
    if (mm) return `近程冲击${mm[1]}`;
    mm = t.match(/近战\s*(\d+)\s*\/\s*(\d+)/);
    if (mm) return `近战${mm[1]}/${mm[2]}`;
    mm = t.match(/近战\s*(\d+)/);
    if (mm) return `近战${mm[1]}`;
    mm = t.match(/远程\s*(\d+)\s*\/\s*(\d+)/);
    if (mm) return `远程${mm[1]}/${mm[2]}`;
    mm = t.match(/远程\s*(\d+)/);
    if (mm) return `远程${mm[1]}`;
    mm = t.match(/触及\s*(\d+)/);
    if (mm) return `近战${mm[1]}`;
    // 兜底：保留词间空格（供译文库按原文精确匹配；压缩空格会导致英文片段无法翻译）
    return t.replace(/\s+/g, " ").trim();
  };
  if (multi) {
    const parts = s.split(/或|\bor\b/i).map(normOne).filter(Boolean);
    if (parts.length > 1) return parts.slice(0, 2).join("或");
  }
  return normOne(s);
}

const TARGET_REPLACE = [
  [/^one creature$/i, "一个生物"],
  [/^one enemy$/i, "一个敌人"],
  [/^one ally$/i, "一个盟友"],
  [/^each enemy in the burst$/i, "爆发范围内的每个敌人"],
  [/^enemies in the burst$/i, "爆发范围内的敌人"],
  [/^creatures in the burst$/i, "爆发范围内的生物"],
  [/^targets? enemies in the burst$/i, "爆发范围内的敌人"],
  [/^targets? creatures in the burst$/i, "爆发范围内的生物"],
  [/^the (?:primary )?target$/i, "主要目标"],
];

function canonicalTarget(raw) {
  let t = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "一个生物";
  // 去掉末尾的标点
  t = t.replace(/^[,，;；\s]+|[,，;；.\s]+$/g, "");
  for (const [re, zh] of TARGET_REPLACE) if (re.test(t)) return zh;
  // 英文常见片段翻译
  t = t
    .replace(/\bone creature\b/gi, "一个生物")
    .replace(/\bone enemy\b/gi, "一个敌人")
    .replace(/\beach enemy\b/gi, "每个敌人")
    .replace(/\beach creature\b/gi, "每个生物")
    .replace(/\benemies\b/gi, "敌人")
    .replace(/\bcreatures\b/gi, "生物")
    .replace(/\bcreature\b/gi, "生物")
    .replace(/\btargets?\b/gi, "目标")
    .replace(/\bwithin\b/gi, "在…范围内")
    .replace(/\bof\b/gi, "的");
  return t;
}

/** 拆分攻击行：返回 { rangeRaw, bonusText, defense, trailing } 或 null */
function parseCompactAttack(line) {
  // 先按分号分段（英文/中文分号），找到含 vs. 的一段
  const parts = String(line).split(/[;；]/).map((s) => s.trim()).filter(Boolean);
  const vsIdx = parts.findIndex((p) => /\bvs\.?\s*(AC|强韧|反射|意志|fortitude|reflex|will)/i.test(p));
  if (vsIdx === -1) {
    // 「+6 vs AC」等形式单行兜底
    const m = String(line).match(/^((?:[+-][^+;；]*?))\s*vs\.?\s*(AC|强韧|反射|意志|fortitude|reflex|will)\s*([\s\S]*)$/i);
    if (!m) return null;
    return { rangeRaw: "", bonusText: m[1].trim(), defense: normDefense(m[2]), trailing: (m[3] ?? "").replace(/^[;；\s]+/, "").trim() };
  }
  const vsPart = parts[vsIdx];
  const vm2 = vsPart.match(/^(.*?)\s*vs\.?\s*(AC|强韧|反射|意志|fortitude|reflex|will)\s*([\s\S]*)$/i);
  if (!vm2) return null;
  const bonusText = vm2[1].trim();
  // 带范围 + 目标 的前置段
  let rangeRaw = parts.slice(0, vsIdx).join("; ");
  // 次要攻击 +6 vs 强韧：把「次要 攻击」剥离为前置说明
  let prefixNote = "";
  const noteM = rangeRaw.match(/^(次要\s*攻击|次要\s*Attack|攻击\s*[（(][^）)]*[)）])\s*[:：]?\s*(.*)$/i);
  if (noteM) {
    prefixNote = noteM[1].trim();
    rangeRaw = noteM[2].trim();
  }
  const trailing = [vm2[3] ?? "", ...parts.slice(vsIdx + 1)].map((s) => s.trim()).filter(Boolean).join("；");
  return { rangeRaw: rangeRaw.trim(), bonusText, defense: normDefense(vm2[2]), trailing, prefixNote };
}

/** 把「近战 1 (一个生物)」拆成 { range, target } */
function splitRangeTarget(rangeRaw) {
  let s = String(rangeRaw ?? "").trim();
  if (!s) return { range: "", target: "" };
  let target = "";
  const m = s.match(/^(.*?)[（(]([^（）()]*)[)）]\s*$/);
  if (m) {
    // 只有最后一个括号是目标描述（如「近战 1 (一个生物)」）
    const inner = m[2].trim();
    if (inner && !/^\d+$/.test(inner)) {
      target = inner;
      s = m[1].trim();
    }
  }
  // 「近战 1 或 远程 10 (一个生物)」已在上面剥掉目标
  return { range: canonicalRange(s), target };
}

function buildAttackSegment(seg) {
  const { range, target } = splitRangeTarget(seg.rangeRaw);
  const tn = canonicalTarget(target);
  let bonus = String(seg.bonusText ?? "").replace(/\s+/g, " ").trim();
  // 纯数字加值去掉内部空格
  if (/^[+-]\s*\d+$/.test(bonus)) bonus = bonus.replace(/\s+/g, "");
  const defense = normDefense(seg.defense);
  const timing = seg.timing ? `（${translateTiming(seg.timing)}）` : "";
  // 有射程才写「射程（目标）；」；无射程（如 DDI 漏译近战距离的近战攻击）按旧库写法直接「攻击：+X vs. 防御」
  const head = range ? `${range}（${tn}）；` : "";
  const bonusPart = timing ? `${bonus} vs. ${defense}${timing}` : `${bonus} vs. ${defense}`;
  return `攻击：${head}${bonusPart}`;
}

function translateTiming(t) {
  const s = String(t ?? "").trim();
  return s
    .replace(/immediate\s*reaction/gi, "直觉反应")
    .replace(/immediate\s*interrupt/gi, "直觉打断")
    .replace(/opportunity(?:\s*action)?/gi, "借机动作")
    .replace(/free\s*action/gi, "自由动作")
    .replace(/minor\s*action/gi, "次要动作")
    .replace(/standard\s*action/gi, "标准动作")
    .replace(/move\s*action/gi, "移动动作")
    .replace(/no\s*action/gi, "无动作")
    .replace(/triggered(?:\s*action)?/gi, "触发动作");
}

const SEG_LABEL_ZH = {
  attack: "攻击",
  hit: "命中",
  miss: "失手",
  effect: "效果",
  trigger: "触发",
  requirement: "需求",
  secondary: "次要攻击",
  sustain: "维持",
  aftereffect: "后续效果",
  special: "特殊",
  saveFail1: "第一次豁免失败",
  saveFail2: "第二次豁免失败",
  saveFailN: "每次豁免失败",
};

/**
 * 紧凑攻击行的尾段可能内嵌「Miss: 一半伤害」「失手：…」「Effect: …」等（DDI 常把多段写在同一行）。
 * 按这些标签切开并依次推入分段：首段为命中，其后按标签类型归段。
 */
function pushTrailingSegments(compactTrailing, pushSeg) {
  const t = String(compactTrailing ?? "").trim();
  if (!t) return;
  const re = /(?:^|[\s。；;,.，])(miss|失手|未命中|effect|效果|secondary\s*attack|次要\s*攻击)\s*[:：]/gi;
  const hits = [];
  let m;
  while ((m = re.exec(t))) hits.push({ idx: m.index, label: m[1].toLowerCase(), end: m.index + m[0].length });
  if (!hits.length) {
    pushSeg("hit", t);
    return;
  }
  const first = t.slice(0, hits[0].idx).trim();
  if (first) pushSeg("hit", first);
  for (let i = 0; i < hits.length; i++) {
    const label = hits[i].label;
    const body = t.slice(hits[i].end, i + 1 < hits.length ? hits[i + 1].idx : t.length).trim();
    const kind = /miss|失手|未命中/.test(label) ? "miss" : /effect|效果/.test(label) ? "effect" : "secondary";
    if (body) pushSeg(kind, body);
  }
}

/**
 * 解析一个威力/特性的全部 flavorIndent 正文，输出规范化描述行数组。
 * 同时返回是否识别出攻击行等诊断信息。
 */
function parsePowerBody(bodies) {
  const segments = []; // { kind, timing, content, attack? }
  let current = null;
  const pushSeg = (kind, content, timing = "") => {
    const c = String(content ?? "").trim();
    if (!c && kind !== "attack") return;
    const seg = { kind, timing: timing.trim(), content: c };
    segments.push(seg);
    current = seg;
  };
  const appendToCurrent = (text) => {
    const t = String(text ?? "").trim();
    if (!t) return;
    if (current) current.content = current.content ? `${current.content} ${t}` : t;
    else pushSeg("effect", t);
  };

  for (const bodyHtml of bodies) {
    const text = htmlToText(bodyHtml);
    if (!text) continue;
    const rawLines = text.split("\n").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
    for (const line of rawLines) {
      // 1) 显式标签行（攻击：/命中：/效果 (自由 Action): …）
      const lab = matchSegLabel(line);
      if (lab) {
        if (lab.key === "attack" || lab.key === "secondary") {
          const compact = parseCompactAttack(lab.rest);
          if (compact) {
            const segKind = lab.key === "secondary" ? "secondary" : "attack";
            if (segKind === "secondary" && compact.rangeRaw === "" && !lab.rest.match(/[（(]/)) {
              // 「次要 攻击：+6 vs 强韧；…」——攻击本身就是次要攻击
            }
            segments.push({ kind: "attack", timing: lab.timing || compact.prefixNote || "", ...compact, rawRest: lab.rest });
            current = segments[segments.length - 1];
            if (compact.trailing) pushTrailingSegments(compact.trailing, pushSeg);
            // 后续以「命中：」等标签另起
            continue;
          }
          // 攻击行但解析不出加值（如 +Intelligence vs. AC）
          const raw = lab.rest.trim();
          segments.push({ kind: "attackRaw", timing: lab.timing, content: raw });
          current = segments[segments.length - 1];
          continue;
        }
        const key = lab.key === "requirement" ? "requirement" : lab.key;
        pushSeg(key, lab.rest, lab.timing);
        continue;
      }

      // 2) 无冒号的紧凑攻击行（DDI 新版格式：+6 vs AC; 1d8+7 伤害 / 近程 爆发 5; …）
      const compact = parseCompactAttack(line);
      if (compact && compact.bonusText) {
        segments.push({ kind: "attack", timing: compact.prefixNote ?? "", ...compact, rawRest: line });
        current = segments[segments.length - 1];
        if (compact.trailing) pushTrailingSegments(compact.trailing, pushSeg);
        continue;
      }

      // 3) 普通文本：并入当前分段，否则作为「效果」
      appendToCurrent(line);
    }
  }
  return segments;
}

// ---------- 单个怪物转换 ----------

function numOr(v, fallback = "") {
  return v === null || v === undefined ? fallback : String(v);
}

function normalizeDescText(s) {
  // 保护「vs.」「e.g.」等缩写里的点，避免被句号归一改成「vs。」导致解析器认不出攻击行
  const DOT = "\u0001";
  return String(s ?? "")
    .replace(/&nbsp;/gi, " ")
    .replace(/[\u00a0]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "$1")
    .replace(/;/g, "；")
    .replace(/\bvs\./gi, `vs${DOT}`)
    .replace(/\be\.g\./gi, `e${DOT}g${DOT}`)
    .replace(/\bi\.e\./gi, `i${DOT}e${DOT}`)
    .replace(/\betc\./gi, `etc${DOT}`)
    .replace(/\.(?=\s|$)/g, "。")
    .replace(/。{2,}/g, "。")
    .replace(/；{2,}/g, "；")
    .replace(/：\s+/g, "：")
    .replace(new RegExp(DOT, "g"), ".")
    .trim();
}

/** 伤害文本归一：把「4 伤害」「4 暗蚀 伤害」补成「4点伤害」「4点暗蚀伤害」，与现有库写法一致 */
const DMG_TYPE_WORDS = "强酸|寒冰|冰霜|火焰|闪电|雷鸣|光耀|光明|暗蚀|暗影|毒素|心灵|神经|精神|力场|物理|钝击|穿刺|挥砍|酸|火";
function normalizeDamagePhrases(s) {
  return String(s ?? "")
    .replace(new RegExp(`(?<![\\d+\\-d])(\\d+)\\s*点?\\s*(${DMG_TYPE_WORDS})\\s*伤害`, "g"), "$1点$2伤害")
    .replace(/(?<![\d+\-d])(\d+)\s*伤害/g, "$1点伤害");
}

/** 把解析后的正文分段渲染为 description HTML 文本行 */
function renderSegments(segments, header) {
  const lines = [];
  if (header.triggerText) lines.push(`触发：${esc(normalizeDescText(header.triggerText))}`);
  if (header.requirementText) lines.push(`需求：${esc(normalizeDescText(header.requirementText))}`);

  const hasBodySegments = segments.length > 0;
  for (const seg of segments) {
    if (seg.kind === "attack") {
      lines.push(esc(normalizeDescText(buildAttackSegment(seg))));
    } else if (seg.kind === "attackRaw") {
      // 无法自动解析加值的攻击行：保留原文并标注需手填
      lines.push(`攻击（需手填加值）：${esc(normalizeDescText(seg.content))}`);
    } else if (seg.kind === "hit" || seg.kind === "miss" || seg.kind === "effect" || seg.kind === "trigger" || seg.kind === "requirement" || seg.kind === "sustain" || seg.kind === "secondary" || seg.kind === "aftereffect" || seg.kind === "special" || seg.kind.startsWith("saveFail")) {
      const label = SEG_LABEL_ZH[seg.kind] ?? seg.kind;
      let content = normalizeDescText(seg.content);
      if (seg.kind === "hit" || seg.kind === "effect" || seg.kind === "miss" || seg.kind === "secondary") content = normalizeDamagePhrases(content);
      const timing = seg.timing ? `（${esc(translateTiming(seg.timing))}）` : "";
      const body = content ? `${label}${timing}：${esc(content)}` : `${label}${timing}`;
      lines.push(body);
    } else {
      lines.push(esc(normalizeDescText(seg.content)));
    }
  }
  // 仅标题带触发/需求但正文还有动作（如纯触发条件）
  if (!hasBodySegments) {
    // 无正文：保持空（WikiStatBlock 也能渲染空描述）
  }
  return lines.join("<br/>");
}

/** 无正文的被动特性（如属性区的 灵气/特性）生成一行 */
function renderTraitText(text, kind, auraRadius) {
  let t = normalizeDescText(text);
  // 去掉开头重复的「灵气 N;」范围描述（放到频率/射程）
  if (kind === "aura") {
    t = t.replace(/^(?:aura|灵气)\s*(?:\d+|sight|视野)?\s*[;；,，]?\s*/i, "");
  }
  t = normalizeDamagePhrases(t);
  return t ? `效果：${esc(t)}` : "";
}

const WIKI_ICON = {
  melee: "{{$:/dnd/images/melee}}",
  meleebasic: "{{$:/dnd/images/meleebasic}}",
  range: "{{$:/dnd/images/range}}",
  rangebasic: "{{$:/dnd/images/rangebasic}}",
  close: "{{$:/dnd/images/close}}",
  area: "{{$:/dnd/images/area}}",
  aura: "{{$:/dnd/images/aura}}",
};

const KIND_SECTION = {
  trait: "特性",
  aura: "特性",
  standard: "标准动作",
  minor: "次要动作",
  move: "移动动作",
  free: "自由动作",
  immediate: "触发动作",
};

const SECTION_ORDER = ["trait", "aura", "standard", "minor", "move", "free", "immediate"];

function convertMonster(row, html, opts = {}) {
  const meta = classifyMeta(row);
  const books = splitBooks(row.bookRaw);
  const primaryBook = books[0] ?? "";

  // 标题里的 XP
  let xp = null;
  const xpM = html.match(/class=xp>\s*XP\s*([\d,]+)/i);
  if (xpM) xp = parseInt(xpM[1].replace(/,/g, ""), 10);

  const stats = createStats();
  const powers = []; // {header, bodies[]}

  // 属性表：旧式 table.bodytable 或新式 p.flavor
  const tableHtml = html.match(/<table[^>]*class=["']?bodytable["']?[^>]*>([\s\S]*?)<\/table>/i);
  const statBlocks = [];
  if (tableHtml) {
    const rowsHtml = tableHtml[1].split(/<tr\b[^>]*>/i).slice(1);
    for (const rowHtml of rowsHtml) {
      const cells = rowHtml.split(/<td\b[^>]*>/i).slice(1).map((c) => c.replace(/<\/td>\s*$/i, ""));
      if (!cells.length) continue;
      statBlocks.push(cells.join(" "));
    }
  }

  const tokens = tokenize(html);

  // —— 第一遍：属性区 ——
  let statBlockDone = false;
  for (const tk of tokens) {
    if (tk.tag === "p" && /\bflavor\b/.test(tk.cls) && !/\balt\b/.test(tk.cls) && !/\bIndent\b/i.test(tk.cls)) {
      if (!statBlockDone && !tableHtml && /(?:HP|生命值|先攻|Initiative)/i.test(tk.inner)) {
        for (const lineHtml of tk.inner.split(/<br\s*\/?>/i)) {
          for (const ch of boldChunks(lineHtml)) handleStatChunk(ch, stats);
        }
        statBlockDone = true;
      }
      // table 格式末尾或 F 格式末尾的 footer 行（阵营/语言/技能…）
      if (tableHtml || statBlockDone) {
        for (const lineHtml of tk.inner.split(/<br\s*\/?>/i)) {
          for (const ch of boldChunks(lineHtml)) {
            if (ch.label != null && isFooterLabel(ch.label)) handleStatChunk(ch, stats);
            else if (ch.label == null && ch.text && /(?:装备|equipment)/i.test(ch.text) && stats.footer.length) {
              // 「装备：…」无 bold 的情况
            }
          }
        }
      }
    }
  }
  if (tableHtml) {
    for (const lineHtml of statBlocks) {
      for (const ch of boldChunks(lineHtml)) handleStatChunk(ch, stats);
    }
  }

  // —— 第二遍：威力/特性 ——
  let sectionKind = "auto";
  let current = null;
  for (const tk of tokens) {
    if (tk.tag === "h2") {
      sectionKind = mapSectionKind(tk.inner);
      current = null;
      continue;
    }
    if (tk.tag !== "p") continue;
    const cls = tk.cls;
    if (/\balt\b/.test(cls)) {
      // 页脚行？（阵营/装备/技能/属性 等）——首行首个 bold 标签命中页脚标签
      const firstLine = tk.inner.split(/<br\s*\/?>/i)[0] ?? "";
      const chunks = boldChunks(firstLine);
      const firstLab = chunks.find((c) => c.label != null)?.label ?? null;
      const plain = cleanInline(firstLine);
      if ((firstLab && isFooterLabel(firstLab)) || /^(装备|Equipment|阵营|Alignment|技能|Skills)\s*[:：]/.test(plain)) {
        // 整个块按行处理页脚
        for (const lineHtml of tk.inner.split(/<br\s*\/?>/i)) {
          for (const ch of boldChunks(lineHtml)) {
            if (ch.label != null) handleStatChunk(ch, stats);
            else if (ch.text) {
              const m = ch.text.match(/^(装备|Equipment|阵营|Alignment|技能|Skills)\s*[:：]?\s*([\s\S]*)$/i);
              if (m) stats.footer.push({ label: normFooterLabel(m[1]), text: m[2].trim() });
            }
          }
        }
        current = null;
        continue;
      }
      const header = parsePowerHeader(tk.inner, sectionKind);
      if (!header) { current = null; continue; }
      current = { header, bodies: [] };
      powers.push(current);
      continue;
    }
    if (/flavorIndent|powerstat/i.test(cls)) {
      if (current) current.bodies.push(tk.inner);
      continue;
    }
  }

  // 属性区识别出的被动特性（灵气/特性）并入威力列表（置于最前，符合 DDI 卡面顺序）
  const passivePowers = [];
  for (const tr of stats.traits) {
    const auraM = tr.text.match(/(?:灵气|aura)\s*(\d+|sight|视野)/i);
    const isAura = !!auraM;
    const radius = isAura && /\d/.test(auraM[1]) ? parseInt(auraM[1], 10) : null;
    const header = {
      name: tr.name,
      icon: isAura ? "aura" : null,
      kind: isAura ? "aura" : "trait",
      freq: isAura ? (radius != null ? `灵气${radius}` : "灵气") : "",
      keywords: [],
      triggerText: "",
      requirementText: "",
    };
    passivePowers.push({ header, bodies: [{ __traitText: tr.text }] });
  }

  // —— 渲染 wiki HTML ——
  const out = [];
  out.push('<div class=creature>');
  const titleRole = [meta.tier, meta.role].filter(Boolean).join(" ");
  out.push(`<div class="bold font-size-h4 bg-title"><span>${esc(row.name)}</span><span>${meta.level}级 ${esc(titleRole)}</span></div>`);
  const subtitle = buildSubtitle(meta);
  out.push(`<div class=bg-title><span>${esc(subtitle)}</span>${xp != null ? `<span>XP ${xp}</span>` : ""}</div>`);

  // HP 行
  const hp = stats.hp;
  const bloodied = stats.bloodied != null ? stats.bloodied : hp != null ? Math.max(1, Math.floor(hp / 2)) : null;
  out.push(`<div>${hp != null ? `<span>''生命值'' ${hp}${stats.hpNote ? "；" + esc(stats.hpNote) : ""}</span>` : ""}${bloodied != null ? `<span>''重伤'' ${bloodied}</span>` : ""}${stats.init != null ? `<span>''先攻'' ${fmtMod(stats.init)}</span>` : ""}</div>`);

  // 防御行
  const defParts = [];
  if (stats.ac != null) defParts.push(`''AC'' ${stats.ac}`);
  if (stats.fort != null) defParts.push(`''强韧'' ${stats.fort}`);
  if (stats.ref != null) defParts.push(`''反射'' ${stats.ref}`);
  if (stats.will != null) defParts.push(`''意志'' ${stats.will}`);
  const per = stats.perception != null ? `<span>''侦查'' ${fmtMod(stats.perception)}</span>` : "";
  if (defParts.length || per) out.push(`<div><span>${defParts.join("，")}</span>${per}</div>`);

  // 速度/感官行
  // 有译文库时速度附加项保持英文原样（由 scripts/ddi-zh.json 的「速度|…」单位统一翻译）；
  // 无译文库/单元测试时沿用 zhSpeedExtra 的词级归一。
  const speedExtraZhRaw = opts.rawExtras ? String(stats.speedExtra ?? "").trim() : zhSpeedExtra(stats.speedExtra);
  const speedExtraZh = speedExtraZhRaw.replace(/^[,;，；\s]+/, "").replace(/\s+/g, " ").trim();
  const speedSpan = stats.speed != null || speedExtraZh
    ? `<span>''速度'' ${stats.speed != null ? stats.speed : ""}${speedExtraZh ? (stats.speed != null ? "，" : "") + esc(speedExtraZh) : ""}</span>`
    : "";
  const sensesSpan = stats.senses.length ? `<span>''感官'' ${esc(stats.senses.join("；"))}</span>` : "";
  if (speedSpan || sensesSpan) out.push(`<div>${speedSpan}${sensesSpan}</div>`);

  // 抗性/易伤/免疫/豁免/行动点（各自一行，避免解析器正则跨字段吞并）
  if (stats.resist) out.push(`<div><span>''抗力'' ${esc(stats.resist)}</span></div>`);
  if (stats.vuln) out.push(`<div><span>''易伤'' ${esc(stats.vuln)}</span></div>`);
  if (stats.immune) out.push(`<div><span>''免疫'' ${esc(stats.immune)}</span></div>`);
  if (stats.saving) out.push(`<div><span>''豁免'' ${esc(stats.saving)}</span></div>`);
  if (stats.ap != null) out.push(`<div><span>''行动点'' ${stats.ap}</span></div>`);
  if (stats.surge) out.push(`<div><span>${esc(stats.surge)}</span></div>`);

  // 威力
  const allPowers = [...passivePowers, ...powers].map((p) => ({ p, header: p.header, segs: null }));
  // 过滤掉完全空的页脚误入
  const groups = new Map();
  for (const item of allPowers) {
    const h = item.header;
    const finalKind = KIND_SECTION[h.kind] ? h.kind : "trait";
    const segs = parsePowerBody(item.p.bodies);
    item.segs = segs;
    item.finalKind = finalKind;
    if (!groups.has(finalKind)) groups.set(finalKind, []);
    groups.get(finalKind).push(item);
  }
  for (const kind of SECTION_ORDER) {
    if (kind === "aura") continue;
    // 归并：trait 与 aura 同属「特性」分类，合并输出（仅有灵气、没有天赋特性时也要输出灵气）
    const items = kind === "trait" ? [...(groups.get("trait") ?? []), ...(groups.get("aura") ?? [])] : groups.get(kind);
    if (!items || !items.length) continue;
    out.push(`<div class="bold font-size-h4 bg-category">${KIND_SECTION[kind]}</div>`);
    for (const item of items) out.push(renderPowerHtml(item));
  }

  // 页脚属性
  const footer = stats.footer;
  for (let i = 0; i < footer.length; i += 2) {
    const a = footer[i];
    const b = footer[i + 1];
    const sp = (x) => `<span>''${esc(x.label)}'' ${esc(x.text)}</span>`;
    out.push(`<div>${sp(a)}${b ? sp(b) : ""}</div>`);
  }
  out.push("</div>");

  const sourceText = out.join("\n");
  const id = makeEntryId(row.name, primaryBook);
  const entry = {
    id,
    name: row.name,
    nameEn: row.name,
    category: "creature",
    tags: ["生物", "DDI"],
    source: primaryBook,
    books,
    ddiId: row.id,
    ddiBook: row.bookRaw,
    sourceText,
    level: String(row.level),
    "specialty-role": meta.tier,
    role: meta.role,
    size: meta.size,
    origin: meta.origin,
    "creature-type": `${meta.category}${meta.keywords.length ? `（${meta.keywords.join("，")}）` : ""}`,
  };
  if (xp != null) entry.xp = String(xp);

  return { entry, meta, stats, powers: allPowers, diag: { books } };
}

function renderPowerHtml(item) {
  const h = item.header;
  const icon = h.icon ? WIKI_ICON[h.icon] ?? "" : "";
  const kw = h.keywords.length ? `（${esc(h.keywords.join("，"))}）` : "";
  const freq = h.freq ? `✦${esc(h.freq)}` : "";
  const headerHtml = `<div class="bold bg-power">${icon}${esc(h.name)}${kw}${freq}</div>`;
  let desc = "";
  if (item.p.bodies.length === 1 && item.p.bodies[0] && typeof item.p.bodies[0] === "object" && item.p.bodies[0].__traitText !== undefined) {
    desc = renderTraitText(item.p.bodies[0].__traitText, h.kind, h.auraRadius);
  } else {
    desc = renderSegments(item.segs ?? [], h);
  }
  return `${headerHtml}\n<div class=description>${desc}</div>`;
}

function makeEntryId(name, primaryBook) {
  return `${name} [${primaryBook || "DDI"}]`;
}

// ---------- 主流程 ----------

function main() {
  const dry = process.argv.includes("--dry");
  if (!existsSync(zhMonsterDir)) {
    // 构建链（copy-data → import-creatures → import-ddi）在缺少 DDI 资料的机器上不应中断：
    // 保留现有库中已有的 DDI 条目（若有），仅给出警告。
    console.warn("[import-ddi] 未找到 DDI 怪物目录: " + zhMonsterDir);
    console.warn("[import-ddi] 可用 FOUR_E_DDI_DIR 指向 4e_database_files 目录；本次跳过 DDI 导入");
    try {
      const cur = JSON.parse(readFileSync(destFile, "utf8"));
      const kept = cur.filter((e) => e && e.ddiId).length;
      console.warn(`[import-ddi] 现有库中保留的 DDI 条目：${kept} 条`);
    } catch { /* ignore */ }
    return;
  }
  if (!existsSync(destFile)) {
    console.error("[import-ddi] 未找到现有怪物库 " + destFile + "，请先运行 copy-data 与 import-creatures");
    process.exit(1);
  }

  const { batch, rows } = loadDdi(zhMonsterDir);
  let enBatch = {};
  let enRows = new Map();
  if (existsSync(enMonsterDir)) {
    try {
      const enLoaded = loadDdi(enMonsterDir);
      enBatch = enLoaded.batch;
      enRows = new Map(enLoaded.rows.map((r) => [r.id, r]));
    } catch { /* 忽略英文库（仅调试） */ }
  }
  const zhStore = loadDdiZhStore();
  const zhMiss = new Map(); // kind → Map(key → count)
  let zhEntries = 0;
  const existingRaw = JSON.parse(readFileSync(destFile, "utf8"));
  // 幂等：去掉之前导入的 DDI 条目，再与当前现有库去重合并
  const existing = existingRaw.filter((e) => !e || !e.ddiId);

  // 现有库英文名索引（按归一化英文名判重：忽略大小写、标点、空格、弯引号/破折号差异）
  const existingNames = new Map(); // normName → existing entry（含括号全名）
  const existingByParen = new Map(); // normName（去尾部括号）→ existing entries[]
  for (const e of existing) {
    const full = normMonsterName(e.nameEn);
    if (full) existingNames.set(full, e);
    const base = normMonsterName(stripTrailingParen(e.nameEn));
    if (base) {
      const list = existingByParen.get(base) ?? [];
      list.push(e);
      existingByParen.set(base, list);
    }
  }

  const kept = [];
  const skipped = [];
  const failed = [];
  const seenIds = new Set();
  const warnings = [];

  for (const zhRow of rows) {
    const enRow = enRows.get(zhRow.id);
    // 元数据（等级/职能/体型/类别/书目）取中文列表；名称取英文列表（中文列表名有 15 条中英混杂）
    const row = enRow && enRow.name ? { ...zhRow, name: enRow.name } : zhRow;
    const useEn = typeof enBatch[row.id] === "string" && /class=monster/.test(enBatch[row.id]);
    const html = useEn ? enBatch[row.id] : batch[row.id];
    if (!html) { failed.push({ row, reason: "无 DDI 正文" }); continue; }
    const nameNorm = normMonsterName(row.name);
    if (existingNames.has(nameNorm)) {
      skipped.push({ row, existing: existingNames.get(nameNorm), reason: "同名（忽略标点/空格/弯引号差异）" });
      continue;
    }
    let res;
    try {
      res = convertMonster(row, html, { rawExtras: Boolean(zhStore) });
    } catch (err) {
      failed.push({ row, reason: "转换异常: " + (err?.message ?? String(err)) });
      continue;
    }
    let { entry } = res;
    // 括号附注版本（如 Death Knight (Human Fighter)）：去括号后与既有库同名且等级/XP 一致 → 视为同一怪物，以既有条目为准
    const baseNorm = normMonsterName(stripTrailingParen(row.name));
    const parenCands = baseNorm !== nameNorm ? existingByParen.get(baseNorm) : null;
    const dupBase = parenCands && parenCands.find((ex) => sameCr(entry, ex));
    if (dupBase) {
      skipped.push({ row, existing: dupBase, reason: "同名（括号版本，等级/XP 一致）" });
      continue;
    }
    // id 唯一性（理论上同名不同书的 primaryBook 已不同；兜底补 DDI id）
    if (seenIds.has(entry.id)) entry.id = `${entry.id} #${row.id}`;
    seenIds.add(entry.id);
    // 应用中文译文库（只替换「中文骨架」中的英文内容单位；未命中者保持英文并计入报告）
    let applied = null;
    if (zhStore) applied = applyDdiZh(entry, zhStore);
    const parsed = parseCreature(entry);
    if (!parsed) {
      const hpZero = res?.stats?.hp === 0;
      failed.push({
        row,
        reason: hpZero
          ? `HP 为 0（DDI 数据为可变/无限生命值，引擎无法表示固定生命值），未导入`
          : "parseCreature 返回 null（无属性块/无法识别）",
        entry,
      });
      continue;
    }
    if (parsed.maxHp <= 0) {
      failed.push({ row, reason: "解析后 HP≤0", entry });
      continue;
    }
    // 仅统计实际入库条目的译文应用情况（未入库的失败条目不计入「未命中」）
    if (applied) {
      zhEntries++;
      if (applied.missing.length) {
        for (const mi of applied.missing) {
          if (!zhMiss.has(mi.kind)) zhMiss.set(mi.kind, new Map());
          const mm = zhMiss.get(mi.kind);
          mm.set(mi.key, (mm.get(mi.key) || 0) + 1);
        }
      }
    }
    kept.push({ row, entry, parsed, res });
  }

  // —— 交叉核对：用英文库（en）的同 id 正文校验关键数值 ——
  const anomalies = [];
  for (const k of kept) {
    const enHtml = enBatch[k.row.id];
    if (!enHtml) continue;
    const enStats = quickEnStats(enHtml);
    const p = k.parsed;
    const checks = [
      ["HP", enStats.hp, p.maxHp],
      ["AC", enStats.ac, p.ac],
      ["强韧", enStats.fort, p.fort],
      ["反射", enStats.ref, p.ref],
      ["意志", enStats.will, p.will],
      ["先攻", enStats.init, p.init],
    ];
    for (const [label, en, zh] of checks) {
      if (en != null && zh != null && en !== zh) {
        anomalies.push({ id: k.row.id, name: k.row.name, book: k.row.bookRaw, field: label, en, zh });
      }
    }
  }

  // —— 报告 ——
  const lines = [];
  const now = new Date().toISOString();
  lines.push("# DDI 怪物导入报告");
  lines.push("");
  lines.push(`生成时间：${now}`);
  lines.push("");
  lines.push("## 一、统计");
  lines.push("");
  lines.push("| 项目 | 数量 |");
  lines.push("| --- | ---: |");
  lines.push(`| DDI 怪物记录 | ${rows.length} |`);
  lines.push(`| 已存在于现有怪物库（按英文名判重跳过） | ${skipped.length} |`);
  lines.push(`| 本次新增（可加入遭遇） | ${kept.length} |`);
  lines.push(`| 解析失败（不导入） | ${failed.length} |`);
  lines.push(`| 关键数值与英文库交叉核对不一致 | ${anomalies.length} |`);

  const powerCount = kept.reduce((a, k) => a + k.parsed.attacks.length, 0);
  const withAttack = kept.filter((k) => k.parsed.attacks.some((a) => a.attack !== null)).length;
  const withDamage = kept.filter((k) => k.parsed.attacks.some((a) => !!a.damageExpr)).length;
  lines.push(`| 解析出的能力/威力条目合计 | ${powerCount} |`);
  lines.push(`| 至少有一条可掷攻击（有攻击加值）的怪物 | ${withAttack} |`);
  lines.push(`| 至少有一条伤害表达式的怪物 | ${withDamage} |`);
  const unnamed = kept.filter((k) => k.res.meta.role === "" && k.res.meta.tier === "").length;
  lines.push(`| 无职能/无类型标记的怪物 | ${unnamed} |`);

  // 书目分布
  const keptByBook = new Map();
  const skipByBook = new Map();
  for (const k of kept) for (const b of k.entry.books) keptByBook.set(b, (keptByBook.get(b) || 0) + 1);
  for (const s of skipped) for (const b of splitBooks(s.row.bookRaw)) skipByBook.set(b, (skipByBook.get(b) || 0) + 1);
  lines.push("");
  lines.push("## 二、新增怪物书目分布（前 40）");
  lines.push("");
  lines.push("同一怪物可在多本书目中出现（DDI SourceBook 为逗号分隔列表，`books` 字段保存全部，`source` 为第一本）。");
  lines.push("");
  lines.push("| 书目 | 新增 | 已存在跳过 |");
  lines.push("| --- | ---: | ---: |");
  for (const [b, n] of [...keptByBook.entries()].sort((a, c) => c[1] - a[1]).slice(0, 40)) {
    lines.push(`| ${b} | ${n} | ${skipByBook.get(b) ?? 0} |`);
  }
  lines.push(`| 合计书目标识 | ${keptByBook.size} | ${skipByBook.size} |`);

  lines.push("");
  lines.push("## 三、解析失败条目");
  lines.push("");
  if (!failed.length) lines.push("无。");
  else for (const f of failed) lines.push(`- ${f.row.id} ${f.row.name}（${f.row.bookRaw}）：${f.reason}`);

  lines.push("");
  lines.push("## 四、关键数值交叉核对不一致");
  lines.push("");
  if (!anomalies.length) lines.push("无（与 en 英文库逐项一致，或英文库缺失）。");
  else {
    lines.push("| 怪物 | id | 书 | 字段 | en | zh解析 |");
    lines.push("| --- | --- | --- | --- | ---: | ---: |");
    for (const a of anomalies.slice(0, 200)) lines.push(`| ${a.name} | ${a.id} | ${a.book} | ${a.field} | ${a.en} | ${a.zh} |`);
    if (anomalies.length > 200) lines.push(`\n（其余 ${anomalies.length - 200} 条略）`);
  }

  lines.push("");
  lines.push("## 五、与现有怪物库重名（按英文名判重跳过）");
  lines.push("");
  lines.push(`共 ${skipped.length} 条 DDI 记录与现有中文怪物库中的条目同名（以既有条目为准，不重复导入；判重忽略大小写、空格、标点、弯引号差异，并对括号附注版本比对等级/XP）。前 40 条：`);
  lines.push("");
  for (const s of skipped.slice(0, 40)) {
    lines.push(`- ${s.row.id} ${s.row.name}（${s.row.bookRaw}）↔ 现有《${s.existing.name}》（${s.existing.source ?? "?"}）${s.reason ? " · " + s.reason : ""}`);
  }

  lines.push("");
  lines.push("## 六、中文译文应用情况（scripts/ddi-zh.json）");
  lines.push("");
  if (!zhStore) {
    lines.push("未找到译文库 `scripts/ddi-zh.json`，本次保留英文内容（名称/正文句子为英文原文）。");
  } else {
    const missUnits = [...zhMiss.values()].reduce((a, m) => a + m.size, 0);
    const missOcc = [...zhMiss.values()].reduce((a, m) => a + [...m.values()].reduce((x, y) => x + y, 0), 0);
    lines.push(`- 译文库版本：${zhStore.meta.version ?? "?"}（生成于 ${zhStore.meta.generatedAt ?? "?"}）`);
    lines.push(`- 已套用译文的 DDI 条目：${zhEntries} / ${kept.length}`);
    lines.push(`- 未命中译文库的单位：${missUnits} 个（出现 ${missOcc} 次）${missUnits ? "，以下为前 40 个" : "，全部覆盖"}`);
    if (missUnits) {
      for (const [kind, mm] of zhMiss) {
        lines.push("");
        lines.push(`### ${kind}（${mm.size}）`);
        for (const [k, n] of [...mm].slice(0, 40)) lines.push(`- ×${n} \`${String(k).slice(0, 120)}\``);
      }
    }
  }
  lines.push("");
  lines.push("## 七、说明");
  lines.push("");
  lines.push("- 数据来源：`en/monster/data*.js` 英文原始正文（结构与 `zh/monster` 逐行一致，已核对 4319/4319 同构）+ `zh/monster/_listing.js` 中文元数据（等级/职能/体型/类别/书目）。");
  lines.push("- 转换目标：本工程统一 wiki 属性块格式（`sourceText`），由 `src/monsterParse.ts` 解析为战斗数据。");
  lines.push("- 怪物身份：`id = \"EnglishName [首本书]\"`（稳定主键，不随译文变化）；`name` 为中文名、`nameEn` 为英文原名；`books` 为全部所属书目；同名不同书保留为不同条目。");
  lines.push("- 名称展示：属性块标题与怪物列表卡片在中文名后附英文原名（如「安泰古斯 Antaegus」「阿拉巴，开路者 Allabar,Openerofthe Way」）；`name` 字段仍为纯中文名，检索同时匹配中英文。");
  lines.push("- 结构标签（攻击/命中/失手/效果/距离/防御/状态等）由本脚本按英文原文确定性转换；剩余英文（名称、正文句子、关键词、属性值）由译文库 `scripts/ddi-zh.json` 替换，见 scripts/ddi-zh.mjs。");
  lines.push("- 幂等：再次运行会先剔除上次导入的 DDI 条目（带 `ddiId`）再合并；译文库存在即自动应用。");

  if (!dry) {
    const merged = [...existing, ...kept.map((k) => k.entry)];
    merged.sort((a, b) => String(a.source).localeCompare(String(b.source)) || a.id.localeCompare(b.id, "zh"));
    mkdirSync(join(root, "public", "data"), { recursive: true });
    writeFileSync(destFile, JSON.stringify(merged));
    // 英文原文：仅收录本次入库的 DDI 条目（ddiId → en 正文）。英文库缺失时保留旧文件，不覆盖。
    const enMap = {};
    for (const k of kept) {
      const h = enBatch[k.row.id];
      if (typeof h === "string" && h) enMap[k.entry.ddiId] = h;
    }
    if (Object.keys(enMap).length) {
      writeFileSync(enFile, JSON.stringify(enMap));
      console.log(`[import-ddi] 英文原文 ${Object.keys(enMap).length} 条 → ${enFile}`);
    } else {
      console.warn("[import-ddi] 未读取到英文原文（en/monster），保留现有 creature-en.json 不覆盖");
    }
    writeFileSync(reportFile, lines.join("\n"), "utf8");
  }

  console.log(`[import-ddi] DDI ${rows.length} 条：新增 ${kept.length}，已存在跳过 ${skipped.length}，失败 ${failed.length}，数值核对不一致 ${anomalies.length}`);
  console.log(`[import-ddi] 现有库 ${existing.length} + 新增 ${kept.length} = ${existing.length + kept.length}`);
  if (!dry) {
    console.log(`[import-ddi] 已写出 ${destFile}`);
    console.log(`[import-ddi] 报告 → ${reportFile}`);
  }
  // 便于调试输出
  if (process.env.DDI_DEBUG) {
    console.log(JSON.stringify({ anomalies: anomalies.slice(0, 10), failed: failed.slice(0, 10).map((f) => ({ id: f.row.id, name: f.row.name, reason: f.reason })) }, null, 2));
  }
}

/** 从 en 英文正文快速抽核心数值（用于交叉核对） */
function quickEnStats(html) {
  const t = cleanInline(html);
  const num = (re) => { const m = t.match(re); return m ? parseInt(m[1], 10) : null; };
  let init = num(/\bInitiative\s*([+-]?\d+)/i);
  if (init === null) {
    const im = t.match(/<b>?Initiative/i); // noop
  }
  const hp = num(/\bHP\s*(\d[\d,]*)/);
  const ac = num(/\bAC\s*(\d+)/);
  const fort = num(/\bFortitude\s*(\d+)/);
  const ref = num(/\bReflex\s*(\d+)/);
  const will = num(/\bWill\s*(\d+)/);
  return { init, hp, ac, fort, ref, will };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  main();
}

export { convertMonster, loadDdi, splitBooks, classifyMeta, parsePowerHeader, parsePowerBody };
