// 手动先攻：群内掷骰后直接录入每个参战者的先攻总值；确认后按总值从高到低排定顺序并开始第 1 轮。
import { useMemo, useState } from "react";
import type { Combatant } from "../types";
import { fmtMod } from "../engine";
import { initiativeOrder } from "../core/initiative";
import { tokenNumbers } from "./tokenNumbers";

export interface ManualInitValue {
  cid: string;
  total: number;
}

interface Props {
  combatants: Combatant[];
  onCancel: () => void;
  onConfirm: (values: ManualInitValue[]) => void;
}

export default function ManualInitiativeDialog({ combatants, onCancel, onConfirm }: Props) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const c of combatants) init[c.cid] = c.initResult != null ? String(c.initResult) : "";
    return init;
  });

  const [shared, setShared] = useState(false);
  const numbers = useMemo(() => tokenNumbers(combatants), [combatants]);
  const label = (c: Combatant) => c.name + (numbers.has(c.cid) ? " #" + numbers.get(c.cid) : "");
  function updateTotal(c: Combatant, value: string, group: boolean) {
    setValues((prev) => {
      const next = { ...prev, [c.cid]: value };
      if (group) {
        for (const other of combatants) {
          if (other.name === c.name) next[other.cid] = value;
        }
      }
      return next;
    });
  }
  const rows = combatants.map((c) => {
    const raw = (values[c.cid] ?? "").trim();
    const total = /^-?\d+$/.test(raw) ? Number(raw) : null;
    return { c, raw, total };
  });
  const ready = rows.length > 0 && rows.every((r) => Number.isSafeInteger(r.total));

  // 实时排序预览：与确认后的排序共用同一套规则（总值降序 → 先攻修正降序）
  const preview = useMemo(() => {
    if (!ready) return [];
    const byCid = new Map(rows.map((r) => [r.c.cid, r]));
    return initiativeOrder(rows.map((r) => ({ id: r.c.cid, initiative: r.total!, modifier: r.c.init }))).map((cid) => byCid.get(cid)!);
  }, [ready, rows]);

  const submit = () => {
    if (!ready) return;
    onConfirm(rows.map((r) => ({ cid: r.c.cid, total: r.total! })));
  };

  const focusNext = (el: HTMLInputElement) => {
    const next = el.closest(".es-manual-init-item")?.nextElementSibling?.querySelector("input");
    if (next instanceof HTMLInputElement) next.focus();
    else el.blur();
  };

  return (
    <div className="es-overlay" onClick={onCancel}>
      <div className="es-dialog es-manual-init" onClick={(e) => e.stopPropagation()}>
        <div className="es-dialog-head">
          <span className="es-dialog-title">手动录入先攻</span>
          <button className="es-dialog-close" onClick={onCancel}>×</button>
        </div>
        <div className="es-dialog-sub">
          在群里掷完骰后，把每个参战者的<strong>先攻总值</strong>填进来（总值 = 骰面 + 修正）。
          确认后按总值从高到低排定顺序，并从第 1 轮开始；平局时先攻修正高者先动。
        </div>
        <label className="es-dialog-sub">
          <input type="checkbox" role="switch" checked={shared} onChange={(e) => {
            const enabled = e.currentTarget.checked;
            setShared(enabled);
            if (enabled) {
              const seen = new Set<string>();
              for (const c of combatants) {
                if (seen.has(c.name) || !values[c.cid]) continue;
                seen.add(c.name);
                updateTotal(c, values[c.cid], true);
              }
            }
          }} />
          同名棋子统一先攻（开启时采用同名中首个已填总值）
        </label>
        <div className="es-manual-init-list">
          {rows.map(({ c, raw, total }) => (
            <label key={c.cid} className="es-manual-init-item">
              <span className={"es-manual-init-name" + (c.kind === "pc" ? " pc" : " monster")}>{label(c)}</span>
              <span className="es-manual-init-mod" title="该棋子的先攻修正">修正 {fmtMod(c.init)}</span>
              <input
                className={"es-manual-init-input" + (raw !== "" && total == null ? " invalid" : "")}
                type="number"
                step={1}
                inputMode="numeric"
                placeholder="总值"
                value={raw}
                autoFocus={c === combatants[0]}
                onChange={(e) => updateTotal(c, e.currentTarget.value, shared)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  if (ready) submit();
                  else focusNext(e.currentTarget);
                }}
              />
            </label>
          ))}
        </div>
        {ready && (
          <div className="es-manual-init-preview" title="确认后的回合顺序">
            <span>排序预览</span>
            {preview.map((r, i) => (
              <span key={r.c.cid} className={"es-manual-init-preview-item" + (r.c.kind === "pc" ? " pc" : "")}>
                {i + 1}. {label(r.c)} <b>{r.total}</b>
              </span>
            ))}
          </div>
        )}
        <div className="es-dialog-actions">
          <button className="es-btn-cancel" onClick={onCancel}>取消</button>
          <button
            className="es-btn-apply"
            disabled={!ready}
            title={ready ? "按总值从高到低排定先攻顺序" : "请填完所有参战者的先攻总值"}
            onClick={submit}
          >
            确定并排序
          </button>
        </div>
      </div>
    </div>
  );
}
