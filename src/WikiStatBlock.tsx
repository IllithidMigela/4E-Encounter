import { isBloodied, isMinion } from "./core/rules/hp";
// 怪物属性块 · wiki 渲染 + 实时战斗数据（可操作）
// 输入为 TiddlyWiki 源码（rawText）：''标签'' → <strong>，{{$:/dnd/images/xxx}} → 图标
// 复刻 wiki 视觉：深橄榄标题条(#4D5C2D)、分类头(#70794D)、威能条(#C8C3B4)、米色数据行(#E6E7D6)
// 与原样渲染不同，本组件把属性块与 Combatant 实时状态绑定：
//  - HP 行显示实时 hp/maxHp/重伤/临时HP（调整模块已并入右栏「动态数据」表）
//  - AC/强韧/反射/意志/速度/先攻 显示实时值，点击即可就地编辑
//  - 威能行（bold bg-power）匹配对应 attack，hover 出 ⚔ 可发起瞄准攻击
//  - 标题行右侧提供移除参战者按钮
import { useMemo, useState } from "react";
import type { AttackOption, Combatant } from "./types";
import { monsterBlocks, stripTags } from "./monsterParse";
import { powerPayment } from "./battle/declaration";
import { effectiveStatsOf } from "./battle/effectiveStats";
import { PowerValues, StatValue } from "./battle/StatValue";
import { freqKindOf, freqShortLabel } from "./engine";

interface TitleBlock { type: "title"; cells: string[] }
interface SubtitleBlock { type: "subtitle"; cells: string[] }
interface StatBlock { type: "stat"; cells: string[] }
interface CatBlock { type: "category"; text: string }
interface PowerBlock { type: "power"; html: string; attack?: AttackOption }
interface DescBlock { type: "desc"; html: string; attack?: AttackOption }
type Block = TitleBlock | SubtitleBlock | StatBlock | CatBlock | PowerBlock | DescBlock;

/** {{$:/dnd/images/xxx}} 图标 → Material 图标 */
export const ICON_MAP: Record<string, string> = {
  aura: "blur_on",
  melee: "swords",
  meleebasic: "gavel",
  close: "explosion",
  area: "grid_on",
  range: "gps_fixed",
  rangebasic: "radio_button_checked",
};

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&nbsp;": " ",
  "&#39;": "'",
  "&apos;": "'",
};

/** wiki 统计行标签 → Combatant 实时字段（其余标签如豁免/技能/属性等保持原文只读） */
const STAT_MAP: Record<string, "ac" | "fort" | "ref" | "will" | "speed" | "init"> = {
  AC: "ac",
  强韧: "fort",
  反射: "ref",
  意志: "will",
  速度: "speed",
  先攻: "init",
};

function iconHtml(key: string): string {
  const icon = ICON_MAP[key] ?? "bolt";
  return `<span class="material-symbols-outlined wst-ico">${icon}</span>`;
}

/** TiddlyWiki 行内语法 → HTML：''x'' 加粗；{{$:/dnd/images/x}} 图标；解码实体 */
function convertInline(src: string): string {
  let s = src.replace(/\{\{\$:\/dnd\/images\/([a-zA-Z0-9_]+)\}\}/g, (_m, k: string) => iconHtml(k));
  s = s.replace(/''([^'']+)''/g, "<strong>$1</strong>");
  for (const [k, v] of Object.entries(ENTITIES)) s = s.split(k).join(v);
  return s;
}

function stripText(html: string): string {
  let s = html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "");
  for (const [k, v] of Object.entries(ENTITIES)) s = s.split(k).join(v);
  return s.trim();
}

/** 新卡按原文序号绑定。旧存档仅按完全一致的标题和出现次序回接，保留旧计次键。 */
function parseBlocks(raw: string, attacks: AttackOption[]): Block[] {
  const out: Block[] = [];
  const byOrdinal = new Map(attacks.filter(a=>a.monsterSource).map(a=>[a.monsterSource!.ordinal,a]));
  const legacy = attacks.filter(a=>!a.monsterSource);
  const bound = new Map<number, AttackOption>();
  for (const { cls, inner, ability, bodyOf } of monsterBlocks(raw)) {
    const spans = [...inner.matchAll(/<span>([\s\S]*?)<\/span>/g)].map((x) => x[1]);
    if (cls.includes("bg-category")) {
      out.push({ type: "category", text: stripText(inner) });
    } else if (cls.includes("bg-power")) {
      let attack: AttackOption | undefined;
      if (ability) {
        const { source, name, kind, roundLimit, freq, usageReview } = ability;
        attack = byOrdinal.get(source.ordinal);
        if (!attack && legacy.length) {
          const oldTitle = stripTags(inner).replace(/^\{\{[^}]*\}\}\s*/, "").split("✦")[0].trim();
          const index = legacy.findIndex(a=>a.name===name || a.name===oldTitle);
          if (index >= 0) {
            const [old] = legacy.splice(index,1);
            attack = { ...old, name, roundLimit, usageReview, freq: freq || old.freq,
              kind: old.triggerAction ? old.kind : kind };
          }
        }
        if (attack) bound.set(source.ordinal, attack);
      }
      out.push({ type: "power", html: convertInline(inner), attack });
    } else if (cls.includes("bg-title")) {
      const cells = spans.length ? spans.map(convertInline) : [convertInline(inner)];
      out.push({ type: cls.includes("font-size-h4") ? "title" : "subtitle", cells });
    } else if (cls === "description") {
      out.push({ type: "desc", html: convertInline(inner), attack: bodyOf && bound.get(bodyOf.source.ordinal) });
    } else if (spans.length) {
      out.push({ type: "stat", cells: spans });
    }
  }
  return out;
}

