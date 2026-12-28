import {expect,it} from "vitest";
import {parseCreature} from "./monsterParse";
import {defaultAuto} from "./uiPrefs";
import {planBoundary,applyBoundary} from "./app/turnBoundary";
import {grantedOptions,grantedSlide,recipients} from "./battle/grantedAction";
import {applySegmentEffects} from "./battle/segmentEffects";
import {powerAction,powerEntry} from "./battle/powerEntry";
import {planSegment} from "./battle/selfMove";
import {stopMatch} from "./battle/movingAttack";
import {answerExtra,extraPrompt,startExtra} from "./battle/extraAttack";
import {settleTask,tasks} from "./battle/ManualTurn";
import type {AttackOption,Combatant,TargetResolution} from "./types";
import type {PowerRecord} from "./battle/declaration";

const rows=[
  ["MM1","深渊蜥怪","深渊恐怖凝视（魅惑，心灵）","攻击：区域 10 爆发 1（范围内所有生物）+18 vs. 意志 命中：2d8 + 2心灵伤害，以及 10 点持续心灵伤害（豁免终止）。 首次豁免失败时：目标以自由动作对其最近的一个盟友进行一次近战基本攻击或远程基本攻击。 第二次豁免失败时：目标受到 10 点持续心灵伤害且被支配（豁免终止两者）。"],
  ["MM3","阿尔班之眷族","冲突之触（魅惑）","攻击：近战 1（一个生物）+29 vs. 意志 命中：2d10 + 5心灵伤害，且目标以一个自由动作对一个由该阿尔班之眷族选择的生物进行一次近战或远程基本攻击。"],
  ["MM3","稻草人附身者","附体共鸣（魅惑，恐惧，心灵）","攻击：区域 10 爆发 2（爆发内所有敌人）+18 vs. 意志 命中：该稻草人附身者滑移目标 2格。然后目标对一个由该稻草人附身者选择的生物进行一次近战或远程基本攻击。"],
  ["MM3","魔晶人支配者","压制精神（魅惑）","效果：该魔晶人支配者 5 格内的一个生物以一个自由动作对一个由该魔晶人支配者选择的目标进行一次近战或远程基本攻击。如果该攻击命中，则该魔晶人支配者滑移这个发动攻击的生物 3格。"],
  ["MM3","蛇人毒咒祝福者","泽希尔的命令","效果：该蛇人毒咒祝福者 5 格内的一个或两个盟友以一个自由动作进行一次近战基本攻击或是以一个自由动作快步其速度的格数。"],
  ["MM3","恐怖掠夺者","近战/远程：游击","效果：该恐怖掠夺者快步 3 格并进行一次短剑攻击或长弓攻击。"],
];
const block=(title:string,raw:string)=>'<div class="bold bg-power">'+title+' ✦ 随意</div><div class="description">'+raw+'</div>';
function parse(i:number,refs=""){
  const [source,name,title,raw]=rows[i-1];
  return parseCreature({source,name,id:name,category:"",tags:[],
    sourceText:'<div>生命值 100</div><div class="bg-category">标准动作</div>'+refs+block(title,raw)})!.attacks;
}
// 执行层桩，只给受令者提供两个明确的基本攻击和一个非基本攻击。
const basic=(range:string,key:string):AttackOption=>({name:key,key,kind:"standard",attack:5,defense:"ac",
  damageExpr:"1d6",range,target:"一个生物",effectText:""});
