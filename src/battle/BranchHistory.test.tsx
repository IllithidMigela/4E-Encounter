import {expect,it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {BranchHistory} from "./BranchHistory";
import {makeFlowNode} from "../core/nodes";
it("千条历史首屏只渲染最近二十项，明细按需加载",()=>{
  const branches=Array.from({length:1000},(_,i)=>({id:String(i),nodes:[
    makeFlowNode({id:"n",label:"记录-"+i,round:1,steps:[{label:"明细文本"}]})
  ]}));
  const html=renderToStaticMarkup(<BranchHistory branches={branches}/>);
  expect(html.match(/aria-expanded/g)).toHaveLength(20);
  expect(html).toContain("记录-999");
  expect(html).not.toContain("记录-979");
  expect(html).not.toContain("明细文本");
});
