
# 4E 遭遇模拟器

[通用规则数据库与调用方法](rules-db/README.md) · 外部改动请经 Fork 和 Pull Request 提交，由项目负责人批准后合并。

主持人可以用桌面版管理地图、棋子、先攻和遭遇数据。手动模式下由主持人裁决桌面掷骰结果。独立面板和多屏操作优先在桌面端验收。

## 找文件

查自动结算边界、DM 裁决项和已知偏差，请看 [M3 基础规则覆盖清单](M3-coverage.md)。

| 想做什么 | 去哪里 |
| --- | --- |
| 找打好的程序 | release 下唯一的 V数字.数字 目录。桌面版内有 exe，网页版从同级启动脚本进入 |
| 保护个人存档 | 关闭程序后备份 exe 旁的 4E-FightFlow-Data。浏览器数据需另行导出 |
| 修改地图、回合、手动裁决 | src/MapGrid.tsx、src/battle |
| 修改角色卡、车卡 | src/characters、src/4ebuild。同步上游前检查本地改动 |
| 修改独立窗口、桌面存储 | desktop |
| 修改构建、资料导入、发布 | scripts、package.json、electron-builder.yml |
| 查看数据 | public/data，生成文件请从来源修正 |
| 查看打包资源 | build 放图标和本地检查记录，dist 是网页构建结果，node_modules 是运行依赖 |

## 从源码运行

使用 Node 26 和 npm，在本目录执行 npm ci。开发桌面端运行 npm run desktop:dev，网页运行 npm run dev。验证用 npm run typecheck 和 npm test。

完整构建运行 npm run build。请将 4E-NEXT/out、怪物数据、DDI 和万律书 HTML 放在本仓库的上一级。DDI 目录下需要 zh/monster 与 en/monster，可用 FOUR_E_DDI_DIR 指定位置。资料、个人存档和本地密钥单独保管。构建后核对导入报告。

## 本地版本与存档

- 跑团用工作区的「启动桌面版.cmd」或「启动正式版.cmd」，只打开 release 下唯一的 V 版本，不监听源码。历史 V1.1 曾原地更新，不能从目录名反推提交。
- 开发用「启动开发版.cmd」或 node scripts/workspace-dev.mjs。首次从现有 public 和源码构建到 release/开发版/桌面版，使用独立空数据目录。后续启动及修改代码时自动更新，刷新前热存档，外壳变化时重启。未提交的表单不保证恢复。
- 「启动开发网页版.cmd」或 node scripts/preview-release.mjs --workspace-dev 使用同一开发前端，端口 4174。先生成开发版，更新后刷新页面。正式网页仍用 4173。两者和桌面各自保存数据。
- 手动同步请关闭开发版后执行 npm run desktop:green:sync，仅重建开发目录。若修改原始资料，需先单独生成 public 数据。启动脚本在仓库外，重新克隆后可用上述命令。

## 发布与回退

1. 在 develop 完成测试，检查整批提交的个人数据、密钥、示例及 public/data，推送 develop。发布需另行确认，经拉取请求合入 main，在干净的 main 上核对提交。
2. 关闭模拟器，另行备份当前正式桌面 4E-FightFlow-Data，导出网页存档。执行 npm run desktop:green -- 修改摘要。若构建改变了跟踪资料，先核对差异再重新构建。正式标题显示目录版本、提交简称与 UTC 构建日期，入口 meta 保存完整提交号。忽略的外部资料另行留档。
3. 核对双端标题、存档、手动模式和撤回。通过后为实际发布提交创建对应版本标签并推送标签。不要上传含个人数据的桌面目录。
4. 回退前关闭程序并备份新旧存档。可直接启动归档里的桌面 exe 验证旧版。长期切回时将当前版本移入归档，再将旧版移回 release 顶层，避免重名覆盖。旧版仅有当时的存档，不直接覆盖新版数据。重新发布前核对归档版本号，避免重复使用已发布编号。
