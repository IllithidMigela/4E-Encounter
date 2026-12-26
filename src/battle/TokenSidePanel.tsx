import { MonsterCardEditor } from "./MonsterCardEditor";
import { getPanelBridge } from "./panelBridge";
// 棋子栏（右栏）：场景（图标+规则+万律出）/ 怪物与角色（复用 SidePanel 属性块；角色右上角「打开角色卡」+ 车卡器速览面板）
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { AttackOption, Combatant, TerrainTool } from "../types";
import { TERRAIN_TOOLS } from "../types";
import SidePanel from "../SidePanel";
import OverviewView from "../4ebuild/OverviewView";
import { useGlance } from "../4ebuild/overview/derive";
import type { Entry } from "../4ebuild/data/types";
import { migrateCharacter, type Character } from "../4ebuild/sheet/character";
import "./augment.css";
import { augmentChoices } from "./augment";
import { abilityChoices, encounterPower, weaponChoices } from "./pcPower";
import { effectiveStatsOf, isRangeEffect } from "./effectiveStats";
import { closeStance, currentStance } from "./powerEffects";
import { PowerValues } from "./StatValue";
import ThemeScope from "../carbuild/ThemeScope";
import "../4ebuild/sheet.css";
import "../4ebuild/sheet-glance.css";

interface Props {
  round?: number;
  combatants: Combatant[];
  c: Combatant | null;
  sceneTool: TerrainTool;
  onPatch: (patch: Partial<Combatant>) => void;
  /** 按 cid 打补丁（速览面板写回：切换棋子时旧棋子的冲刷不能写进新选中棋子） */
  onPatchCid: (cid: string, patch: Partial<Combatant>, groupValues?: string[]) => void;
  onApplyDamage: (n: number) => void;
  onApplyHeal: (n: number) => void;
  onUseSurge: () => void;
  onRemove: () => void;
  onSetAttacks: (attacks: AttackOption[]) => void;
  onHoverAttack?: (cid:string, attack:AttackOption|null)=>void;
  onSelectAttack: (cid: string, attack: AttackOption) => void;
  onOpenCharacter: (c: Combatant) => void;
  onOpenRules: (keyword: string) => void;
  /** 未选中可展示棋子时的空态提示（怪物 / 角色详情分栏用） */
  emptyText?: string;
}

// 场景画笔 → 万律书检索关键词
const SCENE_RULE_KW: Record<string, string> = {
  wall: "困难地形",
  difficult: "困难地形",
  water: "困难地形",
  chasm: "坠落地形",
  trap: "陷阱",
  lightFog: "遮蔽",
  heavyFog: "遮蔽",
  dim: "昏暗",
  dark: "黑暗",
};

