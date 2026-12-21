import {it,expect} from "vitest";
import type {Combatant} from "../types";
import {timedBuff} from "./StatusSource";
import {manualResult,tickNotes} from "./ManualAttack";
import {settleTask,tasks} from "./ManualTurn";
import {effectiveMoveLimit} from "../engine";
const unit={cid:"a",kind:"monster",name:"甲",conditions:[],speed:6,hp:20,attacks:[]} as unknown as Combatant;

it("目标自己的下回合结束才失效，存读保留计时",()=>{
  const a={...unit,effects:[timedBuff("掩护","直到目标下回合结束","a","a")]};
  const after=tickNotes(a,"a","end");
  expect(after.effects).toHaveLength(1);
  expect(tickNotes(JSON.parse(JSON.stringify(after)),"a","end").effects).toHaveLength(0);
});
it("手动效果豁免成功移除，失败留到下一轮",()=>{
  const a={...unit,effects:[timedBuff("屏障","豁免终止","a","b")]};
  const t=tasks(a,1)[0];
  expect(settleTask(a,1,t,"成功").effects).toHaveLength(0);
  const failed=settleTask(a,1,t,"失败");
  expect(tasks(failed,1)).toHaveLength(0);
  expect(tasks(failed,2)).toHaveLength(1);
});
it("擒抱独立于束缚，保留来源与联合豁免",()=>{
  const a=manualResult(unit,{cid:"a",condition:"grabbed",duration:"save",damage:"0",result:"命中",
    extra:[{condition:"dazed",duration:"save"}]},"b","b","来源威能");
  expect(a.condUntil?.grabbed?.appliedBy).toBe("b");
  expect(a.condUntil?.dazed?.saveGroup).toBe("来源威能");
  expect(effectiveMoveLimit(a)).toBe(0);
  expect(a.conditions).not.toContain("restrained");
});
