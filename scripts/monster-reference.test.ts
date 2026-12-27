import {readFileSync} from "node:fs";
import {expect, it, vi} from "vitest";
import {parseMonsterLibrary, type Entry} from "../src/monsterParse";
import {planAttack} from "../src/attackPlan";
import {paidUses, PowerDeclarations} from "../src/battle/declaration";
import {beginPowerUse, powerAction, powerEntry} from "../src/battle/powerEntry";
import {freshActionBudget} from "../src/battle/resolve";
import {pureReference} from "./monster-reference";

const library:Entry[] = JSON.parse(readFileSync("public/data/creature.json","utf8"));
const classes = JSON.parse(readFileSync("public/data/creature-class.json","utf8"));
function sample(book:"MM"|"MM2"|"MM3", owner:string) {
  const selected = library.filter(c=>c.source===book && c.name===owner);
  expect(selected).toHaveLength(1);
  const [{attacks}] = parseMonsterLibrary(selected,classes);
  const refs = attacks.filter(a=>a.attack===null && !a.attackVar && a.multiRefs &&
    !a.effectSpecs?.some(s=>s.kind!=="manual") && powerEntry(a,attacks).kind==="reference");
  expect(refs).toHaveLength(1);
  const a = refs[0];
  return {a,attacks,check:pureReference(a,attacks,a.name+"✦"+a.freq)};
}

it.each([
  ["MM","大地泰坦","击打",2,3,21,"4d10+8"],
  ["MM","老年白龙","爪击",2,3,22,"3d10+10"],
  ["MM2","老年铁龙","爪击",3,2,24,"2d6+6"],
  ["MM3","尖角比蒙","角抵",2,1,14,"3d10+5"],
  ["MM3","土巨怪破坏者","爪击",2,2,12,"1d10+5"],
  ["MM","克鲁斯虫巢主","爪击",2,1,11,"1d12+8"],
] as const)("%s %s 从原卡逐段核对，按父威能支付一次",(book,owner,label,count,reach,attackBonus,damageExpr)=>{
  const {a,attacks,check} = sample(book,owner);
  expect(check?.child.name).toBe(label);
  const entry = powerEntry(a,attacks);
  if (entry.kind!=="reference") throw Error(entry.kind);
  const {attack} = entry;
  expect(attack.range.replace(/\s/g,"")).toBe("近战"+reach);
  expect(attack).toMatchObject({key:a.key,multiHits:count,freq:"随意"});
  expect(planAttack(attack,attacks,1)).toMatchObject({
    segRefs:Array(count).fill({label,attackBonus,defense:"ac",damageExpr})
  });
  const actor = {actionBudget:freshActionBudget(),conditions:[],powerUses:{}};
  const ledger = new PowerDeclarations(), intent = {}, undo = vi.fn();
  const use = ()=>beginPowerUse(ledger,intent,actor,attack,1,true,undo);
  const payment = use();
  if (payment.status!=="accepted") throw Error(payment.status);
  expect(powerAction(actor,attack,true)).toEqual({slot:"standard",budget:{...actor.actionBudget,standard:false}});
  expect(paidUses(actor.powerUses,payment)).toEqual({});
  expect(use().status).toBe("duplicate");
  expect(undo).toHaveBeenCalledOnce();
});

it("幼年赤铜龙攻击后还需快步，正式入口与清单均整项交 DM",()=>{
  const entries=library.filter(c=>c.source==="MM2" && c.name==="幼年赤铜龙");
  expect(entries).toHaveLength(1);
  const [{attacks}]=parseMonsterLibrary(entries,classes);
  const a=attacks.find(p=>p.multiRefs && p.effectText.includes("快步"))!;
  expect(powerEntry(a,attacks).kind).toBe("review");
  expect(pureReference(a,attacks,a.name+"✦"+a.freq)).toBeUndefined();
});

it.each([
  ["MM","黑根树人","持续伤害和标记"], ["MM","崖壁树绳妖","擒抱"],
  ["MM","巴尔古拉","重伤条件"], ["MM3","特尔塔伦镜面人","推动"],
  ["MM","枭熊","全中后擒抱"],
  ["MM3","蛛妖斥候","二选一"],
] as const)("%s %s 有%s，整项留在待核清单",(book,owner,_reason)=>{
  expect(sample(book,owner).check).toBeUndefined();
});
