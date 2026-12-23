# 通用规则参考库

战斗 AI 协作者请先看[协作讨论稿](战斗AI协作讨论稿.md)。可运行 `node --test scripts/rules-reference.test.mjs` 验证离线重建与查询。

仓库包含 [SQLite 参考库](rules.sqlite)、[规则正文](source/通用规则依据.md)、[疑点说明](source/十二个规则疑点详解.md)和[生成工具](../scripts/rules-reference.mjs)。克隆 develop 后可直接只读查询，无需原书或模型。外部贡献请通过 Fork 和 Pull Request 提交，由项目负责人审批合并。

在仓库根目录使用 Node 22.13 或更新版本。默认从 source 下五份 Markdown 和一份 CSV 重建。可在 build 后追加自定义源目录。请修改源表后再生成数据库。重建会替换当前库，校验失败时事务回滚。源码行号指向此版本的快照。

```sh
node scripts/rules-reference.mjs build
node scripts/rules-reference.mjs find ACT-02
node scripts/rules-reference.mjs find S001
node scripts/rules-reference.mjs find 即时动作
node scripts/rules-reference.mjs xp 1
```

## AI 调用约定

版本 2 新增 refs（规则正文显式引用）、issues（争议提示）、xp（1–40 级经验表，空值表示未给出）。find 的 references 只表示文字引用。cautions 列出相关疑点，retained 为已保留口径，pending 为待裁决范围。没有提示不意味着没有例外。xp 的 budget、standard、minion、elite、solo 分别为每人预算、标准、杂兵、精英、强者，complexity1–5 为技能挑战复杂度。

用参数数组传入单个查询，读取标准输出 JSON。rules 是规则列表，场景号查询另含 scenario。无匹配时列表为空。关键词按正文子串匹配，多个结果需要核对适用条件。直接访问 SQLite 时使用只读连接和参数绑定。

- rules：id 是稳定引用，body 为中文摘要，citation 为出处，section 和 line 指向原文档。回答判定时保留 id 与 citation。
- links：用 rule_id 和 scenario_id 关联场景。scenarios.setup 与 expected 是验证示例。observation 和 reviews 仅供历史审查，不能作为规则来源。
- 查询无结果、依据冲突或属于未决例外时交给 DM。检索结果不得直接执行或写入战斗状态。当前库未编码全部例外与裁决状态，不支持无人监督的自动判定。
