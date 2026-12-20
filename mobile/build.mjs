#!/usr/bin/env node
// 4E 怪物图鉴 · 手机版构建脚本
// 用法：
//   node mobile/build.mjs          生成网页版（mobile/dist）并同步到安卓 assets
//   node mobile/build.mjs --apk    额外打包并签名 APK（输出到 mobile/out）
// 安卓工具链默认放在项目 .workbuddy/tools/apk（不入库），也可用环境变量 APK_TOOLS 指定。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..');
const webDir = path.join(here, 'web');
const distDir = path.join(here, 'dist');
const androidDir = path.join(here, 'android');
const assetsDir = path.join(androidDir, 'assets');
const wantApk = process.argv.includes('--apk');

function log(msg) {
  process.stdout.write(msg + '\n');
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd || here,
    env: opts.env || process.env,
    stdio: opts.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8'
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`命令失败（${res.status}）：${path.basename(cmd)} ${args.join(' ')}`);
  }
  return res;
}

function sanitizeSource(text) {
  return String(text || '')
    // 少数怪物源数据把「特性」标题写成了嵌套的畸形标签，先还原成标准分类块
    .replace(/<div class="bold font-size-h4 <div class="bold font-size-h4 bg-category">/g,
      '<div class="bold font-size-h4 bg-category">')
    .replace(/(^|\n)bg-category">([^<\n]*)<\/div>/g,
      '$1<div class="bold font-size-h4 bg-category">$2</div>');
}

const ROLE_KEYS = ['控制', '护卫', '蛮战', '游击', '远程', '伏兵'];
const SPEC_KEYS = new Map([['', 'normal'], ['精英', 'elite'], ['强者', 'solo'], ['杂兵', 'minion']]);

function roleGroup(roleText) {
  for (const key of ROLE_KEYS) {
    if (roleText.includes(key)) return key;
  }
  return 'other';
}

function buildData() {
  const srcFile = path.join(projectRoot, 'public', 'data', 'creature.json');
  const creatures = JSON.parse(fs.readFileSync(srcFile, 'utf8'));
  if (!Array.isArray(creatures)) throw new Error('creature.json 不是数组');

  const records = creatures.map((c) => {
    const lvRaw = String(c.level ?? '').trim();
    const lv = /^\d+$/.test(lvRaw) ? parseInt(lvRaw, 10) : 0;
    const tier = lv === 0 ? 'none' : lv <= 10 ? 'hero' : lv <= 20 ? 'paragon' : 'epic';
    const specRaw = String(c['specialty-role'] || '').trim();
    const roleText = String(c.role || '').replace(/\{\{[^}]*\}\}/g, '').replace(/\s+/g, ' ').trim();
    const size = String(c.size || '').trim();
    return {
      id: c.id,
      name: c.name || c.id,
      en: c.nameEn || '',
      lv,
      tier,
      spec: SPEC_KEYS.get(specRaw) || 'other',
      specText: specRaw,
      role: roleGroup(roleText),
      roleText,
      size,
      sizeKey: size || '未标注',
      origin: String(c.origin || '').trim(),
      type: String(c['creature-type'] || '').trim(),
      xp: String(c.xp || '').trim(),
      src: String(c.source || '').trim() || '未标注',
      ddi: Array.isArray(c.tags) && c.tags.includes('DDI'),
      txt: sanitizeSource(c.sourceText)
    };
  });

  fs.mkdirSync(distDir, { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });

  const dataJs = 'window.MONSTER_DATA=' + JSON.stringify(records) + ';\n';
  const files = { 'data.js': dataJs };
  for (const name of ['index.html', 'app.js']) {
    files[name] = fs.readFileSync(path.join(webDir, name));
  }
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(distDir, name), content);
    fs.writeFileSync(path.join(assetsDir, name), content);
  }
  log(`数据：${records.length} 只怪物 → dist/data.js（${(Buffer.byteLength(dataJs) / 1048576).toFixed(1)} MB）`);
  return records.length;
}

function findToolDirs() {
  const candidates = [
    process.env.APK_TOOLS,
    path.join(os.homedir(), '.workbuddy', 'tools', 'apk'),
    path.join(projectRoot, '.workbuddy', 'tools', 'apk')
  ].filter(Boolean);
  const tools = candidates.find((d) => fs.existsSync(d));
  if (!tools) throw new Error(`找不到安卓工具链目录：${candidates.join(' 或 ')}（可设置 APK_TOOLS）`);
  const dirs = fs.readdirSync(tools).map((n) => path.join(tools, n)).filter((d) => fs.statSync(d).isDirectory());
  const jdk = dirs.find((d) => fs.existsSync(path.join(d, 'bin', 'javac.exe')) || fs.existsSync(path.join(d, 'bin', 'javac')));
  const bt = dirs.find((d) => fs.existsSync(path.join(d, 'aapt2.exe')) || fs.existsSync(path.join(d, 'aapt2')));
  const platform = dirs.find((d) => fs.existsSync(path.join(d, 'android.jar')));
  if (!jdk || !bt || !platform) {
    throw new Error(`安卓工具链不完整（JDK=${jdk || '缺失'}，build-tools=${bt || '缺失'}，platform=${platform || '缺失'}）`);
  }
  return { tools, jdk, bt, platform };
}

