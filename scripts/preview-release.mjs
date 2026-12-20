import {preview} from "vite";
import {resolve} from "node:path";
import {existsSync} from "node:fs";

const dir=resolve("网页版");
if(!existsSync(resolve(dir,"index.html"))) throw Error("未找到网页版入口");
const server=await preview({
  configFile:false,root:import.meta.dirname,publicDir:false,envFile:false,
  build:{outDir:dir},
  preview:{host:"127.0.0.1",port:4173,strictPort:true,open:!process.argv.includes("--no-open")}
});
server.printUrls();
console.log("关闭此窗口可停止网页版。");
