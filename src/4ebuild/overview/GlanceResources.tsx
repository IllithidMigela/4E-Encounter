import {useState} from "react";
// 速览页「资源追踪」：威能 / 专长 / 装备与魔法物品。
// 使用标记写回人物页同一份字段（powerUsed / equipmentUsed / featUsed），
// 因此在这里点掉的威能，在人物页对应槽位上同样是划斜线的「已使用」状态。
import type { Dispatch, SetStateAction } from "react";
import type { Entry } from "../data/types";
import { EQUIPMENT_SLOTS, equipUsedKey, type Character, type PowerSlots } from "../sheet/character";
import { magicItemDailyUses } from "../sheet/powerpoints";
import { itemLevels, enhancementBonusForLevel } from "../lib/levelprices";
import { POWER_COLORS, ITEM_COLOR, FEAT_COLOR } from "../lib/colors";
import EntryCard from "../sheet/EntryCard";
import { SmartHover } from "../sheet/SmartHover";
import type { GlanceData } from "./derive";
import { GlanceCounter, GlanceZone } from "./ui";
import { itemPowers } from "../../battle/pcPower";

export interface BattleUsage {
  counts: Record<string,number>;
  hover?: (p:Entry|null)=>void;
  values?: (p:Entry)=>React.ReactNode;
  restore: (key:string)=>void;
}

interface Props {
  char: Character;
  setChar: Dispatch<SetStateAction<Character>>;
  d: GlanceData;
  /** 遭遇模拟器注入：可使用该威能发起攻击（非速览场景缺省）。接收威能词条。 */
  onUsePower?: (p: Entry) => void;
  battleUsage?: BattleUsage;
}

// 与人物页威能面板同序、同色；随意威能无需追踪消耗
const SLOT_CATS: { key: keyof PowerSlots; label: string; color: string; track: boolean }[] = [
  { key: "atWill", label: "随意威能", color: POWER_COLORS.atWill, track: false },
  { key: "encounter", label: "遭遇威能", color: POWER_COLORS.encounter, track: true },
  { key: "daily", label: "每日威能", color: POWER_COLORS.daily, track: true },
  { key: "utility", label: "辅助威能", color: POWER_COLORS.utility, track: true },
  { key: "special", label: "种族/职业威能", color: POWER_COLORS.daily, track: true },
];

export const powerUsedKey = (cat: keyof PowerSlots, index: number) => cat + "-" + index;
// 装备使用标记键与人物页共用一份映射（见 sheet/character.ts），这里再导出，保持原有引用路径可用
export { equipUsedKey };

// 根据当前增强加值，从物品的多等级列表（如 "2 7 12 17 22 27"，对应 ＋1/＋2/＋3…）中反推出对应的单个物品等级
function levelForEnhance(itemLevel: string, enhance: number): number {
  const levels = itemLevels(itemLevel);
  if (!levels.length) return 0;
  const match = levels.find((lv) => enhancementBonusForLevel(lv) === enhance);
  return match ?? levels[Math.max(0, Math.min(enhance - 1, levels.length - 1))] ?? 0;
}

/** 专长的可用频率：从增益/特殊正文里识别「每次遭遇 / 每日」，用于短休、长休恢复与标签展示。 */
export function featUsageTag(f: Entry | undefined): "encounter" | "daily" | undefined {
  if (!f) return undefined;
  const text = (f.benefit ?? "") + " " + String(f.fields?.special ?? "");
  if (/每次遭遇|每遭遇|该遭遇一次/.test(text)) return "encounter";
  if (/每日|每天|一日一次/.test(text)) return "daily";
  return undefined;
}

