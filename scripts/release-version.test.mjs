import {test,vi} from "vitest";
import assert from "node:assert/strict";
import {existsSync,readFileSync,renameSync,mkdirSync,mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {publish,current,frontendManifest,nextVersion,releaseHtml} from "./release-version.mjs";

test("资源校验覆盖嵌套文件、同名不同内容以及私有文件",t=>{
  const root=mkdtempSync(join(tmpdir(),"ff-release-test-"));
  t.onTestFinished(()=>rmSync(root,{recursive:true,force:true}));
  const paths=["桌面版","网页版"].map(name=>join(root,name));
  for(const p of paths){
    mkdirSync(join(p,"assets"),{recursive:true});
    writeFileSync(join(p,"assets","main.js"),"app");
  }
  const [desktop,web]=paths;
  assert.equal(frontendManifest(desktop),frontendManifest(web));
  writeFileSync(join(web,"assets","main.js"),"bad");
  assert.notEqual(frontendManifest(desktop),frontendManifest(web));
  writeFileSync(join(web,".env.local"),"fixture");
  assert.throws(()=>frontendManifest(web),/私有/);
  mkdirSync(join(desktop,"4E-FightFlow-Data"));
  assert.throws(()=>frontendManifest(desktop),/私有/);
});

vi.mock("node:child_process",async importOriginal=>({
  ...await importOriginal(),execFileSync:vi.fn(()=>Buffer.from(""))
}));
vi.mock("node:fs",async importOriginal=>{
  const fs=await importOriginal();
  return {...fs,renameSync:vi.fn(fs.renameSync)};
});

function fixture(t,legacy=false){
  const root=mkdtempSync(join(tmpdir(),"ff-publish-test-"));
  t.onTestFinished(()=>{
    vi.mocked(renameSync).mockReset();
    rmSync(root,{recursive:true,force:true});
  });
  const name="V1.0 - 测试";
  const old=join(root,name);
  const desktop=legacy?old:join(old,"桌面版");
  const src=join(root,"win-unpacked");
  for(const path of [desktop,src]){
    const dist=join(path,"resources/app/dist");
    mkdirSync(dist,{recursive:true});
    writeFileSync(join(dist,"index.html"),path===src?"new":"old");
    writeFileSync(join(path,"4E遭遇模拟器.exe"),"test");
  }
  const save=join("4E-FightFlow-Data","profile","save.db");
  mkdirSync(join(desktop,"4E-FightFlow-Data","profile"),{recursive:true});
  writeFileSync(join(desktop,save),"private");
  return {root,name,desktop,src,save};
}

test.for([true,false])("发布成功，旧版布局 %s，归档和继承数据仅限桌面", (legacy,t)=>{
  const {root,name,save}=fixture(t,legacy);
  const target=publish(root,"win-unpacked","测试更新");
  assert.equal(current(root),"V1.1 - 测试更新");
  assert.equal(readFileSync(join(target,"桌面版",save),"utf8"),"private");
  assert.equal(readFileSync(join(root,"归档",name,legacy?"":"桌面版",save),"utf8"),"private");
  assert.equal(existsSync(join(target,"网页版","4E-FightFlow-Data")),false);
  assert.equal(frontendManifest(join(target,"网页版")),frontendManifest(join(target,"桌面版/resources/app/dist")));
});

test.for([1,2,3,4])("第 %i 次移动失败恢复发布源及旧版",async (fail,t)=>{
  const {root,name,save,desktop,src}=fixture(t);
  const fs=await vi.importActual("node:fs");
  let index=0;
  vi.mocked(renameSync).mockImplementation((from,to)=>{
    if(++index===fail) throw Error("模拟占用");
    return fs.renameSync(from,to);
  });
  assert.throws(()=>publish(root,"win-unpacked","新版本"),/模拟占用/);
  assert.equal(current(root),name);
  assert.equal(readFileSync(join(desktop,save),"utf8"),"private");
  assert.equal(existsSync(join(src,"4E-FightFlow-Data")),false);
  assert.equal(readFileSync(join(src,"resources/app/dist/index.html"),"utf8"),"new");
  assert.equal(existsSync(join(root,"归档",name)),false);
});

test("原版正在写入时拒绝发布，保存最新内容",async t=>{
  const {root,name,save,desktop}=fixture(t);
  const fs=await vi.importActual("node:fs");
  vi.mocked(renameSync).mockImplementationOnce((from,to)=>{
    writeFileSync(join(desktop,save),"changed");
    return fs.renameSync(from,to);
  });
  assert.throws(()=>publish(root,"win-unpacked","测试"),/原版数据发生变化/);
  assert.equal(current(root),name);
  assert.equal(readFileSync(join(desktop,save),"utf8"),"changed");
});

test("正式标题只绑定干净且匹配的提交",()=>{
  const html = '<title>模拟器 · 开发版 · abc12345 · 日期</title><meta name="fightflow-revision" content="abc12345">';
  assert.equal(nextVersion(undefined),"V1.0");
  assert.equal(nextVersion("V1.1 - 当前"),"V1.2");
  assert.match(releaseHtml(html,"abc12345","V1.2"),/V1.2 正式版 · abc12345/);
  assert.throws(()=>releaseHtml(html,"abc12346","V1.2"),/不一致/);
  assert.throws(()=>releaseHtml(html.replace('abc12345">','abc12345+未提交">'),"abc12345","V1.2"),/不一致/);
});
