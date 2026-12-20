import { expect, it } from "vitest";
import { brushColor, brushOpacity, isCellColor, paintedColors, readColorNotes } from "./colorLegend";

it("只列出地图内仍在使用的颜色，同色去重", () => {
  const cells = {"1,1":"#ABCDEF", "0,0":"#abcdef", "4,1":"#000000", "0,2":"#112233"};
  expect(paintedColors(cells, 4, 4)).toEqual(["#abcdef", "#112233"]);
  expect(paintedColors({}, 4, 4)).toEqual([]);
});

it("兼容旧遭遇，保留多行描述，忽略空白和非法数据", () => {
  expect(readColorNotes(undefined)).toEqual({});
  const notes = {"#ABCDEF":"熔岩\n进入时受到伤害", "#000000":" ", bad:"x", "#111111":2};
  expect(readColorNotes(JSON.parse(JSON.stringify(notes)))).toEqual({"#abcdef":"熔岩\n进入时受到伤害"});
});

it("涂色不透明度按百分比存取，实色兼容旧档", () => {
  for (let percent = 0; percent <= 100; percent++) {
    const value = brushColor("#c81414", percent);
    expect(isCellColor(value)).toBe(true);
    expect(brushOpacity(value)).toBe(percent);
  }
  expect(brushColor("#c81414", 100)).toBe("#c81414");
  expect(brushColor("#c81414", 50)).toBe("#c8141480");
  expect(isCellColor("#abcdef0")).toBe(false);
  expect(isCellColor("#abcdefgg")).toBe(false);
});

it("同色不同不透明度只显示最清晰的样本，仍可按原色查找说明", () => {
  const samples = paintedColors({"0,0":"#aabbcc20","1,0":"#aabbcc80"}, 2, 1);
  expect(samples).toEqual(["#aabbcc80"]);
  expect(readColorNotes({"#aabbcc":"水流"})[samples[0].slice(0, 7)]).toBe("水流");
});
