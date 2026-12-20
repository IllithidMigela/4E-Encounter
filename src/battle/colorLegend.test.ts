import { expect, it } from "vitest";
import { paintedColors, readColorNotes } from "./colorLegend";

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
