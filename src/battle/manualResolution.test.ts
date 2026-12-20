import {expect,it} from "vitest";
import {describeManual,judged,manualResult,tickNotes,type Entry} from "./ManualAttack";
import {responseOptions} from "./manualResponses";
import {detectMoveOA} from "./triggers";
import {buildPath} from "../engine";
import type {AttackOption,Combatant} from "../types";
const attack:AttackOption={key:"bow",name:"复合手弩",kind:"minor",range:"远程10",target:"一个生物",defense:"ac",attack:20,damageExpr:"1d8+5",effectText:""};
const unit=(cid:string,kind:Combatant["kind"],x:number,y:number)=>({
  cid,kind,name:cid,pos:{x,y},size:1,conditions:[],attacks:[],ac:24,fort:23,ref:22,will:20,hp:100,tempHp:0,maxHp:100,bloodied:50
} as unknown as Combatant);
const target=unit("弦月","pc",3,1), actor=unit("弩骑士","monster",1,1);
const row:Entry={cid:target.cid,condition:"",duration:"sourceEnd",damage:"51",total:"26",result:""};
it("护盾术中断使原命中失效，期限结束后防御恢复，裁定优先",()=>{
  expect(judged(row,target,"ac").result).toBe("命中");
  const shield=manualResult(target,{...row,note:"护盾术",damage:"0",timer:"sourceEnd",mods:{ac:4,ref:4}},target.cid,actor.cid);
  expect(judged(row,shield,"ac")).toMatchObject({result:"未命中",damage:"0",versus:"AC28"});
  expect(judged({...row,override:true,result:"重击"},shield,"ac").damage).toBe("51");
  expect(judged(row,tickNotes(shield,target.cid,"end"),"ac").versus).toBe("AC24");
});
it("伤害构成可含减免，不重复扣血",()=>{
  const entry=judged({...row,parts:[{name:"易伤",type:"闪电",amount:"5"},{name:"减免",type:"",amount:"-2"}]},target,"ac");
  expect(manualResult(target,entry,actor.cid,actor.cid).hp).toBe(49);
  expect(describeManual(entry)).toContain("其余 48");
});
it("远程攻击排除近战限定的响应，护盾术只在命中后出现",()=>{
  const defender={...target,attacks:["你被一个近战攻击命中","你被攻击命中"].map((trigger,i)=>({...attack,kind:"immediate" as const,name:["排斥之盾","护盾术"][i],trigger}))};
  const all=[defender,actor];
  const options=(e:Entry)=>responseOptions(actor,attack,[e],all,actor.cid,undefined,{combatants:all,cols:20,rows:20,obstacles:new Set()});
  expect(options(row)).toHaveLength(0);
  expect(options(judged(row,target,"ac")).map(p=>p.name)).toEqual(["护盾术"]);
});
it("斧骑士从(8,14)至(11,11)，墙后银叶不借机",()=>{
  const rider=unit("斧骑士","monster",7,13),silver=unit("银叶","pc",10,14);
  silver.attacks=[{...attack,range:"近战1"},{...attack,range:"近战5"}];
  const obstacles=new Set(["H8,14","H9,14","V10,14","V10,15"]);
  const {path}=buildPath(rider.pos!,{x:10,y:10},6,26,17,new Set(["10,14"]),obstacles);
  expect(path.at(-1)).toEqual({x:10,y:10});
  expect(detectMoveOA(rider,path,{combatants:[rider,silver],obstacles,cols:26,rows:17})).toHaveLength(0);
});

import {undoKey} from "./undoKey";
it("只响应单次撤回，不拦截重做、长按和输入法",()=>{
  const key=(options:Partial<KeyboardEvent>)=>undoKey({key:"z",ctrlKey:true,...options} as KeyboardEvent);
  expect(key({})).toBe(true);
  for(const opts of [{shiftKey:true},{repeat:true},{isComposing:true},{ctrlKey:false},{defaultPrevented:true}])
    expect(key(opts)).toBe(false);
});
