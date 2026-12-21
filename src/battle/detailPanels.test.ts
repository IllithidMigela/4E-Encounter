import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
// 棋子栏拆分守卫：怪物详情与角色详情各自一个浮窗，不再作为布置面板的标签共用一个窗口。
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

it("详情不再塞进布置面板的标签页", () => {
  const view = read("./BattleView.tsx");
  const win = read("./PanelWindow.tsx");
  expect(view).not.toContain("makeDetailTabs");
  expect(view).not.toContain("detailKeysBySide");
  expect(view).not.toContain("extraTabs=");
  expect(win).not.toContain("extraTabs=");
  // 详情 pane 直接交给各自浮窗的内容区
  expect(view).toContain("{monsterDetailPane}");
  expect(view).toContain("{characterDetailPane}");
});

it("两个详情各自一个可独立记忆位置的浮窗", () => {
  const view = read("./BattleView.tsx");
  for (const [id, title, pane] of [
    ["monsterDetail", "怪物详情", "monsterDetailPane"],
    ["characterDetail", "角色详情", "characterDetailPane"],
  ] as const) {
    expect(view).toContain(`id="${id}"`);
    expect(view).toContain(`title="${title}"`);
    expect(view).toContain(`defaultRect={floatDefaults.${id}}`);
    expect(view).toContain(`dock={panelLayout.${id}}`);
    expect(view).toContain(`detachPanel("${id}")`);
    expect(view).toContain(`onSet${id === "monsterDetail" ? "Monster" : "Character"}DetailOpen(false)`);
    expect(view).toContain(`{${pane}}`);
  }
  // 默认位置上下错开，避免两窗一开就完全重叠
  expect(view).toContain("y: sideTop + detailH + 8");
});

it("顶部开关与独立窗口桥都识别两个新面板", () => {
  const app = read("../App.tsx");
  expect(app).toContain("monsterDetailOpen");
  expect(app).toContain("characterDetailOpen");
  expect(app).toContain(">怪物详情</button>");
  expect(app).toContain(">角色详情</button>");
  expect(app).not.toContain(">棋子栏</button>");

  const bridge = read("./panelBridge.ts");
  expect(bridge).toContain('"monsterDetail" | "characterDetail"');
  expect(bridge).toContain('kind === "monsterDetail" || kind === "characterDetail"');
  expect(bridge).not.toContain("detailKeysBySide");

  const main = read("../../desktop/main.cjs");
  expect(main).toContain('monsterDetail: "怪物详情"');
  expect(main).toContain('characterDetail: "角色详情"');

  const win = read("./PanelWindow.tsx");
  expect(win).toContain('if (kind === "monsterDetail" || kind === "characterDetail")');
  expect(win).toContain("es-panelwin-body--detail");
  expect(read("../styles.css")).toContain(".es-panelwin-body--detail { overflow-y: auto; }");
});