export function GlancePowers({ char, setChar, d, onUsePower, battleUsage }: Props) {
  const groups = SLOT_CATS.map((c) => {
    const list = char.powerSlots[c.key]
      .map((id, i) => ({ id, i }))
      .filter((x): x is { id: string; i: number } => !!x.id);
    const used = list.filter((x) => char.powerUsed?.[powerUsedKey(c.key, x.i)]).length;
    return { ...c, list, used };
  });
  const tracked = groups.filter((g) => g.track);
  const totalTracked = tracked.reduce((s, g) => s + g.list.length, 0);
  const usedTracked = tracked.reduce((s, g) => s + g.used, 0);
  const empty = groups.every((g) => g.list.length === 0);

  function toggle(cat: keyof PowerSlots, index: number) {
    const key = powerUsedKey(cat, index);
    setChar((p) => {
      const used = { ...(p.powerUsed ?? {}) };
      if (used[key]) delete used[key];
      else used[key] = true;
      return { ...p, powerUsed: used };
    });
  }

  function resetCat(cat: keyof PowerSlots) {
    setChar((p) => {
      const used = { ...(p.powerUsed ?? {}) };
      for (const k of Object.keys(used)) if (k.startsWith(cat + "-")) delete used[k];
      return { ...p, powerUsed: used };
    });
  }

  return (
    <GlanceZone
      label="威能"
      className="z-pow"
      meta={empty ? undefined : <span className="gl-zone-hint">可用 {totalTracked - usedTracked}/{totalTracked}</span>}
    >
      {empty ? (
        <p className="hint">人物页尚未选择威能。选好之后，这里可以逐个点掉已经用出去的威能。</p>
      ) : (
        groups
          .filter((g) => g.list.length > 0)
          .map((g) => (
            <div key={g.key} className="gl-group">
              <div className="gl-group-head">
                <span className="gl-dot" style={{ background: g.color }} />
                <span className="gl-group-name">{g.label}</span>
                <span className="gl-group-count">{g.track ? g.list.length - g.used + " / " + g.list.length : "无限"}</span>
                {g.track && (
                  <button type="button" className="gl-mini-btn" title={"恢复全部" + g.label} disabled={g.used === 0} onClick={() => resetCat(g.key)}>↺</button>
                )}
              </div>
              <div className="gl-chips">
                {g.list.map(({ id, i }) => {
                  const p = d.powerMap.get(id);
                  const slotId=g.list.filter(x=>x.id===id).length>1?id+"#"+powerUsedKey(g.key,i):id;
                  const battleKey="pcp-"+slotId;
                  const spent=!!battleUsage?.counts[battleKey];
                  const used = spent || !!char.powerUsed?.[powerUsedKey(g.key, i)];
                  const name = p ? p.name : id;
                  // 攻击范围：优先顶层 range（官方/私设威能均会铺平），旧条目回退 fields.range
                  const range = p?.range ?? (p?.fields?.range as string | undefined);
                  // 遭遇内按槽位发起威能，手工标记单独保留。
                  const attackable = !!onUsePower && !!p;
                  const use=()=>p && onUsePower?.({...p,id:slotId});
                  return (
                    <SmartHover
                      key={i}
                      className={"gl-chip" + (used ? " used" : "") + (g.track || attackable ? "" : " static")}
                      popClass="gl-pop"
                      portal
                      onHover={battleUsage?.hover ? active=>battleUsage.hover?.(active && p ? {...p,id:slotId}:null) : undefined}
                      pop={p ? <EntryCard entry={p} /> : undefined}
                      title={attackable ? "使用 "+name : g.track ? (used ? "点击恢复：" + name : "点击标记已使用：" + name) : "随意威能，无需追踪消耗"}
                      onClick={() => onUsePower && p ? use() : g.track && toggle(g.key, i)}
                    >
                      <span className="gl-chip-dot" style={{ background: g.color }} />
                      <span className="gl-chip-name">{name}</span>
                      {p && battleUsage?.values?.({...p,id:slotId})}
                      {(p?.actionType || range) && (
                        <span className="gl-chip-sub">{[p?.actionType, range].filter(Boolean).join(" · ")}</span>
                      )}
                      {attackable && (g.track || spent) && <button type="button" title={spent?"恢复本次遭遇威能":"仅切换已用标记"} onClick={e=>{e.stopPropagation();if(spent)battleUsage?.restore(battleKey);else toggle(g.key,i)}}>{used?"恢复":"标记"}</button>}
                      {attackable && p && (
                        <button
                          type="button"
                          className="gl-chip-atk"
                          title="使用此威能"
                          onClick={(e) => {
                            e.stopPropagation();
                            use();
                          }}
                        >
                          ⚔
                        </button>
                      )}
                    </SmartHover>
                  );
                })}
              </div>
            </div>
          ))
      )}
    </GlanceZone>
  );
}

