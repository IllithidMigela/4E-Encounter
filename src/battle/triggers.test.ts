import {invalidTarget} from "./recheckAttack";
import {planProtection,retainedOpportunities} from "./protection";
import {teamOf} from "../engine";
// 逐格移动的借机检测（D-053/D-054）：同一步离开多个敌人的威胁必须一次全部检出，
// 供 App 在同一个弹窗里排序结算；同一步只离开部分敌人时不能多报。
import { describe, it, expect } from "vitest";
import type { AttackOption, Combatant } from "../types";
import { detectMoveOA, detectPowerOA, settleOABatch } from "./triggers";
import { freshActionBudget, refreshOpportunity, spendAction } from "./resolve";
import { planReactions, settleReactions } from "./reactionOrder";
import { readFileSync } from "node:fs";
import { parseCreature, type Entry } from "../monsterParse";
import { immediateTriggerPhase, oaPowerOf } from "./triggers";
import { basicAttackOf } from "../engine";

it("整卡括号动作保留时点、频率与命中附效，不能自动用作被命中响应或基本攻击",()=>{
  const entries:Entry[]=JSON.parse(readFileSync("public/data/creature.json","utf8"));
  function power(id:string,name:string){
    const card=entries.find(x=>x.source==="MM2" && x.id===id)!;
    return parseCreature(card)!.attacks.find(a=>a.name===name)!;
  }
  const interrupt=power("成年铁龙 Adult Iron Dragon","翼阻");
  expect(interrupt).toMatchObject({kind:"immediate",triggerAction:"直觉打断",attack:16,
    defense:"ac",target:"一个生物",range:"近战 1",damageExpr:"1d10+3",freq:"随意"});
  expect(interrupt.trigger).toBe("当该成年铁龙被攻击命中时。");
  expect(interrupt.effect).toContain("对触发攻击的 5 点全伤害抗性");
  expect(interrupt.effectText).toContain("攻击（直觉打断）：");
  expect(immediateTriggerPhase(interrupt)).toBeNull();
  const attacks=[{...interrupt,range:"近战1"}];
  expect(oaPowerOf({attacks})).toBeNull();
  expect(basicAttackOf({attacks}).attack).not.toBe(16);
  const free=power("电潮螺纹魔 Arctide Runespiral Demon","重伤放电（闪电）");
  expect(free).toMatchObject({kind:"free",triggerAction:"自由动作",freq:"遭遇",damageExpr:"1d8+5"});
  expect(free.effectSpecs).toContainEqual(expect.objectContaining({condition:"dazed",when:"hit",saveOn:"end"}));
  expect(refreshOpportunity({...freshActionBudget(),freeAttack:false,immediate:false})).toMatchObject({freeAttack:true,immediate:false});
  expect(power("纽吉怪大长老 Neogi Great Old Master","幼体爆发（结界）")).toMatchObject({
    kind:"none",triggerAction:"无动作",freq:"遭遇",damageExpr:"2d10+5",defense:"ref",target:"范围内所有敌人"});
});

it("未命中也消耗借机，下一个人的回合只刷新借机", () => {
  const b = { ...freshActionBudget(), immediate: false, move: false };
  const spent = spendAction(b, "opportunity")!;
  expect(spendAction(spent, "opportunity")).toBeNull();
  expect(refreshOpportunity(spent)).toEqual(b);
});

function mk(cid: string, over: Partial<Combatant> = {}): Combatant {
  return {
    kind: "monster",
    name: cid,
    cid,
    size: 1,
    maxHp: 50,
    bloodied: 25,
    hp: 50,
    tempHp: 0,
    surgeValue: 10,
    ac: 12,
    fort: 12,
    ref: 12,
    will: 12,
    init: 5,
    speed: 6,
    attacks: [],
    pos: { x: 0, y: 0 },
    conditions: [],
    initResult: 5,
    ...over,
  };
}

function mkPower(name: string): AttackOption {
  return { key: name, name, kind: "standard", range: "近战1", target: "一个生物", attack: 0, defense: "ac", damageExpr: "1d10", effectText: "" };
}