export default function TokenSidePanel({ combatants, round, c, sceneTool, onPatch, onPatchCid, onApplyDamage, onApplyHeal, onUseSurge, onRemove, onSetAttacks, onHoverAttack, onSelectAttack, onOpenCharacter, onOpenRules, emptyText }: Props) {
  /** 棋子栏顶部改名：内联编辑当前棋子名字（PC 同时同步速览角色名） */
  const [editCid,setEditCid] = useState<string>();
  const hoverRef=useRef(onHoverAttack);
  hoverRef.current=onHoverAttack;
  const hovering=useRef(false);
  const preview=useCallback((attack:AttackOption|null)=>{
    if (!c?.cid || (!attack && !hovering.current)) return;
    hovering.current=!!attack;
    hoverRef.current?.(c.cid,attack);
  },[c?.cid]);
  useEffect(()=>{
    const clear=()=>preview(null);
    window.addEventListener("blur",clear);
    window.addEventListener("pagehide",clear);
    return ()=>{
      clear();
      window.removeEventListener("blur",clear);
      window.removeEventListener("pagehide",clear);
    };
  },[preview]);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const cancelRenameRef = useRef(false);

  useEffect(() => {
    setEditCid(undefined);
    setRenaming(false);
    setNameDraft(c?.name ?? "");
    cancelRenameRef.current = false;
  }, [c?.cid]);

  const commitName = () => {
    if (!c) return;
    if (cancelRenameRef.current) {
      cancelRenameRef.current = false;
      setNameDraft(c.name);
      setRenaming(false);
      return;
    }
    const next = nameDraft.trim();
    if (next && next !== c.name) {
      onPatchCid(c.cid, {
        name: next,
        // PC 的速览/角色卡读 rawChar.name，改名时一并写回，避免两处名字不一致
        ...(c.rawChar ? { rawChar: { ...c.rawChar, name: next } } : {}),
      });
    } else {
      setNameDraft(c.name);
    }
    setRenaming(false);
  };

  // 场景画笔被选中时：优先展示该场景的规则说明（即便未选中棋子也可展示）
  const scene = sceneTool ? TERRAIN_TOOLS.find((t) => t.key === sceneTool) : undefined;

  if (!c) {
    if (scene) {
      return (
        <div className="estk">
          <div className="es-token-scene">
            <span className="material-symbols-outlined es-token-scene-icon">{scene.icon}</span>
            <div className="es-token-scene-title">{scene.label}</div>
            <div className="es-token-scene-desc">{scene.desc}</div>
            <div className="es-token-scene-rules">
              <button className="es-rules-link" onClick={() => onOpenRules(SCENE_RULE_KW[scene.key] ?? scene.label)} title="在「万律」页检索相关规则">
                <span className="material-symbols-outlined">menu_book</span> 万律条目：{SCENE_RULE_KW[scene.key] ?? scene.label}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return <div className="es-side-empty">{emptyText ?? "从桌面工具选择场景 / 怪物 / 角色，或点击地图上的棋子查看详情与操作"}</div>;
  }

  const stats = effectiveStatsOf(c);
  const stance = currentStance(c);
  const nameBar = (
    <div className="es-side-namebar">
      {renaming ? (
        <input
          className="es-side-namebar-input"
          value={nameDraft}
          autoFocus
          title="修改棋子名字：Enter 保存，Esc 取消"
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              cancelRenameRef.current = true;
              e.currentTarget.blur();
            }
          }}
        />
      ) : (
        <>
          <span className="es-side-namebar-name" title={c.name}>{c.name}</span>
          {c.kind === "monster" && getPanelBridge() && !new URLSearchParams(location.search).has("pin") && (
            <button className="es-side-namebar-edit es-pin-detail material-symbols-outlined"
              title="在独立窗口查看这只怪物" aria-label="独立查看怪物"
              onClick={() => void getPanelBridge()?.pinMonster?.(c.cid)}>open_in_new</button>
          )}
          {c.kind==="monster" && c.rawText && <button className="es-side-namebar-edit"
            style={{marginLeft:"auto"}} title="编辑整张怪物卡" onClick={()=>setEditCid(c.cid)}>编辑</button>}
          {c.kind === "pc" && <button
            className="es-side-namebar-edit"
            title="修改棋子名字（不影响先攻、绑定等引用）"
            onClick={() => {
              cancelRenameRef.current = false;
              setNameDraft(c.name);
              setRenaming(true);
            }}
          >
            改名
          </button>}
        </>
      )}
    </div>
  );

  return (
    <div className="es-token-side" onMouseLeave={()=>preview(null)} onClickCapture={()=>preview(null)}>
      {nameBar}
      {stance && <div className="es-detail-sec-head" style={{padding:"4px 8px"}}>
        <strong>当前架势 · {stance.source}</strong>
        <span>{c.effects?.filter(e=>e.kind==="stance").map(e=>e.label).join("，")}</span>
        <button className="es-detail-step" onClick={() => onPatchCid(c.cid,{effects:closeStance(c).effects?.filter(e=>!isRangeEffect(e))})}>关闭架势</button>
      </div>}
      {editCid===c.cid && <MonsterCardEditor combatants={combatants} c={c} close={()=>setEditCid(undefined)} save={(patch,values)=>onPatchCid(c.cid,patch,values)}/> }
      {c.kind === "pc" && c.rawChar ? (
        <>
          <button className="es-open-char" onClick={() => onOpenCharacter(c)} title="打开角色卡">
            <span className="material-symbols-outlined">person</span> 打开角色卡
          </button>
          <div style={{display:"flex",gap:6,padding:"4px 8px",flexWrap:"wrap"}}>
            {c.attacks.filter(a=>a.key==="basic-melee" || a.key==="basic-offhand" || a.key==="basic-ranged").map(a=>
              <button key={a.key} className="md-btn" title={a.effectText} onMouseEnter={()=>preview(a)} onMouseLeave={()=>preview(null)} onClick={()=>onSelectAttack(c.cid,a)}>{a.name} · {a.range} · <PowerValues power={a} stats={stats}/></button>)}
          </div>
          <TokenGlance onPreview={preview} key={c.cid} c={c} onPatchCid={onPatchCid} onSelectAttack={onSelectAttack} />
        </>
      ) : (
        <>
          {c.kind === "pc" && c.char && (
            <button className="es-open-char" onClick={() => onOpenCharacter(c)} title="打开角色卡">
              <span className="material-symbols-outlined">person</span> 打开角色卡
            </button>
          )}
          {/* 操作/编辑已并入全屏详情页（战斗数据栏「详情」按钮），不再单列动态数据表 */}
          <SidePanel round={round} onPreview={preview}
            c={c}
            onPatch={onPatch}
            onApplyDamage={onApplyDamage}
            onApplyHeal={onApplyHeal}
            onUseSurge={onUseSurge}
            onRemove={onRemove}
            onSetAttacks={onSetAttacks}
            onSelectAttack={onSelectAttack}
          />
        </>
      )}
    </div>
  );
}

