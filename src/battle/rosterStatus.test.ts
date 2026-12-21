import {it,expect} from "vitest";
import {expiryAbbr,statusText} from "./RosterPanel";
import type {Combatant,ConditionKey} from "../types";

const base=(conditions:ConditionKey[],condUntil:Combatant["condUntil"],ongoingDamage?:Combatant["ongoingDamage"])=>
  ({cid:"A",name:"甲",conditions,condUntil,ongoingDamage}) as unknown as Combatant;

it("只记录来源的状态不写来源、也不写缩写（倒地）",()=>{
  expect(statusText(base(["prone"],{prone:{at:"end",source:"剑眉骑士"}}))).toBe("倒地");
});

it("豁免终止写 SV，替代来源",()=>{
  expect(statusText(base(["dazed"],{dazed:{at:"end",source:"剑眉骑士",saveOn:"end"}}))).toBe("晕眩·SV");
});

it("时长文本映射为缩写，不显示来源",()=>{
  expect(statusText(base(["slowed"],{slowed:{at:"end",source:"法师",dur:"直到你下回合结束"}}))).toBe("迟缓·ENT");
  expect(statusText(base(["immobilized"],{immobilized:{at:"start",dur:"攻击者下回合开始"}}))).toBe("定身·SNT");
  expect(statusText(base(["weakened"],{weakened:{at:"end",dur:"直到遭遇结束"}}))).toBe("虚弱·EOE");
});

it("持续伤害同样用缩写，多个状态用顿号连接",()=>{
  expect(statusText(base(["prone","dazed"],{prone:{at:"end",source:"剑眉骑士"},dazed:{at:"end",saveOn:"end"}},
    [{value:5,type:"fire",saveOn:"end"}]))).toBe("倒地、晕眩·SV、持续火焰伤害 5·SV");
});

it("无异常状态显示破折号",()=>{
  expect(statusText(base([],{}))).toBe("—");
});

it("expiryAbbr 覆盖长休息、每日与手动移除",()=>{
  expect(expiryAbbr({at:"end",dur:"直到长休息"})).toBe("LR");
  expect(expiryAbbr({at:"end",dur:"每日"})).toBe("D");
  expect(expiryAbbr({at:"end",source:"某人"})).toBe("");
  expect(expiryAbbr()).toBe("");
});
