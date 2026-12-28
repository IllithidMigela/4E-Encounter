import ManualAttack,{ResponseList,tokenName} from "./battle/ManualAttack";
import {loadPowers,responseOptions,responseUnavailable,type PowerBook,type ResponsePick} from "./battle/manualResponses";
import {bonusExpression,chooseHitDamage,type HitContext} from "./battle/hitState";
import {burstDamageBonus,damageOnlyTarget} from "./battle/monsterAttack";
import {riderKey} from "./rollBranches";
import {damagePackets,sumDamage} from "./battle/damagePackets";
import { areaDamageBonus, damageRoll, type DamagePreview, referencedPlan, withSegmentDamage, submittedParts, initialAttackBonus, riderRoll, hitDamageTotal } from "./attackDamagePreview";
import {assignedSlots, segmentDice, splitSlots, planAttack, type PlannedAttack, type SegStats} from "./attackPlan";
import { recoverAttack } from "./rollBranches";
// 攻击结算条（底部固定、非模态，替代弹窗）——批1 核心 UI：
// 默认态只显示「目标 | d20+攻加+调整 → 总计 vs 防御 | 命中/未命中/重击/失手 | 伤害」+ 一个「应用」按钮；
// 右上角威能名+范围（点击展开原文）；调整折叠抽屉（8 情境调整值+伤害表达式+重掷+目标勾选，默认收起）；
// 目标行编辑（点行展开改骰值/伤害，近程/区域共享伤害标「共享」，整体重掷）；
// 「本次手动」单次跳过自动判定；Enter=应用、Esc=取消；应用后并入日志作为单个 undo 单元（App 侧保证）。
import { useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AttackOption, AttackSegment, Combatant, TargetResolution } from "./types";
import { DEFENSE_LABEL, CONDITION_LABEL, DAMAGE_TYPE_LABEL } from "./types";
import type { DamageType } from "./types";
import type { AutoSettings } from "./uiPrefs";
import { formatDiceParts, parseDiceExpr } from "./dice";
import { RollHistory, describeRoll, type RollEvent, type Take } from "./rollHistory";
import { fmtMod, parseRange, computeDamage } from "./engine";
import type { CoverLevel } from "./engine";
import { basicSituationalBonus, attackAdjustmentsOf } from "./battle/conditionRules";
import { effectiveStatsOf } from "./battle/effectiveStats";
import { StatValue } from "./battle/StatValue";

export interface AttackResolution {
  adjustments?:{
    waiveDamage?:boolean;
    modifiers:Record<string,boolean>;
    hits:Record<string,boolean>;
    segmentHits:Record<string,(boolean|undefined)[]>;
  };
  dice?: RollEvent[];
  attack: AttackOption;
  /** 首个目标的 d20（用于日志展示；逐目标值见 targets[i].roll） */
  d20: number | null;
  attackBonus: number;
  /** 情境调整值合计 */
  modTotal: number;
  total: number;
  targets: TargetResolution[];
  /** 命中目标伤害合计（近程/区域为共享伤害×命中数等） */
  damageTotal: number;
  damageParts: number[];
  damageExpr: string;
  rangeText: string;
  isEffect: boolean;
}

/** 万律书 · 攻击骰调整值（由 DM 勾选） */
const MODIFIERS: { key: string; label: string; value: number; tooltip?: string }[] = [
  { key: "combatAdv", label: "战斗优势", value: 2, tooltip: "对目标有战斗优势 +2" },
  { key: "prone", label: "攻击者倒地", value: -2, tooltip: "攻击者倒地 -2" },
  { key: "restrained", label: "攻击者束缚", value: -2, tooltip: "攻击者束缚 -2" },
  { key: "cover", label: "目标部分掩护", value: -2, tooltip: "目标有部分掩护 -2" },
  { key: "superCover", label: "目标超级掩护", value: -5, tooltip: "目标有超级掩护 -5" },
  { key: "conceal", label: "目标部分隐蔽", value: -2, tooltip: "目标有部分隐蔽（只适用于近战和远程）-2" },
  { key: "totalConceal", label: "目标全隐蔽", value: -5, tooltip: "目标有全隐蔽（只适用于近战和远程）-5" },
  { key: "targetProne", label: "目标倒地（远程）", value: -2, tooltip: "目标倒地：对非邻接的远程攻击视为 +2 防御 → 攻击 -2" },
  { key: "marked", label: "被标记（非来源）", value: -2, tooltip: "攻击者被标记：攻击非标记来源 -2" },
  { key: "maxRange", label: "最大射程", value: -2, tooltip: "最大射程（只适用于武器攻击）-2" },
  { key: "running", label: "奔跑", value: -5, tooltip: "攻击者正在奔跑（直到其下回合开始）-5" },
];

/** 效果型威能：已语义化的效果摘要（供结算条直接展示） */
function effectSummary(attack: AttackOption): string[] {
  // 顺序瞬移的对象、距离和附效需要一起展示，沿用下方的完整原文。
  if (attack.teleports) return [];
  const specs = attack.effectSpecs ?? [];
  if (specs.length === 0) return [];
  return specs.map((s) => {
    switch (s.kind) {
      case "removeFromPlay":
        return (s.removal?.subject==="source"?"使用者":"目标")+"除出游戏"+(s.removal?.review?"（需 DM 确认）":"");
      case "condition":
        return `状态：${s.condition ?? "?"}${s.saveOn ? "（豁免终止）" : ""}`;
      case "ongoing":
        return `持续伤害：${s.value ?? "?"} 点${s.type ? `（${s.type}）` : ""}${s.saveOn ? "（豁免终止）" : ""}`;
      case "push":
        return `推离 ${s.value ?? "?"} 格`;
      case "pull":
        return `拉近 ${s.value ?? "?"} 格`;
      case "slide":
        return `滑动 ${s.value ?? "?"} 格`;
      case "prone":
        return "击倒（倒地）";
      case "tempHp":
        return `临时生命 +${s.value ?? "?"}`;
      case "regeneration":
        return `再生 ${s.value ?? "?"}`;
      case "mark":
        return "被标记";
      case "teleport":
        return `传送 ${s.value ?? "?"} 格`;
      case "heal":
        return `恢复 ${s.value ?? "?"} 点生命`;
      case "grantCA":
        return `提供战斗优势${s.saveOn ? "（豁免终止）" : ""}`;
      case "buff":
        return s.label ?? `防御/攻击修正`;
      case "zone":
        return s.label ?? `区域/结界${s.duration ? `（${s.duration}）` : ""}`;
      case "move":
        return s.label ?? `移动效果${s.note ? `（${s.note}）` : ""}`;
      case "resist":
        return s.label ?? `临时抗力 ${s.value ?? "?"}`;
      case "prohibit":
        return s.label ?? "行动限制";
      case "hidden":
        return `${s.label ?? "隐形/隐蔽"}${s.duration ? `（${s.duration}）` : ""}${s.saveOn ? "（豁免终止）" : ""}`;
      case "transform":
        return s.label ?? "变形（改变形态）";
      case "removeCondition":
        return s.label ?? "行动恢复：回合结束移除自身状态";
      case "auraDamage":
        return `灵气触发伤害：${s.value ?? "?"} 点${s.type ? `（${s.type}）` : ""}${s.bloodiedValue ? `（重伤时 ${s.bloodiedValue}）` : ""}${s.trigger ? `（${s.trigger === "start" ? "回合开始" : s.trigger === "end" ? "回合结束" : "进入"}触发）` : ""}`;
      case "auraHeal":
        return `灵气触发治疗：${s.value ?? "?"} 点生命${s.targetBloodied ? "（目标重伤）" : ""}${s.trigger ? `（${s.trigger === "start" ? "回合开始" : "回合结束"}触发）` : ""}`;
      case "auraOngoing":
        return `灵气触发持续伤害：${s.value ?? "?"} 点${s.type ? `（${s.type}）` : ""}（豁免终止）${s.trigger ? `（${s.trigger === "start" ? "回合开始" : "回合结束"}触发）` : ""}${s.bloodiedOnly ? "（持有者重伤）" : ""}`;
      case "auraCondition":
        return `灵气触发状态：${s.condition ? CONDITION_LABEL[s.condition] : "?"}直到${s.expiryOwner ? "持有者" : "其"}下回合${s.expires === "start" ? "开始" : "结束"}${s.trigger ? `（${s.trigger === "start" ? "回合开始" : "回合结束"}触发）` : ""}`;
      case "manual":
        return `DM 裁决：${s.raw}`;
    }
  });
}

/** 批 3 · 伤害格子：显示「裸伤害」，当存在伤害修正时补充「→ 实扣 N」说明。
 * B4：同时显示伤害类型与伤害骰修正（骰值 + 修正），保证界面值与实扣同源。 */
function DmgCell({ eff, half }: { eff: { raw: number; eff: number; adj: string[]; type?: string; dmgMod?: number; absorbed?: number }; half?: boolean }) {
  const diff = eff.eff !== eff.raw;
  const typeLabel = eff.type ? DAMAGE_TYPE_LABEL[eff.type as DamageType] ?? eff.type : "";
  return (
    <span className="es-settle-row-dmg">
      {eff.raw} 伤害
      {eff.dmgMod ? `（骰 ${eff.raw - eff.dmgMod} ${fmtMod(eff.dmgMod)}）` : ""}
      {typeLabel ? ` ${typeLabel}` : ""}
      {half && !diff ? "（失手半伤）" : ""}
      {diff && (
        <span className="es-settle-row-adj">
          （{[...eff.adj, ...(eff.absorbed ? [`临时生命-${eff.absorbed}`] : [])].join(" · ")}→ 实扣 {eff.eff}）
        </span>
      )}
    </span>
  );
}

type ResponseContext=Pick<import("react").ComponentProps<typeof ManualAttack>,"current"|"ctx"|"onApply"|"pick"|"picking"> & {
  enforce:boolean;used?:ResponsePick[];
};
interface Props {
  battlefield?:HitContext;
  prior?:{id:string;dice:RollEvent[]};
  responses?:ResponseContext;
  review?:AttackResolution;
  segmentTargets?: readonly string[];
  attacker: Combatant;
  attack: AttackOption;
  /** 瞄准点选计算出的受影响目标（近战/远程为单目标） */
  targets: Combatant[];
  rangeText: string;
  /** 强制包含全部目标（目标词条为「每个/所有/全部」或区域内无数量词）：不可取消勾选 */
  locked?: boolean;
  /** 逐目标掩护等级（批 2-4）：auto.mods 打开时自动勾选部分/超级掩护调整值 */
  cover?: Record<string, CoverLevel>;
  /** P0-9：逐目标是否被夹击（由 App 用 flankingAllyOf 计算） */
  flanking?: Record<string, boolean>;
  /** P0-9：逐目标隐蔽等级（迷雾/隐形，由 App 计算；DM 可取消勾选） */
  conceal?: Record<string, "partial" | "total">;
  /** 自动化设置（批1：A 攻击判定组驱动本条的自动/手动形态） */
  auto: AutoSettings;
  /** 全员数据栏展开高度偏移（结算条固定于其上方） */
  rosterOpen?: boolean;
  onResolve: (r: AttackResolution) => void;
  onClose: () => void;
}

