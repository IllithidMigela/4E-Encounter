// 中文译文应用器（scripts/ddi-zh.mjs）单元测试：
// 验证从 DDI 中文骨架 HTML 中采集/替换 名称、类别、能力名、关键词、射程目标、属性值、正文 等单位，
// 以及译文库未命中时保持原文并报告 missing（不猜测、不臆造）。
import { describe, expect, it } from "vitest";
import { collectDdiUnits, walkDdiHtml, applyDdiZh } from "../scripts/ddi-zh.mjs";

const HTML = [
  '<div class="bold font-size-h4 bg-title"><span>Test Dragon</span><span>1级 单兵</span></div>',
  "<div class=bg-title><span>大型 龙类（Dragon，Evil）</span><span>XP 100</span></div>",
  "<div><span>''生命值'' 30</span><span>''AC'' 15</span><span>''抗力'' 10 fire</span><span>''速度'' 6，fly 6</span></div>",
  '<div class="bold bg-power">Claw（Weapon，standard）✦at-will</div>',
  "<div class=description>攻击（immediate reaction）：近战 1（one creature）；+8 vs. AC</div>",
  "<div class=description>命中：the target is knocked prone。</div>",
  "<div class=description>the dragon shifts 1 square.</div>",
].join("\n");

function collect() {
  const { units } = collectDdiUnits(HTML) as any;
  const keys = (k: string) => [...(units[k]?.keys() ?? [])];
  return {
    name: keys("name"),
    species: keys("species"),
    power: keys("power"),
    keywords: keys("keywords"),
    targets: keys("targets"),
    stat: keys("stat"),
    prose: keys("prose"),
  };
}

describe("collectDdiUnits：从中文骨架采集待译单位", () => {
  const u = collect();
  it("名称/类别", () => {
    expect(u.name).toEqual(["Test Dragon"]);
    expect(u.species.sort()).toEqual(["Dragon", "Evil"]);
  });
  it("能力头：名称与关键词", () => {
    expect(u.power).toEqual(["Claw"]);
    expect(u.keywords).toContain("Weapon");
    expect(u.keywords).toContain("standard");
    expect(u.keywords).toContain("at-will");
    expect(u.keywords).toContain("immediate reaction");
  });
  it("射程目标与属性值", () => {
    expect(u.targets).toContain("one creature");
    expect(u.stat).toContain("抗力|10 fire");
  });
  it("正文：描述段与命中行", () => {
    expect(u.prose).toContain("the dragon shifts 1 square.");
    expect(u.prose).toContain("the target is knocked prone。");
  });
});

describe("applyDdiZh：套用译文并报告未命中", () => {
  const store = {
    names: { "Test Dragon": "测试龙" },
    species: { Dragon: "龙类", Evil: "邪恶" },
    powers: { Claw: "爪击" },
    keywords: { Weapon: "武器", standard: "标准", "at-will": "随意", "immediate reaction": "即时反应" },
    targets: { "one creature": "一个生物" },
    stats: { "抗力|10 fire": "10火焰" },
    prose: { "the dragon shifts 1 square.": "龙快步1格。", "the target is knocked prone。": "目标被击至倒地。" },
  } as any;
  const entry: any = {
    name: "Test Dragon",
    sourceText: HTML,
    "creature-type": "大型 龙类（Dragon，Evil）",
  };
  const res = applyDdiZh(entry, store);

  it("替换名称与 HTML 内各译文单位", () => {
    expect(res.name).toBe("测试龙");
    expect(entry.name).toBe("测试龙");
    expect(entry.sourceText).toContain("<span>测试龙</span>");
    expect(entry.sourceText).toContain("龙类，邪恶");
    expect(entry.sourceText).toContain("爪击");
    expect(entry.sourceText).toContain("武器，标准");
    expect(entry.sourceText).toContain("✦随意");
    expect(entry.sourceText).toContain("即时反应");
    expect(entry.sourceText).toContain("一个生物");
    expect(entry.sourceText).toContain("龙快步1格。");
    expect(entry.sourceText).toContain("目标被击至倒地。");
  });
  it("creature-type 的类别关键词同步替换", () => {
    expect(entry["creature-type"]).toBe("大型 龙类（龙类，邪恶）");
  });
  it("未命中译文库的单位保持原文并计入 missing", () => {
    const missKinds = res.missing.map((m) => m.kind);
    expect(missKinds).toContain("stat"); // 生命值/AC 不在库中
    expect(missKinds).not.toContain("prose"); // 正文单位均已在库中
    expect(entry.sourceText).toContain("<span>''AC'' 15</span>");
    // missing 去重
    const uniq = new Set(res.missing.map((m) => m.kind + "\u0000" + m.key));
    expect(uniq.size).toBe(res.missing.length);
  });
  it("无译文库时原样返回（不报错）", () => {
    const e2: any = { name: "Test Dragon", sourceText: HTML };
    const r2 = applyDdiZh(e2, null);
    expect(r2.name).toBe("Test Dragon");
    expect(e2.sourceText).toBe(HTML);
    expect(r2.missing).toEqual([]);
  });
  it("walkDdiHtml 未改动文本时返回同一内容", () => {
    expect(walkDdiHtml(HTML, () => undefined)).toBe(HTML);
  });
  it("属性块标题在中文名后附英文原名（name 仍保持中文名；sourceText 前面另有 <div class=creature> 容器行）", () => {
    const wrapped = `<div class=creature>\n${HTML}\n</div>`;
    const e: any = { name: "Test Dragon", nameEn: "Test Dragon", sourceText: wrapped, "creature-type": "大型 龙类（Dragon，Evil）" };
    applyDdiZh(e, store);
    expect(e.name).toBe("测试龙");
    expect(e.sourceText).toContain('<span>测试龙 Test Dragon</span><span>1级 单兵</span>');
    expect(e.sourceText.startsWith("<div class=creature>\n")).toBe(true);
  });
});
