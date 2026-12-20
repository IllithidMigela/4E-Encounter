// 构建戳：vite build 结束后写入 dist/.build-stamp。
// 桌面外壳（desktop/main.cjs）监听这个文件的修改时间，变化即热存档 + 刷新渲染层。
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const dir = resolve(process.argv[2] ?? "dist");
mkdirSync(dir, { recursive: true });
const stamp = join(dir, ".build-stamp");
writeFileSync(stamp, `${new Date().toISOString()}\n`, "utf8");
console.log(`[stamp] 已写入 ${stamp}`);
