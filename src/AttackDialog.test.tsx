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
it("有响应上下文时结算条仍用原尺寸布局，可能响应不内嵌",()=>{
  const base=fixture();
  const responder={cid:"C",name:"丙",hp:20,maxHp:20,conditions:[],size:1,pos:{x:3,y:3},team:"foe",
    attacks:[{key:"empathy",kind:"immediate",name:"痛楚共情",freq:"",range:"自身",target:"自身",attack:null,
      defense:"ac",damageExpr:"",effectText:"",trigger:"即时中断 触发：一个离你5格内的盟友从一次攻击中受到伤害"}]};
  const ctx={combatants:[base.attacker,...base.targets,responder],cols:20,rows:20,obstacles:[]};
  const responses={current:"A",ctx,enforce:false,onApply:()=>{}} as unknown as NonNullable<ComponentProps<typeof AttackDialog>["responses"]>;
  const html=renderToStaticMarkup(<AttackDialog {...base} responses={responses}/>);
  expect(html).toContain("es-settlebar");
  expect(html).not.toContain("with-responses");
  expect(html).not.toContain("auto-responses");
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
