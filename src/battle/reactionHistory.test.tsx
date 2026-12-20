import {expect,it,vi} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {RollDetails} from "./BranchHistory";
import {applyOaDamage} from "./triggers";
import {BattleBus} from "./events";
import {planReactions,priorReactions,settleReactions} from "./reactionOrder";
import {readBranches} from "../rollBranches";
import type {AttackOption,Combatant} from "../types";

const actor={cid:"a",kind:"monster",conditions:[],ac:12,hp:30,tempHp:0} as unknown as Combatant;
const power={key:"p",name:"反击",attack:0,defense:"ac",damageExpr:"1d6"} as AttackOption;
const p={enemyCid:"b",power,atIndex:0,fromCell:{x:1,y:1}};
const ctx={combatants:[actor,{...actor,cid:"b"}],cols:8,rows:8,obstacles:new Set<string>()};
const plan=planReactions([p],[0],[])!;
function record(face:number){
  const [row]=settleReactions(plan,actor,ctx,{manualD20:{0:String(face)},manualDmg:{0:"4"}},"reaction");
  return row.rolls!;
}
function lookup(dice:ReturnType<typeof record>){
  const branches=readBranches(JSON.parse(JSON.stringify([{id:"old",nodes:[
    {round:1,label:"反应",steps:[{label:"反击",dice}]}
  ]}])));
  return priorReactions(branches,1,new Set(),p,"a","reaction")[0];
}

it("反应从未命中更正为命中，存档后再次纠正沿用最终点数",()=>{
  const first=lookup(record(3));
  const [next]=settleReactions(plan,actor,ctx,{manualD20:{0:"17"},manualDmg:{0:"4"}},"reaction",
    {0:{mode:"correct",origin:first}});
  const origin=lookup(next.rolls!);
  expect(origin.face).toBe(17);
  expect(origin.damageExpr).toBe("4");
  const [again]=settleReactions(plan,actor,ctx,undefined,"reaction",{0:{mode:"correct",origin}});
  expect(again.d20).toBe(17);
  const html=renderToStaticMarkup(<RollDetails dice={origin.dice}/>);
  expect(html).toContain("更正");
  expect(html).toContain("old/0/0");
  expect(html).toContain("17");
});

it("后项损坏或来源重复时，整批不掷骰，历史仍能查看异常提示",()=>{
  const origin=lookup(record(3));
  const both=planReactions([p,p],[0,1],[])!;
  const choice={origin,mode:"correct" as const};
  const rng=vi.spyOn(Math,"random");
  try{
    expect(()=>settleReactions(both,actor,ctx,undefined,"reaction",{0:choice,1:choice})).toThrow();
    origin.dice[0].total=99;
    expect(()=>settleReactions(both,actor,ctx,undefined,"reaction",{1:choice})).toThrow();
    expect(rng).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(<RollDetails dice={origin.dice}/>)).toContain("校验失败");
  }finally{rng.mockRestore()}
});

it("三层反伤逐层返回，内层异常退出后不污染下一次事件",()=>{
  const bus=new BattleBus(),trace:string[]=[];
  const off=bus.on(e=>{
    if(e.type!=="takeDamage")return;
    trace.push("入"+e.cid);
    if(e.amount>1)bus.emit({...e,cid:e.source!,source:e.cid,amount:e.amount-1});
    trace.push("出"+e.cid);
  });
  const fire=()=>bus.emit({type:"takeDamage",cid:"a",source:"b",amount:3});
  fire();
  expect(trace).toEqual(["入a","入b","入a","出a","出b","出a"]);
  const stop=bus.on(e=>{if(e.type==="takeDamage" && e.amount===1)throw Error("中止")});
  expect(fire).toThrow("中止");
  stop();
  trace.length=0;
  fire();
  expect(trace).toHaveLength(6);
  off();
});

it("借机后双方连续反击，按最新生命值扣血且临时生命只吸收一次",()=>{
  const bus=new BattleBus();
  const combatants=[{...actor,maxHp:30,bloodied:15,tempHp:2},{...actor,cid:"b",maxHp:30,bloodied:15,tempHp:0}];
  const sequence:string[]=[];
  bus.on(event=>{
    if(event.type!=="takeDamage" || !event.source)return;
    const i=combatants.findIndex(c=>c.cid===event.cid);
    const kind=sequence.length?"reaction":"power";
    const rows=planReactions([{...p,enemyCid:event.source}],[0],[])!;
    const rolls=settleReactions(rows,combatants[i],{...ctx,combatants},
      {manualD20:{0:"15"},manualDmg:{0:"5"}},kind);
    const result=applyOaDamage(combatants[i],rolls,kind==="power"?"oa":"reaction");
    Object.assign(combatants[i],result.next);
    sequence.push(event.cid+"="+result.next.hp);
    if(result.hits.length && sequence.length<3)
      bus.emit({...event,cid:event.source,source:event.cid});
  });
  bus.emit({type:"takeDamage",cid:"a",source:"b",amount:5});
  expect(sequence).toEqual(["a=27","b=25","a=22"]);
  expect(combatants[0].tempHp).toBe(0);
});
