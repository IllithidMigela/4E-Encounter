import {readFileSync,mkdtempSync} from "node:fs";
import {createHash} from "node:crypto";
import {existsSync, readdirSync, lstatSync, mkdirSync, copyFileSync, renameSync, realpathSync, writeFileSync} from "node:fs";
import {join, dirname, basename} from "node:path";
import {execFileSync} from "node:child_process";

const pattern = /^V(\d+)\.(\d+) - .+/;
const data = "4E-FightFlow-Data";
export function current(root) {
  const found = readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory() && pattern.test(d.name));
  if(found.length>1) throw Error("存在多个当前版本，请先核对 release。");
  return found[0]?.name;
}

export function nextVersion(active) {
  const version = active?.match(pattern);
  return version ? "V"+version[1]+"."+(Number(version[2])+1) : "V1.0";
}

export function releaseHtml(html, revision, version) {
  if (!html.includes('<meta name="fightflow-revision" content="' + revision + '">') ||
      !html.includes(" · 开发版 · ")) throw Error("构建与 Git 提交不一致，请重新构建");
  return html.replace(" · 开发版 · ", " · " + version + " 正式版 · ");
}

export function desktop(path) {
  return existsSync(join(path,"桌面版")) ? join(path,"桌面版") : path;
}

function copyTree(src,dst) {
  if(!lstatSync(src).isDirectory()) throw Error("发布数据必须为真实目录");
  if(lstatSync(src).isSymbolicLink()) throw Error("发布资源不能包含链接");
  mkdirSync(dst);
  for(const item of readdirSync(src,{withFileTypes:true})){
    const a=join(src,item.name),b=join(dst,item.name);
    if(item.isDirectory()) copyTree(a,b);
    else if(item.isFile()) copyFileSync(a,b);
    else throw Error("发布资源包含特殊文件");
  }
}

// 两端必须来自同一构建。发现私有目录、链接或拷贝差异时，旧版仍保持原位。
export function frontendManifest(root) {
  return manifest(root,true);
}

function manifest(root, publicOnly) {
  const records=[];
  function walk(dir,prefix=""){
    if(lstatSync(dir).isSymbolicLink()) throw Error("前端目录不能包含链接");
    for(const item of readdirSync(dir,{withFileTypes:true})){
      const name=prefix+item.name;
      const path=join(dir,item.name);
      if(publicOnly && (/^(4E-FightFlow-Data|Session Storage|Cookies|Login Data|Local State|[.]npmrc|[.]ssh|[.]aws|User Data|Local Storage|IndexedDB|[.]env(?:[.].*)?|[.]git)$/i.test(item.name) ||
        /[.](pem|key|pfx|p12|sqlite3?|db|kdbx)(?:-wal|-shm|-journal)?$/i.test(item.name))) throw Error("疑似私有文件 "+name);
      if(item.isDirectory()) walk(path,name+"/");
      else if(item.isFile()) records.push([name,createHash("sha256").update(readFileSync(path)).digest("hex")]);
      else throw Error("前端含特殊文件 "+name);
    }
  }
  walk(root);
  return JSON.stringify(records.sort(([a],[b])=>a<b?-1:a>b?1:0));
}

function prepare(stage, source) {
  const dist=join(source,"resources/app/dist");
  if(!existsSync(join(dist,"index.html"))) throw Error("缺少前端入口");
  const expected=frontendManifest(dist);
  copyTree(dist,join(stage,"网页版"));
  if(expected!==frontendManifest(join(stage,"网页版"))) throw Error("双端资源不一致");
  const launcher=[
    "@echo off","setlocal","chcp 65001 >nul",'pushd "%~dp0"',
    'set "RUN=..\\..\\scripts\\preview-release.mjs"',
    'if not exist "%RUN%" set "RUN=..\\..\\..\\scripts\\preview-release.mjs"',
    'node "%RUN%"', "if errorlevel 1 pause","popd",""
  ];
  writeFileSync(join(stage,"启动网页版.cmd"),launcher.join("\r\n"));
}

