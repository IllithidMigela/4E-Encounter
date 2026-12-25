import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import electron from "electron";
import { build } from "vite";

const root = realpathSync(resolve(import.meta.dirname, ".."));
const base = join(root, "release", "开发版", "桌面版");
const app = join(base, "resources", "app");
const dist = join(app, "dist");
const sync = process.argv.includes("--sync");
for (const dir of [app, join(base, "4E-FightFlow-Data")]) {
  mkdirSync(dir, { recursive: true });
  if (realpathSync(dir) !== dir) throw Error("开发目录不能重定向到其他版本");
}

// 首次生成独立前端。后续由热更新器在存档成功后应用源码变更。
if (sync || !["package.json", "desktop/main.cjs", "desktop/preload.cjs", "dist/index.html"].every(file => existsSync(join(app, file)))) {
  await build({ root, build: { outDir: dist, emptyOutDir: false } });
  cpSync(join(root, "desktop"), join(app, "desktop"), { recursive: true });
  cpSync(join(root, "package.json"), join(app, "package.json"));
  writeFileSync(join(dist, ".build-stamp"), new Date().toISOString());
}
if (!sync) {
  const child = spawn(electron, [app, "--fightflow-watch"], {
    detached: true, stdio: "ignore", cwd: root,
    env: { ...process.env, PORTABLE_EXECUTABLE_DIR: base, FIGHTFLOW_DEV_URL: "" }
  });
  child.unref();
}
