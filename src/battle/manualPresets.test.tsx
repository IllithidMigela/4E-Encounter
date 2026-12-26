import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Combatant } from "../types";
import { defModOf } from "../engine";
import { attackModOf, damageModOf } from "./conditionRules";
import { EFFECT_PRESETS, hasPreset, presetBuff, timedBuff } from "./StatusSource";
import { effectiveStatsOf, effectText } from "./effectiveStats";
import { StatValue } from "./StatValue";
import { tickNotes } from "./ManualAttack";

const base: Combatant = {
  cid:"a", name:"甲", kind:"pc", size:1, pos:{x:1,y:1}, conditions:[], attacks:[],
  hp:40, maxHp:40, bloodied:20, tempHp:0, surgeValue:10, init:2, initResult:2,
  ac:18, fort:16, ref:15, will:14, speed:6,
};
const preset = (label:string) => EFFECT_PRESETS.find(p => p.label === label)!;
const reload = (c:Combatant):Combatant => JSON.parse(JSON.stringify(c));

it.each([
  ["攻击骰 +2","attack"], ["伤害骰 +2","damage"], ["AC +2","ac"],
  ["强韧 +2","fort"], ["反射 +2","ref"], ["意志 +2","will"],
] as const)("%s 只改变对应数值，重载后仍去重，到期恢复", (label,key) => {
  const p = preset(label);
  const duration = "直到你下回合结束";
  const effect = presetBuff(p,duration,"a","a");
  expect(effectText(effect)).toBe(label+" · "+duration);
  const c = reload({...base,effects:[effect]});
  expect(hasPreset(c.effects,p)).toBe(true);
  const stats = effectiveStatsOf(c,7);
  expect(Object.values(stats).filter(s => s.delta)).toEqual([stats[key]]);
  expect(stats[key].delta).toBe(2);
  expect(key==="attack" ? attackModOf(c) : key==="damage" ? damageModOf(c) : defModOf(c,key)).toBe(2);
  expect(renderToStaticMarkup(<StatValue stat={stats[key]}/>)).toContain('class="es-stat-up">'+stats[key].effective+'↑');
  const skipped = tickNotes(c,"a","end");
  expect(hasPreset(skipped.effects,p)).toBe(true);
  const after = tickNotes(skipped,"a","end");
  expect(hasPreset(after.effects,p)).toBe(false);
  expect(effectiveStatsOf(after,7)).toEqual(effectiveStatsOf(base,7));
  expect(renderToStaticMarkup(<StatValue stat={effectiveStatsOf(after,7)[key]}/>)).toBe(String(stats[key].base));
});

it("旧档同名文字没有防御修正，手输也不生效，只有新增预设计入", () => {
  const p = preset("AC +2");
  const old = reload({...base,effects:[{kind:"buff",label:"AC +2"}]});
  expect(effectiveStatsOf(old).ac.effective).toBe(18);
  const records = [...old.effects!,timedBuff("AC +2","","a","a"),timedBuff("AC+3","","a","a")];
  expect(hasPreset(records,p)).toBe(false);
  expect(hasPreset([{kind:"buff",label:p.label,defMods:{ac:3}}],p)).toBe(false);
  const next = {...old,effects:[...records,presetBuff(p,"直到你下回合开始","a","a")]};
  expect(defModOf(next,"ac")).toBe(2);
  expect(tickNotes(next,"a","start").effects).toEqual(records);
  expect(defModOf(old,"ac")).toBe(0);
});

it("全抗力、再生、隐形、飞行仍只记录", () => {
  for (const label of ["全抗力","再生","隐形","飞行"]) {
    expect(presetBuff(preset(label),"","a","b")).toEqual(timedBuff(label,"","a","b"));
  }
});
