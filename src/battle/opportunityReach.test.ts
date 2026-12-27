import {readFileSync} from "node:fs";
import {expect,it} from "vitest";
import {parseCreature,type Entry} from "../monsterParse";
import type {Combatant,UndoUnit} from "../types";
import {threatReachOf} from "../engine";
import {applyOaDamage,detectMoveOA,detectPowerOA,settleOABatch} from "./triggers";
import {freshActionBudget,spendAction} from "./resolve";
import {restoreCombatants,snapshotBefore} from "./combatantUndo";

const entries:Entry[]=JSON.parse(readFileSync("public/data/creature.json","utf8"))
  .filter((c:Entry)=>c.source==="MM" || c.source==="MM2" || c.source==="MM3");
function original(source:string,name:string) {
  const matches=entries.filter(c=>c.source===source && c.name===name);
  expect(matches).toHaveLength(1);
  return matches[0];
}
const text="该大地精可以对其武器触及范围（两格）内的敌人进行借机攻击。";
function setup(body=text,range=2) {
  const entry=original("MM","大地精枪矛兵");
  expect(entry.sourceText).toContain(text);
  const sourceText=entry.sourceText.replace(text,body).replace("近战 2","近战 "+range);
  const card=parseCreature({...entry,sourceText})!;
  const guard:Combatant={...card,cid:"guard",initResult:10,pos:{x:1,y:1},conditions:[],actionBudget:freshActionBudget()};
  const target:Combatant={...guard,kind:"pc",name:"木靶",cid:"target",attacks:[],hp:100,maxHp:100,ac:16,pos:{x:3,y:1}};
  const ctx={combatants:[guard,target],cols:10,rows:10,obstacles:new Set<string>()};
  const power={...guard.attacks.find(a=>a.attack!=null)!,range:"远程 10"};
  return {guard,target,ctx,power,trait:guard.attacks.find(a=>a.name==="威胁触及")!};
}

it.each([
  ["MM","骨爪",3],["MM","火蜥蜴贵族",2],["MM","战争巨魔",2],["MM2","卡祖尔",2],
] as const)("%s %s 原卡的范围前置句只授予本卡 %i 格借机", (book,name,n)=>{
  const card=parseCreature(original(book,name))!;
  const trait=card.attacks.find(a=>a.name==="威胁触及")!;
  expect(trait.effectText).toContain("效果："+name+"可以在");
  expect(trait.effectText).toContain("借机攻击对抗");
  expect(trait).toMatchObject({opportunityReach:n,coverage:"fully",target:"自身"});
  expect(threatReachOf(card)).toBe(n);
});

it.each([
  ["MM","地怒战荆棘","土怒战荆棘可以"],["MM2","远古银龙","爪击或翅膀"],
  ["MM2","霸天使","触及内"],["MM3","远古地震龙","用爪击攻击"],
])("%s %s 原卡的主语、格数或武器限制不能忽略",(book,name,clue)=>{
  const card=parseCreature(original(book,name))!;
  const trait=card.attacks.find(a=>a.name==="威胁触及")!;
  expect(trait.effectText).toContain(clue);
  expect(trait.coverage).toBe("manual");
  expect(trait.opportunityReach).toBeUndefined();
  expect(threatReachOf(card)).toBe(1);
});

it("非邻接离格和施放远程都按特性范围，不能借用更长威能，仍受攻击距离与墙限制",()=>{
  const {guard,target,ctx,power,trait}=setup(text,4);
  expect(trait).toMatchObject({opportunityReach:2,coverage:"fully",target:"自身"});
  expect(threatReachOf(guard)).toBe(2);
  expect(detectMoveOA(target,[{x:3,y:2}],ctx)).toHaveLength(1);
  expect(detectPowerOA(target,power,ctx)).toHaveLength(1);
  expect(detectPowerOA(target,{...power,range:"近战1"},ctx)).toHaveLength(0);
  target.pos={x:4,y:1};
  expect(detectPowerOA(target,power,ctx)).toHaveLength(0);
  expect(detectMoveOA(target,[{x:5,y:1}],ctx)).toHaveLength(0);
  target.pos={x:3,y:1};
  for (let y=0;y<10;y++) ctx.obstacles.add("V2,"+y);
  expect(detectPowerOA(target,power,ctx)).toHaveLength(0);
  const short=setup(text,1);
  expect(detectPowerOA(short.target,short.power,short.ctx)).toHaveLength(0);
});

it.each([
  text+"并使目标迟缓。","仅重伤时"+text,text.replace("两格","爪击两格，啮咬三格"),
  text.replace("两格","0格"),text.replace("两格","两三格"),text.replace("该大地精","该大地精的盟友"),
  text.replace("可以","不可以"),text.replace("可以","每轮可以"),"",
  "效果：大地精枪矛兵可以在其触及（2格）内对全部敌人进行借机攻击对抗，并使目标迟缓。",
  "效果：大地精枪矛兵可以在其触及内对全部敌人进行借机攻击对抗。",
  "效果：大地精枪矛兵可以在其触及（2格）内对全部重伤敌人进行借机攻击对抗。",
  "效果：大地精可以在其触及（2格）内对全部敌人进行借机攻击对抗。"
])("整条拒绝，不能由标题、体型或近战距离恢复权限 %s",body=>{
  const {guard,target,trait,ctx,power}=setup(body);
  expect(trait).toMatchObject({coverage:"manual"});
  expect(trait.effectSpecs?.some(e=>e.kind!=="manual")).toBeFalsy();
  expect(trait.opportunityReach).toBeUndefined();
  expect(threatReachOf(guard)).toBe(1);
  expect(detectPowerOA(target,power,ctx)).toHaveLength(0);
  expect(detectMoveOA(target,[{x:4,y:1}],ctx)).toHaveLength(0);
});

it("借机命中后撤回恢复 HP、可用额度，固定骰值重放日志一致",()=>{
  const {ctx,power}=setup();
  const before=structuredClone(ctx.combatants);
  function apply(){
    const [guard,target]=ctx.combatants;
    const plan=detectPowerOA(target,power,ctx);
    const {results}=settleOABatch(plan,target,ctx,{d20:()=>19,damage:()=>12});
    const undo:UndoUnit={id:1,round:1,label:"借机",before:{}};
    for (const c of ctx.combatants) snapshotBefore(undo,ctx.combatants,c.cid);
    const {next,hits}=applyOaDamage(target,results,"oa");
    const actionBudget=spendAction(guard.actionBudget!,"opportunity")!;
    ctx.combatants=[{...guard,actionBudget},next];
    return {undo,hp:next.hp,oa:actionBudget.opportunity,log:hits[0].rollText};
  }
  const after=apply();
  expect(after).toMatchObject({hp:88,oa:false,log:expect.stringContaining("威胁触及 2 格")});
  ctx.combatants=restoreCombatants(ctx.combatants,new Map(Object.entries(after.undo.before)),new Map());
  expect(ctx.combatants).toEqual(before);
  expect(apply()).toEqual(after);
});
