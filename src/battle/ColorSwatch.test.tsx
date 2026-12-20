import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ColorSwatch from "./ColorSwatch";

it("色块内含原生取色 input；未设色显示彩虹态且不显示清除按钮", () => {
  const html = renderToStaticMarkup(<ColorSwatch color={undefined} label="选择棋子描边颜色" onChange={() => {}} onClear={() => {}} />);
  expect(html).toContain('type="color"');
  expect(html).toContain('aria-label="选择棋子描边颜色"');
  expect(html).toContain("es-char-color none");
  expect(html).not.toContain("es-color-clear");
});

it("已设色显示当前颜色 + 清除按钮；初始取色值同步当前颜色", () => {
  const html = renderToStaticMarkup(<ColorSwatch color="#168fd4" label="设置编队颜色" clearTitle="清除编队颜色" onChange={() => {}} onClear={() => {}} />);
  expect(html).toContain('value="#168fd4"');
  expect(html).toContain("background:#168fd4");
  expect(html).not.toContain("es-char-color none");
  expect(html).toContain('title="清除编队颜色"');
  expect(html).toContain("es-color-clear");
});

it("未提供 onClear 时不渲染清除按钮；非法颜色值回退默认取色值", () => {
  const html = renderToStaticMarkup(<ColorSwatch color="rgb(1,2,3)" onChange={() => {}} />);
  expect(html).toContain('value="#e5484d"');
  expect(html).not.toContain("es-color-clear");
});
