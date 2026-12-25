// 仅工作区启动器启用。先在临时目录构建，成功后才替换入口。
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);
const root = path.resolve(__dirname, "..");
const source = name => path.join(root, name);

if (require.main === module) {
  import("vite").then(({ build }) => build({
    root, logLevel: "error",
    build: { outDir: process.argv[2], copyPublicDir: false }
  })).catch(error => { console.error(error); process.exitCode = 1; });
}

// public 里新增或更新的静态数据，发布包的 dist 不会随热更新自动复制，需要按文件补齐。
function changedPublicFiles(fromRoot, toRoot) {
  const out = [];
  if (!fs.existsSync(fromRoot)) return out;
  const walk = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const relPath = rel ? path.join(rel, entry.name) : entry.name;
      const from = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(from, relPath); continue; }
      if (!entry.isFile()) continue;
      const to = path.join(toRoot, relPath);
      let dst = null;
      try { dst = fs.statSync(to); } catch { /* 目标缺失 */ }
      const src = fs.statSync(from);
      if (!dst || dst.size !== src.size || dst.mtimeMs < src.mtimeMs) out.push([from, to]);
    }
  };
  walk(fromRoot, "");
  return out;
}

function watchDesktop({ target, apply, report }) {
  const dev = source("release/开发版/桌面版/resources/app");
  if (path.resolve(target) !== dev || fs.realpathSync(target) !== path.join(fs.realpathSync(root), path.relative(root, dev)))
    throw Error("源码更新只允许写入独立开发版");
  const watchers = [];
  let timer, busy = false, pending = false, stopped = false;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(update, 1200);
  }
  async function update() {
    if (stopped) return;
    if (busy) { pending = true; return; }
    busy = true;
    let stage;
    try {
      fs.mkdirSync(source("build"), { recursive: true });
      stage = fs.mkdtempSync(source("build/live-"));
      const opts = { cwd: root, windowsHide: true };
      await exec("node", [__filename, stage], opts);
      if (stopped || pending) return;
      const changes = [];
      for (const file of ["desktop/main.cjs", "desktop/preload.cjs"]) {
        const data = fs.readFileSync(source(file));
        if (data.equals(fs.readFileSync(path.join(target, file)))) continue;
        const check = path.join(stage, path.basename(file));
        fs.writeFileSync(check, data);
        await exec("node", ["--check", check], opts);
        fs.unlinkSync(check);
        changes.push([file, data]);
      }
      const dist = path.join(target, "dist");
      const index = fs.readFileSync(path.join(stage, "index.html"));
      const frontend = !index.equals(fs.readFileSync(path.join(dist, "index.html")));
      const publicFiles = changedPublicFiles(source("public"), dist);
      if (stopped || pending || (!frontend && !publicFiles.length && !changes.length)) return;
      await apply(changes.length > 0, () => {
        if (frontend) {
          fs.cpSync(path.join(stage, "assets"), path.join(dist, "assets"), { recursive: true });
          fs.writeFileSync(path.join(dist, "index.html"), index);
        }
        for (const [from, to] of publicFiles) {
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.copyFileSync(from, to);
        }
        for (const [file, data] of changes) fs.writeFileSync(path.join(target, file), data);
      }, schedule);
    } catch (error) {
      if (!stopped) report(error);
    } finally {
      if (stage) fs.rmSync(stage, { recursive: true, force: true });
      busy = false;
      if (pending) { pending = false; schedule(); }
    }
  }
  for (const name of ["src", "public", "desktop", "index.html", "vite.config.ts"]) {
    const watcher = fs.watch(source(name), { recursive: name === "src" || name === "public" }, (_, file) => {
      if (!file || !/\.test\.[tj]sx?$/.test(file)) schedule();
    });
    watcher.on("error", report);
    watchers.push(watcher);
  }
  // 提交本身不会改动源码，也需刷新标题中的提交号。
  for (const file of [".git/HEAD", ".git/logs/HEAD"]) {
    if (fs.existsSync(source(file))) watchers.push(fs.watch(source(file), schedule));
  }
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    watchers.forEach(watcher => watcher.close());
  };
}
watchDesktop.changedPublicFiles = changedPublicFiles;
module.exports = watchDesktop;
