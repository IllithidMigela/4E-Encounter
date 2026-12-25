import {test} from "vitest";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {existsSync,mkdirSync,mkdtempSync,rmSync,statSync,utimesSync,writeFileSync,copyFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";

const require = createRequire(import.meta.url);
const {changedPublicFiles} = require("./live-desktop.cjs");

test("热更新补齐缺失和变更的 public 静态数据，跳过未变化文件", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ff-live-public-"));
  t.onTestFinished(() => rmSync(root, {recursive: true, force: true}));
  const from = join(root, "public");
  const to = join(root, "dist");
  const write = (base, rel, text) => {
    const file = join(base, rel);
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, text);
    return file;
  };

  const missing = write(from, "data/mm1.json", "{\"a\":1}");
  const same = write(from, "data/rules/index.json", "same");
  const grown = write(from, "data/categories/race.json", "new-content");
  const nestedMissing = write(from, "data/new/sub/item.json", "x");
  write(to, "data/rules/index.json", "same");
  write(to, "data/categories/race.json", "old");
  const future = new Date(Date.now() + 60_000);
  utimesSync(join(to, "data/rules/index.json"), future, future);

  const changes = changedPublicFiles(from, to);
  assert.deepEqual(changes.map(([src]) => src).sort(), [missing, grown, nestedMissing].sort());

  for (const [src, dest] of changes) {
    mkdirSync(dirname(dest), {recursive: true});
    copyFileSync(src, dest);
  }
  assert.deepEqual(changedPublicFiles(from, to), []);

  // 同尺寸但更新时间更晚的文件也要同步
  const edited = write(from, "data/rules/index.json", "diff");
  const later = new Date(Date.now() + 120_000);
  utimesSync(edited, later, later);
  assert.deepEqual(changedPublicFiles(from, to).map(([src]) => src), [edited]);
});

test("拒绝对正式目录启用源码监听",()=>{
  const watch = require("./live-desktop.cjs");
  assert.throws(()=>watch({target:join(import.meta.dirname,"../release/V1.1 - 测试/桌面版/resources/app")}),/独立开发版/);
});
