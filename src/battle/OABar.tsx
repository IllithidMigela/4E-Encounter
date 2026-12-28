// 选择和排序完成后才掷骰。手填值绑定原始序号，不随位置改变。
import { useMemo, useState } from "react";
import { planReactions, settleReactions } from "./reactionOrder";
import type { Combatant } from "../types";
import type { OAProvoker, OAResult, TriggerCtx } from "./triggers";
import { fmtMod } from "../engine";
import { effectiveStatsOf } from "./effectiveStats";
import { StatValue } from "./StatValue";
import { parseDiceExpr } from "../dice";
import {initialAttackBonus} from "../attackDamagePreview";
import {chooseHitDamage} from "./hitState";

import type {ProtectionChoice} from "./protection";
import {sameTeam} from "../engine";

import type {OADraft} from "./powerPause";

interface Props {
  restored?:OADraft;
  onDraft?:(draft:OADraft)=>void;
  onPause?:(draft:OADraft)=>Promise<boolean>;
  previewProtection?:(choice:Omit<ProtectionChoice,"reason">)=>string;
  onProtect?: (choice:ProtectionChoice)=>string | undefined;
  declared?:{after:number;limit:number};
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

export default function OABar({ restored,onDraft,onPause,previewProtection,declared,onProtect,kind, mover, provokers, ctx, autoResolve, enforceBudget, onApply, onSkip, onCancel }: Props) {
  // 受击反应由行动栈持有草稿。其他借机仍在面板内编辑。
  const [local,setLocal]=useState<OADraft>(()=>restored??{
    declined:[],autoResults:null,order:provokers.map((_,i)=>i),manualD20:{},manualDmg:{},
  });
  const draft=onDraft && restored ? restored : local;
  const {declined,autoResults,order,manualD20,manualDmg}=draft;
  const edit=(patch:Partial<OADraft>)=>(onDraft??setLocal)({...draft,...patch});

  const ordered = useMemo(
    () => order.map((i) => provokers[i]).filter((p): p is OAProvoker => !!p),
    [order, provokers],
  );
  function moveOrder(pos:number,dir:-1|1){
    const j=pos+dir;
    if(j<0 || j>=order.length)return;
    const next=[...order];
    [next[pos],next[j]]=[next[j],next[pos]];
    edit({order:next});
  }
  const plan = planReactions(provokers, order, declined);
  const selected = plan?.filter(x => !x.skipped) ?? [];
  const [rulings,setRulings]=useState<Record<number,boolean>>({});
  const choices=provokers.map((p,i)=>{
    const actor=ctx.combatants.find(c=>c.cid===p.enemyCid);
    return actor && chooseHitDamage(p.power,actor,mover,{...ctx,mode:kind==="reaction"?"normal":"opportunity"},rulings[i]);
  });
  const pending=!autoResults && selected.some(({index})=>choices[index]?.coverage==="partial");
  const duplicate = enforceBudget && new Set(selected.map(x=>x.p.enemyCid)).size !== selected.length;
  const invalid = pending || !autoResolve && selected.some(({index,p}) => {
    const face = Number(manualD20[index]);
    const expr = (manualDmg[index] ?? choices[index]?.expr ?? p.power.damageExpr ?? "").trim();
    return !Number.isInteger(face) || face < 1 || face > 20 ||
      (!!expr && !parseDiceExpr(expr));
  });
  const applied = autoResults?.filter(r => r.applied) ?? [];
  const anyHit = applied.length > 0;
  function apply() {
    if (!plan || invalid || duplicate || !selected.length) return;
    if (autoResults) return onApply(autoResults);
    const results = settleReactions(plan, mover, ctx, autoResolve ? undefined : {manualD20,manualDmg},kind,{},rulings);
    if (autoResolve) edit({autoResults:results});
    else onApply(results);
  }

  const [saving,setSaving]=useState(false);
  const [failed,setFailed]=useState(false);
  const [protecting,setProtecting]=useState(false);
  const [error,setError]=useState("");
  const byId=new Map(ctx.combatants.map(c=>[c.cid,c]));
  const powers=onProtect && !autoResults ? ctx.combatants.flatMap(owner=>
    owner.cid!==mover.cid && owner.pos && sameTeam(owner,mover,byId) ?
      owner.attacks.filter(p=>p.kind==="immediate").map(power=>({owner,power})) : []) : [];
  const [destination,setDestination]=useState<Omit<ProtectionChoice,"reason">>();
  function readChoice(form:HTMLFormElement){
    const values=new FormData(form);
    const entry=powers.find(p=>JSON.stringify([p.owner.cid,p.power.key])===values.get("power"));
    if(!entry)return;
    return {owner:entry.owner.cid,power:entry.power.key,x:Number(values.get("x"))-1,y:Number(values.get("y"))-1};
  }
  if(protecting && powers.length && onProtect) return <div className="es-overlay">
    <form className="es-dialog" role="dialog" aria-label="保护位移" style={{maxWidth:540,padding:20,display:"grid",gap:12}}
      onChange={event=>{setError("");setDestination(readChoice(event.currentTarget))}}
      onSubmit={event=>{
        event.preventDefault();
        const choice=readChoice(event.currentTarget);
        if(!choice || (destination && JSON.stringify(choice)!==JSON.stringify(destination))){
          setError("保护者或落点变化，请重新选择");return;
        }
        const reason=onProtect({...choice,reason:String(new FormData(event.currentTarget).get("reason")??"")});
        if(reason)setError(reason);
      }}>
      <strong>保护位移 · DM 裁决</strong>
      <span>仅处理保护 {mover.name} 的瞬移。请核对触发时机、距离和效果线。确认后消耗威能及启用的即时动作额度，重新检查原借机。</span>
      <select name="power" aria-label="保护威能">{powers.map(({owner,power},i)=>
        <option key={i} value={JSON.stringify([owner.cid,power.key])}>{owner.name} · {power.name} · {power.trigger}</option>)}</select>
      <label>落点列 <input type="number" required name="x" min={1} max={ctx.cols} defaultValue={(mover.pos?.x??0)+1}/></label>
      <label>落点行 <input type="number" required name="y" min={1} max={ctx.rows} defaultValue={(mover.pos?.y??0)+1}/></label>
      {destination && previewProtection && <output>{previewProtection(destination)}</output>}
      <input required name="reason" placeholder="填写裁决依据" aria-label="裁决依据"/>
      {error && <span role="alert">{error}</span>}
      <button type="submit">确认保护位移</button>
      <button type="button" onClick={()=>{setProtecting(false);setDestination(undefined);setError("")}}>返回借机</button>
    </form>
  </div>;

  if(saving)return <div className="es-overlay"><div className="es-dialog" role="status">正在保存裁决，请稍候…</div></div>;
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
            {kind==="reaction" && <small>原攻击伤害已结算，反应结束后继续处理附加效果。</small>}
            {declared && <small>原威能已用 {declared.after}/{declared.limit} 次，继续不重复扣次，中断不返还</small>}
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
            const enemy = byId.get(p.enemyCid);
            const attack = enemy && effectiveStatsOf(enemy,initialAttackBonus(p.power,enemy),{...p.power,opponent:mover}).attack;
            const defense = effectiveStatsOf(mover,0,{...p.power,opponent:enemy})[p.power.defense];
            const hit = res ? res.hit : false;
            return (
              <div key={index} className={"es-settle-row" + (res ? (hit ? " hit" : " miss") : "")}>
                <div className="es-settle-row-line">
                  <label><input type="checkbox" checked={!skipped} disabled={!!autoResults}
                    onChange={e=>edit({declined:e.target.checked ? declined.filter(i=>i!==index) : [...declined,index]})}/>发动</label>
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
                    <span className="es-settle-row-plus">{attack && <StatValue stat={attack} signed/>}</span>
                    {res && (res.markedPenalty ?? 0) > 0 && <span className="es-settle-row-plus">{fmtMod(-(res.markedPenalty ?? 0))}</span>}
                  </span>
                  <span className="es-settle-row-arrow">→</span>
                  <span className="es-settle-row-total">{res ? res.total : "…"}</span>
                  <span className="es-settle-row-vs">vs {p.power.defense.toUpperCase()} <StatValue stat={defense}/></span>
                  <span className={"es-settle-row-state " + (res ? (hit ? "hit" : "miss") : "")}>
                    {res ? (res.crit ? "⚡重击" : res.fumble ? "✗失手" : hit ? "命中" : "未命中") : skipped ? "放弃" : autoResolve ? "待掷" : "待填"}
                  </span>
                  {res && hit && dmg > 0 && <span className="es-settle-row-dmg">{dmg} 伤害</span>}
                  {res && res.applied && <span className="es-oa-applied">✓ 生效</span>}
                </div>
                {!skipped && choices[index]?.reason && <div>{res ? res.damageReason : choices[index]?.reason}
                  {!res && (choices[index]?.coverage || rulings[index]!==undefined) &&
                    <select aria-label="DM 裁决借机伤害条件" value={String(rulings[index]??"")}
                      onChange={e=>setRulings({...rulings,[index]:e.target.value==="true"})}>
                      <option disabled value="">请选择</option>
                      <option value="true">成立 · {p.power.damageReplacement?.expr}</option>
                      <option value="false">不成立 · {p.power.damageExpr}</option>
                    </select>}
                </div>}
                {p.opportunityReach && <small>威胁触及 {p.opportunityReach} 格 · 仅结算攻击与伤害，附带效果需 DM 裁决。{p.power.effectText}</small>}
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
                        onChange={(e) => edit({manualD20:{...manualD20,[index]:e.target.value}})}
                      />
                    </label>
                    <label>
                      伤害
                      <input
                        type="text"
                        value={manualDmg[index] ?? (choices[index]?.coverage ? "" : choices[index]?.expr??p.power.damageExpr)}
                        placeholder={choices[index]?.coverage ? "待 DM 裁决" : choices[index]?.expr || "点数"}
                        onChange={(e) => edit({manualDmg:{...manualDmg,[index]:e.target.value}})}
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

        {failed && <div role="alert">未能保存，请继续裁决，暂勿关闭。请检查是否已有暂停中的遭遇。</div>}
        <div className="es-settle-actions">
          <div className="es-settle-actions-left">
            {onPause && <button className="es-settle-manual" onClick={async()=>{
              setSaving(true);
              if(!await onPause(draft)){
                setSaving(false);setFailed(true);
              }
            }}>保存并暂停</button>}
            <button disabled={!!autoResults} className="es-settle-manual" onClick={() => onSkip()}>跳过（DM 裁决）</button>
          </div>
          <div className="es-settle-actions-right">
            <button className="es-settle-apply" onClick={apply} disabled={duplicate || invalid || !selected.length}>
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
