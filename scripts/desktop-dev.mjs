// 联调模式（npm run desktop:dev）：先起 Vite dev server，再起 Electron 加载它。
// 改渲染层代码（src/）→ Vite HMR 就地热替换，连刷新都不用；
// 只有改主进程（desktop/main.cjs）才需要重开这个命令。
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
// 默认用 5273，避开 npm run dev 的 5173：两边可以同时开着，互不抢端口
const PORT = Number(process.env.FIGHTFLOW_DEV_PORT ?? 5273);
const DEV_URL = `http://localhost:${PORT}/`;
const VITE_BIN = join(ROOT, "node_modules", "vite", "bin", "vite.js");

const children = [];
function shutdown(code) {
  for (const child of children) {
    if (!child.killed) child.kill();
  }
  process.exit(code);
}

const vite = spawn(process.execPath, [VITE_BIN, "--port", String(PORT), "--strictPort"], {
  cwd: ROOT,
  stdio: "inherit",
});
children.push(vite);
vite.on("exit", (code) => {
  if (code) console.error(`[desktop:dev] Vite 退出（code ${code}）`);
  shutdown(code ?? 0);
});

/** 等 Vite 真正能响应再拉 Electron，避免窗口先白屏再等重试。 */
async function waitForVite(timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (vite.exitCode !== null) return false; // Vite 自己挂了（例如端口被占），别再等
    try {
      const res = await fetch(DEV_URL, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return true;
    } catch {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

const ready = await waitForVite();
if (!ready) {
  console.error(`[desktop:dev] 等不到 ${DEV_URL}，请检查 Vite 是否启动成功。`);
  shutdown(1);
}

// electron 包默认导出的是可执行文件路径
const electronPath = (await import("electron")).default;
console.log(`[desktop:dev] 加载 ${DEV_URL}`);
const electron = spawn(electronPath, [ROOT], {
  cwd: ROOT,
  stdio: "inherit",
  env: { ...process.env, FIGHTFLOW_DEV_URL: DEV_URL },
});
children.push(electron);
electron.on("exit", (code) => shutdown(code ?? 0));

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
