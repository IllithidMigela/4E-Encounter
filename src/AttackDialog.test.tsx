import {it,expect} from "vitest";
import {readFileSync} from "node:fs";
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
// 选中待裁决响应后会提前返回响应威能的面板。该返回一旦排到 Hook 之前，点击响应即整页白屏
// （adc7a22 的现场报错：Rendered fewer hooks than expected）。这里守住「返回在全部 Hook 之后」。
it("响应结算面板的提前返回排在全部 Hook 之后",()=>{
  const src=readFileSync(new URL("./AttackDialog.tsx",import.meta.url),"utf8");
  const start=src.indexOf("function AttackPanel(");
  expect(start).toBeGreaterThan(-1);
  const next=src.indexOf("\nfunction ",start+1);
  const body=src.slice(start,next<0?undefined:next);
  const hooks=[...body.matchAll(/use(?:State|Reducer|Effect|LayoutEffect|Ref|Memo|Callback|Transition|DeferredValue|ImperativeHandle|Id)\s*[<(]/g)]
    .map(m=>m.index??0);
  expect(hooks.length).toBeGreaterThan(5);
  const earlyReturn=body.indexOf("if(responses && responder && reply?.power)");
  expect(earlyReturn).toBeGreaterThan(-1);
  expect(earlyReturn).toBeGreaterThan(Math.max(...hooks));
});