const ctxOf = (combatants: Combatant[]) => ({ combatants, cols: 10, rows: 10, obstacles: new Set<string>() });

describe("detectMoveOA：逐格检测的批量与去重", () => {
  it("换序后失手和重击不串骰，放弃者不进入扣费列表", () => {
    const m = mk("pc",{kind:"pc"});
    const list = ["a","b","c","d"].map(enemyCid=>({enemyCid,power:mkPower("斩击"),atIndex:0,fromCell:{x:0,y:0}}));
    const ctx = ctxOf([m,...list.map(x=>mk(x.enemyCid))]);
    const rows = planReactions(list,[2,3,0,1],[3])!;
    const results = settleReactions(rows,m,ctx,{manualD20:{0:"20",1:"16",2:"1"},manualDmg:{1:"7"}});
    expect(results.map(r=>[r.provoker.enemyCid,r.d20,r.damage])).toEqual([["c",1,0],["a",20,10],["b",16,7]]);
    expect(results.map(r=>r.rolls?.map(e=>e.total))).toEqual([[1],[20],[16,7]]);
    expect(new Set(results.map(r=>r.rolls![0].id)).size).toBe(3);
    expect(results[2].manualDamage).toBe("7");
    expect(results[0].provoker).toBe(list[2]);
    expect(planReactions(list,[0,0,1,2],[])).toBeNull();
  });
  const mover = () => mk("pc", { kind: "pc", pos: { x: 1, y: 1 } });
  const enemyAt = (cid: string, x: number, y: number) => mk(cid, { pos: { x, y }, attacks: [mkPower("斩击")] });

  it("银叶的长距离威能不扩大普通借机范围，实体墙阻断借机",()=>{
    const m=mover(), e=enemyAt("银叶",3,3);
    e.attacks.push({...mkPower("远击"),range:"近战5"});
    const ctx=ctxOf([m,e]);
    expect(detectMoveOA(m,[{x:2,y:1},{x:3,y:1}],ctx)).toHaveLength(0);
    e.pos={x:1,y:2};
    expect(detectMoveOA(m,[{x:2,y:1}],ctx)).toHaveLength(1);
    ctx.obstacles.add("H1,2");
    expect(detectMoveOA(m,[{x:2,y:1}],ctx)).toHaveLength(0);
  });
  it("晕眩与被突袭者都不能借机", () => {
    for (const condition of ["dazed","surprised"] as const) {
      const m = mover(), e = enemyAt("e", 0, 0);
      e.conditions = [condition];
      expect(detectMoveOA(m, [{x:1,y:2}], ctxOf([m,e]))).toHaveLength(0);
    }
  });

  it("同一步离开两个敌人的威胁 → 一次返回 2 条（同一弹窗排序的前提）", () => {
    const m = mover();
    const all = [m, enemyAt("a", 0, 0), enemyAt("b", 2, 0)];
    const plan = detectMoveOA(m, [{ x: 1, y: 2 }], ctxOf(all));
    expect(plan.map((p) => p.enemyCid)).toEqual(["a", "b"]);
    expect(plan.every((p) => p.atIndex === 0)).toBe(true);
    expect(plan.every((p) => p.fromCell.x === 1 && p.fromCell.y === 1)).toBe(true);
  });

  it("移动后仍与 b 相邻也触发", () => {
    const m = mover();
    // b 在 (2,2)：起点 (1,1) 被威胁，但终点 (1,2) 仍与 b 相邻 → 触发 b
    const all = [m, enemyAt("a", 0, 0), enemyAt("b", 2, 2)];
    const plan = detectMoveOA(m, [{ x: 1, y: 2 }], ctxOf(all));
    expect(plan.map((p) => p.enemyCid)).toEqual(["a", "b"]);
  });

  it("相邻格绕行也触发", () => {
    const m = mover();
    const all = [m, enemyAt("a", 0, 0)];
    const plan = detectMoveOA(m, [{ x: 0, y: 1 }], ctxOf(all));
    expect(plan).toHaveLength(1);
  });
  it("近程不引发，远程引发，普通命中不截断路径", () => {
    const m = mover(), ctx = ctxOf([m, enemyAt("a", 0, 0)]);
    const plan = (range: string) => detectPowerOA(m, { ...mkPower("测试"), range }, ctx);
    expect(plan("近程爆发1")).toHaveLength(0);
    expect(plan("远程10")).toHaveLength(1);
    const move = detectMoveOA(m, [{x:1,y:2}], ctx);
    const hit = settleOABatch(move, m, ctx, { d20: () => 15, damage: () => 3 });
    expect(hit.results[0].damage).toBe(3);
    expect(hit.stopIndex).toBeNull();
  });


  it("逐格推进时同一敌人只在最早离开的那一步触发一次（不会每步重复）", () => {
    const m = mover();
    const a = enemyAt("a", 0, 0);
    const all = [m, a];
    // 完整路径：第一步离开即触发，atIndex=0
    const whole = detectMoveOA(m, [{ x: 1, y: 2 }, { x: 1, y: 3 }], ctxOf(all));
    expect(whole).toHaveLength(1);
    expect(whole[0].atIndex).toBe(0);
    // 逐格：第二步移动者已不在 a 的威胁内 → 不再触发
    const stepped = { ...m, pos: { x: 1, y: 2 } };
    expect(detectMoveOA(stepped, [{ x: 1, y: 3 }], ctxOf([stepped, a]))).toHaveLength(0);
  });
});

