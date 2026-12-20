// 把最新版车卡器（4E-NEXT/web/src）同步到本项目的内嵌目录 src/4ebuild/
//
// 同步方式：从「入口文件」出发，按 import 关系计算依赖闭包，只复制真正用得到的源码。
//   · 入口 = 本工程实际引用的车卡器模块（自动扫描 src 下所有 `4ebuild/...` 引用）
//            + 车卡视图与速览页的根组件（CharacterSheet / OverviewView / ThemeProvider）
//   · 好处：车卡器升级新增模块时会自动带上，不会被整目录复制捎带进无关文件
//     （例如教程/私设/设置页会反向引用 4E-NEXT 的 App.tsx，整目录复制会污染本工程）。
//   · 资源：assets/ 下的图标字体与字形清单整目录复制。
//
// 源目录可以用环境变量 FOUR_E_SRC 覆盖（默认 ../4E-NEXT/web/src），
// 便于从临时导出的某个版本同步，而不必切换 4E-NEXT 仓库的工作区。
//
// 末尾调用 scope-sheet-css.mjs 重新生成作用域化样式 sheet.css / sheet-extra.css / sheet-glance.css。
//
// 注意：本机 Node 25 的 fs.rm/rmSync/cpSync 遇到含非 ASCII 字符的路径（如【4】）
// 会原生崩溃（0xC0000409），因此删除用 PowerShell Remove-Item，复制用 readFileSync+writeFileSync。
import { readFileSync, writeFileSync, readdirSync, mkdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync, execSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const srcRoot = process.env.FOUR_E_SRC ? resolve(process.env.FOUR_E_SRC) : join(root, "..", "4E-NEXT", "web", "src");
const destRoot = join(root, "src", "4ebuild");
const hostSrcRoot = join(root, "src");

if (!existsSync(srcRoot)) {
  console.error("[sync-4ebuild] 未找到车卡器源码: " + srcRoot);
  process.exit(1);
}

// 根组件：即使本工程某处暂时没引用，也要保证在（供车卡视图/速览面板使用）
const EXTRA_ENTRIES = ["sheet/CharacterSheet.tsx", "OverviewView.tsx", "ThemeProvider.tsx", "HomebrewView.tsx", "components/StorageAlert.tsx"];

/** 把 src 下的相对路径统一成 4ebuild 内部的 posix 相对路径 */
function norm(p) {
  return p.split("\\").join("/");
}

/** 尝试把 import 说明符解析成 srcRoot 下的实际文件（返回 4ebuild 相对路径或 null） */
function resolveSpec(fromRel, spec) {
  if (spec === "@platform") return "platform/index.ts";
  if (!spec.startsWith(".")) return null; // 第三方包，不复制
  const abs = resolve(dirname(join(srcRoot, fromRel)), spec);
  const rel = norm(relative(srcRoot, abs));
  if (rel.startsWith("..")) return null;
  const cands = [rel, rel + ".ts", rel + ".tsx", rel + ".css", rel + "/index.ts", rel + "/index.tsx"];
  for (const c of cands) {
    const p = join(srcRoot, c);
    if (existsSync(p) && statSync(p).isFile()) return norm(c);
  }
  return null;
}

/** 收集一个源文件里所有 import / re-export / 动态 import 的说明符 */
function specsOf(text) {
  const out = [];
  for (const m of text.matchAll(/import\s+(?:[^"'()]*?from\s*)?["']([^"']+)["']/g)) out.push(m[1]);
  for (const m of text.matchAll(/export\s+[^;]*?from\s*["']([^"']+)["']/g)) out.push(m[1]);
  for (const m of text.matchAll(/import\s*\(\s*["']([^"']+)["']\s*\)/g)) out.push(m[1]);
  return out;
}

/** 扫描本工程源码，找出所有 `.../4ebuild/<path>` 形式的引用 */
function hostEntryRefs() {
  const out = new Set();
  const srcFiles = [];
  (function walk(dir) {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        // 4ebuild 自身不参与扫描
        if (p !== destRoot) walk(p);
      } else if (/\.(ts|tsx)$/.test(name)) {
        srcFiles.push(p);
      }
    }
  })(hostSrcRoot);
  for (const f of srcFiles) {
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(/["']((?:\.\.?\/)+4ebuild\/[^"']+)["']/g)) {
      const spec = m[1];
      if (spec.endsWith(".css")) continue;
      const abs = resolve(dirname(f), spec);
      const rel = norm(relative(destRoot, abs));
      if (!rel.startsWith("..") && rel) out.add(rel);
    }
  }
  return [...out];
}

/** 把入口路径补全成实际存在的文件名（.ts/.tsx/index.*） */
function completeEntry(rel) {
  const cands = [rel, rel + ".ts", rel + ".tsx", rel + "/index.ts", rel + "/index.tsx"];
  for (const c of cands) {
    const p = join(destRoot, c);
    const s = join(srcRoot, c);
    if (existsSync(s) && statSync(s).isFile()) return norm(c);
  }
  // 引用可能写的是 4ebuild 旧路径，源里找不到就跳过（由后续 tsc 报错兜底）
  return null;
}

// ---------- 计算依赖闭包 ----------
const files = new Set();
const queue = [...EXTRA_ENTRIES, ...hostEntryRefs().map(completeEntry).filter(Boolean)];
while (queue.length) {
  const rel = queue.pop();
  if (files.has(rel)) continue;
  const abs = join(srcRoot, rel);
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    console.warn("[sync-4ebuild] 源文件缺失，跳过: " + rel);
    continue;
  }
  files.add(rel);
  if (!/\.(ts|tsx)$/.test(rel)) continue;
  const text = readFileSync(abs, "utf8");
  for (const spec of specsOf(text)) {
    const r = resolveSpec(rel, spec);
    if (r && !files.has(r)) queue.push(r);
  }
}

