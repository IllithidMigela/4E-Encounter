import {it,expect} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {chargeAttackOf,planCharge,rushShift,tokenDistance} from "../engine";
import {freshActionBudget,toggleActionSlot,canSpendAction} from "./resolve";
import {responseOptions,responseUnavailable} from "./manualResponses";
import {ResponseList} from "./ManualAttack";
import type {Combatant,AttackOption} from "../types";

const sword={key:"basic-melee",name:"基本近战攻击",range:"近战1",attack:9,damageExpr:"1d8+5",
  kind:"standard",target:"一个生物",defense:"ac",effectText:""} as AttackOption;
function unit(cid:string,x:number,kind:"pc"|"monster"="pc"):Combatant{
  return {cid,name:cid,kind,size:1,pos:{x,y:0},hp:30,maxHp:30,speed:5,conditions:[],attacks:[sword],
    initResult:0,bloodied:15,tempHp:0,surgeValue:7,ac:15,fort:14,ref:14,will:14,init:0};
}
const actor=unit("甲",0),target=unit("乙",4,"monster");
const empty=new Set<string>();
function route(to=target,others:Combatant[]=[],walls=empty,terrain=empty,speed=5){
  return planCharge({...actor,speed},to,[actor,to,...others],10,1,walls,empty,terrain,empty);
}
it("直线冲锋移动三格，攻击加一，保留原武器伤害",()=>{
  expect(route()).toEqual({path:[1,2,3].map(x=>({x,y:0})),cost:3});
  expect(chargeAttackOf(actor)).toMatchObject({attack:10,damageExpr:"1d8+5",defense:"ac"});
  expect(sword.attack).toBe(9);
});
it("最少移动两格，不能穿墙、穿敌或在盟友处停下",()=>{
  expect(route(unit("近",2,"monster"))).toBeNull();
  expect(route(unit("远",3,"monster"))?.cost).toBe(2);
  expect(route(target,[],new Set(["2,0"]))).toBeNull();
  expect(route(target,[unit("敌",1,"monster")])).toBeNull();
  expect(route(target,[unit("友",1)])?.cost).toBe(3);
  expect(route(target,[unit("友",3)])).toBeNull();
});
it("困难地形按实际消耗检验速度，触及武器可提前攻击",()=>{
  const terrain=new Set(["1,0"]);
  expect(route(target,[],empty,terrain,3)).toBeNull();
  expect(route(target,[],empty,terrain,4)?.cost).toBe(4);
  expect(planCharge(actor,target,[actor,target],10,1,empty,empty,empty,empty,{...sword,range:"近战2"})?.cost).toBe(2);
});
it("绕开高耗地形仍须每步靠近",()=>{
  const path=planCharge({...actor,speed:3},target,[actor,target],10,4,empty,empty,new Set(["1,0"]),empty)!.path;
  expect(path.map(p=>tokenDistance(p,1,target.pos!,1))).toEqual([3,2,1]);
  expect(path[0].y).toBe(1);
});
it("冲撞用力量与半级加冲锋修正，推离后快步进入原格",()=>{
  const attacker={...actor,level:6,char:{abilities:{"力量":18},trainedSkills:[],powerNames:[],featNames:[],equipmentNames:[]},pos:{x:3,y:0}};
  expect(chargeAttackOf(attacker,true)).toMatchObject({attack:8,defense:"fort",chargeRush:true});
  expect(rushShift(attacker,target,{x:5,y:0},[attacker,target],10,1,empty,empty)).toEqual(target.pos);
});
it("逐个切换六个动作槽，移动和次要不消耗替代槽，兼容旧存档",()=>{
  const full=freshActionBudget();
  for(const slot of ["standard","move","minor","free","immediate","opportunity"] as const){
    const next=toggleActionSlot(full,slot);
    expect(next).toEqual({...full,[slot==="free"?"freeAttack":slot]:false});
    expect(toggleActionSlot(next,slot)).toEqual(full);
  }
  expect(canSpendAction(toggleActionSlot({standard:true,minor:true,move:true},"free"),"free")).toBe(false);
});
it("盟友命中响应只在命中时出现，自动面板可禁用已使用的威能",()=>{
  const guard=unit("保护者",5,"monster");
  guard.attacks=[{...sword,key:"guard",name:"痛苦共情",kind:"immediate",trigger:"一个离你5格内的盟友被攻击命中",target:"触发的盟友"}];
  const all=[actor,target,guard];
  const list=(result:string)=>responseOptions(actor,sword,[{cid:target.cid,result}],all,actor.cid,undefined,
    {combatants:all,cols:10,rows:5,obstacles:empty});
  expect(list("未命中")).toEqual([]);
  const possible=list("命中");
  expect(possible[0]).toMatchObject({targetId:target.cid,cid:guard.cid,slot:"immediate"});
  const html=renderToStaticMarkup(<ResponseList all={all} possible={possible} setReply={()=>{}} disabled={(p,c)=>responseUnavailable(p,c,false,possible)}/>);
  expect(html).toContain("痛苦共情");
  expect(html).toContain("disabled");
  expect(responseUnavailable(possible[0],guard,true)).toBeUndefined();
  expect(responseUnavailable(possible[0],{...guard,actionBudget:{...freshActionBudget(),immediate:false}},true)).toBe("已用");
});
