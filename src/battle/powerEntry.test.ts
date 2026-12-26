import {expect, it, vi} from "vitest";
import {planAttack} from "../attackPlan";
import type {AttackOption} from "../types";
import {paidUses, PowerDeclarations} from "./declaration";
import {aimTargetSpec} from "./segmentTargets";
import {beginPowerUse, powerAction, powerEntry} from "./powerEntry";
import {freshActionBudget} from "./resolve";

const base = {key:"base", name:"刺击", attack:0, defense:"ac", damageExpr:"1d6",
  kind:"standard", range:"近战 2", target:"一个生物"} as AttackOption;
const effect:AttackOption = {...base,key:"effect",name:"组合",attack:null,range:"",freq:"充能 6"};
const refs = {...effect,multiRefs:[{name:base.name,count:2}]};
const actor = {conditions:[],actionBudget:freshActionBudget(),powerUses:{}};

it("攻值为零仍瞄准，缺失或歧义引用交 DM，不能退入强制移动",()=>{
  expect(powerEntry(base,[]).kind).toBe("attack");
  expect(powerEntry(effect,[]).kind).toBe("review");
  for (const attacks of [[],[base,base],[{...base,range:""}]]) {
    expect(powerEntry({...refs,effectSpecs:[{kind:"push",value:1,raw:"推"}]},attacks).kind).toBe("review");
  }
});

it.each(["push","pull","slide"] as const)("独立 %s 无落点时不宣告、不占次数、不建撤回",kind=>{
  const move = {...effect,effectSpecs:[{kind,value:1,raw:kind}]};
  expect(powerEntry(move,[]).kind).toBe("move");
  const ledger = new PowerDeclarations(), intent = {}, undo = vi.fn();
  expect(beginPowerUse(ledger,intent,actor,move,1,false,undo).status).toBe("empty");
  expect(undo).not.toHaveBeenCalled();
  expect(beginPowerUse(ledger,intent,actor,move,1,true,undo).status).toBe("accepted");
  expect(undo).toHaveBeenCalledOnce();
});

it.each(["随意","充能 6"])("两段引用沿用外层身份，%s 只建一笔撤回并支付一次标准动作",freq=>{
  const route = powerEntry({...refs,freq},[base]);
  if (route.kind !== "reference") throw Error(route.kind);
  const {attack} = route;
  expect(attack).toMatchObject({key:effect.key,range:base.range,multiHits:2,freq});
  expect(attack).not.toHaveProperty("segRefs");
  expect(aimTargetSpec(attack)).toMatchObject({min:1,max:2});
  expect(aimTargetSpec({...attack,multiSplit:true})).toMatchObject({min:2,max:2});
  expect(planAttack(attack,[base],1)).toMatchObject({segRefs:[{attackBonus:0},{attackBonus:0}]});
  const ledger = new PowerDeclarations(), intent = {}, undo = vi.fn(()=>structuredClone(actor));
  const use = () => beginPowerUse(ledger,intent,actor,attack,1,true,undo);
  const payment = use();
  if (payment.status !== "accepted") throw Error(payment.status);
  expect(undo).toHaveBeenCalledOnce();
  expect(paidUses(actor.powerUses,payment)).toEqual(freq==="随意" ? {} : {effect:1});
  expect(powerAction(actor,attack,true)?.budget).toEqual({...freshActionBudget(),standard:false});
  expect(use().status).toBe("duplicate");
  expect(undo).toHaveBeenCalledOnce();
  expect(undo.mock.results[0].value).toEqual(actor);
});