export function GlanceFeats({ char, setChar, d }: Props) {
  const rows = [
    ...char.featSlots.map((id, i) => ({ key: String(i), id, granted: false })).filter((x) => !!x.id),
    ...(char.classGrantedFeatIds ?? []).map((id) => ({ key: "g-" + id, id, granted: true })),
  ];
  const used = rows.filter((r) => char.featUsed?.[r.key]).length;

  function toggle(key: string) {
    setChar((p) => {
      const next = { ...(p.featUsed ?? {}) };
      if (next[key]) delete next[key];
      else next[key] = true;
      return { ...p, featUsed: next };
    });
  }

  return (
    <GlanceZone
      label="专长"
      className="z-feat"
      meta={rows.length === 0 ? undefined : <span className="gl-zone-hint">已用 {used}/{rows.length}</span>}
    >
      {rows.length === 0 ? (
        <p className="hint">人物页尚未选择专长。</p>
      ) : (
        <div className="gl-chips">
          {rows.map((r) => {
            const f = d.featMap.get(r.id);
            const tag = featUsageTag(f);
            const isUsed = !!char.featUsed?.[r.key];
            const name = f ? f.name : r.id;
            return (
              <SmartHover
                key={r.key}
                className={"gl-chip" + (isUsed ? " used" : "")}
                popClass="gl-pop"
                portal
                pop={f ? <EntryCard entry={f} /> : undefined}
                title={isUsed ? "点击恢复：" + name : "点击标记已使用：" + name}
                onClick={() => toggle(r.key)}
              >
                <span className="gl-chip-dot" style={{ background: FEAT_COLOR }} />
                <span className="gl-chip-name">{name}</span>
                {tag && <span className={"gl-chip-tag " + tag}>{tag === "encounter" ? "遭遇" : "每日"}</span>}
                {r.granted && <span className="gl-chip-sub">赠送</span>}
              </SmartHover>
            );
          })}
        </div>
      )}
    </GlanceZone>
  );
}

