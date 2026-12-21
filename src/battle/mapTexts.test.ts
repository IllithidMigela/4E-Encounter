import { expect, it } from "vitest";
import { readMapTexts, rotateMapTexts } from "./mapTexts";

const notes = [{ id:"a", x:2.25, y:4.5, text:"定身\n豁免结束" }];
it("兼容旧存档并过滤重复和损坏的文字", () => {
  expect(readMapTexts(undefined)).toEqual([]);
  expect(readMapTexts([null,...notes,...notes,{...notes[0],id:"b",x:NaN}])).toEqual(notes);
});
it("多行标注保留格内位置并可逆旋转", () => {
  const saved = readMapTexts(JSON.parse(JSON.stringify(notes)));
  const right = rotateMapTexts(saved,26,17,1);
  expect(right[0]).toMatchObject({x:12.5,y:2.25});
  expect(rotateMapTexts(right,17,26,-1)).toEqual(notes);
});
