import { execFileSync } from "node:child_process";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { llmProxy } from "./scripts/llm-proxy.mjs";

// 内嵌车卡器版本：优先读同步时写入的 src/4ebuild/version.json，
// 读不到再回退到同步源 4E-NEXT/web/package.json（未同步过的情况）。
function carbuildVersion(): string {
  try {
    const stamped = join(dirname(fileURLToPath(import.meta.url)), "src", "4ebuild", "version.json");
    return JSON.parse(readFileSync(stamped, "utf8")).version ?? "0";
  } catch {
    try {
      const pkgPath = join(dirname(fileURLToPath(import.meta.url)), "..", "4E-NEXT", "web", "package.json");
      return JSON.parse(readFileSync(pkgPath, "utf8")).version ?? "0";
    } catch {
      return "0";
    }
  }
}

const carbuildVersionValue = carbuildVersion();

function buildIdentity() {
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8", windowsHide: true
  }).trim();
  let revision = "未绑定 Git";
  try {
    revision = git("rev-parse", "HEAD") + (git("status", "--porcelain") ? "+未提交" : "");
  } catch { /* 允许在源码压缩包中预览 */ }
  const date = new Date().toISOString().slice(0, 10);
  return {
    name: "fightflow-version",
    transformIndexHtml(html: string) {
      const label = revision.replace(/^([a-f0-9]{8})[a-f0-9]{32}/, "$1");
      return html.replace("</title>", " · 开发版 · " + label + " · " + date + " UTC</title>")
        .replace("</head>", '<meta name="fightflow-revision" content="' + revision + '"></head>');
    }
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), llmProxy(), buildIdentity()],
  server: {
    // release/ 是 Electron 打包产物（含被占用的 dll），不要让 Vite 监听，否则会 EBUSY 崩溃
    watch: {
      ignored: ["**/release/**", "**/dist/**", "**/build/dual-browser-*/**"],
    },
  },
  resolve: {
    alias: {
      // 车卡器的平台接缝：内嵌场景固定用网页端实现（localStorage / fetch / 浏览器下载）
      "@platform": resolve(dirname(fileURLToPath(import.meta.url)), "src", "4ebuild", "platform", "index.ts"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("@material")) return "material";
            if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "react";
            if (id.includes("jspdf") || id.includes("html-to-image")) return "export";
            return "vendor";
          }
          if (id.includes("4ebuild")) return "4ebuild";
        },
      },
    },
  },
  define: {
    __CARBUILD_VERSION__: JSON.stringify(carbuildVersionValue),
    // 车卡器 0.4.x 的 platform/web.ts 会读取这个常量作为版本号展示
    __APP_VERSION__: JSON.stringify(carbuildVersionValue),
  },
});
