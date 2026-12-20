// 选择和排序完成后才掷骰。手填值绑定原始序号，不随位置改变。
import { useCallback, useMemo, useState } from "react";
import type { RollBranch } from "../rollBranches";
import { planReactions, settleReactions,priorReactions,type ReactionChoice } from "./reactionOrder";
import type { Combatant } from "../types";
import type { OAProvoker, OAResult, TriggerCtx } from "./triggers";
import { fmtMod } from "../engine";
import { parseDiceExpr } from "../dice";

import type {ProtectionChoice} from "./protection";
import {sameTeam} from "../engine";

interface Props {
  onProtect?: (choice:ProtectionChoice)=>string | undefined;
  history?:{branches:RollBranch[];round:number;resolved:ReadonlySet<string>};
  kind: "move" | "power" | "reaction";
  /** 被借机者（移动者 / 威能使用者）；reaction 时=被反应攻击的对象 */
  mover: Combatant;
  provokers: OAProvoker[];
  ctx: TriggerCtx;
  /** settings.auto.trigger.oppResolve */
  autoResolve: boolean;
  enforceBudget?: boolean;
  rosterOpen?: boolean;
  onApply: (results: OAResult[]) => void;
  /** 跳过（DM 裁决）：不结算借机/反应，继续原动作 */
  onSkip: () => void;
  /** 取消：放弃原动作（reaction 时=跳过反应继续原攻击） */
  onCancel: () => void;
}