import {priorReactions} from "./reactionOrder";
import {readBranches} from "../rollBranches";
it("借机纠正复用原攻击和伤害，反应与其他目标不能继承",()=>{
  const mover=mk("pc",{kind:"pc"});
  const p={enemyCid:"b",power:mkPower("斩击"),fromCell:{x:1,y:1},atIndex:0};
  const plan=planReactions([p],[0],[])!;
  const ctx=ctxOf([mover,mk("b")]);
  const [old]=settleReactions(plan,mover,ctx,{manualD20:{0:"17"},manualDmg:{0:p.power.damageExpr}});
  const branches=readBranches(JSON.parse(JSON.stringify([{id:"b1",nodes:[{round:1,label:"借机",steps:[{label:"掷骰",dice:old.rolls}]}]}])));
  const [origin]=priorReactions(branches,1,new Set(),p,"pc","power");
  expect(origin.valid).toBe(true);
  expect(priorReactions(branches,1,new Set(),p,"pc","reaction")).toEqual([]);
  expect(priorReactions(branches,1,new Set(),p,"other","power")).toEqual([]);
  const [correct]=settleReactions(plan,mover,ctx,undefined,"power",{0:{origin,mode:"correct"}});
  expect(correct.d20).toBe(17);
  expect(correct.damage).toBe(old.damage);
  expect(correct.rolls?.[0]).toMatchObject({id:old.rolls![0].id,choice:"correct",branch:"b1/0/0"});
  const [retry]=settleReactions(plan,mover,ctx,undefined,"power",{0:{origin,mode:"new"}});
  expect(retry.rolls?.[0].id).not.toBe(old.rolls![0].id);
});

import {applyOaDamage} from "./triggers";
it.each([false,true])("虚弱借机预览、实扣与日志一致，关闭修正=%s",noDamageMods=>{
  const victim=mk("v",{hp:50,tempHp:2,resistances:{all:3}});
  const actor=mk("a",{conditions:["weakened"]});
  const p={enemyCid:"a",power:mkPower("剑击"),fromCell:{x:1,y:1},atIndex:0};
  const results=settleReactions(planReactions([p],[0],[])!,victim,{...ctxOf([victim,actor]),noDamageMods},
    {manualD20:{0:"17"},manualDmg:{0:"13"}});
  const expected=noDamageMods?13:5;
  expect(results[0].damage).toBe(expected);
  const {hits,next}=applyOaDamage(victim,results,"oa");
  expect(hits[0].amount).toBe(expected);
  expect(next.hp).toBe(52-expected);
  expect(next.tempHp).toBe(0);
  expect(applyOaDamage(victim,[{...results[0],rawDamage:undefined}],"oa").next.hp).toBe(next.hp);
});

