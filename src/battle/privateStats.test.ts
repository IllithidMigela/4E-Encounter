import {expect,it} from "vitest";
import {maskBattleLog} from "./privateStats";
import type {Combatant,LogEntry} from "../types";

it("隐藏数值不污染回合、存档与导出原文",()=>{
  const c={cid:"m",name:"骑士",rosterHidden:true} as Combatant;
  const lines=[{text:"骑士 #1 · HP 15 → 0",hp:"15/90"},{text:"命中 AC27",targetIds:["m"]},{text:"移动 2 格"}] as LogEntry[];
  const display=maskBattleLog(lines,[c]);
  expect(display[0].text).toBe("骑士 #1 · HP — → —");
  expect(display[0].hp).toBeUndefined();
  expect(display[1].text).toBe("命中 AC—");
  expect(display[2]).toBe(lines[2]);
  expect(lines[0].text).toContain("15");
  expect(maskBattleLog(lines,[])).toBe(lines);
});