// ---------- 清空并重建目标目录 ----------
function clearDir(dir) {
  if (!existsSync(dir)) return;
  try {
    execSync(`powershell.exe -NoProfile -Command "Get-ChildItem -LiteralPath '${dir}' -Force | Remove-Item -Recurse -Force"`, { stdio: "ignore" });
  } catch {
    console.warn("[sync-4ebuild] 清空目录失败（继续覆盖复制）: " + dir);
  }
}

function mkdirSyncRecursive(dir) {
  const parts = dir.split(/[\\/]/);
  let cur = parts[0];
  for (let i = 1; i < parts.length; i++) {
    cur = join(cur, parts[i]);
    if (!existsSync(cur)) {
      try {
        mkdirSync(cur);
      } catch {
        /* 已存在等场景忽略 */
      }
    }
  }
}

clearDir(destRoot);
mkdirSyncRecursive(destRoot);

let nFiles = 0;
for (const rel of [...files].sort()) {
  const dest = join(destRoot, rel);
  mkdirSyncRecursive(dirname(dest));
  writeFileSync(dest, readFileSync(join(srcRoot, rel)));
  nFiles++;
}

// ---------- 资源目录（图标字体 + 字形清单） ----------
function copyDir(srcDir, destDir) {
  if (!existsSync(srcDir)) return;
  if (!existsSync(destDir)) mkdirSyncRecursive(destDir);
  for (const name of readdirSync(srcDir)) {
    const s = join(srcDir, name);
    const d = join(destDir, name);
    if (statSync(s).isDirectory()) copyDir(s, d);
    else {
      writeFileSync(d, readFileSync(s));
      nFiles++;
    }
  }
}
copyDir(join(srcRoot, "assets"), join(destRoot, "assets"));

// ---------- 版本戳：记录这次同步的是车卡器哪个版本 ----------
let carbuildVersion = "0";
try {
  carbuildVersion = JSON.parse(readFileSync(join(srcRoot, "..", "package.json"), "utf8")).version ?? "0";
} catch {
  console.warn("[sync-4ebuild] 未能读取车卡器版本号，沿用 0");
}
writeFileSync(
  join(destRoot, "version.json"),
  JSON.stringify({ version: carbuildVersion, syncedAt: new Date().toISOString() }, null, 2) + "\n",
);

console.log(`[sync-4ebuild] 共复制 ${nFiles} 个文件（源码 ${files.size} 个 + 资源），版本 ${carbuildVersion}`);

// ---------- 重新生成作用域化样式 ----------
const scopeScript = join(__dirname, "scope-sheet-css.mjs");
const res = spawnSync(process.execPath, [scopeScript], { stdio: "inherit", env: { ...process.env, FOUR_E_SRC: srcRoot } });
if (res.status !== 0) {
  console.error("[sync-4ebuild] scope-sheet-css.mjs 执行失败");
  process.exit(1);
}
console.log("[sync-4ebuild] 完成");