/** 单目标的 d20 掷骰结果 */
interface TargetRoll {
  roll: number;
  isCrit: boolean;
  isFumble: boolean;
}

/** 近程/区域：全体共享一次伤害骰（行首标「共享」） */
function FaceInput({value,commit}:{value?:number;commit:(v:number)=>void}){
  return <input key={value??"empty"} style={{width:56}} type="number" min={1} max={20}
    placeholder="1–20" defaultValue={value??""}
    onKeyDown={e=>{
      if(e.key==="Enter"){e.preventDefault();e.stopPropagation();e.currentTarget.blur();}
    }}
    onBlur={e=>{
      const v=e.currentTarget.valueAsNumber;
      if(Number.isInteger(v)&&v>=1&&v<=20){
        if(v!==value)commit(v);
      }else e.currentTarget.value=String(value??"");
    }}/>;
}

export default function AttackDialog(props:Props) {
  const [replay,setReplay]=useState(false);
  const options=props.attack.segmentOptions;
  const [picks,setPicks]=useState<number[]>(()=>props.targets.map(()=>-1));
  const [chosen,setChosen]=useState<number[]|undefined>(props.review?.dice?.[0]?.selectedSegments);
  const plan = useMemo(()=>planAttack(props.attack, props.attacker.attacks, props.targets.length,chosen),
    [props.attack, props.attacker.attacks, props.targets.length,chosen]);
  if (options && !chosen) {
    const valid=picks.length===props.attack.multiHits && new Set(picks).size===picks.length &&
      picks.every(i=>options[i]?.stats);
    return <div className="es-settlebar" style={{bottom:props.rosterOpen?"var(--es-roster-h, 176px)":0}}>
      <div className="es-settlebar-main">
        <div className="es-settle-head"><strong>{props.attack.name} · 每个目标选择不同的攻击</strong>
          {props.attack.noOpportunity && <span>不引发借机攻击</span>}</div>
        <div className="es-settle-rows">
          {props.targets.map((t,n)=><label key={t.cid} style={{display:"flex",alignItems:"center",gap:12,padding:6}}>
            第 {n+1} 段 · {t.name}
            <select aria-label={"第"+(n+1)+"段攻击"} value={picks[n]}
              onChange={e=>setPicks(picks.map((p,i)=>i===n?Number(e.target.value):p))}>
              <option value={-1}>选择攻击</option>
              {options.map((o,i)=><option key={i} value={i} disabled={!o.stats || (picks.includes(i) && picks[n]!==i)}>
                {i+1} · {o.label}{!o.stats?"（交 DM）":""}</option>)}
            </select>
            {!props.attacker.rosterHidden && options[picks[n]]?.raw}
          </label>)}
        </div>
        <div className="es-settle-actions">
          <span>标有「交 DM」的选项请取消后按原文裁决，尚未扣费。</span>
          <button className="es-settle-cancel" onClick={props.onClose}>取消</button>
          <button className="es-settle-apply" disabled={!valid} onClick={()=>setChosen(picks)}>确认选招并掷骰</button>
        </div>
      </div>
    </div>;
  }
  const prior=JSON.stringify(props.prior?.dice[0]?.selectedSegments)===JSON.stringify(chosen)?props.prior:undefined;
  if(typeof plan==="string")return <div role="alert" style={{position:"fixed",bottom:20,left:"10%",right:"10%",zIndex:9999,background:"#202638",color:"white",padding:18}}>
    <strong>无法结算多段攻击</strong> {plan} <button onClick={props.onClose}>取消</button>
  </div>;
  return <AttackPanel key={replay?props.prior?.id:"new"} {...props} prior={prior} attack={plan} originalAttack={props.attack}
    onResolve={r=>props.onResolve(chosen?{...r,dice:r.dice?.map(e=>({...e,selectedSegments:chosen}))}:r)}
    replay={replay?props.prior:undefined} switchReplay={()=>setReplay(v=>!v)}/>;
}

