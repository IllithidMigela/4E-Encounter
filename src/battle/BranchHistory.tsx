import {useMemo,useState} from "react";
import type {RollBranch} from "../rollBranches";

const pageSize=20;
export function BranchHistory({branches}:{branches:RollBranch[]}){
  const [query,setQuery]=useState("");
  const [page,setPage]=useState(0);
  const [expanded,setExpanded]=useState("");
  const matches=useMemo(()=>{
    const term=query.trim().toLowerCase();
    return branches.filter(b=>!term || b.id.toLowerCase().includes(term) ||
      b.nodes.some(n=>n.label.toLowerCase().includes(term) ||
        n.steps.some(s=>s.label.toLowerCase().includes(term)))).reverse();
  },[branches,query]);
  const pages=Math.max(1,Math.ceil(matches.length/pageSize));
  const current=Math.min(page,pages-1);
  return <>
    <h3>历史分支 · 已撤回</h3>
    <p>这里只显示旧记录。查看不会执行动作或扣除次数。</p>
    <input type="search" aria-label="查找历史分支" placeholder="角色、威能、记录或编号" value={query}
      onChange={e=>{setQuery(e.target.value);setPage(0);setExpanded("")}}/>
    <p>{matches.length} 个分支 · 第 {current+1} / {pages} 页{" "}
      <button disabled={!current} onClick={()=>setPage(current-1)}>上一页</button>{" "}
      <button disabled={current===pages-1} onClick={()=>setPage(current+1)}>下一页</button>
    </p>
    {matches.slice(current*pageSize,(current+1)*pageSize).map(b=>{
      const first=b.nodes[0],open=expanded===b.id;
      return <section key={b.id} style={{borderTop:"1px solid #657290",padding:"8px 0"}}>
        <button aria-expanded={open} onClick={()=>setExpanded(open?"":b.id)}>
          {open?"收起":"展开"} · 第{first?.round}轮 · {first?.label.slice(0,50)} · {b.nodes.length} 条 · {b.id.slice(0,8)}
        </button>
        {open && <div style={{overflowWrap:"anywhere"}}><p>完整编号 {b.id}</p>
          {b.nodes.map((n,i)=><section key={i}><strong>第{n.round}轮 · {n.label}</strong>
            {n.steps.map((step,j)=><p key={j}>{step.label}</p>)}
          </section>)}
        </div>}
      </section>
    })}
  </>;
}
