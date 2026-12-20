/**
 * 工作流实验室：独立于旧战斗页的验证入口（/#flowlab）。
 * 用来确认内核行为是否符合预期：多来源状态各自到期、特例覆盖核心规则、骰子可手填。
 */
import { useRef, useState } from "react";
import FlowView from "./FlowView";
import AiPanel from "./ai/AiPanel";
import {
  advanceTo,
  createWorld,
  deriveSpeed,
  describeAnchor,
  executeWorkflow,
  listTimePoints,
  rollSave,
} from "./runtime";
import type { FlowWorld, StateInstance, TimePoint, TraceNode, Workflow } from "./types";
import "./flow.css";

interface Segment {
  id: number;
  title: string;
  trace: TraceNode[];
}

const anchorCtx = (s: StateInstance) => ({ source: s.source, target: s.target, seq: { node: 0, state: 0 } });

export default function FlowLab() {
  const [world, setWorld] = useState<FlowWorld>(createWorld);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [activeSeg, setActiveSeg] = useState(0);
  const [selected, setSelected] = useState<TraceNode | null>(null);
  const [dmg, setDmg] = useState("");
  const [save, setSave] = useState("");
  const [aiTarget, setAiTarget] = useState("m1");
  const history = useRef<FlowWorld[]>([]);

  /** 所有状态变更都先留快照，保证“直接生效”也能撤回 */
  function applyWorld(next: FlowWorld) {
    history.current.push(world);
    setWorld(next);
  }

  function undo() {
    const prev = history.current.pop();
    if (prev) {
      setWorld(prev);
      push("撤回上一步", []);
    }
  }

  function push(title: string, trace: TraceNode[]) {
    setSegments((prev) => {
      const next = [...prev, { id: prev.length, title, trace }];
      setActiveSeg(next.length - 1);
      return next;
    });
    setSelected(null);
  }

  /** 冰霜之爪：命中 1d8+4 寒冷伤害，目标迟缓（豁免终止）。伤害可手填 */
  function runClaw() {
    const manual = dmg.trim() === "" ? undefined : Number(dmg);
    const wf: Workflow = {
      id: "claw",
      name: "冰霜之爪",
      trigger: "onHit",
      sourceText: "命中：1d8+4 寒冷伤害，目标迟缓（豁免终止）。",
      steps: [
        {
          op: "forEach",
          over: ["m1", "m2"],
          do: [
            { op: "dealDamage", target: "$target", expr: "1d8+4", type: ["cold"], manual },
            { op: "applyCondition", target: "$target", condition: "slowed", expires: { kind: "save" }, origin: "冰霜之爪" },
          ],
        },
      ],
    };
    const r = executeWorkflow(world, wf, { source: "pc1" });
    applyWorld(r.world);
    push("冰霜之爪 · 命中（1d8+4 寒冷，迟缓/豁免终止）", r.trace);
  }

  /** 第二个来源的迟缓：与已有迟缓互不覆盖，各自到期 */
  function runGoblinSlow() {
    const wf: Workflow = {
      id: "goblin",
      name: "地精的泥坑",
      trigger: "onHit",
      sourceText: "命中：目标迟缓直到地精本回合结束。",
      steps: [
        { op: "applyCondition", target: "m1", condition: "slowed", expires: { kind: "turn", owner: "source", phase: "end", offset: 0 }, origin: "地精的泥坑" },
      ],
    };
    const r = executeWorkflow(world, wf, { source: "m2", target: "m1" });
    applyWorld(r.world);
    push("地精的泥坑 · 第二个来源的迟缓（到地精本回合结束）", r.trace);
  }

  function runDerive() {
    const { value, chain } = deriveSpeed(world, "m1");
    push(`冰原狼速度求值 = ${value}（核心规则节点 vs 特例节点）`, chain);
  }

  function toggleSpecial() {
    const has = world.specials.some((s) => s.id === "iceAdapt");
    const next: FlowWorld = { ...world, specials: has ? [] : [{ id: "iceAdapt", name: "冰原适应", layer: "special", overrides: "slowed.speed", scope: ["m1"], when: { has: "slowed" }, set: { speed: 4 }, sourceText: "该怪物迟缓时速度仍为 4" }] };
    applyWorld(next);
  }

  function runAdvance(p: TimePoint) {
    const r = advanceTo(world, p.id);
    applyWorld(r.world);
    push(`推进时点 → ${p.label}${r.trace.length === 0 ? "（无状态到期）" : ""}`, r.trace);
  }

  function runSave(manual?: number) {
    const r = rollSave(world, "m1", manual);
    applyWorld(r.world);
    push(`冰原狼豁免${manual !== undefined ? `（手填 ${manual}）` : "（随机）"}`, [r.trace]);
  }

  function reset() {
    history.current = [];
    setWorld(createWorld());
    setSegments([]);
    setActiveSeg(0);
    setSelected(null);
  }

  const seg = segments[activeSeg];
  const points = listTimePoints(world, 2);

  return (
    <div className="fl">
      <header className="fl-head">
        <div>
          <h1>FightFlow 工作流实验室</h1>
          <p>独立验证页，不影响旧战斗页。所有操作都会产生可检查的执行轨迹。</p>
        </div>
        <button className="fl-btn" onClick={undo} disabled={history.current.length === 0}>撤回上一步</button>
        <button className="fl-btn" onClick={reset}>重置</button>
      </header>

      <div className="fl-body">
        <aside className="fl-side">
          <div className="fl-row">
            <label className="fl-muted" style={{ alignSelf: "center" }}>AI 工作流目标</label>
            <select value={aiTarget} onChange={(e) => setAiTarget(e.target.value)}>
              {Object.values(world.tokens).map((t) => <option key={t.cid} value={t.cid}>{t.name}（{t.cid}）</option>)}
            </select>
          </div>
          <AiPanel onExecute={(wf) => {
            const r = executeWorkflow(world, wf, { source: "pc1", target: aiTarget });
            applyWorld(r.world);
            push(`AI 编译 · ${wf.name} → ${world.tokens[aiTarget]?.name ?? aiTarget}`, r.trace);
          }} />
          <section>
            <h2>操作</h2>
            <div className="fl-row">
              <input value={dmg} onChange={(e) => setDmg(e.target.value)} placeholder="伤害出目（留空随机）" type="number" />
              <button className="fl-btn primary" onClick={runClaw}>冰霜之爪</button>
            </div>
            <button className="fl-btn" onClick={runGoblinSlow}>地精的泥坑（第二来源迟缓）</button>
            <div className="fl-row">
              <input value={save} onChange={(e) => setSave(e.target.value)} placeholder="豁免出目" type="number" />
              <button className="fl-btn" onClick={() => runSave(save.trim() === "" ? undefined : Number(save))}>冰原狼豁免</button>
            </div>
            <button className="fl-btn" onClick={toggleSpecial}>{world.specials.length ? "移除特例：冰原适应" : "添加特例：冰原适应"}</button>
            <button className="fl-btn" onClick={runDerive}>计算冰原狼速度</button>
          </section>

          <section>
            <h2>棋子与状态实例</h2>
            {Object.values(world.tokens).map((t) => (
              <div className="fl-token" key={t.cid}>
                <div className="fl-token-head"><b>{t.name}</b><span>{t.cid} · HP {t.hp}/{t.maxHp} · 速度 {t.speed}</span></div>
                {t.states.length === 0 ? <div className="fl-muted">无状态</div> : t.states.map((s) => (
                  <div className="fl-state" key={s.id}>
                    <span className={`fl-dot ${world.conditions[s.condition]?.layer ?? "core"}`} />
                    <div>
                      <div>{world.conditions[s.condition]?.label ?? s.condition} <span className="fl-muted">#{s.id}</span></div>
                      <div className="fl-muted">
                        来源 {s.source ? (world.tokens[s.source]?.name ?? s.source) : "—"}
                        {s.origin ? ` · ${s.origin}` : ""} · {describeAnchor(world, s.expires, anchorCtx(s))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </section>

          <section>
            <h2>时点表（点击推进）</h2>
            <div className="fl-points">
              {points.map((p) => (
                <button key={p.id} className={`fl-point ${world.now === p.id ? "now" : ""}`} onClick={() => runAdvance(p)}>{p.label}</button>
              ))}
            </div>
          </section>
        </aside>

        <main className="fl-main">
          <div className="fl-segs">
            {segments.length === 0 ? <span className="fl-muted">执行左侧任一操作开始</span> : segments.map((s) => (
              <button key={s.id} className={`fl-seg ${s.id === activeSeg ? "active" : ""}`} onClick={() => { setActiveSeg(s.id); setSelected(null); }}>{s.title}</button>
            ))}
          </div>
          <FlowView trace={seg?.trace ?? []} selectedId={selected?.id} onSelect={setSelected} />
          <section className="fl-detail">
            <h2>节点详情</h2>
            {!selected ? <div className="fl-muted">点击上方任意节点，查看这一步的输入、骰值与状态差分。</div> : (
              <div>
                <div><b>{selected.label}</b> <span className={`fl-tag ${selected.layer}`}>{selected.layer === "special" ? "特例" : "核心"}</span></div>
                {selected.detail ? <p>{selected.detail}</p> : null}
                {selected.rolls?.map((r, i) => <div key={i}>骰值：{r.expr} = {r.value}{r.manual ? "（手填）" : "（随机）"}</div>)}
                {selected.changes.map((c, i) => <div key={i} className="fl-change">{c.text}</div>)}
                {selected.changes.length === 0 && !selected.rolls ? <div className="fl-muted">无状态变更</div> : null}
              </div>
            )}
          </section>
        </main>
      </div>
    </div>
  );
}
