import { expect,it,vi } from "vitest";
import { makeFlowNode } from "./core/nodes";
import { RollHistory } from "./rollHistory";
import { forkTimeline, priorAttacks, readBranches, recoverAttack } from "./rollBranches";

const key=JSON.stringify(["攻击","T",1]);
it("撤回、保存和改目标纠正只复用适用骰值",()=>{
  const original=new RollHistory(()=>0.7);
  original.read(key,"1d20");
  const dice=original.history().map(e=>({...e,actor:"a",power:"p"}));
  const nodes=[makeFlowNode({id:"1",round:1,label:"开始"}),makeFlowNode({
    id:"2",round:2,label:"攻击",undoUnitId:4,steps:[{label:"攻击",dice}]})];
  const branch=forkTimeline(nodes,new Set([4]))!;
  expect(branch.nodes).toHaveLength(1);
  const loaded=readBranches(JSON.parse(JSON.stringify([branch])));
  expect(priorAttacks(loaded,"a","other")).toEqual([]);
  const source=priorAttacks(loaded,"a","p")[0];
  const corrected=recoverAttack(source.dice);
  expect(corrected.read(key,"1d20+1")?.total).toBe(16);
  expect(corrected.read(JSON.stringify(["攻击","U",1]),"1d20")?.drawn).toHaveLength(1);
  expect(source.dice).toHaveLength(1);
  expect(new RollHistory(()=>0).read(key,"1d20")?.id).not.toBe(dice[0].id);
  expect(readBranches(undefined)).toEqual([]);
});
it("重放取高、缩骰、纠错时不访问随机源，篡改记录拒绝复用",()=>{
  const b=new RollHistory(()=>0.25);
  b.read("x","3d6");
  b.reroll("x","higher","授权",[1]);
  b.read("x","1d6");
  b.input("y",18); b.input("y",16);
  const rng=vi.fn(()=>0);
  const data=JSON.parse(JSON.stringify(b.history()));
  const copy=RollHistory.restore(data,rng);
  expect(copy.read("x","3d6")?.parts).toEqual([2,2,2]);
  expect(copy.current("y")?.total).toBe(16);
  expect(rng).not.toHaveBeenCalled();
  data[1].total++;
  expect(()=>RollHistory.restore(data)).toThrow();
  expect(()=>recoverAttack(data)).toThrow();
});

it("重复编号只读，损坏步骤不改变同分支的后续下标",()=>{
  const e=new RollHistory(()=>.2).read(key,"1d20")!;
  const step={label:"射击",dice:[{...e,actor:"a",power:"p"}]};
  const b={id:"old",nodes:[{label:"攻击",round:1,steps:[null,step]}]};
  const duplicates=readBranches([b,b]);
  expect(new Set(duplicates.map(x=>x.id)).size).toBe(2);
  expect(priorAttacks(duplicates,"a","p")).toEqual([]);
  const [origin]=priorAttacks(readBranches([b]),"a","p");
  expect(origin.id).toBe("old/0/1");
  expect(()=>recoverAttack([{...e,key:'["攻击"]'}])).toThrow();
  expect(()=>recoverAttack([e,{...e,actor:"b"}])).toThrow();
});
