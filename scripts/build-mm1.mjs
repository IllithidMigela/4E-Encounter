// 把《怪物图鉴1》官方中文版导读页（PDF 第 5~8 页）整理文字转换成百科数据
// 来源：sources/mm1/怪物图鉴-数据卡说明.md
// 产物：public/data/mm1.json（与 phb1.json / dmg1.json 同结构：章节 → 页面 → 正文行）
// 正文行格式由 src/4ebuild/rules/Manual.tsx 的 manualBody 渲染：
//   普通行→段落，`## `→h4，`### `→h5，`|…|`→表格行，``` 围栏→代码示意块，`- `→列表项
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "sources", "mm1", "怪物图鉴-数据卡说明.md");
const dest = join(root, "public", "data", "mm1.json");

if (!existsSync(src)) {
  console.error("[build-mm1] 未找到来源文件: " + src);
  process.exit(1);
}

const raw = readFileSync(src, "utf8").replace(/\r\n?/g, "\n");
const lines = raw.split("\n");

// 导读各小节按阅读顺序归为 5 页（章节：如何阅读怪物数据卡）
const PAGE_PLAN = [
  { title: "总览与怪物名", intro: true, sections: ["怪物名（英文名）"] },
  { title: "等级、职能与体型", sections: ["等级和职能", "体型、起源和类别"] },
  {
    title: "数据卡数值",
    sections: ["经验值（XP）", "先攻", "感官", "灵气", "生命值（HP）", "防御", "免疫／抗性／易伤", "豁免", "速度", "行动点"],
  },
  { title: "攻击威能", sections: ["攻击威能"] },
  { title: "阵营、技能与属性", sections: ["阵营", "技能", "属性", "复原力"] },
];

const intro = [];
const sections = [];
let current = null; // 当前 H2 小节；null 表示仍在前言
let inFence = false;
const push = (line) => (current ? current.lines : intro).push(line);

for (const rawLine of lines) {
  if (inFence) {
    push(rawLine);
    if (rawLine.trim() === "```") inFence = false;
    continue;
  }
  const line = rawLine.replace(/\*\*/g, "");
  const trimmed = line.trim();
  if (!trimmed) continue;
  if (trimmed.startsWith("# ")) continue; // 页眉级标题「怪物列表 A~Z」不作正文
  if (trimmed === "---") continue; // Markdown 分隔线
  if (trimmed.startsWith("## ")) {
    current = { title: trimmed.slice(3).trim(), lines: [] };
    sections.push(current);
    continue;
  }
  if (trimmed === "```") {
    inFence = true;
    push("```");
    continue;
  }
  if (trimmed.startsWith("|")) {
    if (/^\|[\s:|-]+\|$/.test(trimmed)) continue; // 表格表头分隔行（manualBody 不识别）
    push(trimmed);
    continue;
  }
  if (trimmed.startsWith("### ")) {
    push("### " + trimmed.slice(4).trim());
    continue;
  }
  if (trimmed.startsWith("- ")) {
    push("- " + trimmed.slice(2).trim());
    continue;
  }
  push(trimmed);
}

if (inFence) {
  console.error("[build-mm1] 围栏块未闭合");
  process.exit(1);
}

const byTitle = new Map(sections.map((s) => [s.title, s]));
const used = new Set();
const pages = PAGE_PLAN.map((plan) => {
  const out = [];
  if (plan.intro) out.push(...intro);
  for (const name of plan.sections) {
    const sec = byTitle.get(name);
    if (!sec) throw new Error("缺少小节：" + name);
    if (used.has(name)) throw new Error("小节重复归页：" + name);
    used.add(name);
    out.push("## " + sec.title, ...sec.lines);
  }
  if (!out.length) throw new Error("空页：" + plan.title);
  const text = out.join("\n");
  if (text.includes("**")) throw new Error("页面仍含 Markdown 粗体标记：" + plan.title);
  return { title: plan.title, text };
});
const missing = sections.filter((s) => !used.has(s.title)).map((s) => s.title);
if (missing.length) throw new Error("有未归页的小节：" + missing.join("、"));

const book = [{ title: "如何阅读怪物数据卡", pages }];
const json = JSON.stringify(book);
mkdirSync(dirname(dest), { recursive: true });
writeFileSync(dest, json + "\n");
console.log("[build-mm1] 1 章 " + pages.length + " 页 -> public/data/mm1.json（" + Buffer.byteLength(json) + " 字节）");
pages.forEach((p, i) => console.log("  第" + (i + 1) + "页 " + p.title + "（" + p.text.split("\n").length + " 行）"));
