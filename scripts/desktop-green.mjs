// npm run desktop:green -- 修改说明 生成新版本。--sync 仅联调当前版本。
import { existsSync, cpSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { current, desktop, publish } from "./release-version.mjs";

const root = resolve(import.meta.dirname, "..");
const release = join(root,"release");
const dist = join(root,"dist");
const args = process.argv.slice(2);
if (!existsSync(join(dist,"index.html"))) throw Error("请先构建 dist");
if (args[0]==="--sync") {
  const name = current(release);
  if (!name) throw Error("未找到当前版本");
  const dest = join(desktop(join(release,name)),"resources/app/dist");
  if (!existsSync(join(dest,"index.html"))) throw Error("当前版本不完整");
  const web=join(release,name,"网页版");
  if(!existsSync(join(web,"index.html"))) throw Error("未找到网页版");
  const stamp=new Date().toISOString()+"\n";
  for(const dir of [web,dest]){
    cpSync(dist,dir,{recursive:true,filter:p=>p!==join(dist,".build-stamp")});
    writeFileSync(join(dir,".build-stamp"),stamp);
  }
  console.log("已同步",name);
} else {
  const target = publish(release,"win-unpacked",args.join(" "));
  console.log("已发布",join(target,"桌面版","4E遭遇模拟器.exe"),join(target,"启动网页版.cmd"));
}
