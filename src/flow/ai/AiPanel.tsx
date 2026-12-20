/**
 * AI 编译面板：粘贴规则原文 → 模型生成工作流 → 校验与干跑 → 直接生效。
 * - 编译产物即入库缓存（localStorage），同一段规则不必重复编译；
 * - JSON 可手工修改，重新校验与干跑后才更新，保证“可修正”；
 * - 模型配置读写在本地代理（开发期是 Vite 中间件的 flow.llm.json，桌面版是 4E-FightFlow-Data/llm.json），
 *   apiKey 不进入页面持久存储与存档。
 */
import { useEffect, useState } from "react";
import { compileRuleText, checkWorkflow, type CompileReport } from "./compiler";
import type { Workflow } from "../types";
import { safeSetItem } from "../../4ebuild/lib/storage";

interface LlmConfig {
  baseURL: string;
  apiKey: string;
  model: string;
}

import {decodeLibrary,type CompiledEntry} from "./library";

const STORE_KEY = "fightflow.compiled.v1";

function loadLibrary() {
  try {
    return decodeLibrary(localStorage.getItem(STORE_KEY));
  } catch {
    return decodeLibrary("");
  }
}

export default function AiPanel(props: { onExecute: (wf: Workflow) => void }) {
  const [cfg, setCfg] = useState<LlmConfig>({ baseURL: "", apiKey: "", model: "" });
  const [showCfg, setShowCfg] = useState(false);
  const [text, setText] = useState("命中：1d8+4 寒冷伤害，目标迟缓（豁免终止）。\n效果：目标直到其下回合结束前不能传送。");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [wf, setWf] = useState<Workflow | null>(null);
  const [report, setReport] = useState<CompileReport | null>(null);
  const [draft, setDraft] = useState("");
  const [initial] = useState(loadLibrary);
  const [library, setLibrary] = useState(initial.entries);
  const [writeFailed,setWriteFailed]=useState(false);

  useEffect(() => {
    fetch("/api/llm/config").then((r) => r.json()).then((d) => setCfg({ baseURL: d.baseURL ?? "", apiKey: d.apiKey ?? "", model: d.model ?? "" })).catch(() => setNotice("读取模型配置失败：请确认本机能访问模型服务"));
  }, []);

  function persist(next: CompiledEntry[]) {
    if(initial.readonly)return;
    const saved=safeSetItem(STORE_KEY, JSON.stringify(next), "appearance");
    setWriteFailed(!saved);
    if(saved)setLibrary(next);
  }

  /** 编译产物直接入库：之后可直接执行，无需再次调用模型 */
  function cacheWorkflow(workflow: Workflow, sourceText: string) {
    const entry: CompiledEntry = { id: workflow.id, name: workflow.name, sourceText, workflow, savedAt: Date.now() };
    persist([entry, ...library.filter((e) => e.id !== workflow.id)]);
  }

  async function saveCfg() {
    const res = await fetch("/api/llm/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cfg) });
    const d = await res.json();
    setNotice(d.ok ? "模型配置已保存（本地文件，不入库）" : (d.error ?? "保存失败"));
  }

  async function compile() {
    setBusy(true);
    setErrors([]);
    setWf(null);
    setReport(null);
    setNotice("");
    const r = await compileRuleText(text);
    setBusy(false);
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    const workflow = r.workflow!;
    workflow.sourceText = text;
    setWf(workflow);
    setReport(r.report ?? null);
    setDraft(JSON.stringify(workflow.steps, null, 2));
    cacheWorkflow(workflow, text);
  }

  function openEntry(entry:CompiledEntry, execute:boolean) {
    const result=checkWorkflow(entry.workflow);
    setErrors(result.errors);
    setNotice("");
    if(!result.workflow) {setReport(null);setWf(null);return;}
    const next={...result.workflow,id:entry.id};
    setWf(next);
    setDraft(JSON.stringify(next.steps,null,2));
    setReport(result.report??null);
    if(execute)props.onExecute(next);
  }

  /** 人工修正入口：编辑 JSON 后重新校验与干跑 */
  function revalidate() {
    setErrors([]);
    if (!wf) return;
    try {
      const steps = JSON.parse(draft);
      const { workflow, report: checked, errors: errs } = checkWorkflow({ name: wf.name, trigger: wf.trigger, sourceText: wf.sourceText, steps });
      if (!workflow) {
        setErrors(errs);
        return;
      }
      workflow.id = wf.id; // 修正不改变缓存身份
      setWf(workflow);
      setReport(checked ?? null);
      cacheWorkflow(workflow, wf.sourceText ?? text);
      setNotice("修正已生效");
    } catch {
      setErrors(["JSON 格式错误，请检查括号与逗号"]);
    }
  }

  return (
    <section className="ai">
      <h2>
        AI 编译
        <button className="ai-cfg-toggle" onClick={() => setShowCfg(!showCfg)}>{showCfg ? "收起设置" : "模型设置"}</button>
      </h2>
      {showCfg ? (
        <div className="ai-cfg">
          <label>baseURL<input value={cfg.baseURL} onChange={(e) => setCfg({ ...cfg, baseURL: e.target.value })} placeholder="http://localhost:11434/v1" /></label>
          <label>model<input value={cfg.model} onChange={(e) => setCfg({ ...cfg, model: e.target.value })} placeholder="qwen2.5:14b / deepseek-chat 等" /></label>
          <label>apiKey<input value={cfg.apiKey} onChange={(e) => setCfg({ ...cfg, apiKey: e.target.value })} placeholder="本地模型可留空" type="password" /></label>
          <button className="fl-btn" onClick={saveCfg}>保存配置</button>
        </div>
      ) : null}
      <textarea className="ai-text" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="粘贴特性或威能原文，跑团中临时写的也可以" />
      <button className="fl-btn primary" onClick={compile} disabled={busy}>{busy ? "编译中…" : "编译为工作流"}</button>
      {initial.readonly && <div role="alert" className="ai-error">缓存格式异常或无法读取。原数据已保留，本次只显示可读记录，不写入缓存。</div>}
      {writeFailed && <div role="alert" className="ai-error">写入失败，缓存未更新。</div>}
      {notice ? <div className="fl-muted">{notice}</div> : null}
      {errors.map((e, i) => <div className="ai-error" key={i}>{e}</div>)}
      {wf ? (
        <div className="ai-result">
          <div><b>{wf.name}</b> <span className="fl-muted">trigger: {wf.trigger}</span></div>
          <textarea className="ai-text ai-json" rows={8} value={draft} onChange={(e) => {setDraft(e.target.value);setReport(null);setNotice("")}} />
          <button className="fl-btn" onClick={revalidate}>重新校验并干跑</button>
          {report ? (
            <div className="fl-muted">
              固定骰值试运行 · {report.executed} 个节点
              {report.manual.length ? ` · ${report.manual.length} 段需 DM 裁决` : ""}
              {report.warnings.length ? ` · ${report.warnings.length} 条警告` : ""}
            </div>
          ) : null}
          {report?.manual.map((m, i) => <div className="ai-manual" key={i}>需裁决：{m}</div>)}
          {report?.warnings.map((warning,i)=><div key={i} className="fl-muted">{warning}</div>)}
          <button className="fl-btn primary" disabled={!report || errors.length>0} onClick={() => props.onExecute(wf)}>{report ? "执行已校验工作流" : "请先重新校验"}</button>
        </div>
      ) : null}
      {library.length ? (
        <div className="ai-lib">
          <h2>已编译工作流（缓存复用）</h2>
          {library.map((e) => (
            <div className="ai-lib-row" key={e.id}>
              <span>{e.name}</span>
              <button onClick={() => openEntry(e,false)}>查看</button>
              <button onClick={() => openEntry(e,true)}>执行</button>
              <button disabled={initial.readonly || busy} onClick={() => persist(library.filter((x) => x.id !== e.id))}>删除</button>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
