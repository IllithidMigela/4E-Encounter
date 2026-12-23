import { expect, it } from "vitest";
import {tickNotes} from "./ManualAttack";
import {markerOf} from "./manualResponses";
import {effectGroups,manualHints} from "./ManualDesk";
import { clearExpiredAuraConditions as expire } from "../engine";
import {previewPower} from "./manualPower";
import type { AttackOption, Combatant } from "../types";
import { manualResult, describeManual, shareDamage, type Entry } from "./ManualAttack";

const target = {cid:"b",kind:"pc",hp:30,maxHp:30,bloodied:15,tempHp:3,conditions:[]} as unknown as Combatant;
const row:Entry={cid:"b",result:"命中",damage:"10",condition:"slowed",duration:"sourceEnd"};
it("有限威能只预览单段终值，费用、附加效果和过期规则不能混用",()=>{
  const attack:AttackOption={key:"ice",name:"冰针",kind:"standard",range:"远程 10",target:"一个生物",
    attack:10,defense:"ac",damageExpr:"12",effectText:"",freq:"每遭遇2次"}
  const actor:Combatant={...target,cid:"a",kind:"monster",attacks:[attack],powerUses:{ice:1}}
  const simple:Entry={...row,condition:""}
  const moment={encounter:"e",branch:"b",version:1,round:1,phase:"action"}
  const plan=(r=simple,a=actor,p=attack)=>previewPower([a,target],a,p,r,moment,"id")
  const preview=plan()!
  expect(preview.receipt.declaration).toMatchObject({before:1,after:2,limit:2})
  expect(preview.next.hp).toBe(23)
  expect(actor.powerUses?.ice).toBe(1)
  expect(target.tempHp).toBe(3)
  expect(plan(row)).toBeUndefined()
  expect(plan({...simple,segment:"追击"})).toBeUndefined()
  expect(plan(simple,{...actor,powerUses:{ice:2}})).toBeUndefined()
  expect(plan(simple,actor,{...attack,freq:"每日"})).toBeUndefined()
  expect(plan(simple,{...actor,attacks:[attack,attack]})).toBeUndefined()
})
it("同目标追加攻击逐段扣血，临时生命只抵扣一次",()=>{
  const first={...row,bonus:{name:"强力打击",amount:"4"}};
  const extra:Entry={...row,segment:"双武器攻击",followup:"自由动作",damage:""};
  expect(shareDamage([extra],"10")[0].damage).toBe("");
  const second={...extra,damage:"6"};
  const next=manualResult(manualResult(target,first,"a","a"),second,"a","a");
  expect(next.hp).toBe(13);
  expect(describeManual(first)).toContain("强力打击 4 = 14");
  expect(describeManual(second)).toContain("自由动作 · 双武器攻击");
});
it("同名标记者独立于计时对象，替换后保留手动标记",()=>{
  const one={...target,cid:"one",name:"骑士"};
  const two={...one,cid:"two"};
  const marked=manualResult(target,{...row,condition:"marked",duration:"targetEnd"},"one","one");
  expect(markerOf(marked,[one,two])).toBe(one);
  const replacement=manualResult(marked,{...row,condition:"marked",duration:"keep"},"two","two");
  expect(markerOf(expire([replacement],"b","end")[0],[one,two])).toBe(two);
  expect(expire([marked],"b","end")[0].conditions).not.toContain("marked");
});
it("不同来源的擒抱分开记录，只清理到期来源",()=>{
  const note:Entry={...row,condition:"",damage:"0",note:"擒抱",timer:"sourceEnd"};
  const first=manualResult(target,note,"a","a");
  const both=manualResult(first,{...note,timer:"keep"},"other","a");
  expect(manualHints([both],"b")).toHaveLength(2);
  const placed={...both,pos:{x:1,y:1}};
  const second={...first,cid:"second",pos:{x:1,y:2}};
  expect(effectGroups([placed,second],"a")).toEqual([["擒抱",[placed,second]]]);
  expect(effectGroups([placed,second],"other")).toEqual([["擒抱",[placed]]]);
  expect(effectGroups([both],"a")).toEqual([]);
  const still=tickNotes(both,"a","end");
  expect(still.effects).toHaveLength(2);
  const expired=tickNotes(still,"a","end");
  expect(expired.effects?.map(e=>e.source)).toEqual(["other"]);
});
it("多状态各自到期，伤害只扣一次",()=>{
  const multi:Entry={...row,extra:[{condition:"prone",duration:"targetStart"}]};
  const next=manualResult(target,multi,"a","a");
  expect(next.hp).toBe(23);
  expect(next.conditions).toEqual(["slowed","prone"]);
  expect(describeManual(multi)).toContain("倒地");
  expect(expire([next],"b","start")[0].conditions).toEqual(["slowed"]);
});
it("共享伤害只填空白普通命中",()=>{
  const blank={...row,damage:""};
  const rows=[row,blank,{...row,damage:"0"},...["未命中","跳过","重击",""].map(result=>({...blank,result}))];
  expect(shareDamage(rows,"12").map(r=>r.damage)).toEqual(["10","12","0","","","",""]);
});
it("保留本回合，直到攻击者下回合结束才移除",()=>{
  const next=manualResult(target,row,"a","a");
  expect([next.hp,next.tempHp,target.hp]).toEqual([23,0,30]);
  const first=expire([next],"a","end");
  const other=expire(first,"b","end");
  expect(other[0].conditions).toContain("slowed");
  expect(expire(other,"a","end")[0].conditions).not.toContain("slowed");
});
it("未命中也能记录伤害，按目标下回合开始清除",()=>{
  const miss={...row,result:"未命中",duration:"targetStart" as const};
  expect(describeManual(miss)).toContain("未命中 · 伤害 10");
  const next=manualResult(target,miss,"a","a");
  expect(expire([next],"b","start")[0].conditions).not.toContain("slowed");
});
it("豁免终止不按回合直接清除",()=>{
  const next=manualResult(target,{...row,duration:"save"},"a","a");
  expect(expire([next],"b","end")[0].conditions).toContain("slowed");
});
