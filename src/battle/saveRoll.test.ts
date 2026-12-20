import {expect,it,vi} from "vitest";
import { RollHistory } from "../rollHistory";
import { saveRoll } from "./saveRoll";
it("豁免重算保留骰面，来源独立，工作流可序列化",()=>{
  const rng=vi.fn(()=>0.4);
  const book=new RollHistory(rng);
  const first=saveRoll("A:中毒",0,book);
  const changed=saveRoll("A:中毒",2,book);
  expect(changed.event.id).toBe(first.event.id);
  expect([first.total,changed.total]).toEqual([9,11]);
  expect(JSON.parse(JSON.stringify(changed))).toMatchObject({value:9,modifier:2,total:11,event:{parts:[9]}});
  expect(saveRoll("A:死亡豁免",0,book).event.id).not.toBe(first.event.id);
  expect(rng).toHaveBeenCalledTimes(2);
});

import { priorSaves,replaySave } from "./saveRoll";
import {readBranches} from "../rollBranches";
it("读档后死亡豁免按角色与来源纠正，新尝试独立，已处理记录不重复提示",()=>{
  const key="pc:死亡豁免";
  const original=saveRoll(key,0,new RollHistory(()=>0.4));
  const branches=readBranches(JSON.parse(JSON.stringify([{id:"old",nodes:[{round:2,label:"濒死",steps:[{label:"死亡豁免",dice:[original.event]}]}]}])));
  const [source]=priorSaves(branches,key,new Set());
  const rng=vi.fn(()=>0.95);
  const corrected=replaySave(key,1,source,"correct",rng);
  expect(corrected).toMatchObject({value:9,total:10,event:{id:original.event.id,branch:"old/0/0",choice:"correct"}});
  expect(rng).not.toHaveBeenCalled();
  const retry=replaySave(key,0,source,"new",rng);
  expect(retry.value).toBe(20);
  expect(retry.event.id).not.toBe(original.event.id);
  expect(rng).toHaveBeenCalledTimes(1);
  expect(priorSaves(branches,key,new Set([source.id]))).toEqual([]);
  expect(()=>replaySave("other",0,source,"correct",rng)).toThrow();
  source.event.total=19;
  expect(()=>replaySave(key,0,source,"correct",rng)).toThrow();
  expect(rng).toHaveBeenCalledTimes(1);
});
