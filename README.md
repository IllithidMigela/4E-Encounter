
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

## 工作区桌面热更新

根目录的启动桌面版.cmd 使用 --fightflow-watch，依赖 Node 和已安装的工程依赖。启动时及 src、desktop、index.html、vite.config.ts 变化后自动构建，直接更新当前发布包。界面刷新前会热存档，主进程或预加载脚本有改动时自动重启。未提交的表单不保证恢复。资料库更新仍需单独构建同步。直接打开 exe 不开启源码监听。

## 发布

关闭所有模拟器，备份当前桌面数据，再执行 npm run desktop:green -- 修改摘要。脚本会递增版本号、生成双端包、校验并继承当前桌面数据、归档旧版。仅联调可用 npm run desktop:green:sync，它只更新前端，桌面主进程变动需重新打包。Git 提交不会自动更新发布包。

日常使用 develop，稳定后经拉取请求合入 main。提交前逐项检查差异，尤其是已经被跟踪的 public/data。