// ===== 棋子速览面板（车卡器 OverviewView 内嵌于棋子栏） =====
// 把战斗棋子的战斗数值（HP / 回复力 / 行动点 / 临时 HP / 死亡豁免 / 回气）套进速览角色：
// - 战斗 → 速览：结算条扣血、回合结算、休整等引擎改动实时流入面板（值相同则跳过，滤掉写回回声）
// - 速览 → 战斗：面板编辑防抖 400ms 写回棋子（含 rawChar 快照，「打开角色卡」带走最新数据）
//   key={c.cid} 切换棋子时整体重挂载，卸载兜底冲刷最后 400ms 内的改动

/** 战斗数值套进速览角色（只覆盖映射字段，保留速览本地字段：威能/专长勾选、临时加值等） */
function syncFromBattle(base: Character, c: Combatant): Character {
  return {
    ...base,
    hpNow: { ...base.hpNow, max: c.hp, surges: c.surgesLeft },
    tempHp: c.tempHp,
    actionPoints: c.actionPoints ?? 1,
    glance: { ...base.glance, deathFails: c.deathSaveFails ?? 0, secondWind: c.secondWindUsed ?? false },
  };
}

/** 速览角色 → 棋子补丁 */
function patchOf(ch: Character, rawLevel: unknown): Partial<Combatant> {
  return {
    hp: ch.hpNow.max,
    surgesLeft: ch.hpNow.surges,
    tempHp: ch.tempHp,
    actionPoints: ch.actionPoints,
    deathSaveFails: ch.glance.deathFails,
    secondWindUsed: ch.glance.secondWind,
    // 速览不编辑等级，不把迁移时的缺省值写成已知等级。
    rawChar: { ...ch, level: rawLevel },
  };
}

