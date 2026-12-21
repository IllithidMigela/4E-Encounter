import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MapTextLayer, NOTE_LINK_GUIDE } from "./MapTextLayer";
import type { Targets } from "./textPointers";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

it("指向提示不在带 transform 的地图层内渲染", () => {
  const targets = { combatants: [], obstacles: new Set<string>(), ground: [], fog: {}, cellColors: {} } as unknown as Targets;
  const html = renderToStaticMarkup(<MapTextLayer notes={[]} change={() => {}}
    active={false} erase={false} selectable={false} copying={false}
    targets={targets} cols={10} rows={10} cell={48} />);
  expect(html).not.toContain("note-guide");
  expect(html).not.toContain(NOTE_LINK_GUIDE);
  expect(NOTE_LINK_GUIDE).toContain("右键结束");
});

it("地图统一提示层始终高于浮窗与临时弹层", () => {
  const css = read("../styles.css");
  const notices = Number(/\.es-map-notices\s*\{[^}]*z-index:\s*(\d+)/s.exec(css)?.[1]);
  // .es-map 有 transform:scale，内部元素无法靠自身 z-index 越过浮窗，提示必须交给 .es-map-notices
  const maxFloat = Number(/zSeq\s*>=\s*(\d+)/.exec(read("./FloatingPanel.tsx"))?.[1]);
  expect(notices).toBeGreaterThan(maxFloat);
  expect(notices).toBeGreaterThan(45); // 全屏战斗数据覆盖层 42 / 悬浮卡 45
  expect(notices).toBeLessThan(50); // 模态对话框仍优先
  const grid = read("../MapGrid.tsx");
  expect(grid).toContain("NOTE_LINK_GUIDE");
  expect(grid).toContain("onLinkingChange={setTextLinking}");
  expect(read("./mapText.css")).not.toContain(".note-guide {position:absolute");
});