// Windows 可能短暂占用刚生成的可执行文件所在目录。
function move(source,target) {
  for(let i=0;;i++){
    try {
      if(lstatSync(target,{throwIfNoEntry:false})) throw Error("目标已存在，未覆盖 "+target);
      return renameSync(source,target);
    }
    catch(error){
      if(i>=8 || !["EPERM","EBUSY","EACCES"].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100*(i+1));
    }
  }
}

function ensureClosed(){
  if(process.platform==="win32" && /^"4E/im.test(execFileSync("tasklist.exe",["/FI","IMAGENAME eq 4E遭遇模拟器.exe","/FO","CSV","/NH"]).toString()))
    throw Error("请先关闭 4E 遭遇模拟器，避免复制正在写入的存档");
}

export function publish(root, source, note) {
  root = realpathSync(root);
  if(!note?.trim() || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(note) || note.length>60)
    throw Error("请提供简短的修改说明，例如 npm run desktop:green -- 修复借机中断");
  if(!source || basename(source)!==source || /[\\/:]/.test(source) || source==="归档" || source.startsWith(".")) throw Error("发布源目录异常");
  const active = current(root);
  const next = nextVersion(active)+" - "+note.trim();
  const archive = join(root,"归档");
  const target = join(root,next);
  const old = active?[active]:[];
  if(new Set([source,...old]).size!==1+old.length) throw Error("重复的版本目录");
  for(const name of [source,...old]){
    const path=join(root,name);
    if(dirname(path)!==root || realpathSync(path)!==path || !lstatSync(path).isDirectory() ||
       realpathSync(desktop(path))!==desktop(path) ||
       !["4E遭遇模拟器.exe","resources/app/dist/index.html"].every(file=>{
         const entry=join(desktop(path),file);
         return lstatSync(entry,{throwIfNoEntry:false})?.isFile() && realpathSync(entry)===entry;
       }))
      throw Error("版本目录不完整或路径异常 "+path);
  }
  mkdirSync(archive,{recursive:true});
  if(realpathSync(archive)!==archive || existsSync(target) || existsSync(join(archive,next)) ||
     old.some(n=>existsSync(join(archive,n)))) throw Error("归档路径异常或版本重名，未覆盖");
  ensureClosed();
  const from = active && join(desktop(join(root,active)),data);
  const to = join(root,source,data);
  if(lstatSync(to,{throwIfNoEntry:false})) throw Error("待发布目录已有本地数据，未覆盖");
  const stage=mkdtempSync(join(root,".待发布-"));
  const stagedDesktop=join(stage,"桌面版");
  const stagedData=join(stage,".data");
  // 仅逆转本次成功的重命名。回滚失败时保留所有副本供人工核对。
  const undo=[];
  function transfer(src,dst) {
    move(src,dst);
    undo.push(()=>move(dst,src));
  }
  try {
    prepare(stage,join(root,source));
    const inherit=from && lstatSync(from,{throwIfNoEntry:false});
    const expected=inherit && manifest(from,false);
    if(inherit) {
      copyTree(from,stagedData);
      if(manifest(stagedData,false)!==expected) throw Error("用户数据副本不一致");
    }
    ensureClosed();
    transfer(join(root,source),stagedDesktop);
    if(inherit) transfer(stagedData,join(stagedDesktop,data));
    if(frontendManifest(join(stagedDesktop,"resources/app/dist"))!==frontendManifest(join(stage,"网页版")))
      throw Error("发布前双端资源发生变化");
    ensureClosed();
    if(from && (inherit ? manifest(from,false)!==expected : lstatSync(from,{throwIfNoEntry:false})))
      throw Error("复制期间原版数据发生变化，请关闭桌面程序后重试");
    transfer(stage,target);
    if(active) move(join(root,active),join(archive,active));
    return target;
  } catch(error) {
    try {
      for(const restore of undo.reverse()) restore();
    } catch(rollbackError) {
      throw new AggregateError([error,rollbackError],"发布和回滚均失败，请核对 "+stage+" 及 "+target+"；"+error.message+"；"+rollbackError.message);
    }
    throw new Error("发布未完成，原路径已保留。请核对暂存目录 "+stage+"；"+error.message,{cause:error});
  }
}
