import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { current, nextVersion, publish, releaseHtml } from "./release-version.mjs";

const root = resolve(import.meta.dirname, "..");
const release = join(root, "release");
const args = process.argv.slice(2);
if (args[0] === "--sync") {
  await import("./workspace-dev.mjs");
} else {
  const git = (...args) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", windowsHide: true
  }).trim();
  if (git("status", "--porcelain")) throw Error("正式发布前请检查并提交工作区变更");
  const revision = git("rev-parse", "HEAD");
  const index = join(release, "win-unpacked", "resources/app/dist/index.html");
  const version = nextVersion(current(release));
  writeFileSync(index, releaseHtml(readFileSync(index, "utf8"), revision, version));
  const target = publish(release, "win-unpacked", args.join(" "));
  console.log("已发布", target, revision);
}
