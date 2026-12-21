import {expect,it,vi} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import Duel,{demo,evaluate,distribution,selectPower} from "./Duel";
import type {Combatant as C} from "../types";
vi.mock("../battle/TokenSidePanel",()=>({TokenGlance:()=>null}));
vi.mock("../battle/TokenArt",()=>({default:()=>null}));
const noop=()=>{};
const knight=(cid:string)=>({...demo[0],cid,name:"剑盾骑士",kind:"monster",team:"monster"}) as C;
const pc={...demo[1],cid:"pc1",name:"战士",kind:"pc",team:"pc"} as C;
const [a,t]=demo;
it("双爪分段命中与总伤害",()=>{
 const q=evaluate(a,t,a.attacks[1]);
 expect(q.any).toBeCloseTo(.84);
 expect(q.all).toBeCloseTo(.36);
 expect(q.ev).toBeCloseTo(14.9);
});
it("标记按来源区分目标",()=>{
 const marked={...a,conditions:["marked" as const]};
 expect(evaluate(marked,t,a.attacks[0],{marker:t.cid}).any).toBeCloseTo(.6);
 expect(evaluate(marked,t,a.attacks[0],{marker:"other"}).any).toBeCloseTo(.5);
});
it("空场示例与击倒概率",()=>{
 const html=renderToStaticMarkup(<Duel combatants={[]} encounterName="" legacy={()=>{}} onBack={()=>{}}/>);
 expect(html).toContain("标准动作");
 expect(html).not.toContain("选择威能");
 expect(html).not.toContain("du-stats");
 const bins=distribution(evaluate(a,t,a.attacks[0]),t)!;
 expect(bins.reduce((v,p)=>v+p,0)).toBeCloseTo(1);
 expect(renderToStaticMarkup(<Duel combatants={[]} encounterName="" legacy={()=>{}} onBack={()=>{}}/>)).toContain("14.17%");
});
it("同名怪物合并成一个窗口，怪物卡可编辑并可应用到遭遇",()=>{
 const html=renderToStaticMarkup(<Duel combatants={[knight("s1"),knight("s2"),pc]} encounterName="" legacy={noop} onBack={noop} apply={noop}/>);
 expect((html.match(/怪物 · 剑盾骑士/g)??[]).length).toBe(1);
 expect(html).toContain("×2");
 expect(html).toContain("编辑怪物卡");
 expect(html).toContain("应用到遭遇");
 expect(html).toMatch(/<button[^>]*disabled[^>]*>应用到遭遇/);
 expect(html).toContain("<th>加值</th>");
 expect(html).toContain("+11");
});
it("所选威能不会被默认威能覆盖（含角色卡速览 pcp-* 与卡片编辑）",()=>{
 const glance={...demo[1].attacks[0],key:"pcp-怒从心起",name:"怒从心起"} as C["attacks"][number];
 expect(selectPower(glance,demo[1].attacks)?.key).toBe("pcp-怒从心起");
 expect(selectPower(undefined,demo[0].attacks)?.key).toBe("a");
 const edited=[{...demo[0].attacks[0],name:"爪击（已改名）"}];
 expect(selectPower(demo[0].attacks[0],edited)?.name).toBe("爪击（已改名）");
});
it("同名目标在结果表中合并成一行，带加值列",()=>{
 const html=renderToStaticMarkup(<Duel combatants={[pc,knight("s1"),knight("s2")]} encounterName="" legacy={noop} onBack={noop} apply={noop}/>);
 expect((html.match(/剑盾骑士 ⚙/g)??[]).length).toBe(1);
 expect(html).toContain("du-count");
 expect(html).toContain("<th>加值</th>");
});