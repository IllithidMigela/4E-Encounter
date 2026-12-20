# 4E 怪物图鉴 · 手机版

把 `public/data/creature.json` 里的怪物库做成离线手机页面，并打包为可安装的 APK。
界面参考 `H:\【个人】\wiki手机版UI` 的墨绿 + 金色罗盘风格。

## 页面功能

- 首页：标题卡、搜索框、等级段快捷筛选（英雄 1–10 / 典范 11–20 / 史诗 21+ / 无等级）、结果计数、每批 40 条「加载更多」。
- 筛选面板：等级段、定位（普通 / 精英 / 强者 / 杂兵）、职位、体型、出处（可搜索），排序支持等级升降序、名称、出处。
- 怪物列表：中文名 + 英文副行，等级居右、定位与职位在第二行居右，定位用左侧色条区分（普通绿、精英酒红、强者深灰、杂兵金褐）。
- 属性块详情：标题中文名 + 英文副行、等级与职位居右，XP/体型/来源摘要，属性行、特性、威能（带频率色标与攻击类型图标）、描述「命中：」等标签加粗、表格横向滚动。
- 底栏「最近查看」：保存本次会话打开的怪物，可切换或点 × 移除，刷新后清空。
- 右上角「复制文本」：复制当前属性块纯文本（安卓端通过原生剪贴板桥接）。

## 目录

- `web/`：页面源码（`index.html` 样式与结构，`app.js` 逻辑，无第三方依赖）。
- `data.js`（生成）：由 `public/data/creature.json` 精简而来，仅保留展示与筛选所需字段。
- `android/`：原生 WebView 壳工程（`AndroidManifest.xml`、`MainActivity.java`、`res/`），不使用 Gradle/Capacitor。
- `build.mjs`：生成数据、复制资源并可选打包 APK。
- `out/`（生成，不入库）：`4E怪物图鉴.apk`。

## 构建

```bash
# 只生成网页版（mobile/dist）并同步到 android/assets
node mobile/build.mjs

# 生成并打包签名 APK
node mobile/build.mjs --apk
```

也可以用 `npm run mobile:build` / `npm run mobile:apk`。

## 安卓工具链

构建不依赖 Android Studio / Gradle，只需要：

- JDK 17（含 `javac`、`keytool`）
- Android build-tools（`aapt2`、`d8.jar`、`zipalign`、`apksigner.jar`）
- Android platform 的 `android.jar`

工具链默认放在 `%USERPROFILE%\.workbuddy\tools\apk`（也可用环境变量 `APK_TOOLS` 指定），目录内直接放解压后的 `jdk-*`、`build-tools` 与 `platform` 文件夹即可被自动识别。

构建时会把安卓工程复制到系统临时目录（纯英文路径）执行，避免 aapt2 在中文路径下读文件失败；产物再从临时目录复制回 `mobile/out/`。

## APK 信息

- 包名：`com.fightflow.monsterwiki`
- 应用名：4E怪物图鉴
- 版本：1.0.0（versionCode 1）
- minSdk 26（Android 8.0+），targetSdk 34
- 签名：`apksigner` v2/v3；密钥保存在工具链目录的 `monsterwiki.jks`（别名 / 口令均为 `monsterwiki`）。后续升级请保留同一份密钥文件，否则需要先卸载旧版才能安装。
- 安装：把 `mobile/out/4E怪物图鉴.apk` 传到手机，允许「安装未知来源应用」后点击安装。

## 数据更新

怪物库（`public/data/creature.json`）更新后，重新执行：

```bash
node mobile/build.mjs --apk
```

页面数据由导入后的正式怪物库生成，不单独维护译文。少数源数据畸形的属性块标题（29 条）会在生成 `data.js` 时修正。