interface Props {
  round?: number;
  c: Combatant;
  onPatch: (patch: Partial<Combatant>) => void;
  onPreview?: (attack:AttackOption|null)=>void;
  onSelectAttack: (cid: string, attack: AttackOption) => void;
  onRemove: () => void;
  /** 只读模式：隐藏全部交互（移除/就地编辑/威能瞄准/充能），仅展示怪卡 */
  readOnly?: boolean;
  previewAttack?: (a: AttackOption) => void;
}

export default function WikiStatBlock({ c, round, onPatch, onPreview, onSelectAttack, onRemove, previewAttack, readOnly = false }: Props) {
  const blocks = useMemo(() => parseBlocks(c.rawText ?? "", c.attacks), [c.rawText,c.attacks]);
  const stats = effectiveStatsOf(c);
  // 当前就地编辑的字段键（ac/fort/ref/will/speed/init），null=无
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const startEdit = (k: string, v: number) => {
    setEditing(k);
    setDraft(String(v));
  };
  const commitEdit = (k: string) => {
    const n = Number(draft);
    if (!Number.isNaN(n)) onPatch({ [k]: n } as Partial<Combatant>);
    setEditing(null);
  };

  /** 可编辑数值：显示实时值，点击就地输入；只读模式下仅静态展示 */
  const field = (label: string, k: "ac" | "fort" | "ref" | "will" | "speed" | "init") =>
    readOnly ? (
      <span className="wst-fv" key={k}>
        <strong>{label}</strong>
        <span className="wst-val" title={label}>{k === "init" ? c[k] : <StatValue stat={stats[k]}/>}</span>
      </span>
    ) : editing === k ? (
      <span className="wst-fv" key={k}>
        <strong>{label}</strong>
        <input
          className="wst-edit"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commitEdit(k)}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") setEditing(null);
          }}
        />
      </span>
    ) : (
      <span className="wst-fv" key={k}>
        <strong>{label}</strong>
        <span className="wst-val" title={`点击编辑${label}基础值`} onClick={() => startEdit(k, c[k])}>
          {k === "init" ? c[k] : <StatValue stat={stats[k]}/>}
        </span>
      </span>
    );

  /** 单个统计 cell：含"生命值"则渲染 HP 行，否则逐字段绑定实时值/保持原文 */
  const statCell = (raw: string, idx: number) => {
    const text = stripText(raw);
    if (/生命值/.test(text)) {
      // 保留原有 1 HP 卡片的简写格式。
      const compactHp = c.maxHp === 1 || isMinion(c);
      const hpCls = c.hp <= 0 ? " dead" : (!compactHp && isBloodied(c)) ? " bloodied" : "";
      // HP 调整模块已并入右栏「动态数据」表，怪卡上仅展示实时值
      return (
        <span className="wst-hp" key={"hp" + idx}>
          <strong>生命值</strong>
          <span className={"wst-hp-val" + hpCls}>{c.hp}{!compactHp && <i className="wst-hp-max">/{c.maxHp}</i>}</span>
          {c.tempHp > 0 && <span className="wst-temp" title="临时生命">+{c.tempHp}</span>}
          {!compactHp && <span className="wst-bloodied">重伤 {c.bloodied}</span>}
        </span>
      );
    }
    // 普通统计 cell：按 ''标签'' 切分，已知字段绑定实时值，其余原文
    const parts = raw.split("''");
    const nodes: React.ReactNode[] = [];
    if (parts[0] && stripText(parts[0])) {
      nodes.push(<span key="pre" dangerouslySetInnerHTML={{ __html: convertInline(parts[0]) }} />);
    }
    for (let i = 1; i < parts.length; i += 2) {
      const label = parts[i];
      const valRaw = parts[i + 1] ?? "";
      if (label === "重伤" && isMinion(c)) continue;
      const k = STAT_MAP[label];
      if (k) {
        nodes.push(field(label, k));
      } else {
        nodes.push(<span key={"x" + i} dangerouslySetInnerHTML={{ __html: convertInline("''" + label + "''" + valRaw) }} />);
      }
    }
    return <span key={"c" + idx}>{nodes}</span>;
  };

  return (
    <div className="estk-wiki">
      {blocks.map((b, i) => {
        switch (b.type) {
          case "title": {
            // 标题拆两行：首行「中文名 + 等级（居右）」，次行「英文原名（缩小）+ 职位（居右）」
            // 原始标题第二格形如「26级 控制」「30级 强者 护卫」「魔宠」，数字等级与其余文本分开排版
            const roleCell = stripText(b.cells.slice(1).join(" "));
            const lvMatch = roleCell.match(/^(\d+\s*级)\s*(.*)$/);
            const levelText = lvMatch ? lvMatch[1].replace(/\s+/g, "") : "";
            const roleText = lvMatch ? lvMatch[2].trim() : roleCell;
            const enName = c.nameEn && c.nameEn !== c.name ? c.nameEn : "";
            return (
              <div className="wst-title wst-title--stacked" key={i}>
                <div className="wst-title-main">
                  <div className="wst-title-row">
                    <span className="wst-title-name">{c.name}</span>
                    {levelText && <span className="wst-title-level">{levelText}</span>}
                  </div>
                  {(enName || roleText) && (
                    <div className="wst-title-row wst-title-row--sub">
                      <span className="wst-title-en">{enName}</span>
                      {roleText && <span className="wst-title-role">{roleText}</span>}
                    </div>
                  )}
                </div>
                {!readOnly && <button className="wst-remove" onClick={onRemove} title="移除参战者">×</button>}
              </div>
            );
          }
          case "subtitle":
            return (
              <div className="wst-subtitle" key={i}>
                {b.cells.map((h, j) => <span key={j} dangerouslySetInnerHTML={{ __html: h }} />)}
              </div>
            );
          case "stat":
            return (
              <div className="wst-stat" key={i}>
                {b.cells.map((h, j) => statCell(h, j))}
              </div>
            );
          case "category":
            return <div className="wst-cat" key={i}>{b.text}</div>;
          case "power": {
            const atk = b.attack;
            const selectable = atk && atk.kind !== "trait";
            // 批 3-3c：威能频率计数——遭遇/每日/充能已用尽则禁用瞄准 + 充能手动重置按钮
            const fk = atk ? freqKindOf(atk.freq) : "atwill";
            const payment = atk && powerPayment(atk,c.powerUses,round ?? 1);
            const exhausted = payment?.status === "exhausted";
            const flabel = atk && [freqShortLabel(atk.freq), atk.roundLimit && ("每轮" + atk.roundLimit + "次")].filter(Boolean).join(" · ");
            return (
              <div
                key={i}
                className={"wst-power" + (((selectable && !readOnly) || (atk && previewAttack)) ? " wst-power--live" : "") + (exhausted ? " wst-power--used" : "")}
                onMouseEnter={()=>onPreview?.(atk??null)} onMouseLeave={()=>onPreview?.(null)}
                onClick={previewAttack && atk ? () => previewAttack(atk) : !readOnly && selectable && !exhausted ? () => onSelectAttack(c.cid, atk) : undefined}
                data-ability={atk?.monsterSource?.ordinal}
                title={atk?.usageReview ?? (!readOnly && selectable ? (exhausted && payment.scope === "round" ? "本轮次数已用尽" : exhausted ? `已用尽（${flabel}威能）` : atk.kind === "aura" ? "查看灵气范围" : `使用：${atk.name}`) : undefined)}
              >
                <span dangerouslySetInnerHTML={{ __html: b.html }} />
                {atk && ((atk.attack != null && !!stats.attack.delta) || (atk.damageExpr && !!stats.damage.delta)) &&
                  <span> · 当前 <PowerValues power={atk} stats={stats}/></span>}
                {flabel && <span className={"wst-freq" + (fk === "encounter" ? " enc" : fk === "daily" ? " daily" : fk === "recharge" ? " recharge" : "")}>{exhausted ? `${flabel}·已用` : flabel}</span>}
                {/* 批 3 收尾：解析质量徽标——partial=部分自动、manual=需裁决 */}
                {atk?.coverage === "partial" && <span className="wst-pcov partial" title="该威能已解析主体，部分效果需 DM 手动裁决">部分自动</span>}
                {atk?.opportunityReach && <span className="wst-pcov">已识别 · 借机 {atk.opportunityReach} 格</span>}
                {(atk?.usageReview || atk?.coverage === "manual") && <span className="wst-pcov manual" title={atk.usageReview ?? "请按原文裁决"}>需 DM 裁决</span>}
                {!readOnly && exhausted && payment.scope === "frequency" && fk === "recharge" && (
                  <button
                    className="wst-recharge"
                    title="充能重掷（DM 判定条件已满足时手动重置该威能）"
                    onClick={(e) => {
                      e.stopPropagation();
                      onPatch({ powerUses: { ...(c.powerUses ?? {}), [atk!.key]: 0 } });
                    }}
                  >
                    充能
                  </button>
                )}
                {!readOnly && selectable && atk.kind !== "aura" && !exhausted && <span className="wst-attack" title="用此威能在地图上点选目标">⚔</span>}
              </div>
            );
          }
          case "desc":
            return <div className="wst-desc" key={i} onMouseEnter={()=>onPreview?.(b.attack??null)}
              onMouseLeave={()=>onPreview?.(null)} dangerouslySetInnerHTML={{ __html: b.html }} />;
        }
      })}
    </div>
  );
}
