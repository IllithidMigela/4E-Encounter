import {expect,it} from "vitest";
import {readMapTexts,rotateMapTexts} from "./mapTexts";
import {readPalette} from "./SceneExtras";
it("只读合法墙色，忽略非法样式",()=>{
  expect(readPalette({S:"#345678",T:"url(x)",L:"#aabbcc",extra:1})).toEqual({S:"#345678",L:"#aabbcc"});
});
it("插图旋转与存读后仍内嵌；不请求外部图片",()=>{
  const picture={id:"img",text:"场景插图",x:3,y:4,width:160,height:100,image:"data:image/webp;base64,YWJj"};
  const result=readMapTexts(JSON.parse(JSON.stringify(rotateMapTexts([picture],16,12,1))));
  expect(result[0].image).toBe(picture.image);
  expect(readMapTexts([{...picture,image:"https://example.org/1"}])[0].image).toBeUndefined();
});
