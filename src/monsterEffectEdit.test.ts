import { it, expect } from "vitest";
import { parseCreature } from "./monsterParse";
import { descriptionText, editMonsterEffect } from "./monsterEffectEdit";

const src = "攻击：近战 1（一个生物）+19 vs. AC<br>命中：2d10 + 11伤害。";
const power = '<div class="bold bg-power">战斧✦随意</div><div class="description">'+src+'</div>';
const raw = '<div class=creature><div><span>生命值 140</span></div>'+
  '<div class="bold font-size-h4 bg-category">标准动作</div>'+power+power+'</div>';
const c = parseCreature({name:"测试",id:"test",tags:[],category:"creature",sourceText:raw})!;

it("同名同文只改第二个威能并保留原键",()=>{
  const next = editMonsterEffect(c,raw.lastIndexOf(src),src,descriptionText(src)
    .replace("+19","+21").replace("2d10","3d10"))!;
  expect(next.attacks[0]).toBe(c.attacks[0]);
  expect(next.attacks[1]).toMatchObject({key:c.attacks[1].key,attack:21,damageExpr:"3d10+11"});
  expect(next.rawText).toContain("AC<br>命中：3d10");
  expect(c.rawText).toBe(raw);
});
it("不写入空白、错位内容或可执行标签",()=>{
  expect(editMonsterEffect(c,0,src,"新")).toBeNull();
  expect(editMonsterEffect(c,raw.indexOf(src),src," ")).toBeNull();
  const value = "效果：<img src=x> &lt; 5";
  const next = editMonsterEffect(c,raw.indexOf(src),src,value)!;
  expect(next.rawText).not.toContain("<img");
  expect(next.attacks[0].effectText).toBe(value);
});
