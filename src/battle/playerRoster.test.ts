import {it,expect} from "vitest";
import type {Combatant} from "../types";
import {initialSelection,playerData,keys} from "./playerRoster";
const pc={cid:"a",kind:"pc",name:"游侠",hp:31,maxHp:50,conditions:[],pos:{x:0,y:1}} as unknown as Combatant;
const enemy={...pc,cid:"b",kind:"monster",name:"骑士",size:1,hp:173,bloodied:90,ac:29,conditions:["bloodied"],effects:[{kind:"note",label:"秘密"}]} as Combatant;
const list=[pc,enemy,{...enemy,cid:"c"}];
it("默认只展示已放置玩家，隐藏棋子不输出",()=>{
  const choice=initialSelection(list);
  expect(choice.ids).toEqual(["a"]);
  expect(playerData([{...pc,rosterHidden:true},enemy],[],0,1,choice).rows).toEqual([]);
});
it("遵循先攻和地图编号，怪物只公开伤势，不携带隐藏值或备注",()=>{
  const choice=initialSelection(list);
  choice.ids.push("c");
  choice.monster.push("effects");
  const view=playerData(list,["c","a"],0,3,choice);
  expect(view.rows[0]).toMatchObject({name:"骑士 #2",active:true});
  expect(view.rows[0].cells).toContain("未重伤");
  expect(JSON.stringify(view)).not.toMatch(/173|秘密|29|骑士 #1/);
  expect(view.rows[1].cells).toContain("31/50");
});
it("仅展示所选列，备注不随效果公开",()=>{
  const choice={ids:["b"],pc:[],monster:keys.filter(k=>k==="effects"||k==="hp")};
  const data=playerData(list,[],0,2,choice);
  expect(data.rows[0].cells).toEqual(["173/50","—"]);
  expect(playerData([{...enemy,hp:7}],[],0,3,choice).rows[0].cells[0]).toBe("7/50");
});

it("隐藏真名后用代号，改变先攻不会调换代号",()=>{
  const choice:ReturnType<typeof initialSelection>={ids:["b","c"],pc:[],monster:[]};
  const view=playerData(list,["c","b"],1,1,choice);
  expect(view.rows.map(r=>r.name)).toEqual(["怪物 2","怪物 1"]);
  expect(view.headings).toEqual([]);
  expect(JSON.stringify(view)).not.toContain("骑士");
});