function buildApk() {
  const { tools, jdk, bt, platform } = findToolDirs();
  const exe = (p) => (process.platform === 'win32' ? p + '.exe' : p);
  const java = path.join(jdk, 'bin', exe('java'));
  const javac = path.join(jdk, 'bin', exe('javac'));
  const keytool = path.join(jdk, 'bin', exe('keytool'));
  const aapt2 = path.join(bt, exe('aapt2'));
  const zipalign = path.join(bt, exe('zipalign'));
  const androidJar = path.join(platform, 'android.jar');
  const d8Jar = path.join(bt, 'lib', 'd8.jar');
  const apksignerJar = path.join(bt, 'lib', 'apksigner.jar');
  const env = {
    ...process.env,
    JAVA_HOME: jdk,
    PATH: path.join(jdk, 'bin') + path.delimiter + (process.env.PATH || '')
  };

  // aapt2 在中文路径下会读不到文件，统一在纯英文临时目录里构建
  const stageDir = path.join(os.tmpdir(), 'monsterwiki-apk-build');
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.cpSync(androidDir, stageDir, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(androidDir, src).split(path.sep).join('/');
      if (rel === 'build' || rel.startsWith('build/')) return false;
      if (rel.endsWith('.jks')) return false;
      return true;
    }
  });
  const buildDir = path.join(stageDir, 'build');
  fs.mkdirSync(buildDir, { recursive: true });
  fs.mkdirSync(path.join(buildDir, 'gen'), { recursive: true });
  fs.mkdirSync(path.join(buildDir, 'classes'), { recursive: true });
  fs.mkdirSync(path.join(buildDir, 'dex'), { recursive: true });

  log('aapt2 编译资源…');
  run(aapt2, ['compile', '--dir', 'res', '-o', 'build/res.zip'], { cwd: stageDir });

  log('aapt2 链接清单与资源…');
  run(aapt2, [
    'link',
    '-o', 'build/base.apk',
    '-I', androidJar,
    '--manifest', 'AndroidManifest.xml',
    '-R', 'build/res.zip',
    '-A', 'assets',
    '--java', 'build/gen',
    '--min-sdk-version', '26',
    '--target-sdk-version', '34',
    '--version-code', '1',
    '--version-name', '1.0.0',
    '--auto-add-overlay'
  ], { cwd: stageDir });

  log('javac 编译 MainActivity…');
  run(javac, [
    '-encoding', 'UTF-8',
    '-source', '8', '-target', '8',
    '-Xlint:-options',
    '-bootclasspath', androidJar,
    '-d', 'build/classes',
    'build/gen/com/fightflow/monsterwiki/R.java',
    'java/com/fightflow/monsterwiki/MainActivity.java'
  ], { cwd: stageDir });

  const classFiles = [];
  (function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name.endsWith('.class')) classFiles.push(p);
    }
  })(path.join(buildDir, 'classes'));

  log('d8 生成 classes.dex…');
  run(java, [
    '-cp', d8Jar, 'com.android.tools.r8.D8',
    '--release',
    '--lib', androidJar,
    '--min-api', '26',
    '--output', path.join(buildDir, 'dex'),
    ...classFiles
  ], { env });

  log('写入 classes.dex…');
  const packScript = [
    'import shutil, sys, zipfile',
    'base, dex, out = sys.argv[1:4]',
    'shutil.copyfile(base, out)',
    'with zipfile.ZipFile(out, "a", zipfile.ZIP_DEFLATED) as z:',
    '    z.write(dex, "classes.dex")'
  ].join('\n');
  run('python', ['-c', packScript, path.join(buildDir, 'base.apk'), path.join(buildDir, 'dex', 'classes.dex'), path.join(buildDir, 'packed.apk')]);

  log('zipalign 对齐…');
  run(zipalign, ['-f', '-p', '4', 'build/packed.apk', 'build/aligned.apk'], { cwd: stageDir });

  const keystore = path.join(tools, 'monsterwiki.jks');
  if (!fs.existsSync(keystore)) {
    log('生成签名密钥 monsterwiki.jks…');
    run(keytool, [
      '-genkeypair', '-keystore', keystore,
      '-storepass', 'monsterwiki', '-keypass', 'monsterwiki',
      '-alias', 'monsterwiki', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
      '-dname', 'CN=4E Monster Wiki, OU=Local, O=Local, L=Local, ST=Local, C=CN'
    ], { env });
  }

  const stageOut = path.join(stageDir, '4E-monster-wiki.apk');
  log('apksigner 签名…');
  const signed = run(java, [
    '-jar', apksignerJar, 'sign',
    '--ks', keystore,
    '--ks-key-alias', 'monsterwiki',
    '--ks-pass', 'pass:monsterwiki',
    '--key-pass', 'pass:monsterwiki',
    '--out', stageOut,
    path.join(buildDir, 'aligned.apk')
  ], { env, capture: true });
  if (signed.stderr && signed.stderr.trim()) log(signed.stderr.trim());

  log('apksigner 校验…');
  const verify = run(java, ['-jar', apksignerJar, 'verify', '--verbose', stageOut], { env, capture: true });
  const verified = (verify.stdout || '').split(/\r?\n/).filter((l) => /Verifies|Verified using/.test(l));
  for (const line of verified) log('  ' + line.trim());

  const outDir = path.join(here, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const outApk = path.join(outDir, '4E怪物图鉴.apk');
  fs.copyFileSync(stageOut, outApk);

  const mb = (fs.statSync(outApk).size / 1048576).toFixed(2);
  log(`APK 完成：${outApk}（${mb} MB）`);
  log(`工具链来源：${tools}`);
}

buildData();
if (wantApk) buildApk();