export default function OABar({ onProtect,history,kind, mover, provokers, ctx, autoResolve, enforceBudget, onApply, onSkip, onCancel }: Props) {
  const [declined, setDeclined] = useState<number[]>([]);
  const [autoResults, setAutoResults] = useState<OAResult[] | null>(null);
  // 多触发排序：多个借机/反应同时发生，由 DM 决定结算顺序（▲/▼ 调整，应用时按此顺序写入）
  const [order, setOrder] = useState<number[]>(() => provokers.map((_, i) => i));
  // 手填值按原始序号保存。
  const [manualD20, setManualD20] = useState<Record<string, string>>({});
  const [manualDmg, setManualDmg] = useState<Record<string, string>>({});

  const ordered = useMemo(
    () => order.map((i) => provokers[i]).filter((p): p is OAProvoker => !!p),
    [order, provokers],
  );
  const moveOrder = useCallback((pos: number, dir: -1 | 1) => {
    setOrder((prev) => {
      const j = pos + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[pos], next[j]] = [next[j], next[pos]];
      return next;
    });
  }, []);
  const [choices,setChoices]=useState<Record<number,ReactionChoice>>({});
  const origins=useMemo(()=>provokers.map(p=>history ? priorReactions(history.branches,history.round,history.resolved,p,mover.cid,kind):[]),
    [history,provokers,mover.cid,kind]);
  const plan = planReactions(provokers, order, declined);
  const selected = plan?.filter(x => !x.skipped) ?? [];
  // 嵌套反应返回后只从当前仍可用的历史中取值。
  const activeChoices:Record<number,ReactionChoice>={};
  const used=new Set<string>();
  const awaiting=selected.some(({index})=>{
    const choice=choices[index];
    if(!origins[index].length)return false;
    if(!choice)return true;
    const origin=origins[index].find(o=>o.id===choice.origin.id);
    if(!origin || used.has(origin.id) || (choice.mode==="correct" && !origin.valid))return true;
    used.add(origin.id);
    activeChoices[index]={origin,mode:choice.mode};
    return false;
  });
  const duplicate = enforceBudget && new Set(selected.map(x=>x.p.enemyCid)).size !== selected.length;
  const invalid = !autoResolve && selected.some(({index,p}) => {
    const face = Number(manualD20[index]);
    const expr = (manualDmg[index] ?? p.power.damageExpr ?? "").trim();
    return !Number.isInteger(face) || face < 1 || face > 20 ||
      (!!expr && !parseDiceExpr(expr));
  });
  const applied = autoResults?.filter(r => r.applied) ?? [];
  const anyHit = applied.length > 0;
  function apply() {
    if (!plan || awaiting || invalid || duplicate || !selected.length) return;
    if (autoResults) return onApply(autoResults);
    const results = settleReactions(plan, mover, ctx, autoResolve ? undefined : {manualD20,manualDmg},kind,activeChoices);
    if (autoResolve) setAutoResults(results);
    else onApply(results);
  }

  const [protecting,setProtecting]=useState(false);
  const [error,setError]=useState("");
  const byId=new Map(ctx.combatants.map(c=>[c.cid,c]));
  const powers=onProtect && !autoResults ? ctx.combatants.flatMap(owner=>
    owner.cid!==mover.cid && owner.pos && sameTeam(owner,mover,byId) ?
      owner.attacks.filter(p=>p.kind==="immediate").map(power=>({owner,power})) : []) : [];
  if(protecting && powers.length && onProtect) return <div className="es-overlay">
    <form className="es-dialog" role="dialog" aria-label="保护位移" style={{maxWidth:540,padding:20,display:"grid",gap:12}}
      onSubmit={event=>{
        event.preventDefault();
        const values=new FormData(event.currentTarget);
        const entry=powers[Number(values.get("power"))];
        if(!entry)return;
        const reason=onProtect({owner:entry.owner.cid,power:entry.power.key,
          x:Number(values.get("x"))-1,y:Number(values.get("y"))-1,reason:String(values.get("reason")??"")});
        if(reason)setError(reason);
      }}>
      <strong>保护位移 · DM 裁决</strong>
      <span>仅处理保护 {mover.name} 的瞬移。请核对触发时机、距离和效果线。确认后消耗威能及启用的即时动作额度，重新检查原借机。</span>
      <select name="power" aria-label="保护威能">{powers.map(({owner,power},i)=>
        <option key={i} value={i}>{owner.name} · {power.name} · {power.trigger}</option>)}</select>
      <label>落点列 <input type="number" required name="x" min={1} max={ctx.cols} defaultValue={(mover.pos?.x??0)+1}/></label>
      <label>落点行 <input type="number" required name="y" min={1} max={ctx.rows} defaultValue={(mover.pos?.y??0)+1}/></label>
      <input required name="reason" placeholder="填写裁决依据" aria-label="裁决依据"/>
      {error && <span role="alert">{error}</span>}
      <button type="submit">确认保护位移</button>
      <button type="button" onClick={()=>{setProtecting(false);setError("")}}>返回借机</button>
    </form>
  </div>;

  const title =
    kind === "move"
      ? `移动离开威胁格：${mover.name} 被 ${provokers.length} 名敌人借机攻击${provokers.length > 1 ? "（用 ▲▼ 决定结算顺序）" : ""}`
      : kind === "power"
        ? `使用远程/区域威能：${mover.name} 被 ${provokers.length} 名邻接敌人借机攻击${provokers.length > 1 ? "（用 ▲▼ 决定结算顺序）" : ""}`
        : `${mover.name} 被命中，${provokers.length} 名棋子的被命中反应威能可触发${provokers.length > 1 ? "（用 ▲▼ 决定结算顺序）" : ""}`;

  return (
    // D-053：所有待裁决提示统一为居中弹窗（不再用底部结算条）
    <div className="es-overlay">
      <div className="es-settlebar es-oa-dialog" role="dialog" aria-modal="true" aria-label={kind === "reaction" ? "被命中反应" : "借机攻击"}>
      <div className="es-settlebar-main">
        <div className="es-settle-head">
          <div className="es-settle-power">
            <span className="es-settle-name">{kind === "reaction" ? "⚔ 被命中反应" : "⚔ 借机攻击"}</span>
            <span className="es-settle-range">{title}</span>
          </div>
          <div className={"es-settle-status" + (anyHit ? " hit" : "")}>
            {!autoResults ? duplicate ? "同一棋子只能选择一项" : invalid ? "请核对 d20 和伤害" : `发动 ${selected.length} / ${provokers.length}` : `命中 ${applied.length} 次`}
          </div>
          <div className="es-oa-actions">
            {powers.length>0 && <button type="button" onClick={()=>setProtecting(true)}>保护位移</button>}
            {/* “跳过”保留下方主按钮，这里只留“取消”，避免同义按钮重复 */}
            <button className="es-oa-cancel" disabled={!!autoResults} onClick={onCancel} title={kind === "reaction" ? "跳过反应，继续原攻击" : "放弃原动作"}>
              取消 <kbd>Esc</kbd>
            </button>
          </div>
        </div>

        <div className="es-settle-rows">
          {ordered.map((p, pos) => {
            const index = order[pos];
            const skipped = declined.includes(index);
            const res = autoResults?.find(r => r.provoker === p);
            const d20 = res ? res.d20 : manualD20[index] ?? "";
            const dmg = res ? res.damage : 0;
            const total = res ? res.total : d20 !== "" ? (typeof d20 === "number" ? d20 : parseInt(String(d20), 10) || 0) + (p.power.attack ?? 0) : NaN;
            const hit = res ? res.hit : false;
            return (
              <div key={index} className={"es-settle-row" + (res ? (hit ? " hit" : " miss") : "")}>
                {!autoResults && !skipped && origins[index].length>0 && <select aria-label={p.power.name+" · 撤回后处理"}
                  value={choices[index]?choices[index].mode+":"+choices[index].origin.id:""}
                  onChange={e=>{
                    const [mode,id]=e.target.value.split(":");
                    const origin=origins[index].find(o=>o.id===id);
                    if(!origin || (mode!=="new" && mode!=="correct"))return;
                    setChoices(prev=>({...prev,[index]:{origin,mode}}));
                    setManualDmg(prev=>({...prev,[index]:(mode==="correct"?origin.damageExpr:undefined) ?? p.power.damageExpr ?? ""}));
                    setManualD20(prev=>({...prev,[index]:mode==="correct"?String(origin.face):""}));
                  }}>
                  <option disabled value="">选择纠正或新尝试</option>
                  {origins[index].flatMap(o=>[
                    <option key={"c"+o.id} disabled={!o.valid} value={"correct:"+o.id}>纠正 · {o.valid?"d20 "+o.face:"旧骰损坏"} · {o.id.slice(0,8)}</option>,
                    <option key={"n"+o.id} value={"new:"+o.id}>新尝试 · {o.id.slice(0,8)}</option>
                  ])}
                </select>}
                <div className="es-settle-row-line">
                  <label><input type="checkbox" checked={!skipped} disabled={!!autoResults}
                    onChange={e=>setDeclined(e.target.checked ? declined.filter(i=>i!==index) : [...declined,index])}/>发动</label>
                  {provokers.length > 1 && !autoResults && (
                    <span className="es-oa-order">
                      <button onClick={() => moveOrder(pos, -1)} disabled={pos === 0} title="提前结算">
                        ▲
                      </button>
                      <button onClick={() => moveOrder(pos, 1)} disabled={pos === ordered.length - 1} title="延后结算">
                        ▼
                      </button>
                    </span>
                  )}
                  <span className="es-settle-row-name">{provokerName(p, ctx)} · {p.power.name}</span>
                  <span className="es-settle-row-dice">
                    <b>{res ? d20 : "?"}</b>
                    <span className="es-settle-row-plus">{fmtMod(p.power.attack ?? 0)}</span>
                    {res && (res.markedPenalty ?? 0) > 0 && <span className="es-settle-row-plus">{fmtMod(-(res.markedPenalty ?? 0))}</span>}
                  </span>
                  <span className="es-settle-row-arrow">→</span>
                  <span className="es-settle-row-total">{res ? total : "…"}</span>
                  <span className="es-settle-row-vs">vs {p.power.defense.toUpperCase()} {targetDefense(p, mover)}</span>
                  <span className={"es-settle-row-state " + (res ? (hit ? "hit" : "miss") : "")}>
                    {res ? (res.crit ? "⚡重击" : res.fumble ? "✗失手" : hit ? "命中" : "未命中") : skipped ? "放弃" : autoResolve ? "待掷" : "待填"}
                  </span>
                  {res && hit && dmg > 0 && <span className="es-settle-row-dmg">{dmg} 伤害</span>}
                  {res && res.applied && <span className="es-oa-applied">✓ 生效</span>}
                </div>
                {!autoResolve && !skipped && (
                  <div className="es-settle-row-edit">
                    <label>
                      d20
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={manualD20[index] ?? ""}
                        placeholder="1–20"
                        onChange={(e) => setManualD20((prev) => ({ ...prev, [index]: e.target.value }))}
                      />
                    </label>
                    <label>
                      伤害
                      <input
                        type="text"
                        value={manualDmg[index] ?? p.power.damageExpr}
                        placeholder={p.power.damageExpr || "点数"}
                        onChange={(e) => setManualDmg((prev) => ({ ...prev, [index]: e.target.value }))}
                      />
                    </label>
                  </div>
                )}
              </div>
            );
          })}
          {provokers.some((p) => p.dmNote) && (
            <div className="es-oa-dmnote">⚠ {provokers.find((p) => p.dmNote)?.dmNote}</div>
          )}
        </div>

        <div className="es-settle-actions">
          <div className="es-settle-actions-left">
            <button disabled={!!autoResults} className="es-settle-manual" onClick={() => onSkip()}>跳过（DM 裁决）</button>
          </div>
          <div className="es-settle-actions-right">
            <button className="es-settle-apply" onClick={apply} disabled={awaiting || duplicate || invalid || !selected.length}>
              {autoResolve && !autoResults ? "确认顺序并掷骰" : kind === "reaction" ? "应用反应" : "应用借机"}
              <kbd>Enter</kbd>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
  );
}

function provokerName(p: OAProvoker, ctx: TriggerCtx): string {
  return ctx.combatants.find((c) => c.cid === p.enemyCid)?.name ?? p.enemyCid;
}

function targetDefense(p: OAProvoker, mover: Combatant): number {
  return mover[p.power.defense];
}
