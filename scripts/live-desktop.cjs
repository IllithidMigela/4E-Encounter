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

module.exports = function watchDesktop({ target, apply, report }) {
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
      if (stopped || pending || (!frontend && !changes.length)) return;
      await apply(changes.length > 0, () => {
        if (frontend) {
          fs.cpSync(path.join(stage, "assets"), path.join(dist, "assets"), { recursive: true });
          fs.writeFileSync(path.join(dist, "index.html"), index);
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
  for (const name of ["src", "desktop", "index.html", "vite.config.ts"]) {
    const watcher = fs.watch(source(name), { recursive: name === "src" }, (_, file) => {
      if (!file || !/\.test\.[tj]sx?$/.test(file)) schedule();
    });
    watcher.on("error", report);
    watchers.push(watcher);
  }
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    watchers.forEach(watcher => watcher.close());
  };
};