export function TokenGlance({ c, onPatchCid, onSelectAttack, onPreview }: { onPreview?:(attack:AttackOption|null)=>void; c: Combatant; onPatchCid: (cid: string, patch: Partial<Combatant>) => void; onSelectAttack: (cid: string, attack: AttackOption) => void }) {
  const [char, setCharState] = useState<Character>(() => syncFromBattle(migrateCharacter(c.rawChar as Partial<Character>), c));
  const dirtyRef = useRef(false); // 有未落盘的速览编辑（首次挂载 / 引擎回流不算脏）
  const charRef = useRef(char);
  charRef.current = char;
  const patchRef = useRef(onPatchCid);
  patchRef.current = onPatchCid;

  const setChar: Dispatch<SetStateAction<Character>> = useCallback((action) => {
    dirtyRef.current = true;
    setCharState(action);
  }, []);

  // 战斗 → 速览
  useEffect(() => {
    setCharState((prev) => {
      const same =
        prev.hpNow.max === c.hp &&
        prev.hpNow.surges === c.surgesLeft &&
        prev.tempHp === c.tempHp &&
        prev.actionPoints === (c.actionPoints ?? 1) &&
        prev.glance.deathFails === (c.deathSaveFails ?? 0) &&
        prev.glance.secondWind === (c.secondWindUsed ?? false);
      return same ? prev : syncFromBattle(prev, c);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.hp, c.surgesLeft, c.tempHp, c.actionPoints, c.deathSaveFails, c.secondWindUsed]);

  // 棋子改名 → 速览角色名同步（速览标题读 char.name）
  useEffect(() => {
    setCharState((prev) => (prev.name === c.name ? prev : { ...prev, name: c.name }));
  }, [c.name]);

  // 速览 → 战斗（防抖写回）
  useEffect(() => {
    if (!dirtyRef.current) return;
    const t = setTimeout(() => {
      dirtyRef.current = false;
      patchRef.current(c.cid, patchOf(charRef.current, c.rawChar?.level));
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [char]);

  // 卸载兜底：切换棋子 / 关闭棋子栏时冲刷未落盘的编辑
  useEffect(() => {
    return () => {
      if (dirtyRef.current) patchRef.current(c.cid, patchOf(charRef.current, c.rawChar?.level));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 速览威能 chip 的 ⚔ 攻击入口：把威能词条转成 AttackOption 后进入地图瞄准。
  // 转换依赖角色数值推导（GlanceData），在本组件用同一份 useGlance 取得，保证攻加/伤害与角色卡一致。
  const derived = useGlance(char);
  // 迁移会补默认等级或截断越界值，不能据此选择伤害档位。
  const rawLevel = c.rawChar?.level;
  const glance = useMemo(() => ({
    ...derived, characterLevel: rawLevel === char.level ? char.level : undefined,
  }), [derived, rawLevel, char.level]);
  const onSelectRef = useRef(onSelectAttack);
  onSelectRef.current = onSelectAttack;
  const [choice,setChoice] = useState<{cid:string; name:string; title:string; options:AttackOption[]}>();
  const chooser = useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    if (choice && choice.cid===c.cid) chooser.current?.showModal();
    else setChoice(undefined);
  },[choice,c.cid]);
  const usePower = useCallback((p: Entry) => {
    const convert=(entry:Entry)=>encounterPower(entry,glance,c.attacks,c.char?.equipmentNames);
    const variants=augmentChoices(p);
    const weapons=variants.length ? [] : weaponChoices(p,glance,c.attacks,c.char?.equipmentNames);
    const options=variants.length ? variants.map(convert) : weapons.length ? weapons : abilityChoices(p,glance,c.attacks,c.char?.equipmentNames);
    if (options.length) {
      setChoice({cid:c.cid,name:p.name,title:variants.length?"选择强化档位":weapons.length?"选择攻击方式":"选择攻击属性",options});
      return;
    }
    onSelectRef.current(c.cid,convert(p));
  }, [glance,c.cid,c.attacks,c.char?.equipmentNames]);

  const stats = effectiveStatsOf(c);
  const optionOf = (p:Entry) => encounterPower(p,glance,c.attacks,c.char?.equipmentNames);

  return (
    <div className="es-4e es-token-glance">
      <ThemeScope>
        {choice?.cid===c.cid && <dialog className="ff-augment" ref={chooser}
          aria-label={choice.title} onCancel={()=>setChoice(undefined)}>
          <header><strong>{choice.name} · {choice.title}</strong>
            <button type="button" onClick={()=>setChoice(undefined)}>取消</button></header>
          {choice.options.map((option,i)=><button className="ff-augment-choice" key={i}
            onClick={()=>{
              setChoice(undefined);
              onSelectRef.current(c.cid,option);
            }}>
            <strong>{option.name.slice(choice.name.length+3)}</strong>
            <span>{option.range} · {option.target}{option.attack != null && <> · <PowerValues power={option} stats={stats}/></>}</span>
            <small>{option.effectText}</small>
          </button>)}
        </dialog>}
        <OverviewView layout="single" char={char} setChar={setChar} onUsePower={usePower} battleStats={stats}
          battleUsage={{
            hover:p=>onPreview?.(p?optionOf(p):null),
            values:p=>{
              const option = optionOf(p);
              return option.attack == null && !option.damageExpr ? null :
                <span><PowerValues power={option} stats={stats}/></span>;
            },
            counts:c.powerUses??{},
            restore:key=>onPatchCid(c.cid,{powerUses:{...c.powerUses,[key]:0}})
          }} />
      </ThemeScope>
    </div>
  );
}