const emptyMap={};
function AttackPanel({ battlefield,prior,replay,switchReplay,responses,review, segmentTargets, attacker, originalAttack, attack, targets, rangeText, locked = false, cover = emptyMap, flanking = emptyMap, conceal = emptyMap, auto, rosterOpen = false, onResolve, onClose }: Props & {attack:PlannedAttack; originalAttack:AttackOption;replay?:Props["prior"];switchReplay:()=>void}) {
  const A = auto.attack;
  const showDefense = (cid:string, label:string, value:number) => {
    const target = targets.find(c=>c.cid===cid);
    if (target?.rosterHidden) return "—";
    const key = (["ac","fort","ref","will"] as const).find(k=>DEFENSE_LABEL[k]===label);
    const stat = target && key && effectiveStatsOf(target,0,{...attack,opponent:attacker})[key];
    return stat?.effective === value ? <StatValue stat={stat}/> : value;
  };
  // 任一关键环节关闭自动 → 本次默认进手动模式（结算条展开输入项）；「本次手动」按钮也可随时切入
  const [manual, setManual] = useState<boolean>(!A.roll || !A.hit || !A.damage || !A.mods);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(manual);
  const [dmgText, setDmgText] = useState("");
  const [checked, setChecked] = useState<Set<string>>(new Set());
  // 召唤兽「你的等级 + N」：攻加值需手填，默认取 0
  const [bonus, setBonus] = useState(review?.attackBonus ?? initialAttackBonus(attack,attacker));
  const [bonusText, setBonusText] = useState(String(bonus));
  // 攻击射程类型（倒地战斗优势/隐蔽/副手等规则的适用判断）
  const rangeType = useMemo(() => parseRange(attack.range).type, [attack.range]);
  // 可由棋子状态确定性推导的情境调整值：自动模式打开时自动勾选（仍可手动取消）
  // P0-8/P0-9：条件规则、夹击、标记、隐蔽统一走 battle/conditionRules（单一事实表）。
  const [overrides,setOverrides]=useState<Record<string,boolean>>(review?.adjustments?.modifiers??{});
  const byTarget=useMemo(()=>{
    const selected=targets.filter(t=>checked.has(t.cid));
    const input={attacker,targets:selected,rangeType,flanking,conceal};
    const marked=attackAdjustmentsOf(input).parts.some(p=>p.key==="marked");
    const forRange=(t:Combatant,range:string)=>{
      const power=range===attack.range ? attack : {...attack,range};
      const keys=new Set<string>();
      if(A.mods){
        if(auto.life.condMods){
          for(const p of attackAdjustmentsOf({...input,rangeType:parseRange(range).type,targets:[t]}).parts)
            if(p.key!=="marked" || marked)keys.add(p.key);
        }
        if(cover[t.cid]==="superior")keys.add("superCover");
        if(cover[t.cid]==="partial")keys.add("cover");
      }
      const parts=MODIFIERS.filter(m=>overrides[m.key]??keys.has(m.key));
      const combatAdvantage=parts.some(p=>p.key==="combatAdv");
      const {attack:advAttack,damage}=basicSituationalBonus(attack.conditionalBasic,combatAdvantage,t);
      if (advAttack) parts.push({key:"nimbleBlade",label:"灵巧之刃",value:advAttack});
      const stats=effectiveStatsOf(attacker,bonus,{...power,opponent:t});
      const defense=effectiveStatsOf(t,0,{...power,opponent:attacker});
      const pending=new Set([...(attacker.rosterHidden ? [] : [...stats.attack.pending??[],...stats.damage.pending??[]]),
        ...(t.rosterHidden ? [] : defense[attack.defense].pending??[])]);
      const bonusExpr=bonusExpression(attack,attacker,t,combatAdvantage);
      return {cid:t.cid,name:t.name,parts,damage,stats,defense,pending,combatAdvantage,bonusExpr,total:parts.reduce((v,m)=>v+m.value,0)};
    };
    return selected.map(t=>{
      const base=forRange(t,attack.range);
      const perRange=new Map([[attack.range,base]]);
      for (const {range} of attack.referenceSegments??[])
        if (!perRange.has(range)) perRange.set(range,forRange(t,range));
      return {...base,segment:(index:number)=>perRange.get(attack.referenceSegments?.[index]?.range??attack.range)??base};
    });
  },[targets,checked,attacker,rangeType,flanking,conceal,cover,A.mods,auto.life.condMods,overrides,attack,bonus]);
  const modCount=(key:string)=>byTarget.filter(t=>t.parts.some(m=>m.key===key)).length;
  // 每个目标独立的 d20 掷骰（自动模式打开即掷；手动模式留空由 DM 填）
  const [rolls, setRolls] = useState<Record<string, TargetRoll>>({});
  // 手动模式：DM 手填的 d20 值（覆盖自动掷骰）
  // 手动模式：逐目标伤害输入 / 共享伤害输入 / 命中覆盖
  const [book] = useState(()=>review?.dice?.length ? recoverAttack(review.dice) : replay?recoverAttack(replay.dice):new RollHistory());
  const [take,setTake] = useState<Take>("new");
  const attackKey = (cid:string,n=1) => JSON.stringify(["攻击",cid,n]);
  const damageKey = (cid:string,n=1) => JSON.stringify(["伤害",cid,n]);
  const sharedKey = JSON.stringify(["共享伤害"]);
  const previousAmount=(key:string)=>{
    const event=book.current(key);
    return event?.operation==="amount" ? String(event.total) : "";
  };
  const [dmgManual, setDmgManual] = useState<Record<string, string>>(()=>Object.fromEntries(targets.map(c=>[c.cid,previousAmount(damageKey(c.cid))])));
  const [sharedManual, setSharedManual] = useState(()=>previousAmount(sharedKey));
  const [hitOverride, setHitOverride] = useState<Record<string, boolean>>(review?.adjustments?.hits??{});
  // 目标行编辑展开的 cid（null = 收起）
  const [rowEdit, setRowEdit] = useState<string | null>(null);
  // 伤害骰预览：独立伤害逐命中目标掷一次；共享伤害全体掷一次（重击取最大）
  type DmgRoll = DamagePreview;
  const [dmgRolls, setDmgRolls] = useState<{ byTarget: Record<string, DmgRoll>; shared: DmgRoll | null;
    riders:Record<string,ReturnType<typeof riderRoll>> } | null>(null);
  // 重掷伤害骰的版本号：递增即重新掷骰
  const [dmgVer, setDmgVer] = useState(0);

  const workingAttack = attack;
  const isEffect = workingAttack.attack === null && !workingAttack.attackVar;
  const hasEffectDamage=isEffect && !!workingAttack.effectDamage;
  const burstBonus=useMemo(()=>burstDamageBonus(workingAttack,battlefield),[workingAttack,battlefield]);
  const independentDmg = rangeType === "melee" || rangeType === "ranged" || rangeType === "none";

  // 多重攻击段数（条件多重：仅当威能只以一个生物为目标时触发）
  const effHits = useMemo(() => {
    if (isEffect) return 1;
    const mh = workingAttack.multiHits ?? 0;
    if (mh <= 1) return 1;
    if (workingAttack.multiCond && (review ? !review.targets.some(t=>t.segments?.length) : checked.size !== 1)) return 1;
    return mh;
  }, [isEffect, workingAttack, checked, review]);
  const allocation = useMemo(()=>{
    if (segmentTargets) return assignedSlots(targets.map(t=>t.cid),effHits,segmentTargets,review?.targets);
    if (effHits <= 1 || !attack.multiSplit) return undefined;
    const slot = splitSlots(review?.targets,effHits);
    if (!slot) return null;
    const rows = new Map<string,number[]>();
    for (const [i,target] of targets.entries()) {
      const index = slot(target.cid,i);
      if (index >= effHits) return null;
      rows.set(target.cid,[index]);
    }
    return rows;
  },[segmentTargets,targets,effHits,review,attack.multiSplit]);

  /** 每段统计（effHits>1 时生效）：引用多重取各段引用数据；同威能多次各段同统计 */
  const segPlan = useMemo<SegStats[] | null>(() => {
    if (effHits <= 1) return null;
    if (workingAttack.segRefs) return referencedPlan(workingAttack.segRefs.slice(0, effHits),workingAttack.damageExpr,dmgText)
      .map(s=>({...s,attackBonus:initialAttackBonus(
        {...workingAttack,attack:s.attackBonus,bloodiedAttack:s.bloodiedAttack},attacker)}));
    return Array.from({ length: effHits }, () => ({
      attackBonus: workingAttack.bloodiedAttack===undefined ? initialAttackBonus(workingAttack,attacker) : bonus,
      defense: workingAttack.defense,
      damageExpr: dmgText,
      additionalDamage:workingAttack.additionalDamage,damageReplacement:workingAttack.damageReplacement,
      critExpr: workingAttack.critExpr, rollCritical:workingAttack.rollCritical, criticalFrom:workingAttack.criticalFrom,
    }));
  }, [effHits, workingAttack, dmgText,attacker,bonus]);

  // 多重攻击：逐目标逐段的 d20 掷骰（打开即掷，目标/段数变化取前 N 段）
  const [segRolls, setSegRolls] = useState<Record<string, TargetRoll[]>>({});
  // 手动模式：逐段 d20 输入 / 命中覆盖 / 伤害输入
  const [segHitOverride, setSegHitOverride] = useState<Record<string, (boolean | undefined)[]>>(review?.adjustments?.segmentHits??{});
  const [segDmgManual, setSegDmgManual] = useState<Record<string, string[]>>(()=>Object.fromEntries(targets.map(c=>
    [c.cid,Array.from({length:attack.multiHits??1},(_,i)=>previousAmount(damageKey(c.cid,i+1)))]))); 
  // 多重攻击：逐段自动伤害骰（重掷通过 dmgVer 触发）
  const [segDmg, setSegDmg] = useState<Record<string, DmgRoll[]>>({});


  // 打开即掷骰（自动）：每个目标独立掷一次 d20；多重攻击逐段预掷
  useEffect(() => {
    setChecked(new Set(attack.recipients?[]:targets.map((c) => c.cid)));
    if (isEffect) {
      if (hasEffectDamage) setDmgText(workingAttack.damageExpr);
      return;
    }
    setDmgText(review?.damageExpr??workingAttack.damageExpr);
    const initialFace=(key:string)=>A.roll ? book.read(key,"1d20")?.total : book.current(key)?.total;
    const r: Record<string, TargetRoll> = {};
    const maxHits = workingAttack.multiHits ?? 1;
    const seg: Record<string, TargetRoll[]> = {};
    const roll = (cid:string,i:number) => {
      const key=attackKey(cid,i+1);
      const d = A.roll && workingAttack.attackRoll?.keep==="either"
        ? book.either(key).selected?.total : initialFace(key);
      if (d === undefined) return;
      const face = {roll:d,isCrit:d===20,isFumble:d===1};
      if (i===0) r[cid]=face;
      if (maxHits>1) (seg[cid] ??= [])[i]=face;
    };
    if (allocation) {
      for (const {cid,index} of segmentDice(allocation)) roll(cid,index);
    } else if (allocation !== null) {
      for (const c of targets) for (let i=0; i<maxHits; i++) roll(c.cid,i);
    }
    setRolls(r);
    if (maxHits > 1) setSegRolls(seg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // P0-8：已挂载效果的攻击骰/伤害骰修正与情境调整一并进入计算（可在抽屉看到来源）
  const stats = byTarget.length===1 ? byTarget[0].stats : effectiveStatsOf(attacker,bonus);
  const effectAtkMod = stats.attack.delta;
  const effectDmgMod = stats.damage.delta;
  /** 进入命中判定的调整值合计（情境 + 效果），同时写进 TargetResolution.modTotal 供日志追溯 */
  const totalMod = (byTarget[0]?.total??0) + (byTarget[0]?.stats.attack.delta??effectAtkMod);
  // 自动调整来源说明（B4：所有自动修正都能在结算条看到来源）
  const autoAdj={parts:byTarget.flatMap(t=>[
    ...t.parts.map(m=>({label:t.name+" "+m.label+" "+fmtMod(m.value)})),
    ...(t.damage && A.damage ? [{label:t.name+" 条件伤害 "+fmtMod(t.damage)}] : []),
    ...Array.from(t.pending,label=>({label:t.name+" "+label})),
  ])};
  const halfOnMiss = attack.halfDamageOnMiss === true;
  // 单个目标的命中判定（d20 可由 DM 编辑/覆盖）；多重攻击逐段独立判定
  const targetResults: TargetResolution[] = useMemo(() => {
    if (isEffect) return workingAttack.effectDamage
      ? targets.filter(c=>checked.has(c.cid)).map(c=>damageOnlyTarget(c,0)) : [];
    return targets
      .filter((c) => checked.has(c.cid))
      .map((c, ti) => {
        const totalMod=byTarget[ti].total+byTarget[ti].stats.attack.delta;
        const targetStats = byTarget[ti].defense;
        // 多重攻击：逐段独立掷骰
        if (effHits > 1 && segPlan) {
          const indices = allocation === undefined ? segPlan.map((_,i)=>i) : allocation?.get(c.cid) ?? [];
          const segments: AttackSegment[] = indices
            .map((gi): AttackSegment | null => {
              const sp = segPlan[gi];
              const r = segRolls[c.cid]?.[gi];
              const rollVal = r?.roll;
              if (rollVal === undefined) return null; // 手动模式尚未填 d20
              const isCrit = A.critFail && (r ? r.isCrit : rollVal === 20);
              const isFumble = A.critFail && (r ? r.isFumble : rollVal === 1);
              const row=byTarget[ti].segment(gi);
              const segmentMod=row.total+row.stats.attack.delta;
              const segTotal = rollVal + sp.attackBonus + segmentMod;
              const defVal = row.defense[sp.defense].effective;
              let hit = isCrit || (!isFumble && segTotal >= defVal);
              const ov = segHitOverride[c.cid]?.[gi];
              if (ov !== undefined) hit = ov;
              return {
                n: gi + 1,
                label: sp.label,
                damageType:sp.damageType, effectSpecs:attack.monsterSource ? sp.effectSpecs : undefined,
                roll: rollVal,
                attackBonus: sp.attackBonus,
                modTotal: segmentMod,
                total: segTotal,
                hit,
                crit: hit && A.critFail && rollVal >= (sp.criticalFrom??20),
                fumble: !hit && isFumble,
                damage: 0, // 在 dmgResults 中填充
                damageParts: [],
                defense: defVal,
                defenseLabel: DEFENSE_LABEL[sp.defense],
              };
            })
            .filter((x): x is AttackSegment => x !== null);
          if (segments.length === 0) return null; // 手动模式尚未填任何段
          const s0 = segments[0];
          return {
            cid: c.cid,
            name: c.name,
            hit: segments.some((x) => x.hit),
            crit: segments.some((x) => x.crit),
            fumble: segments.some((x) => x.fumble),
            roll: s0.roll,
            attackBonus: s0.attackBonus,
            modTotal: s0.modTotal,
            total: s0.total,
            damageTotal: 0, // 在 dmgResults 中填充
            defense: s0.defense,
            defenseLabel: s0.defenseLabel,
            segments,
          };
        }
        const r = rolls[c.cid];
        const rollVal = r?.roll;
        if (rollVal === undefined) return null; // 手动模式尚未填 d20
        const isCrit = A.critFail && (r ? r.isCrit : rollVal === 20);
        const isFumble = A.critFail && (r ? r.isFumble : rollVal === 1);
        const total = rollVal + bonus + totalMod;
        const defVal = targetStats[attack.defense].effective;
        let hit = isCrit || (!isFumble && total >= defVal);
        if (hitOverride[c.cid] !== undefined) hit = hitOverride[c.cid];
        return {
          cid: c.cid,
          name: c.name,
          hit,
          crit: hit && A.critFail && rollVal >= (attack.criticalFrom??20),
          fumble: !hit && isFumble,
          roll: rollVal,
          attackBonus: bonus,
          modTotal: totalMod,
          total,
          damageTotal: 0, // 在 dmgResults 中填充
          defense: defVal,
          defenseLabel: DEFENSE_LABEL[attack.defense],
        };
      })
      .filter((t): t is TargetResolution => t !== null);
  }, [isEffect, targets, checked, rolls, bonus, byTarget, effectAtkMod, attack.defense, hitOverride, effHits, segPlan, allocation, segRolls, segHitOverride, workingAttack, A.critFail, attacker, rangeType]);

  const hitTargets = useMemo(() => targetResults.filter((t) => t.hit), [targetResults]);
  // 命中键（含多段逐段命中状态）：作为自动伤害骰的触发依赖
  const segHitKey = targetResults
    .map((t) => `${t.cid}:${t.segments ? t.segments.map((s) => (s.crit ? "C" : s.hit ? "H" : "M")).join("") : t.crit ? "C" : t.hit ? "H" : "M"}`)
    .join("|");
  const text = dmgText.trim();

  const rollKey=(cid:string,crit:boolean,n?:number)=>crit
    ? JSON.stringify(independentDmg || n ? ["重击伤害",cid,n??1] : ["共享重击伤害"])
    : independentDmg || n ? damageKey(cid,n) : sharedKey;

  /** 需要掷伤害的目标：命中者 + （失手半伤时）未命中者 */
  const [waive,setWaive]=useState(review?.adjustments?.waiveDamage??false);
  const waiveDamage=!!attack.optionalDamage && waive && hitTargets.length>0;
  const damageTargets = useMemo(
    () => waiveDamage ? [] : (halfOnMiss ? targetResults : hitTargets),
    [waiveDamage,halfOnMiss, targetResults, hitTargets],
  );

  // 每段在掷伤害前读取同一份战场，复核时沿用原段号。DM 明改全局表达式时沿用原覆盖规则。
  const [rulings,setRulings]=useState<Record<string,boolean>>({});
  const choices=useMemo(()=>{
    const out=new Map<string,ReturnType<typeof chooseHitDamage> & {base:string;other:string;n?:number;cid:string}>();
    if (text!==workingAttack.damageExpr) return out;
    for (const t of damageTargets) {
      const target=targets.find(c=>c.cid===t.cid)!;
      const add=(plan:Pick<AttackOption,"damageExpr"|"damageReplacement">,n?:number)=>{
        if (!plan.damageReplacement) return;
        const key=damageKey(t.cid,n);
        const row=byTarget.find(row=>row.cid===t.cid)!;
        const combatAdvantage=(n ? row.segment(n-1) : row).combatAdvantage;
        const context=battlefield && {...battlefield,combatAdvantage};
        out.set(key,{...chooseHitDamage(plan,attacker,target,context,rulings[key]),
          cid:t.cid,n,base:plan.damageExpr,other:plan.damageReplacement.expr});
      };
      if (t.segments && segPlan) {
        for (const s of t.segments) if (s.hit || halfOnMiss) add(segPlan[s.n-1],s.n);
      } else add(workingAttack);
    }
    return out;
  },[text,workingAttack,damageTargets,targets,segPlan,attacker,battlefield,rulings,halfOnMiss,byTarget]);
  const pendingDamage=[...choices.values()].some(c=>!c.expr);
  const autoDamage = A.damage && burstBonus!==undefined && !!parseDiceExpr(text);

  // 自动掷伤害（auto.damage 开启时）
  useLayoutEffect(() => {
    if (pendingDamage || !autoDamage || damageTargets.length === 0) {
      setDmgRolls(null);
      setSegDmg({});
      return;
    }
    if (effHits > 1 && segPlan) {
      // 多段：逐目标逐段独立掷伤害
      const byT: Record<string, DmgRoll[]> = {};
      for (const t of damageTargets) {
        if (!t.segments) continue;
        byT[t.cid] = [];
        for (const sg of t.segments) {
          if (!sg.hit && !halfOnMiss) continue;
          const expr = segPlan[sg.n - 1]?.damageExpr ?? text;
          if (!expr) continue;
          const plan=segPlan[sg.n-1];
          const damageExpr=choices.get(damageKey(t.cid,sg.n))?.expr??expr;
          byT[t.cid][sg.n-1] = damageRoll({...plan,damageExpr},sg.crit,
            value=>book.read(rollKey(t.cid,sg.crit,sg.n),value));
          const extra=sg.hit && riderRoll(plan,sg.crit,false,
            (value,index)=>book.read(riderKey(t.cid,sg.n,index),value)?.total);
          if (extra && extra.type) byT[t.cid][sg.n-1].additionalDamage={...extra,type:extra.type};
        }
      }
      setDmgRolls(null);
      setSegDmg(byT);
      return;
    }
    const rollsById:Record<string,DmgRoll>={};
    const riders:Record<string,ReturnType<typeof riderRoll>>={};
    let shared:DmgRoll|null=null;
    for (const t of damageTargets) {
      const damageExpr=choices.get(damageKey(t.cid))?.expr??text;
      const base=areaDamageBonus(workingAttack,damageExpr) && !t.crit ? text : damageExpr;
      const roll=damageRoll({...workingAttack,damageExpr:base},t.crit,
        value=>book.read(rollKey(t.cid,t.crit),value));
      if(t.hit) riders[t.cid]=riderRoll(workingAttack,t.crit,!!flanking[t.cid],
        (expr,index)=>book.read(riderKey(t.cid,1,index),expr)?.total,
        text===workingAttack.damageExpr ? byTarget.find(row=>row.cid===t.cid)?.bonusExpr : undefined);
      if (independentDmg || t.crit) rollsById[t.cid]=roll;
      else shared=roll;
    }
    setDmgRolls({byTarget:rollsById,shared,riders});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choices,pendingDamage,segHitKey, text, independentDmg, isEffect, dmgVer, autoDamage, effHits, segPlan, halfOnMiss, damageTargets,flanking,byTarget]);

  /** 逐目标最终伤害（自动骰 / 手动输入；未命中=0，失手半伤=半数）。
   * B1：命中后在「骰值」上加入攻击者伤害骰修正（effectDmgMod），再交给目标侧管线。 */
  const previewTargets = useMemo(() => targetResults.map(t=>{
    if(!t.segments || !segPlan) {
      const extra=autoDamage && t.hit && dmgRolls?.riders[t.cid];
      const {combatAdvantage,bonusExpr}=byTarget.find(x=>x.cid===t.cid)!;
      const damageReason=waiveDamage ? "选择不造成伤害" : t.hit && attack.damagePerCreature
        ? burstBonus===undefined ? "缺少爆发中心，需手填含附伤总值" : "爆发内生物附伤 +"+burstBonus
        : t.hit && bonusExpr && text===attack.damageExpr
        ? "条件附伤 "+bonusExpr+(extra?"（+"+extra.value+"）":"") : choices.get(damageKey(t.cid))?.reason;
      return {...t,damageReason,combatAdvantage,fixedMiss:!t.hit && attack.fixedMissDamage!==undefined,...(extra && extra.type ? {additionalDamage:{...extra,type:extra.type}} : {})};
    }
    const row=byTarget.find(x=>x.cid===t.cid)!;
    return {...t,combatAdvantage:row.combatAdvantage,segments:t.segments.map(s=>{
      const n=s.n-1;
      const effectDmgMod=row.segment(n).stats.damage.delta;
      const raw=Number(segDmgManual[t.cid]?.[n]);
      const choice=choices.get(damageKey(t.cid,s.n));
      const plan=choice?{...segPlan[n],damageExpr:choice.expr??""}:segPlan[n];
      return withSegmentDamage({...s,damageReason:choice?.reason},plan,halfOnMiss,autoDamage,effectDmgMod,
        segDmg[t.cid]?.[n], Number.isSafeInteger(raw) && raw>=0 ? raw : 0);
    })};
  }),[choices,targetResults,segPlan,segDmg,segDmgManual,halfOnMiss,autoDamage,byTarget,dmgRolls,attack.fixedMissDamage,waiveDamage,text,attack.damageExpr,attack.damagePerCreature,burstBonus]);
  const dmgResults: Record<string, number> = useMemo(() => {
    const out: Record<string, number> = {};
    if (!text) return out;
    // 表达式无法解析时退化为手动伤害，避免应用被卡死

    const manualOf = (cid: string): number => {
      const raw = independentDmg ? dmgManual[cid] : sharedManual;
      const v = Number(raw);
      return text && Number.isSafeInteger(v) && v>=0 ? v : 0;
    };
    const baseOf=(t:TargetResolution)=>
      (independentDmg || t.crit ? dmgRolls?.byTarget[t.cid] : dmgRolls?.shared)?.total??0;
    for (const t of previewTargets) {
      if(t.segments) {
        out[t.cid] = t.segments.reduce((sum,s)=>sum+(s.fullDamage??s.damage),0);
        continue;
      }
      if (t.fixedMiss) {
        out[t.cid]=workingAttack.fixedMissDamage!;
        continue;
      }
      const row=byTarget.find(x=>x.cid===t.cid)!;
      const expr=choices.get(damageKey(t.cid))?.expr;
      const delta=expr && !t.crit ? areaDamageBonus(workingAttack,expr) : 0;
      const effectDmgMod=isEffect ? 0 : row.stats.damage.delta;
      if (t.hit) {
        const base=autoDamage ? baseOf(t)+effectDmgMod+row.damage+(burstBonus??0) : manualOf(t.cid);
        out[t.cid]=hitDamageTotal(workingAttack,waiveDamage,base+delta,autoDamage ? dmgRolls?.riders[t.cid]?.value : 0);
        continue;
      }
      if (halfOnMiss) {
        const base = autoDamage
          ? baseOf(t) + effectDmgMod
          : manualOf(t.cid);
        out[t.cid] = Math.max(0,base+delta); // 失手半伤在抗力、易伤之后计算
        continue;
      }
      out[t.cid] = 0;
    }
    return out;
  }, [byTarget, isEffect, previewTargets, autoDamage, dmgManual, sharedManual, independentDmg, text, dmgRolls, damageTargets, segPlan, segDmg, segDmgManual, halfOnMiss, effectDmgMod, workingAttack,choices,waiveDamage,burstBonus]);

  // 批 3 · 伤害修正：复用 engine.computeDamage 对每个命中/半伤目标做「类型→抗力/易伤/免疫→虚弱/虚体」结算，
  // 在结算条直接显示「裸伤害 → 实扣」；与 App 实际应用共用同一函数与同一组参数（B1）。
  const effDamage = useMemo<Record<string, { raw: number; eff: number; adj: string[]; type?: string; dmgMod?: number; absorbed?: number }>>(() => {
    const weakened = attacker.conditions.includes("weakened");
    const noMod = !auto.life.damageMods;
    const out: Record<string, { raw: number; eff: number; adj: string[]; type?: string; dmgMod?: number; absorbed?: number }> = {};
    for (const t of previewTargets) {
      const type = t.segments?.[0]?.damageType ?? workingAttack.damageType;
      const raw = dmgResults[t.cid] ?? 0;
      const effectDmgMod=isEffect ? 0 : byTarget.find(x=>x.cid===t.cid)!.stats.damage.delta;
      const applies = raw > 0 && (t.hit || halfOnMiss || t.fixedMiss);
      const target = targets.find((x) => x.cid === t.cid);
      if (!applies || !target) {
        out[t.cid] = { raw, eff: raw, adj: [], ...(type ? { type } : {}) };
        continue;
      }
      const packets = damagePackets({...t,damageTotal:raw,halfAfterMods:!t.hit && halfOnMiss}, target);
      if (!packets.length) {
        out[t.cid] = { raw, eff: 0, adj: ["杂兵失手免伤"] };
        continue;
      }
      const r=sumDamage(packets
        .map(packet=>computeDamage(target,packet.damageTotal,{type:packet.damageType ?? workingAttack.damageType,weakened,noMod,halfAfterMods:packet.halfAfterMods})));
      const adj: string[] = [];
      if (r.immune) adj.push("免疫");
      if (r.resisted > 0) adj.push(`抗性-${r.resisted}`);
      if (r.vulnBonus > 0) adj.push(`易伤+${r.vulnBonus}`);
      if (r.weakenedHalf) adj.push("虚弱减半");
      if (r.insubHalf) adj.push("虚体减半");
      if (r.halfAfterMods) adj.push("失手半伤");
      // B4：临时生命吸收后才是实际扣血（与 dealDamage 顺序一致）
      const absorbed = Math.min(Math.max(0, target.tempHp ?? 0), r.actual);
      out[t.cid] = {
        raw,
        eff: Math.max(0, r.actual - absorbed),
        adj,
        ...(type ? { type } : {}),
        ...(effectDmgMod ? { dmgMod: effectDmgMod } : {}),
        ...(absorbed > 0 ? { absorbed } : {}),
      };
    }
    return out;
  }, [previewTargets, dmgResults, targets, workingAttack.damageType, attacker, auto.life.damageMods, halfOnMiss, byTarget]);

  const previewTotal = useMemo(() => {
    if (isEffect) return null;
    return targetResults.reduce((s, t) => s + (effDamage[t.cid]?.eff ?? dmgResults[t.cid] ?? 0), 0);
  }, [isEffect, targetResults, dmgResults, effDamage]);

  function toggleMod(k:string){
    const enable=modCount(k)!==byTarget.length;
    const peer:Record<string,string>={cover:"superCover",superCover:"cover",conceal:"totalConceal",totalConceal:"conceal"};
    setOverrides(prev=>({...prev,[k]:enable,...(enable && peer[k]?{[peer[k]]:false}:{})}));
  }

  const toggleTarget = (cid: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(cid)) next.delete(cid);
      else next.add(cid);
      return next;
    });

  const audit=book.history();
  const [ruling,setRuling]=useState("");
  const [replacement,setReplacement]=useState("");
  function setFace(cid:string,n:number,v:number,reroll=false) {
    if (!Number.isInteger(v)||v<1||v>20) return;
    const key=attackKey(cid,n);
    const roll=reroll ? book.reroll(key,take,ruling.trim()||"DM 授权重掷").total : book.input(key,v).total;
    displayFace(cid,n,roll);
  }
  function displayFace(cid:string,n:number,roll:number){
    const item={roll,isCrit:roll===20,isFumble:roll===1};
    if(n===1)setRolls(prev=>({...prev,[cid]:item}));
    setSegRolls(prev=>{
      const arr=[...(prev[cid]??[])];arr[n-1]=item;
      return {...prev,[cid]:arr};
    });
  }
  function activeDamageKeys(cid?:string) {
    const keys=new Set<string>();
    const includeRiders=(target:string,n:number,count=1)=>{
      for (let i=0;i<count;i++) keys.add(riderKey(target,n,i));
    };
    for(const t of damageTargets){
      if(cid && t.cid!==cid)continue;
      if(t.segments){
        for(const sg of t.segments) if(sg.hit || halfOnMiss) {
          keys.add(rollKey(t.cid,sg.crit,sg.n));
          if (sg.hit && !sg.crit && segPlan?.[sg.n-1]?.additionalDamage)
            includeRiders(t.cid,sg.n,segDmg[t.cid]?.[sg.n-1]?.additionalDamage?.parts?.length);
        }
      } else {
        keys.add(rollKey(t.cid,t.crit));
        if(t.hit && !t.crit && dmgRolls?.riders[t.cid]) includeRiders(t.cid,1,dmgRolls.riders[t.cid]?.parts?.length);
      }
    }
    return [...keys].filter(key=>book.current(key)?.parts.length);
  }
  function rerollDamage(cid?:string) {
    for(const key of activeDamageKeys(cid))book.reroll(key,take,ruling.trim()||"DM 授权重掷伤害");
    setDmgVer(v=>v+1);
  }
  const amounts=new Map<string,string>();
  if(text && !autoDamage){
    for(const t of damageTargets){
      if(t.segments){
        for(const sg of t.segments)if((sg.hit||halfOnMiss) && segPlan?.[sg.n-1]?.damageExpr)
          amounts.set(damageKey(t.cid,sg.n),segDmgManual[t.cid]?.[sg.n-1]??"");
      }else if(independentDmg)amounts.set(damageKey(t.cid),dmgManual[t.cid]??"");
      else amounts.set(sharedKey,sharedManual);
    }
  }
  const missingAmount=[...amounts.values()].some(v=>!/^[0-9]+$/.test(v.trim()) || !Number.isSafeInteger(Number(v)));
  const invalidSlots = allocation === null;
  const incomplete = pendingDamage || invalidSlots || missingAmount || !isEffect && targets.filter(c=>checked.has(c.cid)).some(c=>{
    if(effHits===1)return !rolls[c.cid];
    if(allocation) return allocation.get(c.cid)!.some(index=>!segRolls[c.cid]?.[index]);
    return segPlan?.some((_,j)=>!segRolls[c.cid]?.[j]);
  });
  const apply = () => {
    if(incomplete)return;
    if (isEffect && !hasEffectDamage) {
      const effTargets = targets.filter((c) => checked.has(c.cid));
      onResolve({
        attack:originalAttack,
        d20: null,
        attackBonus: 0,
        modTotal: 0,
        total: 0,
        targets: effTargets.map((c) => ({
          cid: c.cid,
          name: c.name,
          hit: true,
          crit: false,
          fumble: false,
          roll: 0,
          attackBonus: 0,
          modTotal: 0,
          total: 0,
          damageTotal: 0,
          defense: effectiveStatsOf(c,0,{...attack,opponent:attacker})[attack.defense].effective,
          defenseLabel: DEFENSE_LABEL[attack.defense],
        })),
        damageTotal: 0,
        damageParts: [],
        damageExpr: "",
        rangeText,
        isEffect: true,
      });
      return;
    }
    for(const [key,raw] of amounts){
      const [, ,n]=JSON.parse(key);
      const expr=choices.get(key)?.expr ?? segPlan?.[n-1]?.damageExpr ?? text;
      book.amount(key,Number(raw),"DM 手填伤害 · "+expr+(halfOnMiss?"（失手按原值折半）":""));
    }
    const res = previewTargets.map((t) => {
      const dmg = dmgResults[t.cid] ?? 0;
      return { ...t, damageTotal: dmg, half: !t.hit && halfOnMiss && dmg > 0,halfAfterMods: !t.hit && halfOnMiss && !t.segments };
    });
    onResolve({
      attack:originalAttack,
      d20: isEffect ? null : res[0]?.roll ?? null,
      adjustments:{modifiers:overrides,hits:hitOverride,segmentHits:segHitOverride,waiveDamage},
      dice: book.history().map(e=>({...e,actor:attacker.cid,power:attack.key,branch:replay?.id??review?.dice?.[0]?.branch,choice:replay?"correct":review?.dice?.[0]?.choice})),
      attackBonus: bonus,
      modTotal: totalMod,
      total: res[0]?.total ?? 0,
      targets: res,
      damageTotal: res.reduce((s, t) => s + t.damageTotal, 0),
      damageParts: autoDamage ? submittedParts(res,independentDmg,halfOnMiss,dmgRolls) : [],
      damageExpr: text,
      rangeText,
      isEffect,
    });
  };

  const [reply,setReply]=useState<ResponsePick>();
  const [collapsed,setCollapsed]=useState(false);
  const [library,setLibrary]=useState<PowerBook>();
  const enabled=!!responses && !isEffect;
  useEffect(()=>{if(enabled)void loadPowers().then(setLibrary)},[enabled]);
  const possible=useMemo(()=>!responses || isEffect?[]:responseOptions(attacker,originalAttack,
    targetResults.flatMap(t=>(t.segments??[t]).map(s=>({cid:t.cid,result:s.crit?"重击":s.hit?"命中":"未命中"}))),
    responses.ctx.combatants,responses.current,library,responses.ctx),
    [responses,isEffect,attacker,originalAttack,targetResults,library]);
  const responder=responses?.ctx.combatants.find(c=>c.cid===reply?.cid);
  // 键盘：Enter=应用、Esc=取消
  useEffect(() => {
    if(reply && responder)return;
    const onKey = (e: KeyboardEvent) => {
      if(e.key==="Enter" && e.target instanceof HTMLButtonElement)return;
      if (e.key === "Enter") {
        e.preventDefault();
        apply();
      } else if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply, onClose,reply,responder]);

  const anyHit = targetResults.some((t) => t.hit);
  const anyCrit = targetResults.some((t) => t.crit);
  const allHit =
    targetResults.length > 0 && targetResults.every((t) => (t.segments ? t.segments.every((s) => s.hit) : t.hit));
  // 命中段数 / 总段数（多段时逐段计数，单段=目标数）
  const hitSegCount = targetResults.reduce(
    (s, t) => s + (t.segments ? t.segments.filter((x) => x.hit).length : t.hit ? 1 : 0),
    0,
  );
  const totalSegCount = targetResults.reduce((s, t) => s + (t.segments ? t.segments.length : 1), 0);
  const effCount = isEffect ? targets.filter((c) => checked.has(c.cid)).length : 0;
  const dmgInvalid = !isEffect && dmgText.trim() !== "" && !parseDiceExpr(dmgText.trim());
  // 表达式无法解析：自动展开抽屉，展示手动伤害输入，避免应用被卡死
  useEffect(() => {
    if (dmgInvalid || burstBonus===undefined) setDrawerOpen(true);
  }, [dmgInvalid,burstBonus]);
  const settleTone = isEffect ? "effect" : anyCrit ? "crit" : allHit ? "hit" : anyHit ? "mixed" : targetResults.length === 0 ? "none" : "miss";
  const summary = effectSummary(attack);
  const barTone = settleTone;
  const hasResponses=!!responses && possible.length>0;
  const showResponses=hasResponses && !collapsed;
  const barRef=useRef<HTMLDivElement>(null);
  // 可能响应单独成板：贴到结算条右侧，不参与结算条的尺寸计算（不撑大原窗口）
  const [respBox,setRespBox]=useState<{left:number;bottom:number;width:number;stacked:boolean}>();
  useLayoutEffect(()=>{
    if(!showResponses){setRespBox(undefined);return;}
    const bar=barRef.current;
    if(!bar || typeof window==="undefined")return;
    const place=()=>{
      const r=bar.getBoundingClientRect();
      const width=Math.min(332,Math.max(270,innerWidth*0.32));
      const gap=10;
      // 右侧空间够就贴右摆放，不够就叠到结算条上方
      let next:{left:number;bottom:number;width:number;stacked:boolean};
      if(r.right+gap+width<=innerWidth-8){
        next={left:r.right+gap,bottom:Math.max(8,innerHeight-r.bottom),width,stacked:false};
      }else{
        const left=Math.max(8,r.left);
        next={left,bottom:innerHeight-r.top+gap,width:Math.max(240,Math.min(r.width,innerWidth-8-left)),stacked:true};
      }
      setRespBox(prev=>prev&&prev.left===next.left&&prev.bottom===next.bottom&&prev.width===next.width&&prev.stacked===next.stacked?prev:next);
    };
    place();
    const ro=typeof ResizeObserver!=="undefined"?new ResizeObserver(place):null;
    ro?.observe(bar);
    window.addEventListener("resize",place);
    return ()=>{ro?.disconnect();window.removeEventListener("resize",place)};
  },[showResponses]);

  // 选中待裁决响应后切到该威能的结算面板。必须留在全部 Hook 之后：
  // 放在前面会跳过下方 Hook，触发 "Rendered fewer hooks than expected" 整页白屏。
  if(responses && responder && reply?.power){
    const p=reply.power,all=responses.ctx.combatants;
    const effect=p.attack===null && !p.attackVar;
    return <ManualAttack {...responses} source={responder} actor={tokenName(responder,all)}
      parent={attacker.name+" · "+attack.name} all={all} attack={p} preset={effect?"0":undefined}
      targets={[all.find(c=>c.cid===reply.targetId)??(effect?responder:attacker)]}
      onClose={()=>setReply(undefined)} onApply={(entries,picks,nested)=>{
        responses.onApply(entries,picks,nested??reply);
        if(!nested)setReply(undefined);
      }}/>;
  }

  const responsePanel=showResponses && responses && respBox && typeof document!=="undefined" && createPortal(
    <div className={"es-response-panel"+(respBox.stacked?" stacked":"")}
      style={{left:respBox.left,bottom:respBox.bottom,width:respBox.width}}>
      <div className="es-response-head">
        <strong>可能响应 · {possible.length}</strong>
        <button type="button" onClick={()=>setCollapsed(true)} title="收起可能响应">收起</button>
      </div>
      <div className="ff-body auto-responses">
        <ResponseList all={responses.ctx.combatants} possible={possible} book={library} setReply={setReply}
          disabled={(p,c)=>responseUnavailable(p,c,responses.enforce,responses.used)}/>
      </div>
    </div>,document.body);

  return (
    <>
    <div
      ref={barRef}
      className={"es-settlebar"+(hasResponses?" has-response-panel":"") + (barTone !== "mixed" && barTone !== "none" ? " " + barTone : "")}
      style={{ bottom: rosterOpen ? "var(--es-roster-h, 176px)" : 0 }}
    >
      <div className="es-settlebar-main">
        {/* 顶部：威能名 + 范围 + 原文展开 + 状态 */}
        <div className="es-settle-head">
          <button
            className="es-settle-power"
            onClick={() => setDrawerOpen((v) => !v)}
            title={drawerOpen ? "收起调整抽屉" : "展开调整抽屉（情境调整值/伤害/目标）"}
          >
            <span className="es-settle-name">{attack.name}{review?" · 中断后复核（沿用原骰）":""}</span>
            <span className="es-settle-range">{attack.range}{attack.target ? ` · ${attack.target}` : ""}</span>
          </button>
          {enabled && possible.length>0 && <button type="button" className="ff-add" aria-expanded={!!showResponses}
            onClick={()=>setCollapsed(v=>!v)}>
            可能响应 {possible.length} {collapsed?"展开":"收起"}
          </button>}
          <div className={"es-settle-status"}>
            {isEffect
              ? `对 ${effCount} 目标应用效果`
              : anyCrit
                ? "⚡ 重击"
                : allHit
                  ? `✓ 全部命中（${totalSegCount} 段）`
                  : anyHit
                    ? `○ 部分命中（${hitSegCount}/${totalSegCount} 段）`
                    : targetResults.length === 0
                      ? "待判定"
                      : "✗ 全部未命中"}
          </div>
          <span className="es-settle-attacker">{attacker.name} 攻击</span>
        </div>

        {attack.monsterSource && attack.multiRefs && !attacker.rosterHidden &&
          attack.unparsed?.map((s,i)=><div key={i}>DM 核对 · {s}</div>)}
        {attack.primary?.onHit && <div>{attack.primary.onHit.sameTarget?"命中后对主目标另行检定次要攻击。":
          "命中后对主目标周围 "+attack.primary.onHit.radius+" 格内的其他敌人进行次攻击。"}</div>}
        {attack.secondaryOf && <div>次攻击沿用主段费用。取消后请 DM 手动处理，撤回时先撤次段。</div>}
        {A.roll && workingAttack.attackRoll?.keep==="either" && targets.filter(c=>checked.has(c.cid)).map(c=>{
          const key=attackKey(c.cid);
          const faces=audit.filter(e=>e.key===key).slice(0,2);
          return <div key={c.cid} className="es-settle-actions-left" role="group" aria-label={c.name+"攻击骰择一"}>
            <strong>{c.name} · 任选一枚攻击骰</strong>
            {faces.map((face,i)=><button key={face.id}
              className={"es-settle-manual"+(book.current(key)?.selectedFrom===face.id?" on":"")}
              aria-pressed={book.current(key)?.selectedFrom===face.id}
              onClick={()=>displayFace(c.cid,1,book.selectFace(key,face.id,"威能任选一枚攻击骰").total)}>
              第 {i+1} 枚 · {face.total}
            </button>)}
          </div>;
        })}
        {/* 效果型威能：直接显示语义化效果列表 */}
        {isEffect && (
          <div className="es-settle-effect">
            <div className="es-settle-effect-title">对 {effCount} 个目标应用效果</div>
            {hasEffectDamage && targetResults.map(t=><div key={t.cid}>
              {!attacker.rosterHidden && text+" · "}{autoDamage ? <DmgCell eff={effDamage[t.cid]} half={false}/> :
                <label>手填伤害 <input type="number" min={0} value={dmgManual[t.cid]??""}
                  onChange={e=>setDmgManual({...dmgManual,[t.cid]:e.target.value})}/></label>}
            </div>)}
            {hasEffectDamage && !attacker.rosterHidden && attack.unparsed?.map((s,i)=><div key={i}>DM 核对 · {s}</div>)}
            {attack.recipients && targets.map(c=><label key={c.cid}>
              <input type="checkbox" checked={checked.has(c.cid)}
                disabled={!checked.has(c.cid) && effCount>=attack.recipients!.max}
                onChange={()=>toggleTarget(c.cid)}/>
              {c.rosterHidden?"隐藏单位":c.name}
            </label>)}
            {summary.length > 0 ? (
              <div className="es-settle-effect-list">
                {summary.map((s, i) => (
                  <span key={i} className="es-settle-effect-chip">{s}</span>
                ))}
              </div>
            ) : attack.effectText ? (
              <div className="es-settle-effect-text">{attack.effectText}</div>
            ) : null}
          </div>
        )}

        {/* 目标行 */}
        <div className="es-settle-rows">
          {!isEffect && targetResults.length === 0 && !manual && (
            <div className="es-settle-empty">正在自动判定…</div>
          )}
          {!isEffect && targetResults.length === 0 && manual && (
            <div className="es-settle-empty">请在下方「攻击骰」中填写 d20。</div>
          )}
          {!isEffect &&
            previewTargets.map((t) => {
              const stats=byTarget.find(x=>x.cid===t.cid)!.stats;
              const effectAtkMod=stats.attack.delta;
              const shared = !independentDmg;
              const resolvedExpr=(t.hit || halfOnMiss) && text===workingAttack.damageExpr &&
                (t.crit && workingAttack.rollCritical ? workingAttack.critExpr :
                  !t.segments && choices.get(damageKey(t.cid))?.expr);
              const dmg = dmgResults[t.cid] ?? 0;
              const missLabel = dmg > 0 && targets.find(c => c.cid === t.cid)?.tier !== "杂兵" ? t.fixedMiss ? "未命中（固定伤害）" : "未命中（半伤）" : "未命中";
              return (
                <div key={t.cid} className={"es-settle-row" + (rowEdit === t.cid ? " edit" : "") + (t.hit ? " hit" : " miss")}>
                  <div className="es-settle-row-line" onClick={() => setRowEdit(rowEdit === t.cid ? null : t.cid)}>
                    <span className="es-settle-row-name">{t.name}</span>
                    {t.segments && <span className="es-settle-multi">×{t.segments.length}</span>}
                    {!attacker.rosterHidden && resolvedExpr && <span className="es-settle-shared">{resolvedExpr}</span>}
                    {!attacker.rosterHidden && t.hit && (attack.bonusDamage || attack.damagePerCreature) && t.damageReason && <span>{t.damageReason}</span>}
                    {shared && !t.segments && <span className="es-settle-shared">共享</span>}
                    {t.segments ? (
                      <>
                        {t.hit ? (
                          <span className={"es-settle-row-state " + (t.hit ? "hit" : "miss")}>
                            {t.crit ? "⚡重击" : t.hit ? `${t.segments.filter((x) => x.hit).length}/${t.segments.length} 命中` : "未命中"}
                          </span>
                        ) : (
                          <span className="es-settle-row-state miss">{missLabel}</span>
                        )}
                        {dmg > 0 && <DmgCell eff={effDamage[t.cid]} half={!t.hit && halfOnMiss} />}
                      </>
                    ) : (
                      <>
                        {!attacker.rosterHidden && <><span className="es-settle-row-dice">
                          <b>{t.roll}</b>
                          <span className="es-settle-row-plus"><StatValue stat={stats.attack} base={t.attackBonus} signed /></span>
                          {t.modTotal !== effectAtkMod && <span className="es-settle-row-plus">{fmtMod(t.modTotal - effectAtkMod)}</span>}
                        </span>
                        <span className="es-settle-row-arrow">→</span>
                        <span className="es-settle-row-total">{t.total}</span></>}
                        <span className="es-settle-row-vs">vs {t.defenseLabel} {showDefense(t.cid,t.defenseLabel,t.defense)}</span>
                        <span className={"es-settle-row-state " + (t.hit ? "hit" : "miss")}>
                          {t.crit ? "⚡重击" : t.fumble ? "✗失手" : t.hit ? "命中" : missLabel}
                        </span>
                        {dmg > 0 && <DmgCell eff={effDamage[t.cid]} half={!t.hit && halfOnMiss} />}
                      </>
                    )}
                    {targets.length > 1 && (
                      <button
                        className="es-settle-row-x"
                        title="从目标移除"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleTarget(t.cid);
                        }}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                  {[...choices].map(([key,c])=>c.cid===t.cid && c.reason &&
                    (!attacker.rosterHidden || !c.expr || rulings[key]!==undefined) &&
                    <div key={key}>{c.n && "第"+c.n+"段 · "}{c.reason}
                      {(!c.expr || rulings[key]!==undefined) && <select aria-label="DM 裁决伤害条件"
                        value={String(rulings[key]??"")} onChange={e=>setRulings({...rulings,[key]:e.target.value==="true"})}>
                        <option disabled value="">请选择</option>
                        <option value="true">成立 · {c.other}</option>
                        <option value="false">不成立 · {c.base}</option>
                      </select>}
                    </div>)}
                  {/* 多重攻击：逐段结果（每段独立 d20 + 命中 + 伤害） */}
                  {t.segments && (
                    <div className="es-settle-segs" onClick={() => setRowEdit(rowEdit === t.cid ? null : t.cid)}>
                      {t.segments.map((sg) => (
                        <span key={sg.n} className={"es-settle-seg " + (sg.hit ? "hit" : "miss")}>
                          <b>{sg.n}</b>
                          {sg.label && <em>{sg.label}</em>}
                          {!attacker.rosterHidden && <><i>d20 {sg.roll}</i>
                          <i><StatValue stat={stats.attack} base={sg.attackBonus} signed /></i>
                          {sg.modTotal !== effectAtkMod && <i>{fmtMod(sg.modTotal - effectAtkMod)}</i>}
                          <i>= {sg.total}</i></>}
                          <i>vs {sg.defenseLabel} {showDefense(t.cid,sg.defenseLabel,sg.defense)}</i>
                          <b className={"es-settle-seg-state " + (sg.hit ? "hit" : "miss")}>
                            {sg.crit ? "⚡重击" : sg.fumble ? "✗失手" : sg.hit ? "命中" : "未命中"}
                          </b>
                          {!sg.hit && halfOnMiss && text && <i>失手半伤</i>}
                          {sg.damage > 0 && <i className="es-settle-seg-dmg">{sg.damage} {DAMAGE_TYPE_LABEL[sg.damageType as DamageType] ?? sg.damageType}伤害</i>}
                          {!attacker.rosterHidden && sg.hit && sg.effectSpecs?.map((s,i)=><i key={i}>{s.raw}</i>)}
                        </span>
                      ))}
                    </div>
                  )}
                  {/* 行内编辑：改骰值 / 命中覆盖 / 伤害 */}
                  {rowEdit === t.cid && (
                    <div className="es-settle-row-edit">
                      {t.segments ? (
                        // 多重攻击：逐段编辑 d20 / 命中 / 伤害
                        t.segments.map((sg) => (
                          <div key={sg.n} className="es-settle-seg-edit">
                            <b className="es-settle-seg-edit-n">{sg.n}</b>
                            <label>
                              d20
                              <FaceInput value={segRolls[t.cid]?.[sg.n - 1]?.roll} commit={v=>{setFace(t.cid,sg.n,v);setDrawerOpen(true);}}/>
                            </label>
                            {(!A.hit || manual) && (
                              <label>
                                命中
                                <select
                                  value={segHitOverride[t.cid]?.[sg.n - 1] === undefined ? "" : String(segHitOverride[t.cid]?.[sg.n - 1])}
                                  onChange={(e) =>
                                    setSegHitOverride((prev) => {
                                      const arr = [...(prev[t.cid] ?? [])];
                                      if (e.target.value === "") delete arr[sg.n - 1];
                                      else arr[sg.n - 1] = e.target.value === "true";
                                      return { ...prev, [t.cid]: arr };
                                    })
                                  }
                                >
                                  <option value="">自动</option>
                                  <option value="true">命中</option>
                                  <option value="false">未命中</option>
                                </select>
                              </label>
                            )}
                            {(sg.hit || halfOnMiss) && segPlan?.[sg.n-1]?.damageExpr && (!A.damage || dmgInvalid) && (
                              <label>
                                伤害
                                <input
                                  type="number"
                                  value={segDmgManual[t.cid]?.[sg.n - 1] ?? ""}
                                  placeholder="0"
                                  onChange={(e) =>
                                    setSegDmgManual((prev) => {
                                      const arr = [...(prev[t.cid] ?? [])];
                                      arr[sg.n - 1] = e.target.value;
                                      return { ...prev, [t.cid]: arr };
                                    })
                                  }
                                />
                              </label>
                            )}
                          </div>
                        ))
                      ) : (
                        <div className="es-settle-edit-cols">
                          <div className="es-settle-edit-blk es-settle-edit-atk">
                            <label>
                              d20
                              <FaceInput value={rolls[t.cid]?.roll} commit={v=>{setFace(t.cid,1,v);setDrawerOpen(true);}}/>
                            </label>
                            {(!A.hit || manual) && (
                              <label>
                                命中
                                <select
                                  value={hitOverride[t.cid] === undefined ? "" : String(hitOverride[t.cid])}
                                  onChange={(e) =>
                                    setHitOverride((prev) => {
                                      const n = { ...prev };
                                      if (e.target.value === "") delete n[t.cid];
                                      else n[t.cid] = e.target.value === "true";
                                      return n;
                                    })
                                  }
                                >
                                  <option value="">自动</option>
                                  <option value="true">命中</option>
                                  <option value="false">未命中</option>
                                </select>
                              </label>
                            )}
                            <span className="es-settle-atk-formula" title="命中公式：d20 + 攻加值（±调整值）= 总值 vs 防御">
                              {!attacker.rosterHidden && <>d20 {t.roll}
                              {" "}<StatValue stat={stats.attack} base={t.attackBonus} signed />
                              {t.modTotal !== effectAtkMod && ` ${fmtMod(t.modTotal - effectAtkMod)}`}
                              <b>= {t.total}</b></>}
                              <i>vs {t.defenseLabel} {showDefense(t.cid,t.defenseLabel,t.defense)}</i>
                            </span>
                          </div>
                          <div className="es-settle-edit-blk es-settle-edit-dmg">
                            {!attacker.rosterHidden && autoDamage && (t.hit || halfOnMiss) && (
                              <span className="es-settle-edit-roll">
                                {(() => {
                                  const value=shared && !t.crit ? dmgRolls?.shared : dmgRolls?.byTarget[t.cid];
                                  if (!value) return "…";
                                  if (t.crit && !value.expr) return (workingAttack.critExpr||resolvedExpr||text)+" → 最大 "+value.total;
                                  return (value.expr??text)+" → "+formatDiceParts(value.parts,parseDiceExpr(value.expr??text)?.bonus??0);
                                })()}
                              </span>
                            )}
                            {autoDamage && dmgRolls?.riders[t.cid] && <span>附加伤害 +{dmgRolls.riders[t.cid]?.value}</span>}
                            <button className="es-settle-reroll" disabled={!autoDamage || !activeDamageKeys(t.cid).length} onClick={() => rerollDamage(t.cid)}>{shared?"重掷共享伤害":"重掷伤害"}</button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
        </div>

        {/* 底部操作 */}
        <div className="es-settle-actions">
          <div className="es-settle-actions-left">
            {attack.optionalDamage && hitTargets.length>0 && <label>
              <input type="checkbox" checked={waive} onChange={e=>setWaive(e.target.checked)}/>不造成伤害，保留瞬移
            </label>}
            {prior && !review && <button className={"es-settle-manual"+(replay?" on":"")} onClick={switchReplay}
              title="相同目标的额外攻击也沿用原骰">{replay?"已沿用 · 改为新掷":"沿用撤回骰值"}</button>}
            {A.roll && A.hit && A.damage && A.mods && (
              <button className={"es-settle-manual" + (manual ? " on" : "")} onClick={() => setManual((v) => !v)}>
                {manual ? "恢复自动" : "本次手动"}
              </button>
            )}
            <button className="es-settle-drawer-btn" onClick={() => setDrawerOpen((v) => !v)}>
              {drawerOpen ? "收起调整" : "调整"}
            </button>
          </div>
          <div className="es-settle-actions-right">
            <button className="es-settle-cancel" onClick={onClose}>{review?"中止原动作":"取消"} <kbd>Esc</kbd></button>
            <button
              className="es-settle-apply"
              onClick={apply}
              disabled={isEffect ? effCount === 0 || hasEffectDamage && (incomplete || !text) : incomplete || targetResults.length === 0}
            >
              {isEffect
                ? effCount === 0
                  ? "无勾选目标"
                  : `应用效果（${effCount} 个目标）`
                : incomplete || targetResults.length === 0
                  ? pendingDamage ? "待 DM 裁决伤害条件" : invalidSlots ? "原攻击段号缺失或冲突，请中止原动作" : missingAmount ? "待填伤害（非负整数）" : A.roll && workingAttack.attackRoll ? "请选择攻击骰" : "待填骰值"
                  : hitTargets.length > 0 && dmgInvalid
                    ? `应用（伤害手动 · ${hitTargets.length}/${targetResults.length} 命中）`
                    : `应用（${previewTotal != null && previewTotal > 0 ? `${previewTotal} 伤害 · ` : ""}${hitTargets.length}/${targetResults.length} 命中）`}
              <kbd>Enter</kbd>
            </button>
          </div>
        </div>
      </div>

      {/* 调整折叠抽屉：情境调整值 / 伤害表达式 / 目标勾选 */}
      <div className={"es-settle-drawer" + (drawerOpen ? " open" : "")}>
        <div className="es-settle-drawer-inner">
          {!isEffect && (
            <>
              <div className="es-settle-drawer-col">
                <div className="es-settle-drawer-title">情境调整值（攻击骰）</div>
                <div className="es-mods-grid">
                  {MODIFIERS.map((m) => (
                    <button
                      key={m.key}
                      className={"es-mod" + (modCount(m.key)>0 ? " on" : "") + (m.value > 0 ? " pos" : " neg")}
                      title={m.tooltip}
                      onClick={() => toggleMod(m.key)}
                    >
                      {modCount(m.key)>0 && modCount(m.key)<byTarget.length?"部分 · ":""}{m.label} {m.value > 0 ? `+${m.value}` : m.value}
                    </button>
                  ))}
                </div>
                {Object.keys(overrides).length>0 && <button onClick={()=>setOverrides({})}>恢复逐目标调整</button>}
                {(autoAdj.parts.length > 0 || effectAtkMod !== 0 || effectDmgMod !== 0) && (
                  <div className="es-crit-hint">
                    实际调整：
                    {[
                      ...autoAdj.parts.map((p) => p.label),
                      ...(effectAtkMod !== 0 ? [`效果攻击 ${fmtMod(effectAtkMod)}`] : []),
                      ...(effectDmgMod !== 0 ? [`效果伤害 ${fmtMod(effectDmgMod)}`] : []),
                    ].join(" · ")}
                  </div>
                )}
                {attack.attackVar && (
                  <div className="es-settle-drawer-title es-settle-bonus-line">
                    攻加值（召唤兽＝召唤者等级 + N）
                    <input
                      className="es-bonus-input" type={attacker.rosterHidden?"password":"text"} autoComplete="off"
                      value={bonusText}
                      onChange={(e) => {
                        setBonusText(e.target.value);
                        const v = parseInt(e.target.value.replace(/\s+/g, ""), 10);
                        setBonus(isNaN(v) ? 0 : v);
                      }}
                      title="召唤兽攻击加值请手填"
                    />
                    vs {DEFENSE_LABEL[attack.defense]}
                  </div>
                )}
              </div>
              <div className="es-settle-drawer-col">
                <div className="es-settle-drawer-title">
                  伤害表达式
                  {attack.segmentOptions ? "（各段按所选攻击单独计算）" : segPlan ? "（逐段独立，修改将覆盖各段基础表达式）" : independentDmg ? "" : `（近程/区域：共享伤害${hitTargets.length} 个目标）`}
                </div>
                {halfOnMiss && text && !autoDamage && <span>手填减半前的伤害值，失手时自动向下取半。</span>}
                <div className="es-settle-drawer-dmg">
                  <input readOnly={!!attack.segmentOptions} type={attacker.rosterHidden?"password":"text"} autoComplete="off" value={dmgText} onChange={(e) => setDmgText(e.target.value)} placeholder="如 2d6+4，留空则仅命中" />
                  {!attacker.rosterHidden && text && !!effectDmgMod && <StatValue stat={stats.damage} signed/>}
                  {dmgInvalid && <span className="es-crit-hint">无法自动解析该表达式，请直接在下方为每个命中目标填写伤害</span>}
                  {anyCrit && dmgText.trim() && <span className="es-crit-hint">{workingAttack.rollCritical ? "重击改掷 "+workingAttack.critExpr : "重击目标默认最大伤害"}</span>}
                  {autoDamage && activeDamageKeys().length > 0 && (
                    <button className="es-settle-reroll" onClick={() => rerollDamage()}>重掷全部伤害</button>
                  )}
                </div>
                {!autoDamage && damageTargets.some(t=>!t.segments) && (
                  independentDmg ? (
                    <div className="es-settle-drawer-dmg es-settle-manual-dmg">
                      {damageTargets.filter(t=>!t.segments).map((ht) => (
                        <label key={ht.cid} className="es-settle-manual-dmg-row">
                          <span>{ht.name}</span>
                          <input
                            type="number"
                            value={dmgManual[ht.cid] ?? ""}
                            placeholder="伤害"
                            onChange={(e) => setDmgManual((prev) => ({ ...prev, [ht.cid]: e.target.value }))}
                          />
                        </label>
                      ))}
                      <span className="es-crit-hint">{dmgInvalid ? "表达式无法解析，请为每个命中目标填写伤害" : "已关闭自动掷伤害：请为每个命中目标填写伤害"}</span>
                    </div>
                  ) : (
                    <div className="es-settle-drawer-dmg">
                      <input value={sharedManual} onChange={(e) => setSharedManual(e.target.value)} placeholder="手动伤害值" />
                      <span className="es-crit-hint">{burstBonus===undefined ? "缺少爆发中心，请填写包含附伤的伤害总值" :
                        dmgInvalid ? "表达式无法解析，请填写伤害值" : "已关闭自动掷伤害：请在行内/此处填写伤害"}</span>
                    </div>
                  )
                )}
              </div>
            </>
          )}
          {!isEffect && <div className="es-settle-drawer-col" style={{maxHeight:220,overflowY:"auto"}}>
            <div className="es-settle-drawer-title">攻击骰 · DM 裁定</div>
            <input aria-label="替换或选择依据" placeholder="重掷、替换或选择依据" value={ruling} onChange={e=>setRuling(e.target.value)}/>
            <input aria-label="替换骰值" placeholder="替换值" type="number" min={1} max={20} style={{width:72}} value={replacement} onChange={e=>setReplacement(e.target.value)}/>
            <select aria-label="重掷采用规则" value={take} onChange={e=>setTake(e.target.value as Take)}>
              <option value="new">使用新骰</option><option value="higher">取高</option><option value="lower">取低</option>
            </select>
            {targets.filter(c=>checked.has(c.cid)).map(c=>{
              const indices = allocation === undefined ? Array.from({length:effHits},(_,i)=>i) : allocation?.get(c.cid) ?? [];
              return indices.map(index=>{
                const n=index+1;
                const k=attackKey(c.cid,n);
                const v=book.current(k)?.total;
                const options=audit.filter(e=>e.key===k);
                const valid=Number.isInteger(+replacement)&&+replacement>=1&&+replacement<=20;
                return <div key={attackKey(c.cid,n)} style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:6,marginTop:5}}>
                  <label>{c.name}{effHits>1?" · "+n+"段":""} d20 <FaceInput value={v} commit={face=>setFace(c.cid,n,face)}/></label>
                  <button className="es-settle-reroll" disabled={!v} onClick={()=>setFace(c.cid,n,v!,true)}>重掷攻击</button>
                  <button disabled={!v||!valid||!ruling.trim()} onClick={()=>{
                    displayFace(c.cid,n,book.replaceFace(k,+replacement,ruling.trim()).total);
                    setReplacement("");
                  }}>替换</button>
                  {options.length>1 && <select aria-label={c.name+"第"+n+"段选择历史骰面"} disabled={!ruling.trim()} value="" onChange={e=>{
                    if(e.target.value)displayFace(c.cid,n,book.selectFace(k,e.target.value,ruling.trim()).total);
                  }}>
                    <option value="">选择已采用骰面</option>
                    {options.map((o,index)=><option key={o.id} value={o.id}>第{index+1}次 · {o.total}</option>)}
                  </select>}
                </div>;
              });
            })}
            {A.damage && !dmgInvalid && text && activeDamageKeys().map(k=>{
              const event=book.current(k)!;
              const [kind,id,n]=JSON.parse(k);
              const label=id?(targets.find(c=>c.cid===id)?.name??id)+" · 第"+n+"段":kind;
              return <details key={k}>
                <summary>{label} · 逐骰重掷（{event.expr}）</summary>
                <small>点击对应骰面重掷该颗骰。取高或取低按整组总值比较。</small>
                <div style={{display:"flex",flexWrap:"wrap",gap:4}}>
                  {event.parts.map((value,index)=><button key={index} type="button" className="es-settle-reroll"
                    onClick={()=>{
                      if(book.current(k)?.id!==event.id)return;
                      book.reroll(k,take,ruling.trim()||"DM 授权局部重掷",[index]);
                      setDmgVer(v=>v+1);
                    }}>第{index+1}骰 · {value}</button>)}
                </div>
              </details>;
            })}
            <details><summary>骰值记录</summary>{audit.map(e=>{
              const [kind,cid,n]=JSON.parse(e.key);
              return <div key={e.id}>{cid?(targets.find(c=>c.cid===cid)?.name??cid)+" · 第"+n+"段 ":""}{kind} · {describeRoll(e)}</div>;
            })}</details>
          </div>}
          {targets.length > 1 && (
            <div className="es-settle-drawer-col">
              <div className="es-settle-drawer-title">
                {allocation ? "已分配各段目标，取消后可重新选择" : locked ? "影响目标（强制词条已自动全勾，可排除个别）" : "影响目标（可取消勾选排除）"}
              </div>
              <div className="es-settle-targets">
                {targets.map((c) => {
                  const on = checked.has(c.cid);
                  const res = targetResults.find((t) => t.cid === c.cid);
                  return (
                    <label key={c.cid} className={"es-area-target" + (on ? " on" : "")}>
                      <input type="checkbox" checked={on} disabled={!!allocation} onChange={() => toggleTarget(c.cid)} />
                      <span className="es-area-t-name">{c.name}</span>
                      <span className="es-area-t-def">
                        {!isEffect && res
                          ? <>{res.defenseLabel} {showDefense(c.cid,res.defenseLabel,res.defense)} · d20 {res.roll} → {res.total} · {res.hit ? "命中" : "未命中"}</>
                          : `HP ${c.hp}/${c.maxHp}`}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          {rangeText && (
            <div className={"es-settle-range-line" + (rangeText.includes("超出") || rangeText.includes("遮挡") ? " short" : "")}>{rangeText}</div>
          )}
          {attack.effectText && <div className="es-settle-effect-text">{attack.effectText}</div>}
        </div>
      </div>
    </div>
    {responsePanel}
    </>
  );
}
