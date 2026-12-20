// DDI 导入怪物的中文译文应用器（配合 scripts/ddi-zh.json 译文库使用）
//
// 背景：import-ddi.mjs 以英文 DDI 原文（en/monster）为正文来源，生成「中文骨架 + 英文内容」的 wiki 属性块；
// 本模块负责把其中带英文的内容（怪物名、能力名、关键词、正文句子、属性值等）替换为中文译文。
// - 译文库 scripts/ddi-zh.json 按「单位类别 → 原文 → 译文」存放（原文为单位在骨架中的最终文本，逐字匹配）。
// - 未命中译文库的单位保持英文原样，并由调用方计入「未译」统计（不猜测、不臆造）。
// - 本模块只做确定性替换，不联网；译文库由离线脚本生成（见说明文档/开发交接记录）。
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const normTables = new WeakMap();
export const DDI_ZH_STORE_PATH = join(__dirname, "ddi-zh.json");

/** 读取译文库；不存在时返回 null（调用方据此跳过翻译，保持英文骨架） */
export function loadDdiZhStore(path = DDI_ZH_STORE_PATH) {
  if (!existsSync(path)) return null;
  try {
    const j = JSON.parse(readFileSync(path, "utf8"));
    if (!j || typeof j !== "object") return null;
    return {
      meta: j.meta ?? {},
      names: j.names ?? {},
      species: j.species ?? {},
      powers: j.powers ?? {},
      keywords: j.keywords ?? {},
      targets: j.targets ?? {},
      stats: j.stats ?? {},
      prose: j.prose ?? {},
    };
  } catch {
    return null;
  }
}

/** 判断文本是否含需要翻译的英文单词（连续 ≥2 个拉丁字母） */
const HAS_LATIN = /[A-Za-z]{2,}/;

const ATTACK_LABELS = new Set(["攻击", "次要攻击"]);
const DESC_LABEL_RE = /^(攻击|次要攻击|命中|失手|效果|触发|需求|维持|后续效果|特殊|第一次豁免失败|第二次豁免失败|每次豁免失败)(（([^）]*)）)?：([\s\S]*)$/;
const POWER_ICON_RE = /^\{\{\$:\/dnd\/images\/[a-z]+\}\}/;

/**
 * 遍历 DDI 骨架 HTML 中的可译文单位。
 * @param {string} html
 * @param {(unit: {kind:string,key:string,label?:string,text:string}) => (string|undefined|null)} visit
 *   返回 string 时替换该单位文本；返回 undefined/null 表示不改动但记录为已访问（由调用方决定是否当作未译）。
 * @returns {string} 替换后的 HTML
 */
export function walkDdiHtml(html, visit) {
  const lines = String(html ?? "").split("\n");
  const out = lines.map((line) => walkLine(line, visit));
  return out.join("\n");
}