function unit(cid:string,x:number,team="blue"):Combatant {
  return {cid,name:cid,pos:{x,y:1},size:1,kind:"monster",team,hp:100,maxHp:100,speed:6,bloodied:50,tempHp:0,
    conditions:[],attacks:[basic("近战1","basic-melee"),basic("远程10","basic-ranged"),basic("近战2","other")]} as unknown as Combatant;
}
const source=unit("s",0,"red"),actor=unit("a",2),near=unit("n",3),far=unit("f",8);
const units=[source,actor,near,far],walls=new Set<string>();
it.each([1,2,3,4,5])("样本 %i 原文解析，不提前应用受令者的动作或豁免后果",i=>{
  const [p]=parse(i);
  expect(p.coverage,JSON.stringify(p.unparsed)).toBe("fully");
  expect(p.effectSpecs?.some(s=>s.kind==="condition" || s.kind==="move")).not.toBe(true);
  if(i!==1)expect(p.grant).toBeDefined();
});
it("受令者自选基本攻击，非本回合只扣自由攻击，已用不能再选",()=>{
  const [p]=parse(2);
  const order={source:"s",actor:"a",rule:p.grant!};
  const opts=grantedOptions(order,units,walls,true)!;
  expect(opts.attacks.filter(a=>a.target.cid==="n").map(a=>a.attack.key)).toEqual(["basic-melee","basic-ranged"]);
  const budget=powerAction(actor,opts.attacks[0].attack,false)?.budget;
  expect(budget).toMatchObject({freeAttack:false,standard:true});
  expect(grantedOptions(order,[{...actor,actionBudget:budget!},near],walls,true)?.attacks).toEqual([]);
  expect(grantedOptions(order,[{...actor,pos:{x:1,y:1}},near],walls,true)?.attacks.map(a=>a.attack.key)).toEqual(["basic-ranged"]);
  expect(parse(3)[0]).toMatchObject({effectSpecs:[{kind:"slide",value:2}],grant:{cost:"none"}});
});
it("施令范围、受令者命中后滑移及盟友快步选项",()=>{
  const [p]=parse(4);
  expect(recipients(source,p.recipients!,units,walls)).toEqual([actor,near]);
  const attack=grantedOptions({actor:"a",source:"s",rule:p.grant!},units,walls,true)!.attacks[0].attack;
  expect(grantedSlide(attack,false)).toBeUndefined();
  expect(grantedSlide(attack,true)).toMatchObject({attackerId:"s",attack:{effectSpecs:[{kind:"slide",value:3}]}});
  const [q]=parse(5);
  expect(recipients(actor,q.recipients!,units,walls)).toEqual([near]);
  expect(q.recipients?.max).toBe(2);
  const opts=grantedOptions({actor:"n",source:"a",rule:q.grant!},units,walls,true)!;
  expect(opts.attacks.map(a=>a.attack.key)).toEqual(["basic-melee"]);
  expect(opts.shift).toBe(6);
  expect(planSegment(near,"shift",opts.shift,{x:5,y:1},{cols:10,rows:5,combatants:units,obstacles:walls,
    chasm:walls,traps:walls,difficult:walls,water:walls,fog:{}})).toMatchObject({dist:2});
});
it("首次失败只攻击最近盟友，第二次附加支配，后续一次成功共同解除",()=>{
  const [p]=parse(1);
  const changes=new Map<string,Combatant>();
  applySegmentEffects([{cid:"a",hit:true,crit:false} as TargetResolution],changes,units,source,"s",p);
  const hit=changes.get("a")!;
  expect(hit.ongoingDamage).toHaveLength(1);
  function save(c:Combatant,value:number){
    const plan=planBoundary({turnOrder:["a"],turnIndex:0,round:1,combatants:[c],mapCols:10,mapRows:5,
      obstacles:walls,zones:[],settings:{auto:defaultAuto(),manualMode:false}},"end");
    if(plan?.kind!=="ready")throw Error("豁免未进入正式结算");
    let count=0;
    const result=applyBoundary(plan,1,()=>{
      count++;
      return {expr:"1d20",value,manual:false,modifier:0,total:value} as ReturnType<typeof import("./battle/saveRoll").saveRoll>;
    });
    expect(count).toBe(1);
    return {next:result.combatants[0],orders:result.events.flatMap(e=>e.kind==="grant"?[e.order]:[])};
  }
  const first=save(hit,2);
  expect(first.next.conditions).not.toContain("dominated");
  expect(first.orders).toHaveLength(1);
  expect(grantedOptions(first.orders[0],units,walls,true)?.attacks.map(a=>a.target.cid)).toEqual(["n","n"]);
  const second=save(first.next,3);
  expect(second.orders).toEqual([]);
  expect(second.next.conditions).toContain("dominated");
  expect(second.next.ongoingDamage).toHaveLength(1);
  const end=save(second.next,15);
  expect(end.next.ongoingDamage).toEqual([]);
  expect(end.next.conditions).not.toContain("dominated");
  const manual=settleTask(second.next,3,tasks(second.next,3).find(t=>t.kind==="save")!,"成功");
  expect(manual.conditions).not.toContain("dominated");
  expect(manual.ongoingDamage).toEqual([]);
  expect(hit.ongoingDamage?.[0].failed).toBeUndefined();
  expect(save(first.next,11).next.ongoingDamage).toEqual([]);
});
it("快步后只执行选中的引用，缺招不补造攻击",()=>{
  expect(parse(6)[0].coverage).toBe("partial");
  // MM3 恐怖掠夺者，同卡原文包含「基本远程」标题与双档射程。
  const sword=block("短剑（武器）","攻击：近战 1（一个生物）+10 vs. AC 命中：2d6 + 6伤害。");
  const bow=block("基本远程：长弓（武器）","攻击：射程 20/40（一个生物）+10 vs. AC 命中：1d10 + 4伤害。");
  expect(parse(6,sword)[1].movingAttack).toBeUndefined();
  expect(parse(6,sword+bow+bow)[3].movingAttack).toBeUndefined();
  const powers=parse(6,sword+bow);
  const p=powers[2];
  expect(p.coverage).toBe("fully");
  expect(powerEntry(p,powers)).toMatchObject({kind:"movingAttack",move:{timing:"after",distance:3,mode:"shift"}});
  const mover={...actor,attacks:powers};
  const scene={units:[mover,...[1,20,21,40,41].map(d=>({...unit("e"+d,2+d,"red"),ac:19}))],
    walls,cols:50,rows:6,enforce:true,noMod:false,manual:false,inputDice:true};
  const record:PowerRecord={id:"move",actor:"a",key:p.key,targets:[],charges:[],outcome:"declared",
    moment:{encounter:"enc",branch:"main",phase:"action",round:1,active:"a",version:1}};
  for(const [i,ref] of powers.slice(0,2).entries()){
    const stop={start:{x:1,y:1},key:ref.key,path:[actor.pos!],zones:[],auras:[],journey:{limit:3,spent:1,attacked:false,attempts:[]}};
    const match=stopMatch(record,mover,stop);
    expect(match.attack.key).toBe(ref.key);
    expect(ref).toMatchObject({attack:10,defense:"ac",damageExpr:i?"1d10+4":"2d6+6"});
    const {action}=startExtra({record,stop,events:[]},scene);
    expect(extraPrompt(action)?.targets.map(t=>t.id)).toEqual(i?["e1","e20","e21","e40"]:["e1"]);
    const batch=answerExtra(action,scene,{target:i?"e20":"e1",input:{d20:10,damage:i?8:12}});
    expect(batch.receipts).toHaveLength(1);
    expect(batch.receipts[0].operation.rule.id).toBe(ref.key);
    expect(batch.changes.find(c=>c.team==="red")?.hp).toBe(i?92:88);
    if (i) expect(answerExtra(action,scene,{target:"e21",input:{d20:10,damage:8}}).receipts).toEqual([]);
    expect(scene.units.every(c=>c.hp===100)).toBe(true);
  }
});
