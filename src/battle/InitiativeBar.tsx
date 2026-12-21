// 先攻栏（顶栏）：未掷先攻时显示「投掷先攻 / 手动先攻 / 以突袭轮开始」按钮；掷过先攻后按钮消失、轮形先攻填满顶栏（当前行动者最大、越远越小、可见边缘贴合 1px）；右侧为「下一回合」按钮；点击条目联动棋子栏
import { useLayoutEffect, useMemo, useRef } from "react";
import { tokenNumbers } from "./tokenNumbers";
import type { Combatant } from "../types";
import { freshActionBudget } from "./resolve";
import { isDead } from "../engine";

interface Props {
  turnOrder: string[];
  turnIndex: number;
  round: number;
  combatants: Combatant[];
  canRoll: boolean;
  onRollInitiative: () => void;
  /** 手动录入先攻总值，确认后自动排序 */
  onManualInitiative: () => void;
  onSurprise: () => void;
  onSelectCombatant: (cid: string) => void;
  onEndTurn: () => void;
  /** 动作预算开关：关闭时动作槽不限预算 */
  autoActionBudget: boolean;
  /** 批 3-3c：手动死亡豁免 / 行动点 */
  onDeathSave: () => void;
  onToggleSlot: (cid:string,slot:import("./resolve").ActionSlot)=>void;
  onSpendActionPoint: () => void;
}

/** 当前行动者 index 到环形距离（取最短环距） */
function ringDist(i: number, cur: number, n: number): number {
  if (n <= 1) return 0;
  const d = Math.abs(i - cur) % n;
  return Math.min(d, n - d);
}

