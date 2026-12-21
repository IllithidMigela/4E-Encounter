import {it,expect} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import type {ComponentProps} from "react";
import AttackDialog from "./AttackDialog";
import { RollHistory } from "./rollHistory";

function fixture(){
  const attacker={cid:"A",name:"甲",hp:20,maxHp:20,conditions:[],size:1};
  return {attacker,targets:[{...attacker,cid:"B",name:"乙",ac:14}],
    attack:{key:"shot",name:"射击",attack:5,defense:"ac",range:"远程10",damageExpr:"3d6",kind:"standard",effectText:""},
    rangeText:"远程10",auto:{life:{},attack:{roll:true,damage:true,hit:true,mods:true}},
    onClose:()=>{},onResolve:()=>{}} as unknown as ComponentProps<typeof AttackDialog>;
}
it("面板首次渲染可初始化手填值与伤害键",()=>{
  expect(renderToStaticMarkup(<AttackDialog {...fixture()}/>)).toContain("射击");
});
it("旧分支与本次攻击相同也直接打开结算面板",()=>{
  const b=new RollHistory(()=>.5);
  b.read(JSON.stringify(["攻击","B",1]),"1d20");
  const dice=b.history().map(e=>({...e,actor:"A",power:"shot"}));
  const branches=[{id:"old",nodes:[{id:"n1",kind:"action" as const,label:"射击",round:1,steps:[{label:"射击",dice}]}]}];
  const html=renderToStaticMarkup(<AttackDialog {...fixture()} {...{branches}}/>);
  expect(html).toContain("射击");
  expect(html).not.toContain("选择撤回后的处理方式");
  expect(html).not.toContain("纠正第1轮操作");
});
