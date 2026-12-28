import {readFileSync} from "node:fs";
import {it,expect} from "vitest";
import {parseCreature,type Entry} from "./monsterParse";
import {damageRoll} from "./attackDamagePreview";
import {parseDiceExpr} from "./dice";
import {RollHistory} from "./rollHistory";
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
it("重击范围、附加伤害和歧义保留边界",()=>{
  expect(original("MM","巴洛炎魔","枭首斩（闪电，武器）").criticalFrom).toBe(15);
  expect(original("MM2","地亚空地震先锋","战镐（雷鸣，武器）").coverage).toBe("partial");
  const p=original("MM","火巨灵卡拉金","弯刀（火焰，武器）");
  expect(p.coverage).toBe("partial");
  expect(p.critExpr).toBeUndefined();
});