export function GlanceItems({ char, setChar, d, onUsePower, battleUsage }: Props) {
  const [choice,setChoice]=useState("");
  const fixed = char.equipmentSlots
    .map((id, i) => ({ id, i }))
    .filter((x): x is { id: string; i: number } => !!x.id)
    .map((x) => ({ key: equipUsedKey("fixed", x.i), id: x.id, slot: EQUIPMENT_SLOTS[x.i] ?? "装备", enhance: d.enhanceOf(x.i), kind: "fixed" as const }));
  const wondrous = char.wondrousSlots.map((id, i) => ({ id, i })).filter((x): x is { id: string; i: number } => !!x.id)
    .map((x) => ({ key: equipUsedKey("wondrous", x.i), id: x.id, slot: "奇物", enhance: 0, kind: "wondrous" as const }));
  const other = char.otherSlots.map((id, i) => ({ id, i })).filter((x): x is { id: string; i: number } => !!x.id)
    .map((x) => ({ key: equipUsedKey("other", x.i), id: x.id, slot: "其他", enhance: 0, kind: "other" as const }));
  const consumable = char.consumableSlots.map((id, i) => ({ id, i })).filter((x): x is { id: string; i: number } => !!x.id)
    .map((x) => ({ key: equipUsedKey("consumable", x.i), id: x.id, slot: "消耗品", enhance: 0, kind: "consumable" as const }));
  const companion = (char.companionSlots ?? []).map((id, i) => ({ id, i })).filter((x): x is { id: string; i: number } => !!x.id)
    .map((x) => ({ key: equipUsedKey("companion", x.i), id: x.id, slot: "魔宠与坐骑", enhance: 0, kind: "companion" as const }));
  const rows = [...fixed, ...wondrous, ...other, ...consumable, ...companion];
  const used = rows.filter((r) => char.equipmentUsed?.[r.key]).length;

  const dailyMax = magicItemDailyUses(char.level, char.milestones ?? 0);
  const dailyUsed = char.glance.itemDailyUsed;

  function toggle(key: string) {
    setChar((p) => {
      const next = { ...(p.equipmentUsed ?? {}) };
      if (next[key]) delete next[key];
      else next[key] = true;
      return { ...p, equipmentUsed: next };
    });
  }
  const setDaily = (n: number) => setChar((p) => ({ ...p, glance: { ...p.glance, itemDailyUsed: Math.max(0, Math.min(99, n)) } }));

  return (
    <GlanceZone
      label="装备与魔法物品"
      className="z-item"
      meta={rows.length === 0 ? undefined : <span className="gl-zone-hint">已用 {used}/{rows.length}</span>}
      actions={
        <GlanceCounter
          label="每日威能"
          title={"魔法物品每日威能：英雄层 1 次 / 典范层 2 次 / 传奇层 3 次，每达成一个里程碑再 +1（当前上限 " + dailyMax + " 次）"}
          value={dailyUsed + " / " + dailyMax}
          tone={dailyUsed >= dailyMax ? "accent" : "plain"}
          onDec={() => setDaily(dailyUsed - 1)}
          onInc={() => setDaily(dailyUsed + 1)}
        />
      }
    >
      {rows.length === 0 ? (
        <p className="hint">人物页尚未装备魔法物品。装备之后，这里可以记录哪件物品的每日威能已经用过。</p>
      ) : (
        <div className="gl-item-list">
          {rows.map((r) => {
            const it = d.itemMap.get(r.id);
            const actions=onUsePower && it ? itemPowers(it,d.powerMap) : [];
            const isUsed = !!char.equipmentUsed?.[r.key];
            const name = it ? it.name : r.id;
            return (
              <SmartHover
                key={r.key}
                className={"gl-item-row" + (isUsed ? " used" : "") + (choice===r.key?" active-options":"")}
                popClass="gl-pop"
                portal
                onHover={battleUsage?.hover ? active=>battleUsage.hover?.(active && actions.length===1?actions[0]:null) : undefined}
                pop={it ? <EntryCard entry={it} /> : undefined}
                title={actions.length?"选择威能发动，右侧按钮只标记使用":isUsed ? "点击恢复：" + name : "点击标记已使用：" + name}
                onClick={() => actions.length===1 ? onUsePower?.(actions[0]) : actions.length ? setChoice(choice===r.key?"":r.key) : toggle(r.key)}
              >
                <span className="gl-chip-dot" style={{ background: ITEM_COLOR }} />
                {actions.length>1 && choice!==r.key && <small>选择威能 ▾</small>}
                {(actions.length===1 || choice===r.key) && actions.map(action=><button type="button" key={action.id} title={action.name+" "+action.actionType}
                  style={{flexShrink:0,border:"1px solid currentColor",background:"transparent",color:"inherit",borderRadius:6,padding:"3px 6px"}}
                  onMouseEnter={()=>battleUsage?.hover?.(action)} onMouseLeave={()=>{if(actions.length>1)battleUsage?.hover?.(null)}}
                  onClick={e=>{e.stopPropagation();setChoice("");onUsePower?.(action)}}>{action.name.split(" · ").at(-1)} {battleUsage?.values?.(action)}</button>)}
                <span className="gl-item-slot">{r.slot}</span>
                <span className="gl-chip-name">{name}</span>
                {r.enhance > 0 && <span className="gl-item-enh">增强 +{r.enhance}</span>}
                {actions.filter(a=>battleUsage?.counts["pcp-"+a.id]).map(a=><button key={"restore"+a.id} type="button" title={"恢复"+a.name} onClick={e=>{e.stopPropagation();battleUsage?.restore("pcp-"+a.id)}}>恢复{a.usageZh}</button>)}
                {!actions.some(a=>battleUsage?.counts["pcp-"+a.id]) && actions.length>0 && <button type="button" title="仅切换物品已用标记" onClick={e=>{e.stopPropagation();toggle(r.key)}}>{isUsed?"恢复":"标记"}</button>}
                {it?.itemLevel && <span className="gl-chip-sub">L{levelForEnhance(it.itemLevel, r.enhance)}</span>}
              </SmartHover>
            );
          })}
        </div>
      )}
    </GlanceZone>
  );
}