export default function InitiativeBar({ turnOrder, turnIndex, round, combatants, canRoll, onRollInitiative, onManualInitiative, onSurprise, onSelectCombatant, onEndTurn, autoActionBudget, onDeathSave, onToggleSlot, onSpendActionPoint }: Props) {
  const numbers = useMemo(() => tokenNumbers(combatants), [combatants]);
  const n = turnOrder.length;
  const queue = useRef<HTMLDivElement>(null);
  const current = turnOrder[turnIndex];
  useLayoutEffect(() => {
    const row = queue.current;
    if (!row || !n) return;
    const center = () => {
      const card = row.querySelector(".cur");
      if (!card) return;
      const rect = card.getBoundingClientRect();
      row.scrollLeft += rect.left + rect.width / 2 - row.getBoundingClientRect().left - row.clientWidth / 2;
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(row);
    return () => observer.disconnect();
  }, [current, n]);

  // 以当前行动者为中心的环形展开序列（每个角色出现一次，cur 居中；越远环距越大）
  const seq: { cid: string; dist: number }[] = [];
  if (n > 0) {
    const start = -Math.floor((n - 1) / 2);
    const end = Math.ceil((n - 1) / 2);
    for (let off = start; off <= end; off++) {
      const idx = ((turnIndex + off) % n + n) % n;
      seq.push({ cid: turnOrder[idx], dist: ringDist(idx, turnIndex, n) });
    }
  }

  return (
    <div className="es-initiative">
      {/* 未掷先攻（含突袭轮未开启）时显示准备按钮；掷过先攻后整行消失，先攻轮填满顶栏 */}
      {n === 0 && (
      <div className="es-init-top">
        <div className="es-init-actions">
          <button className="md-btn" onClick={onRollInitiative} disabled={!canRoll} title="所有参战者掷 d20+先攻 排序">
            <span className="material-symbols-outlined">casino</span> 投掷先攻
          </button>
          <button className="md-btn" onClick={onManualInitiative} disabled={!canRoll} title="手动录入每个参战者的先攻总值，确认后自动排序">
            <span className="material-symbols-outlined">edit_note</span> 手动先攻
          </button>
          <button className="md-btn" onClick={onSurprise} title="选择突袭者并进入突袭轮（后续里程碑）">
            <span className="material-symbols-outlined">hourglass_top</span> 以突袭轮开始
          </button>
        </div>
      </div>
      )}

      <div className="es-init-main">
        {/* 左侧对称占位：显示当前轮数（不可按），与右侧「下一回合」按钮等宽，使先攻轮相对整条顶栏居中 */}
        {n > 0 && (
          <button className="es-init-side" disabled title="当前轮数">
            第 {round} 轮
          </button>
        )}
        <div className="es-init-carousel" ref={queue}>
          {n === 0 ? (
            <div className="es-init-empty">未掷先攻 —— 地图上放置至少两名参战者后点「投掷先攻」「手动先攻」或「以突袭轮开始」</div>
          ) : (
            seq.map(({ cid, dist }) => {
              const c = combatants.find((x) => x.cid === cid);
              const number = numbers.get(cid);
              const isCur = cid === turnOrder[turnIndex];
              const scale = 1 / (1 + dist * 0.45);
              // 卡片在固定盒内做 transform:scale 缩放，盒内左右留白各为 (W-W·s)/2；
              // 用相等的负外边距补偿，使任意缩放卡的可见边缘都贴合到 flex gap（约 1px 描边）
              const pad = (86 * (1 - scale)) / 2;
              return (
                <button
                  key={cid}
                  data-cid={cid}
                  className={"es-init-item" + (isCur ? " cur" : "") + (c?.kind === "pc" ? " pc" : " monster")}
                  style={{ transform: `scale(${scale})`, marginLeft: -pad, marginRight: -pad }}
                  onClick={() => c && onSelectCombatant(c.cid)}
                  title={number ? `${c?.name} #${number}` : c?.name}
                >
                  {number && <span className="es-token-seq">{number}</span>}
                  <span className="es-init-name">{c?.name ?? cid}</span>
                  {c && (
                    <span className="es-init-hp">{c.rosterHidden ? "—" : c.hp <= 0 ? "死亡" : c.hp + "/" + c.maxHp}</span>
                  )}
                </button>
              );
            })
          )}
        </div>

        {n > 0 && (
          <button className="es-init-next" onClick={onEndTurn} title="结束当前行动者回合，进入下一位行动者">
            <span className="material-symbols-outlined">skip_next</span> 下一回合
          </button>
        )}
      </div>

      {/* 批 3-3a：当前行动者动作槽（标准/移动/次要）+ 行动点（强制移动/借机不消耗；关闭预算限制时仍可记录） */}
      {n > 0 &&
        (() => {
          const cur = combatants.find((c) => c.cid === turnOrder[turnIndex]);
          if (!cur) return null;
          const b = cur.actionBudget ?? freshActionBudget();
          const slots = [["standard","标准"],["move","移动"],["minor","次要"],["free","自由"],["immediate","反应"],["opportunity","借机"]] as const;
          const ap = typeof cur.actionPoints === "number" ? cur.actionPoints : 0;
          const dying = cur.kind === "pc" && cur.hp <= 0 && !isDead(cur);
          const dsFails = cur.deathSaveFails ?? 0;
          return (
            <>
              <div className="es-init-budget" title="当前行动者本回合剩余动作（替代规则：移动替标准、次要替移动；点击切换已用和可用，自由指自由攻击额度）">
                <span className="es-init-budget-label">动作槽</span>
                {slots.map(([slot,label])=>{
                  const ok=b[slot==="free"?"freeAttack":slot]!==false;
                  const hint=(ok?"标记已用":"恢复")+(slot==="free"?"自由攻击额度":label+"动作");
                  return <button type="button" key={slot} aria-label={hint} aria-pressed={!ok}
                    className={"es-action-slot "+(ok?"ok":"used")} style={{cursor:"pointer"}}
                    title={hint+(autoActionBudget?"":"（仅记录，不限制行动）")}
                    onClick={()=>onToggleSlot(cur.cid,slot)}>{label}</button>;
                })}
                <button
                  className={"es-init-budget-ap" + (ap > 0 && !cur.apUsedThisRound ? " ok" : "")}
                  onClick={onSpendActionPoint}
                  disabled={ap <= 0 || !!cur.apUsedThisRound}
                  title="行动点：花费 1 点获得一个额外标准动作（每回合最多一次；长休息后恢复 1 点）"
                >
                  行动点 ×{ap}
                </button>
              </div>
              {dying && (
                <div className="es-init-death" title="濒死：回合结束掷死亡豁免；9 或以下记一次失败，累计三次死亡，天然 20 有回复力时花费一次求生">
                  <span className={"es-init-death-fail" + (dsFails >= 2 ? " danger" : "")}>死亡豁免失败 {dsFails}/3</span>
                  <button className="es-act-btn danger" onClick={onDeathSave} title="手动掷一次死亡豁免（自动开关关闭时由 DM 点掷）">掷豁免</button>
                </div>
              )}
            </>
          );
        })()}
    </div>
  );
}
