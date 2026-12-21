import {expect,it,vi} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import Duel,{demo,evaluate,distribution} from "./Duel";
vi.mock("../battle/TokenSidePanel",()=>({TokenGlance:()=>null}));
vi.mock("../battle/TokenArt",()=>({default:()=>null}));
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