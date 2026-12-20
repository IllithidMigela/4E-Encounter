import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { manualBody } from "./Manual";

describe("manualBody", () => {
  it("渲染手册标题层级、表格、列表与围栏示意块", () => {
    const html = renderToStaticMarkup(<>{manualBody("前言段落\n## 小节\n### 子目\n|A|B|\n|1|2|\n- 条目一\n- 条目二\n```\n标题\n  缩进\n```")}</>);
    expect(html).toContain("<p>前言段落</p>");
    expect(html).toContain("<h4>小节</h4>");
    expect(html).toContain("<h5>子目</h5>");
    expect(html).toContain("<td>A</td><td>B</td>");
    expect(html).toContain("<td>1</td><td>2</td>");
    expect(html).toContain("<ul><li>条目一</li><li>条目二</li></ul>");
    expect(html).toContain('<pre class="manual-code"><code>标题\n  缩进</code></pre>');
  });

  it("怪物图鉴1 数据覆盖五页导读，且不含 Markdown 粗体与表格分隔行", () => {
    const book = JSON.parse(readFileSync(join(process.cwd(), "public/data/mm1.json"), "utf8"));
    expect(book).toHaveLength(1);
    expect(book[0].title).toBe("如何阅读怪物数据卡");
    const pages: { title: string; text: string }[] = book[0].pages;
    expect(pages.map((p) => p.title)).toEqual(["总览与怪物名", "等级、职能与体型", "数据卡数值", "攻击威能", "阵营、技能与属性"]);
    const all = pages.map((p) => p.text).join("\n");
    for (const h of ["## 怪物名（英文名）", "## 等级和职能", "## 体型、起源和类别", "## 攻击威能", "## 复原力"]) expect(all).toContain(h);
    expect(all).not.toContain("**");
    expect(all).not.toMatch(/^\|[-: |]+\|$/m);
    const html = renderToStaticMarkup(<>{manualBody(pages[0].text)}</>);
    expect(html).toContain('class="stat-sample"');
    expect(html).not.toContain("manual-code");
    expect(html).toContain("怪物名(英文名)");
    expect(html).toContain("威能名");
    expect(html).toContain("失手：效果");
    expect(html.match(/class="stat-power"/g)).toHaveLength(2);
    expect(html.match(/class="stat-sample-field/g)).toHaveLength(8);
    expect(html).toContain("<dt>感官</dt><dd>侦查+#；特殊感官</dd>");
    expect(html).toContain("stat-ability");
  });
});