function replaceSpanValues(line, visit) {
  return line.replace(/<span>''([^']+)'' ([^<]*)<\/span>/g, (m, label, value) => {
    if (!HAS_LATIN.test(value)) return m;
    const key = `${label}|${value}`;
    const rep = visit({ kind: "stat", key, label, text: value });
    return rep == null ? m : `<span>''${label}'' ${rep}</span>`;
  });
}

function walkLine(line, visit) {
  // 1) 标题行：怪物名
  let m = line.match(/^<div class="bold font-size-h4 bg-title"><span>([\s\S]*?)<\/span><span>([\s\S]*?)<\/span><\/div>$/);
  if (m) {
    let name = m[1];
    if (HAS_LATIN.test(name)) {
      const rep = visit({ kind: "name", key: name, text: name });
      if (rep != null) name = rep;
    }
    return `<div class="bold font-size-h4 bg-title"><span>${name}</span><span>${m[2]}</span></div>`;
  }
  // 2) 副标题行（体型/界域/类别（关键词））
  m = line.match(/^<div class=bg-title><span>([\s\S]*?)<\/span>([\s\S]*)<\/div>$/);
  if (m) {
    const sub = m[1].replace(/（([^（）]*)）/g, (whole, inner) => {
      const pieces = inner.split("，");
      let changed = false;
      const next = pieces.map((p) => {
        const t = p.trim();
        if (!HAS_LATIN.test(t)) return p;
        const rep = visit({ kind: "species", key: t, text: t });
        if (rep != null) { changed = true; return rep; }
        return p;
      });
      return changed ? `（${next.join("，")}）` : whole;
    });
    return `<div class=bg-title><span>${sub}</span>${m[2]}</div>`;
  }
  // 3) 能力/特性头
  if (line.startsWith('<div class="bold bg-power">') && line.endsWith("</div>")) {
    return walkPowerHeader(line, visit);
  }
  // 4) 描述块（可能多行 <br/>）
  m = line.match(/^<div class=description>([\s\S]*)<\/div>$/);
  if (m) {
    const inner = m[1].split("<br/>").map((seg) => walkDescSegment(seg, visit)).join("<br/>");
    return `<div class=description>${inner}</div>`;
  }
  // 5) 其他含 ''标签'' 值的行（属性/页脚）
  if (line.includes("''")) return replaceSpanValues(line, visit);
  return line;
}

function walkPowerHeader(line, visit) {
  let inner = line.slice('<div class="bold bg-power">'.length, -"</div>".length);
  const iconMatch = inner.match(POWER_ICON_RE);
  let icon = "";
  let s = inner;
  if (iconMatch) { icon = iconMatch[0]; s = s.slice(icon.length); }
  // 尾部频率 ✦xxx（频率本身已是中文/充能符号，但保留检查：若含英文则按关键词单位翻译）
  let freq = "";
  const fi = s.lastIndexOf("✦");
  if (fi !== -1) { freq = s.slice(fi); s = s.slice(0, fi); }
  // 尾部关键词（…）
  let kws = null;
  const km = s.match(/（([^（）]*)）$/);
  if (km) { kws = km[1]; s = s.slice(0, km.index); }
  // 名称
  let name = s;
  if (HAS_LATIN.test(name)) {
    const rep = visit({ kind: "power", key: name, text: name });
    if (rep != null) name = rep;
  }
  let kwZh = "";
  if (kws != null) {
    kwZh = "（" + kws.split("，").map((p) => {
      const t = p.trim();
      if (!HAS_LATIN.test(t)) return p;
      const rep = visit({ kind: "keywords", key: t, text: t });
      return rep != null ? rep : p;
    }).join("，") + "）";
  }
  let freqZh = freq;
  if (freq && HAS_LATIN.test(freq)) {
    const fkey = freq.slice(1).trim();
    const rep = visit({ kind: "keywords", key: fkey, text: fkey });
    if (rep != null) freqZh = "✦" + rep;
  }
  return `<div class="bold bg-power">${icon}${name}${kwZh}${freqZh}</div>`;
}

function walkDescSegment(seg, visit) {
  if (!seg) return seg;
  const lm = seg.match(DESC_LABEL_RE);
  if (lm) {
    const label = lm[1];
    const timing = lm[3] ?? "";
    const content = lm[4] ?? "";
    let timingZh = timing;
    if (timing && HAS_LATIN.test(timing)) {
      const rep = visit({ kind: "keywords", key: timing, text: timing });
      if (rep != null) timingZh = rep;
    }
    const head = `${label}${lm[2] != null ? `（${timingZh}）` : ""}：`;
    return head + walkDescContent(label, content, visit);
  }
  if (!HAS_LATIN.test(seg)) return seg;
  const rep = visit({ kind: "prose", key: seg, text: seg });
  return rep != null ? rep : seg;
}

function walkDescContent(label, content, visit) {
  if (!content || !HAS_LATIN.test(content)) return content;
  if (ATTACK_LABELS.has(label)) {
    // 结构化攻击行：`射程（目标）；+X vs. 防御（时机）` 或 `+X vs. AC`
    // 1) 括号内为射程目标/时机 → 走 target/keywords 单位
    let changed = false;
    let out = content.replace(/（([^（）]*)）/g, (whole, inner) => {
      if (!HAS_LATIN.test(inner)) return whole;
      const isTiming = /immediate|reaction|interrupt|opportunity|trigger|action/i.test(inner);
      const rep = visit({ kind: isTiming ? "keywords" : "targets", key: inner.trim(), text: inner });
      if (rep != null) { changed = true; return `（${rep}）`; }
      return whole;
    });
    const leftover = out
      .replace(/（[^（）]*）/g, "")
      .replace(/\bvs\.?\s*(AC|Fortitude|Reflex|Will|强韧|反射|意志)\b/gi, "");
    if (/(?<![.\w])[A-Za-z]{2,}/.test(leftover)) {
      // 仍含英文（射程/目标说明等）→ 整段按 prose 单位处理
      const rep = visit({ kind: "prose", key: content, text: content });
      if (rep != null) return rep;
    }
    return out;
  }
  const rep = visit({ kind: "prose", key: content, text: content });
  return rep != null ? rep : content;
}

/**
 * 收集骨架 HTML 中的全部待译单位（供译文库构建脚本/校验使用）。
 * @returns {{units: Map<string, Map<string, number>>, missing: Array<{kind:string,key:string}>}}
 */
export function collectDdiUnits(html) {
  const units = {};
  const seen = new Map();
  walkDdiHtml(html, (u) => {
    if (!units[u.kind]) units[u.kind] = new Map();
    units[u.kind].set(u.key, (units[u.kind].get(u.key) || 0) + 1);
    seen.set(`${u.kind}\u0000${u.key}`, u);
    return undefined; // 不改写，仅采集
  });
  return { units, seen };
}

/**
 * 把译文库应用到一条 DDI 怪物条目（原地修改 entry.name / entry.sourceText / entry["creature-type"]）。
 * @returns {{name: string, missing: Array<{kind:string,key:string}>}}
 */
export function applyDdiZh(entry, store) {
  const missing = [];
  if (!store) return { name: entry.name, missing };
  const KIND_TABLE = { name: "names", power: "powers", species: "species", keywords: "keywords", targets: "targets", prose: "prose" };
  const look = (kind, key) => {
    const table = store[KIND_TABLE[kind] ?? kind];
    if (table) {
      if (Object.prototype.hasOwnProperty.call(table, key)) {
        const v = table[key];
        if (typeof v === "string" && v.length) return v;
      }
      // 译文库部分条目的首字母大小写与骨架不一致：按首字母大小写变体回退查找
      if (typeof key === "string" && key.length > 1) {
        const lk = key[0].toLowerCase() + key.slice(1);
        const uk = key[0].toUpperCase() + key.slice(1);
        for (const alt of [lk, uk]) {
          if (alt !== key && Object.prototype.hasOwnProperty.call(table, alt)) {
            const v = table[alt];
            if (typeof v === "string" && v.length) return v;
          }
        }
      }
      // 译文库部分攻击行键由旧版骨架压掉空格生成：按去空白+忽略大小写归一后回退查找
      if (typeof key === "string") {
        let nm = normTables.get(table);
        if (!nm) {
          nm = new Map();
          for (const [k, v] of Object.entries(table)) {
            if (typeof v === "string" && v.length) {
              const nk = k.replace(/\s+/g, "").toLowerCase();
              if (!nm.has(nk)) nm.set(nk, v);
            }
          }
          normTables.set(table, nm);
        }
        const v = nm.get(key.replace(/\s+/g, "").toLowerCase());
        if (typeof v === "string" && v.length) return v;
      }
    }
    missing.push({ kind, key });
    return null;
  };
  const html = walkDdiHtml(entry.sourceText, (u) => {
    if (u.kind === "stat") {
      const table = store.stats;
      if (table && Object.prototype.hasOwnProperty.call(table, u.key)) return table[u.key];
      missing.push({ kind: "stat", key: u.key });
      return undefined;
    }
    return look(u.kind, u.key);
  });
  let name = entry.name;
  if (HAS_LATIN.test(name)) name = look("name", name) ?? name;
  entry.name = name;
  // 属性块标题：在中文名后附英文原名（与既有基础怪物库的「中文名 English Name」标题格式一致）
  let titleHtml = html;
  const en = typeof entry.nameEn === "string" ? entry.nameEn.trim() : "";
  if (en) {
    titleHtml = titleHtml.replace(
      /(<div class="bold font-size-h4 bg-title"><span>)([\s\S]*?)(<\/span><span>)/,
      (_m, a, oldName, c) => `${a}${oldName} ${en}${c}`,
    );
  }
  entry.sourceText = titleHtml;
  if (entry["creature-type"]) {
    entry["creature-type"] = String(entry["creature-type"]).replace(/（([^（）]*)）/g, (whole, inner) => {
      const pieces = inner.split("，").map((p) => {
        const t = p.trim();
        if (!HAS_LATIN.test(t)) return p;
        return look("species", t) ?? p;
      });
      return `（${pieces.join("，")}）`;
    });
  }
  // 去重（同一未译单位只记一次）
  const uniq = [];
  const seen = new Set();
  for (const m of missing) {
    const k = m.kind + "\u0000" + m.key;
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(m);
  }
  return { name, missing: uniq };
}
