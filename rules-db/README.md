# 通用规则参考库

本地数据库为 `rules-db/rules.sqlite`。Git 保存接口与构建工具。克隆后需提供本地资料才能重建，单独克隆不会获得数据库内容。

在仓库根目录使用 Node 22.13 或更新版本。默认源目录为仓库外的 `../../说明文档/02 工程与规则`，也可以在 build 后追加源目录路径。需要通用规则依据、二阶段逐条对照、二阶段验证、第三阶段任务索引四份同名 Markdown 文档。

```sh
node scripts/rules-reference.mjs build
node scripts/rules-reference.mjs find ACT-02
node scripts/rules-reference.mjs find S001
node scripts/rules-reference.mjs find 即时动作
```

## AI 调用约定

用参数数组传入单个查询，读取标准输出 JSON。rules 是规则列表，场景号查询另含 scenario。无匹配时列表为空。关键词按正文子串匹配，多个结果需要核对适用条件。直接访问 SQLite 时使用只读连接和参数绑定。

- rules：id 是稳定引用，body 为中文摘要，citation 为出处，section 和 line 指向原文档。回答判定时保留 id 与 citation。
- links：用 rule_id 和 scenario_id 关联场景。scenarios.setup 与 expected 是验证示例。observation 和 reviews 仅供历史审查，不能作为规则来源。
- 查询无结果、依据冲突或属于未决例外时交给 DM。检索结果不得直接执行或写入战斗状态。当前库未编码全部例外与裁决状态，不支持无人监督的自动判定。