it("召唤阵营沿主人链继承，旧档自环与互环退回自身阵营",()=>{
  const a=mk("a",{team:"red",summonerCid:"b"});
  const b=mk("b",{team:"blue",summonerCid:"a"});
  const map=new Map([["a",a],["b",b]]);
  expect(teamOf(a,map)).toBe("red");
  expect(teamOf(b,map)).toBe("blue");
  b.summonerCid="b";
  expect(teamOf(a,map)).toBe("red");
  b.summonerCid=undefined;
  expect(teamOf(a,map)).toBe("blue");
  let current=b;
  for(let i=0;i<12000;i++){
    const child={...a,cid:"s"+i,summonerCid:current.cid};
    map.set(child.cid,child);
    current=child;
  }
  expect(teamOf(current,map)).toBe("blue");
});

describe("保护位移 · DM 已确认触发条件",()=>{
  const power:AttackOption={...mkPower("protect"),kind:"immediate",freq:"每日"};
  const mage=mk("mage",{team:"p",size:2});
  const guard=mk("owner",{team:"p",attacks:[power],pos:{x:4,y:4}});
  const choice={owner:"owner",power:power.key,x:2,y:2,reason:"救援"};
  const ctx={combatants:[mage,guard],cols:8,rows:8,obstacles:new Set(["6,6"])};
  it("仍有借机时改用落点，不增加新威胁者或改变原次序",()=>{
    const row=(enemyCid:string,x:number)=>({enemyCid,power,atIndex:0,fromCell:{x,y:2}})
    const before=[row("a",1),row("b",1),row("gone",1)]
    const now=[row("new",3),row("b",3),row("a",3)]
    expect(retainedOpportunities(before,now)).toEqual([now[2],now[1]])
    expect(before[0].fromCell.x).toBe(1)
  })
  it("按落点逐个复核，排除离场、死亡和超距目标",()=>{
    const actor=mk("caster",{pos:{x:1,y:1},size:1})
    const units=[mk("near",{pos:{x:2,y:1}}),mk("far",{pos:{x:7,y:1}}),
      mk("dead",{kind:"monster",hp:0,pos:{x:2,y:2}})]
    const check=(cid:string)=>invalidTarget(cid,actor,"远程3",units,{},new Set())
    expect(check("near")).toBeUndefined()
    expect(check("far")).toContain("射程")
    expect(check("dead")).toContain("失效")
    expect(check("gone")).toContain("失效")
  })
  it("只产生支付计划，无效尝试不突变原始棋子",()=>{
    const result=planProtection(ctx,"mage","mage",choice,true);
    expect(result).toMatchObject({payment:{count:1},budget:{immediate:false},to:{x:2,y:2}});
    expect(mage.pos).toEqual({x:0,y:0});
    expect(guard.powerUses).toBeUndefined();
  });
  it.each([{x:7},{x:-1},{x:1.5},{x:3,y:3},{x:5,y:5},{x:0,y:0},{reason:" "}])("拒绝不合法落点或无依据 %j",patch=>{
    expect(typeof planProtection(ctx,"mage","mage",{...choice,...patch},true)).toBe("string");
  });
  it("动作耗尽、失能、异队和自己的回合不能发动，关闭动作预算仍检查次数",()=>{
    for(const patch of [{team:"enemy"},{hp:0},{conditions:["stunned"]},{actionBudget:{...freshActionBudget(),immediate:false}}]){
      const changed={...guard,...patch} as Combatant;
      expect(typeof planProtection({...ctx,combatants:[mage,changed]},"mage","mage",choice,true)).toBe("string");
    }
    expect(typeof planProtection(ctx,"mage","owner",choice,true)).toBe("string");
    expect(typeof planProtection({...ctx,combatants:[mage,{...guard,powerUses:{[power.key]:1}}]},"mage","mage",choice,false)).toBe("string");
  });
});
