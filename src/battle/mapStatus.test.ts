import {it,expect} from "vitest";
import type {Combatant} from "../types";
import {mapBadges,mapLinks} from "./mapStatus";
const a={cid:"a",conditions:[],size:1,pos:{x:1,y:1}} as unknown as Combatant;
it("悬停召出者与召唤物可双向定位",()=>{
  const group=[a,{...a,cid:"summon",summoned:true,summonerCid:a.cid}];
  expect(mapLinks(group,"a").targets.get("summon")).toEqual(["召唤"]);
  expect(mapLinks(group,"summon").sources.has("a")).toBe(true);
});
const b:Combatant={...a,cid:"b",conditions:["marked","prone","slowed"],condUntil:{marked:{markerId:"a",at:"end"}},ongoingDamage:[{value:5,saveOn:"end"}]};
it("小型棋子折叠多余状态并保留标记和持续伤害",()=>{
  expect(mapBadges(b).map(x=>x.text)).toEqual(["标","伤5","+2"]);
});
it("同一目标的来源与计时对象分开显示",()=>{
  const target:Combatant={...b,condUntil:{...b.condUntil,slowed:{at:"end",source:"b",appliedBy:"a"}}};
  expect(mapLinks([a,target],"a").targets.get("b")).toEqual(["标记","slowed"]);
  expect([...mapLinks([a,target],"b").sources]).toEqual(["a"]);
});
