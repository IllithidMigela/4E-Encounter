import {it,expect} from "vitest";
import type {Combatant} from "../types";
import {initialSelection,playerData,keys} from "./playerRoster";
const pc={cid:"a",kind:"pc",name:"游侠",hp:31,maxHp:50,conditions:[],pos:{x:0,y:1}} as unknown as Combatant;
const enemy={...pc,cid:"b",kind:"monster",name:"骑士",size:1,hp:173,bloodied:90,ac:29,conditions:["bloodied"],effects:[{kind:"note",label:"秘密"}]} as Combatant;
const list=[pc,enemy,{...enemy,cid:"c"}];
it("默认公开所有已放置棋子（含怪物），玩家角色全字段，怪物只有真名/伤势/异常状态/效果",()=>{
  const choice=initialSelection(list);
  expect(choice.ids).toEqual(["a","b","c"]);
  expect(choice.pc).toEqual(keys);
  expect(choice.monster).toEqual(["name","health","status","effects"]);
  expect(playerData([{...pc,rosterHidden:true},enemy],[],0,1,choice).rows.map(r=>r.cid)).toEqual(["b"]);
});
it("保留与战斗数据一致的行集合与先攻顺序，隐藏备注与内部数值",()=>{
  const choice=initialSelection(list);
  const view=playerData(list,["c","a","b"],0,3,choice);
  expect(view.rows.map(r=>r.cid)).toEqual(["c","a","b"]);
  expect(view.rows[0]).toMatchObject({name:"骑士 #2",kind:"monster"});
  expect(view.rows[0].active).toBe(true);
  expect(view.rows[0].values.hp).toBeUndefined(); // 怪物不公开总血量
  expect(view.rows[0].values.health).toBe("—");
  expect(JSON.stringify(view)).not.toMatch(/秘密|29/);
  expect(view.rows[1].values.hp).toBe("31/50");
});
it("未勾选公开的棋子仍保留行，但所有数值为 —，姓名用代号",()=>{
  const choice:ReturnType<typeof initialSelection>={ids:["a"],pc:[...keys],monster:["name","health"]};
  const view=playerData(list,[],0,1,choice);
  expect(view.rows.map(r=>r.cid)).toEqual(["a","b","c"]);
  expect(view.rows[1]).toMatchObject({hidden:true,name:"怪物 1"});
  expect(view.rows[1].values).toEqual({});
  expect(view.rows[2].hidden).toBe(true);
});
it("伤势只写掉血量、不写总血量；重伤/濒死/死亡标红",()=>{
  const hurt={...enemy,cid:"d",hp:120,maxHp:200,bloodied:100};
  const choice:ReturnType<typeof initialSelection>={ids:["d"],pc:[],monster:["name","health","status","effects"]};
  const view=playerData([hurt],[],0,1,choice);
  expect(view.rows[0].values.health).toBe("-80");
  expect(view.rows[0].values.hp).toBeUndefined();
  expect(view.rows[0].values.status).toBe("—"); // conditions 中只有 bloodied，不单独列出
  expect(view.rows[0].values.effects).toBe("—"); // note 类型效果不公开
  expect(view.rows[0].hurt).toBe(false);
  expect(JSON.stringify(view)).not.toContain("200");
  const low=playerData([{...hurt,hp:80}],[],0,1,choice);
  expect(low.rows[0].values.health).toBe("重伤 -120");
  expect(low.rows[0].hurt).toBe(true);
  const dying=playerData([{...hurt,hp:0}],[],0,1,choice);
  expect(dying.rows[0].values.health).toBe("死亡 -200"); // 怪物 hp<=0 即死亡
  expect(dying.rows[0].dead).toBe(true);
  const pcChoice:ReturnType<typeof initialSelection>={ids:["d"],pc:["health"],monster:[]};
  const pcDying=playerData([{...hurt,kind:"pc",hp:0}],[],0,1,pcChoice);
  expect(pcDying.rows[0].values.health).toBe("濒死 -200"); // 玩家角色 hp<=0 为濒死
});
it("仅展示所选列，备注不随效果公开",()=>{
  const choice:ReturnType<typeof initialSelection>={ids:["b"],pc:[],monster:keys.filter(k=>k==="effects"||k==="hp")};
  const data=playerData(list,[],0,2,choice);
  expect(data.rows.find(r=>r.cid==="b")?.values.hp).toBe("173/50");
  expect(data.rows.find(r=>r.cid==="b")?.values.effects).toBe("—");
  expect(playerData([{...enemy,hp:7}],[],0,3,choice).rows[0].values.hp).toBe("7/50");
});
it("隐藏真名后用代号，改变先攻不会调换代号",()=>{
  const choice:ReturnType<typeof initialSelection>={ids:["b","c"],pc:[],monster:[]};
  const view=playerData(list,["c","a","b"],1,1,choice);
  expect(view.rows.map(r=>r.name)).toEqual(["怪物 2","角色 1","怪物 1"]);
  const other=playerData(list,["b","a","c"],1,1,choice);
  expect(other.rows.map(r=>r.name)).toEqual(["怪物 1","角色 1","怪物 2"]);
  expect(view.rows.every(r=>Object.keys(r.values).length===0)).toBe(true);
  expect(JSON.stringify(view)).not.toContain("骑士");
});
