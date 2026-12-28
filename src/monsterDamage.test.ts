import {readFileSync} from "node:fs";
import {it,expect} from "vitest";
import {parseCreature,type Entry} from "./monsterParse";
import {damageRoll} from "./attackDamagePreview";
import {parseDiceExpr} from "./dice";
import {RollHistory} from "./rollHistory";
import {hitExpression} from "./battle/hitState";
import {applySegmentEffects} from "./battle/segmentEffects";
import type {Combatant, TargetResolution} from "./types";
import {recoverAttack} from "./rollBranches";

const entries:(Entry & {books?:string[]})[]=JSON.parse(readFileSync("public/data/creature.json","utf8"));
function original(book:string,card:string,power:string) {
  expect(["MM","MM2","MM3"]).toContain(book);
  const rows=entries.filter(c=>c.name===card && c.source===book && (!c.ddiId || c.books?.includes(book)));
  expect(rows).toHaveLength(1);
  return parseCreature(rows[0])!.attacks.find(a=>a.name===power)!;
}

it.each([
  ["MM","霜巨人","冰巨斧（寒冷，武器）","8d6+31"],
  ["MM2","地亚空地震先锋","战镐（雷鸣，武器）","4d8+23"],
  ["MM2","费尔伯格鬼鸦","重型战镐（武器）","2d12+19"],
  ["MM2","风巨灵风暴刀手","弯刀（武器）","9d10+33"],
  ["MM2","凤羽人斗士","燃炎弯刃大刀（火焰，武器）","4d4+14"],
  ["MM2","机关人野蛮人","弯刀（武器）","1d8+14"],
  ["MM2","机关人野蛮人","狂野冲锋（武器）","2d8+25"],
  ["MM2","罗丝神缚地精","战镐（武器）","1d8+13"],
  ["MM2","人类匕首战士","致伤匕首（武器）","1d6+12"],
  ["MM2","石巨人符文师","符文战镐（武器）","4d8+25"],
  ["MM2","天族狂热者","弯刃大刀（光耀，武器）","8d4+21"],
  ["MM2","屠戮石开膛者","开膛刃","4d12+32"],
  ["MM2","屠戮石开膛者","螺旋剑风","2d12+20"],
  ["MM2","屠戮石切割者","切割刃","4d8+22"],
  ["MM2","屠戮石切割者","螺旋剑风","4d8+22"],
  ["MM2","元素裔火刀手","弯刃大刀（火焰，武器）","4d4+14"],
  ["MM2","元素裔水法师","弯刀（武器）","1d8+20"],
  ["MM","巴洛炎魔","闪电剑（闪电，武器）","3d10+71"],
  ["MM","巴洛炎魔","枭首斩（闪电，武器）","3d12+74"],
])("%s %s %s 的显式重击可独立掷骰和重放",(book,name,power,expr)=>{
  const p=original(book,name,power);
  expect(p.critExpr).toBe(expr);
  const {diceCount,bonus}=parseDiceExpr(expr)!;
  const rolls=new RollHistory();
  const key=JSON.stringify(["重击伤害","t",1]);
  const result=damageRoll(p,true,e=>rolls.read(key,e));
  expect(result.parts).toHaveLength(diceCount);
  expect(result.total).toBe(result.parts.reduce((s,x)=>s+x,bonus));
  const replay=recoverAttack(rolls.history());
  expect(damageRoll(p,true,e=>replay.read(key,e))).toEqual(result);
  expect(damageRoll(p,false,e=>rolls.read("base",e)).expr).toBe(p.damageExpr);
});
function fighter(cid:string) {
  return {cid,name:cid,hp:100,bloodied:50,conditions:[]} as unknown as Combatant;
}
function strike(p:ReturnType<typeof original>,a:Combatant,t:Combatant) {
  expect(p.coverage).toBe("fully");
  const expr=hitExpression(p,a,t);
  const changed=new Map<string,Combatant>();
  applySegmentEffects([{cid:t.cid,hit:true} as TargetResolution],changed,[t],a,a.cid,p);
  return {expr,target:changed.get(t.cid)??t};
}

it("镰爪检查命中前的倒地，普通命中击倒，替换命中只附持续伤害",()=>{
  const p=original("MM2","镰爪龙兽","镰爪");
  const a=fighter("a"), t=fighter("t");
  const first=strike(p,a,t);
  expect(first.expr).toBe("1d8+5");
  expect(first.target.conditions).toEqual(["prone"]);
  expect(first.target.ongoingDamage).toBeUndefined();
  const second=strike(p,a,first.target);
  expect(second.expr).toBe("2d8+5");
  expect(second.target.ongoingDamage).toEqual([{value:5,saveOn:"end"}]);
  expect(t.conditions).toEqual([]);
});
it("重伤来源、目标和持续数值分别判断，替换不会叠加",()=>{
  const a=fighter("a"), t=fighter("t");
  const bite=original("MM","血魔龙兽","啮咬");
  const claw=original("MM2","血鹰","爪抓");
  expect(strike(claw,a,t).target.ongoingDamage?.[0].value).toBe(2);
  a.hp=50;
  expect(strike(bite,a,t).expr).toBe("1d10+5");
  expect(strike(claw,a,t).target.ongoingDamage).toEqual([{value:5,saveOn:"end"}]);
  t.hp=50;
  expect(strike(bite,a,t).expr).toBe("1d10+10");
});
it.each([["罗刹妖弓箭手","基本远程：长弓（武器）"],["罗刹妖战士","长剑（武器）"]])("%s 任选同一次检定的较低骰面", (name,power)=>{
  const p=original("MM",name,power);
  expect(p.attackRoll).toEqual({count:2,keep:"either"});
  expect(p.multiHits).toBeUndefined();
  const values=[0.95,0.05];
  const dice=new RollHistory(()=>values.shift()!);
  const key=JSON.stringify(["攻击","t",1]);
  const {faces,selected}=dice.either(key);
  expect(selected).toBeUndefined();
  expect(faces.map(f=>f.total)).toEqual([20,2]);
  dice.selectFace(key,faces[1].id,"选第二枚");
  const restored=recoverAttack(dice.history()).either(key);
  expect(restored.faces).toEqual(faces);
  expect(restored.selected?.total).toBe(2);
});
it("重击范围、附加伤害和歧义保留边界",()=>{
  expect(original("MM","巴洛炎魔","枭首斩（闪电，武器）").criticalFrom).toBe(15);
  expect(original("MM2","地亚空地震先锋","战镐（雷鸣，武器）").additionalDamage).toEqual({expr:"1d8",type:"thunder",critical:8});
  const p=original("MM","火巨灵卡拉金","弯刀（火焰，武器）");
  expect(p.coverage).toBe("partial");
  expect(p.critExpr).toBeUndefined();
});
