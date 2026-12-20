import type { Fixture, FixtureGroup } from "./types";
import { FIXTURE_GROUPS } from "./types";
import { ALL_FIXTURES, FIXTURE_GROUP_LABELS, REQUIRED_RULES } from "./fixtures";
import { resolveFixture } from "./resolve";

/**
 * P0 的无界面运行器骨架。
 * 这一阶段不结算规则，只负责：
 * 1. 校验样本是否完整；
 * 2. 统计九组覆盖情况；
 * 3. 打印样本清单与待裁定项。
 * P1 起把 runScenario 换成真正的世界推演。
 */

export type FixtureIssue = { fixtureId: string; message: string };

const KNOWN_GROUPS = new Set<string>(FIXTURE_GROUPS);

export function validateFixtures(fixtures: readonly Fixture[] = ALL_FIXTURES): FixtureIssue[] {
  const issues: FixtureIssue[] = [];
  const seen = new Set<string>();

  for (const fixture of fixtures) {
    const push = (message: string) => issues.push({ fixtureId: fixture.id || "(无编号)", message });

    if (!fixture.id) push("缺少 id");
    else if (!/^[a-z]{2}-\d{2}$/.test(fixture.id)) push(`编号应为“组前缀-两位序号”，实际是 ${fixture.id}`);
    else if (seen.has(fixture.id)) push("编号重复");
    else seen.add(fixture.id);

    if (!KNOWN_GROUPS.has(fixture.group)) push(`未知分组 ${fixture.group}`);
    if (!fixture.title.trim()) push("缺少 title");
    if (!fixture.question.trim()) push("缺少 question");
    if (!fixture.setup.combatants.length) push("至少需要一个参战者");
    if (!fixture.expected.length) push("至少需要一条期望结果");
    if (!fixture.basis.length) push("至少需要一条依据");

    for (const basis of fixture.basis) {
      if (!basis.ref.trim() || !basis.title.trim()) push("依据缺少 ref 或 title");
    }

    const allowed = KNOWN_GROUPS.has(fixture.group)
      ? new Set(REQUIRED_RULES[fixture.group].map((rule) => rule.key))
      : new Set<string>();
    if (!fixture.covers.length) push("至少需要认领一个规则点");
    for (const key of fixture.covers) {
      if (!allowed.has(key)) push(`覆盖键 ${key} 不在本组规则清单里`);
    }

    if (fixture.status !== "confirmed" && fixture.status !== "pending-ruling") {
      push(`未知状态 ${String(fixture.status)}`);
    }
    if (fixture.status === "pending-ruling" && !fixture.ruling?.trim()) {
      push("待裁定样本必须写清要裁定什么");
    }
    if (fixture.status === "confirmed" && fixture.ruling) {
      push("已确认样本不应带 ruling");
    }
  }

  return issues;
}

export type MissingRule = { group: FixtureGroup; key: string; label: string };

export type CoverageReport = {
  missingGroups: FixtureGroup[];
  missingRules: MissingRule[];
  pendingRulings: Fixture[];
  total: number;
};

export function coverageReport(fixtures: readonly Fixture[] = ALL_FIXTURES): CoverageReport {
  const missingGroups: FixtureGroup[] = [];
  const missingRules: MissingRule[] = [];

  for (const group of FIXTURE_GROUPS) {
    const items = fixtures.filter((fixture) => fixture.group === group);
    if (items.length === 0) {
      missingGroups.push(group);
      continue;
    }
    const covered = new Set(items.flatMap((fixture) => fixture.covers));
    for (const rule of REQUIRED_RULES[group]) {
      if (!covered.has(rule.key)) missingRules.push({ group, key: rule.key, label: rule.label });
    }
  }

  return {
    missingGroups,
    missingRules,
    pendingRulings: fixtures.filter((fixture) => fixture.status === "pending-ruling"),
    total: fixtures.length,
  };
}

/** 样本清单：给人看的版本，测试里也用它确认清单能正常生成。 */
export function formatManifest(fixtures: readonly Fixture[] = ALL_FIXTURES): string {
  const lines: string[] = [];
  for (const group of FIXTURE_GROUPS) {
    const items = fixtures.filter((fixture) => fixture.group === group);
    if (!items.length) continue;
    lines.push(`${FIXTURE_GROUP_LABELS[group]}（${items.length}）`);
    for (const fixture of items) {
      const status = fixture.status === "confirmed" ? "已确认" : "待裁定";
      const basis = fixture.basis.map((item) => `${item.source}:${item.ref}`).join("；");
      lines.push(`  ${fixture.id} [${status}] ${fixture.title}｜${fixture.question}`);
      lines.push(`    依据 ${basis}`);
    }
  }
  return lines.join("\n");
}

/** 待裁定清单：P0 结束时必须交给你逐条拍板。 */
export function formatPendingRulings(fixtures: readonly Fixture[] = ALL_FIXTURES): string {
  const items = fixtures.filter((fixture) => fixture.status === "pending-ruling");
  if (!items.length) return "（没有待裁定项）";
  return items.map((fixture) => `- ${fixture.id} ${fixture.title}：${fixture.ruling ?? ""}`).join("\n");
}

export type ScenarioRunResult = {
  fixtureId: string;
  implemented: boolean;
  pass: boolean;
  checked: number;
  failures: string[];
  log: string[];
};

/**
 * P1 起把样本接到新内核的无界面推演。
 * 目前只结算自包含的 damage / heal / effect（临时生命）动作；
 * 其它动作 implemented=false，但仍会通过 resolveFixture 做结构评估。
 */
export function runScenario(fixture: Fixture): ScenarioRunResult {
  const r = resolveFixture(fixture);
  const header = r.pass
    ? `通过：${fixture.id} ${fixture.title}（评估 ${r.checked} 条断言）`
    : r.implemented
      ? `失败：${fixture.id} ${fixture.title}`
      : `P1 尚未结算此动作类型：${fixture.id} ${fixture.title}`;
  return {
    fixtureId: fixture.id,
    implemented: r.implemented,
    pass: r.pass,
    checked: r.checked,
    failures: r.failures,
    log: [header, ...r.log],
  };
}
