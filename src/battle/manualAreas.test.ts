import {expect,it} from "vitest";
import type {Combatant,Zone} from "../types";
import {liveAreas,areaReminders,areaCells} from "./manualAreas";
it("跟随大体型来源移动，排除自身空间并按边界裁剪",()=>{
  const owner={cid:"a",pos:{x:3,y:3},size:2} as Combatant;
  const area={ownerCid:"a",cells:[],source:{name:"寒气"},effect:{kind:"manual",raw:"减速"},manualArea:{mode:"aura",radius:1,size:2,timing:"start"}} as unknown as Zone;
  const target={cid:"b",pos:{x:2,y:2},size:1} as Combatant;
  const live=liveAreas([area],[owner],10,10);
  expect(live[0].cells.length).toBe(12);
  expect(areaReminders(live,owner)).toEqual([]);
  expect(areaReminders(live,target)).toEqual(["回合开始 · 寒气 · 减速"]);
  const moved=liveAreas([area],[{...owner,pos:{x:8,y:8}}],10,10);
  expect(moved[0].cells.length).toBe(5);
  expect(areaReminders(moved,target)).toEqual([]);
});
it("指定中心爆发包含中心",()=>{
  expect(areaCells({mode:"burst",radius:3,size:2,timing:"end"},{x:4,y:4},10,10).size).toBe(49);
});
