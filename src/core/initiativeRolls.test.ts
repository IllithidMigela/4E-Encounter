import { expect, it, vi } from "vitest";
import { retryInitiative, manualInitiativeStep, rollInitiativeGroup } from "./initiativeRolls";
import { RollHistory } from "../rollHistory";

const a = {cid:"A", name:"狼",kind:"monster",init:3};
it("同组怪物共用一个骰面，各自独立加值",()=>{
  const rng=vi.fn(()=>0.5);
  const [x,y]=rollInitiativeGroup([a,{...a,cid:"B",init:-2}],new RollHistory(rng));
  expect(rng).toHaveBeenCalledTimes(1);
  expect(x.step.dice).toEqual(y.step.dice);
  expect([x.total,y.total]).toEqual([14,9]);
  expect(JSON.parse(JSON.stringify(y.step)).initiative.modifier).toBe(-2);
});
it("同名 PC 各掷一次，召唤物先于主人出现时仍直接继承",()=>{
  const rng=vi.fn(()=>0);
  const [x,y,z]=rollInitiativeGroup([{...a,summonerCid:"B"},{...a,cid:"B",kind:"pc",init:9},{...a,cid:"C",kind:"pc"}],new RollHistory(rng));
  expect(rng).toHaveBeenCalledTimes(2);
  expect(x.total).toEqual(10);
  expect(x.step.dice).toEqual(y.step.dice);
  expect(y.step.dice).not.toEqual(z.step.dice);
  expect(x.step.initiative?.sourceCid).toBe("B");
});
it("手填总值不反推虚构骰面",()=>{
  expect(manualInitiativeStep("A","狼",-2).dice).toBeUndefined();
  expect(()=>manualInitiativeStep("A","狼",Infinity)).toThrow();
});

it("读档纠正复用原组骰，重算加值，召唤物跟随主人",()=>{
  const group=[a,{...a,cid:"B"},{...a,cid:"C",summonerCid:"A"}];
  const steps=JSON.parse(JSON.stringify(rollInitiativeGroup(group,new RollHistory(()=>0)).map(row=>row.step)));
  const rng=vi.fn(()=>0.9);
  const result=retryInitiative([{...a,init:7},...group.slice(1)],steps,"old","correct",rng);
  expect(result.map(row=>row.total)).toEqual([8,4,8]);
  expect(rng).not.toHaveBeenCalled();
  expect(result[0].step.dice[0]).toMatchObject({id:steps[0].dice[0].id,branch:"old",choice:"correct"});
  expect(steps[0].dice[0].branch).toBeUndefined();
});
it("同名替补或新尝试重新掷骰，手填不冒充原骰",()=>{
  const steps=rollInitiativeGroup([a],new RollHistory(()=>0)).map(row=>row.step);
  const rng=vi.fn(()=>0.99);
  expect(retryInitiative([{...a,cid:"D"}],steps,"b","correct",rng)[0].total).toBe(23);
  expect(retryInitiative([a],steps,"b","new",rng)[0].total).toBe(23);
  expect(retryInitiative([a],[manualInitiativeStep("A","狼",15)],"b","correct",rng)[0].total).toBe(23);
  expect(rng).toHaveBeenCalledTimes(3);
});
it("先攻原骰损坏时拒绝继承",()=>{
  const [row]=rollInitiativeGroup([a]);
  row.step.dice![0].drawn=[21];
  expect(()=>retryInitiative([a],[row.step],"b","correct")).toThrow();
});
