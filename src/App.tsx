import { applyGroupCard } from "./monsterCardEdit";
import SceneExtras,{readPalette,type WallPalette} from "./battle/SceneExtras";
import { readMapTexts, rotateMapTexts } from "./battle/mapTexts";
import { readColorNotes, isCellColor } from "./battle/colorLegend";
import { visionBetween, zoneAroundTarget, zoneFog } from "./battle/vision";
import { placeLowWall } from "./battle/lowWall";
import { reachableCells } from "./battle/effectLine";
import {inspectDestination,retainedOpportunities,planProtection,type ProtectionChoice} from "./battle/protection";
import {BranchHistory} from "./battle/BranchHistory";
import {invalidTarget,recheckAttack,attackBasis} from "./battle/recheckAttack";
import { paidUses, paymentIntact, PowerDeclarations, powerPayment, planTriggeredUses } from "./battle/declaration";
import { isBloodied } from "./core/rules/hp";
import { applySegmentEffects } from "./battle/segmentEffects";
import { anchorId, endRemoval, returnSquares, returnToPlay, type RemovalEnd } from "./battle/removal";
import {chargeDefense,checkRequirements,legalPush,monsterHitPush,otherDamageTargets,replacementCharge,validDamageTarget} from "./battle/monsterAttack";
import { canPerformAttack, grantedOptions, grantedSlide, recipients, shiftOrder, type PendingGrant } from "./battle/grantedAction";
import { removeOngoing } from "./battle/ongoingSave";
import { releaseGrab, syncGrabDamage } from "./engine";
import { finishConditionSave, packetDetailText } from "./battle/resolve";
import { aimTargetSpec, segmentRange, segmentRule, segmentViolation, targetRange } from "./battle/segmentTargets";
import MoveStopDialog,{type Waypoint} from "./battle/MoveStopDialog";
import {countAttempts,leavingOA,left,modeName,moveLimit,nextEntry,onEntry,skipReason,type Journey,type MoveStop} from "./battle/movingAttack";
import { planSegment,planSelfMove,beforeSelfMove,attackAfterShift,teleportSequence,planTeleportStep,adjacentOrigins,type TeleportSequence } from "./battle/selfMove";
import { beginPowerUse, powerAction, powerEntry, triggeredCost } from "./battle/powerEntry";
import {forkTimeline,readBranches,replayableAttack,type RollBranch} from "./rollBranches";
// 遭遇战模拟器主应用（DM 工具型，手动/半自动）
// 战斗引擎与交互保留；界面框架改为 六视图(遭遇/怪物/角色卡/万律/设置/导出) + 顶部操作栏 + 左导航。
import {claim,type Moment} from "./core/preview/commit";
import {prepareQuick} from "./battle/quickBurst";
import {featResponses} from "./compile/damageResponse";
import {reviewAttackDamage} from "./battle/attackDamage";
import {type DamageReceipt} from "./battle/quickDamage";
import {previewPower} from "./battle/manualPower";
import {appearanceFor,canAdjudicateDuration,checkDisguise,describeForm,endFormOnAttack,previewForm,type FormChoice} from "./battle/form";
import {closeStance, currentStance, endEncounterEffects, previewEffects, withoutEffectAt} from "./battle/powerEffects";
import { useLayoutEffect, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AppView,
  AttackKind,
  AttackOption,
  BattleActionKind,
  Combatant,
  CombatantStats,
  ConditionKey,
  EffectSpec,
  FogLevel,
  LogEntry,
  MovePreview,
  ObjectTarget,
  OngoingDamage,
  Party,
  PartyMember,
  Team,
  TerrainTool,
  UndoUnit,
  Zone,
  ZoneBuild,
} from "./types";
import { removeSavedCondition, buildPath, dealDamage, heal, makeLog, nextCid, syncBloodied, toggleCondition, useSurge, remainingSurgesForStats, addEffect, clearTurnStartEffects, basicAttackOf, chargeAttackOf, rushAttackOf, rushShift, planCharge, isDead, isSummoned, addOngoingDamage } from "./engine";
import { CONDITION_LABEL, isObjectCid, objectIdOf, OBJECT_DEFAULTS, DAMAGE_TYPE_LABEL, isLineTool, TERRAIN_TOOLS } from "./types";
import type { DamageType } from "./types";
import {
  parseRange,
  rangeStatus,
  tokenDistance,
  gridDistance,
  losBlocked,
  burstCells,
  blastSquare,
  cellsInRect,
  affectedIn,
  interveningEnemies,
  fmtMod,
  effectiveMoveLimit,
  parseTargetSpec,
  closeBurstCells,
  auraRadius,
  coverOf,
  wallAdjacent,
  wallValidate,
  wallCellsOwnedBy, zoneExpired,
  sameTeam,
  teamOf,
  terrainCostFor,
  difficultWithAuras,
} from "./engine";
import type { CoverLevel, Point, TargetSpec } from "./engine";
import { loadLibrary, parseMonsterLibrary } from "./data";
import { refreshBasicAttacks, buildCharacterCombatant, parseD4eJson, type BuildCharContext, type RawD4e } from "./characterParse";
import { loadCategory } from "./4ebuild/data/loaders";
import type { Entry } from "./4ebuild/data/types";
import AttackDialog from "./AttackDialog";
import {responseUnavailable} from "./battle/manualResponses";
import ManualAttack, {manualResult, describeManual, type Entry as ManualEntry} from "./battle/ManualAttack";
import { tokenName } from "./battle/ManualAttack";
import { withAuraEffects } from "./battle/auraStatus";
import ManualDesk, {manualHints,pendingSaves} from "./battle/ManualDesk";
import {QuickContext,previewHealth} from "./battle/QuickHealth";
import {MapTools,footprint,gridSize} from "./battle/MapTools";
import {validatePath} from "./engine";
import {rotateEdge,rotateEdgeCCW,validEdge,insideEdge} from "./battle/edgeWall";
import {borderKey,edgeKeyOfSegment,sameWallKeys} from "./battle/freeWall";
import {areaCells,areaReminders,liveAreas} from "./battle/manualAreas";
import {markDone,settleTask,tasks} from "./battle/ManualTurn";
import { KIND_LABEL } from "./types";
import type { AttackResolution } from "./AttackDialog";
import OABar from "./battle/OABar";
import NoticeDialog from "./battle/NoticeDialog";
import type { OAProvoker, OAResult } from "./battle/triggers";
import EffectDialog from "./EffectDialog";
import type { EffectApplyTarget } from "./types";
import { applyEffectToCombatant, effectApplyParts, resolveCombatantHitDamagesWithFlow, objectHitLogText, objectImmuneLogText, deathLogText, hitDamageLogText, damageDetailText, attackRollLogText, splitAttackSpecs, collectHitReactions, hasMountableEffect, freshActionBudget, spendAction, actionSlotOf, canSpendAction } from "./battle/resolve";
import { toggleActionSlot, type ActionSlot } from "./battle/resolve";
import FlowView from "./flow/FlowView";
import type { TraceNode } from "./flow/types";
import { saveRoll } from "./battle/saveRoll";
import { describeRoll } from "./rollHistory";
import "./flow/flow.css";
import { canAct, canMove, prohibited, maxActionsPerTurn, flankingAllyOf } from "./battle/conditionRules";
import DebugConsole from "./battle/DebugConsole";
import { parseDebugCommand, debugHelpText } from "./battle/debugCommands";
import { battleBus } from "./battle/events";
import { applyResponses, damageResponseEvents, isAttackResponse, responseName, reviewResponse, type ResponseEvent, type ResponseNote } from "./battle/turnResponse";
import { undoKey } from "./battle/undoKey";
import { restoreCombatants, snapshotBefore } from "./battle/combatantUndo";
import { diagnosticSnapshot, restoreDiagnostics, logEvt, resetDiagLog } from "./diagLog";
import { specsToApplyTarget, detectPowerOA, zoneEnterDetect, hitReactionDetect, applyOaDamage, opportunityLabel } from "./battle/triggers";
import { applyAuraHit, planAuraEntry, auraEnterDetect, auraCheckView, masterAuraDamage, withoutExpiredAuras, resolveAuraEvent, resolveActionAuras, auraAttackReasons } from "./battle/auraRunner";
import { applyBoundary, planBoundary, resolveDeathSave } from "./app/turnBoundary";
import { effectText } from "./battle/effectiveStats";
import SurpriseDialog from "./battle/SurpriseDialog";
import ManualInitiativeDialog from "./battle/ManualInitiativeDialog";
import type { ManualInitValue } from "./battle/ManualInitiativeDialog";
import TurnStartOrderDialog, {AttackDecisionPanel} from "./battle/TurnStartOrderDialog";
import { arrange, type PhaseChoice, type PhasePrompt } from "./battle/phaseOrder";
import EncounterTitle from "./battle/EncounterTitle";
import AppShell from "./main-shell/AppShell";
import BattleView from "./battle/BattleView";
import { applyLogEdit } from "./battle/logEdit";
import { buildBattleFlow } from "./flow-view/fromBattle";
import { refreshOpportunity } from "./battle/resolve";
import FlowPage from "./flow-view/FlowPage";
import AnalysisPage from "./analysis/AnalysisPage";
import { appendFlowNode, makeFlowNode, type FlowNode } from "./core/nodes";
import { retryInitiative, rollInitiativeGroup, manualInitiativeStep } from "./core/initiativeRolls";
import type { FlowNodeStep as InitiativeStep } from "./core/nodes";
import { initiativeOrder } from "./core/initiative";
import { followActive, reorderInitiative } from "./battle/initiativeEdit";
import { CELL } from "./MapGrid";
import { rotateBgAlignCW, rotateBgAlignCCW, type EncounterMeta, type EncounterSnapshot, type MapBgAlign } from "./battle/encounterLib";
import { monsterKeyOf, resolveTeamColor, syncTeamTokenColors } from "./battle/monsterTeams";
import { legacyPending, putEncounter, deleteEncounter, migrateLegacyEncounterLib } from "./storage/encounterDb";
import {attackEvents,attackLoss,checkPause,readPowerPause,type ExtraDraft,type OADraft,type PowerJob,type PowerPause} from "./battle/powerPause";
import {answerExtra,extraPrompt,hasExtra,startExtra,type ExtraAction,type ExtraBatch,type ExtraChoice,type ExtraRoot} from "./battle/extraAttack";
import {hitEvent,type ExtraScene} from "./battle/extraStrike";
import {startHitReaction,reactionView,saveDecision,finishHitReaction} from "./battle/hitReaction";
import { saveHotSession, loadHotSession, clearHotSession } from "./storage/hotSession";
import {
  hydrateSnapshotPortraits,
  migrateCharPoolPortraits,
  stripRawPortraits,
  stripSnapshotPortraits,
} from "./battle/portraitStore";
import { advanceActor, forcedStep } from "./battle/turn";
import { runEffectTargetWithFlow } from "./battle/turnFlow";
import { readFileAsDataUrl, compressDataUrlToBudget } from "./4ebuild/lib/image";
import { cachePutImage, cacheGetImage } from "./4ebuild/lib/imageCache";
import MonstersView from "./MonstersView";
import CharactersView from "./characters/CharactersView";
import CarBuildView from "./carbuild/CarBuildView";
import HomebrewPage from "./homebrew/HomebrewPage";
import { migrateCharacter, type Character } from "./4ebuild/sheet/character";
import { loadCards, uid, safeSetItem } from "./4ebuild/lib/storage";
import StorageAlert from "./4ebuild/components/StorageAlert";
import Encyclopedia from "./4ebuild/Encyclopedia";
import ThemeScope from "./carbuild/ThemeScope";
import SettingsView from "./SettingsView";
import ExportView from "./ExportView";
import MonsterBuilder from "./MonsterBuilder";
import { useEncounterWorld } from "./app/useEncounterWorld";
import {
  clearCharacterPositions,
  positionsFromWorld,
  replaceCharacterPositions,
  setCharacterPosition,
  syncRemovals,
} from "./app/characterWorld";
import { replaceZones, zonesFromWorld } from "./app/zoneWorld";
import {
  clearEconomy,
  economyFromCombatant,
  patchEconomies,
  patchEconomy,
  replaceEconomy,
  resolveValue,
  setEconomy,
  setTurn,
} from "./app/battleWorld";
import {
  applySettings,
  loadChars,
  loadParties,
  loadSettings,
  loadTeams,
  saveChars,
  saveParties,
  saveSettings,
  saveTeams,
  SETUP_TABS,
  type MonsterTeam,
  type Settings,
  type PanelKey,
} from "./uiPrefs";

function nextPartyId(): string {
  return "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

const LEGACY_CARDS_MIGRATED_KEY = "es.chars.legacyCardsMigrated.v1";

/** 角色池是唯一角色数据源；首次启动时把旧车卡存档中未入库的卡合并进来。 */
function loadInitialCharPool(): CombatantStats[] {
  const saved = loadChars();
  const recovered: CombatantStats[] = [];
  if (!saved) {
    const seen = new Set<string>();
    for (const party of loadParties()) {
      for (const member of party.members) {
        if (member.source !== "pc" || !member.stats?.rawChar || seen.has(member.name)) continue;
        seen.add(member.name);
        recovered.push(member.stats);
      }
    }
  }

  const now = Date.now();
  const pool = (saved ?? recovered).map((stats) => ({
    ...stats,
    id: stats.id ?? uid(),
    updatedAt: stats.updatedAt ?? now,
  }));
  let migrated = false;
  try {
    migrated = localStorage.getItem(LEGACY_CARDS_MIGRATED_KEY) === "1";
  } catch {
    /* ignore */
  }
  if (migrated) return pool;

  const emptyCtx: BuildCharContext = {
    classes: [],
    classMap: new Map(),
    raceMap: new Map(),
    featMap: new Map(),
    itemMap: new Map(),
  };
  for (const card of loadCards()) {
    const char = migrateCharacter(card.char);
    const stats = buildCharacterCombatant(char as unknown as RawD4e, emptyCtx);
    if (pool.some((p) => p.id === card.id || p.name === stats.name)) continue;
    pool.push({
      ...stats,
      id: card.id || uid(),
      rawChar: char as unknown as Record<string, unknown>,
      updatedAt: card.updatedAt || now,
    });
  }
  return pool;
}

/** 历史涂色的本地持久化键 */
const COLOR_HISTORY_KEY = "es-color-history";

/** 历史涂色容量（最近 16 个） */
const COLOR_HISTORY_LIMIT = 16;

/** 读取历史涂色（最多 16 个，校验 6 位十六进制色值） */
function loadColorHistory(): string[] {
  try {
    const raw = localStorage.getItem(COLOR_HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((c): c is string => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c))
      .slice(0, COLOR_HISTORY_LIMIT);
  } catch {
    return [];
  }
}

/** 保存历史涂色 */
function saveColorHistory(h: string[]): void {
  safeSetItem(COLOR_HISTORY_KEY, JSON.stringify(h), "appearance");
}

/** 地形格双态开关：有则删、无则加 */
function toggleCell(set: Set<string>, k: string): Set<string> {
  const n = new Set(set);
  if (n.has(k)) n.delete(k);
  else n.add(k);
  return n;
}

/** 参战者 setter 兼容：值或更新函数（世界写作入口用）。 */
function resolveCombatants(
  next: Combatant[] | ((prev: Combatant[]) => Combatant[]),
  prev: Combatant[],
): Combatant[] {
  return typeof next === "function" ? next(prev) : next;
}

function confirmRemoval(target:Combatant,review:string) {
  return window.confirm(responseName(target)+" · 请 DM 核对"+review+"。\n确认后结算离场与连带效果，例外由 DM 处理。取消则交 DM 手动结算。");
}

/** 棋子只保留自己的账本：位置归永久物、行动经济归 world.economy，写入时清空重复字段。 */
function normalizeRuntime(c: Combatant): Combatant {
  if (c.conditions.includes("unconscious") || isDead(c)) c=closeStance(c);
  if (
    c.pos === null &&
    c.actionBudget === undefined &&
    c.actionPoints === undefined &&
    c.apUsedThisRound === undefined
  ) {
    return c;
  }
  return { ...c, pos: null, actionBudget: undefined, actionPoints: undefined, apUsedThisRound: undefined };
}

/** 地形格移除：无则原样返回，有则删（擦除工具用） */
function removeCell(set: Set<string>, k: string): Set<string> {
  if (!set.has(k)) return set;
  const n = new Set(set);
  n.delete(k);
  return n;
}

/** 读取图片 data URL 的原始尺寸（供导入地图背景时计算自适应缩放）。 */
function imageSizeOf(src: string): Promise<{ naturalWidth: number; naturalHeight: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight });
    img.onerror = () => reject(new Error("图片加载失败"));
    img.src = src;
  });
}

/** 框选校准（导入地图）：用户框出印刷网格的一个方格（es-map 表面坐标 rect），
    据此重新计算 缩放+偏移，使虚线网格贴合该方格（1 个框选格 = 1 个 CELL）。 */
function calibMapBgFromRect(
  align: MapBgAlign,
  rect: { x: number; y: number; width: number; height: number },
  cell: number,
): MapBgAlign {
  const rw = rect.width;
  const rh = rect.height;
  if (!(rw > 2 && rh > 2)) return align;
  // 新缩放：让框选方格的平均边长 = 1 个格（CELL）
  const scale = align.scale * cell / ((rw + rh) / 2);
  if (!(scale > 0)) return align;
  const k = scale / align.scale;
  // 图片内坐标（相对图片左上角）缩放后显示位置 = offsetX + 新图片内坐标
  const dx = (rect.x - align.offsetX) * k;
  const dy = (rect.y - align.offsetY) * k;
  // 让框选方格左上角（= 印刷网格交点）落在最近的网格线交点上
  const mx = Math.round(rect.x / cell);
  const my = Math.round(rect.y / cell);
  return {
    ...align, // 保留 baseW：基准宽度与网格 cols 解耦，列数变化不拉伸背景
    offsetX: mx * cell - dx,
    offsetY: my * cell - dy,
    scale,
  };
}

// 强制移动的直线合法落点：from→to 必须是直/斜连续线（含对角），返回中间+落点；否则 null。
function straightMovePath(from: Point, to: Point): Point[] | null {
  const dx = to.x - from.x, dy = to.y - from.y;
  const sx = dx < 0 ? -1 : dx > 0 ? 1 : 0;
  const sy = dy < 0 ? -1 : dy > 0 ? 1 : 0;
  if (dx === 0 && dy === 0) return null;
  if (dx !== 0 && dy !== 0 && Math.abs(dx) !== Math.abs(dy)) return null;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  const pts: Point[] = [];
  for (let i = 1; i <= steps; i++) pts.push({ x: from.x + sx * i, y: from.y + sy * i });
  return pts;
}
// 依据 万律·强制移动：与源共线且变远→推，变近→拉，其它直线→滑
function forcedVerb(from: Point, to: Point, attPos: Point | null): "推" | "拉" | "滑" {
  if (!attPos) return "滑";
  const cross = (from.x - attPos.x) * (to.y - attPos.y) - (from.y - attPos.y) * (to.x - attPos.x);
  if (cross !== 0) return "滑";
  const df = (from.x - attPos.x) ** 2 + (from.y - attPos.y) ** 2;
  const dt = (to.x - attPos.x) ** 2 + (to.y - attPos.y) ** 2;
  return dt > df ? "推" : "拉";
}

/** 体型条件校验（sizeCond 形如「中型或更小」「大型或更大」）→ 目标占格是否满足 */
function sizeCondOk(cond: string, grid: number): boolean {
  const m = cond.match(/(超巨型|巨型|大型|中型|小型|微型)(?:或(更大|更小))?/);
  if (!m) return true;
  const cellBase = footprint(m[1]);
  const dir = m[2] ?? "";
  if (!dir) return grid === cellBase;
  return dir === "更大" ? grid >= cellBase : grid <= cellBase;
}

/** 目标定义校验（敌/友过滤 + 条件目标 + 体型条件）：返回不满足的提示；null = 通过 */
function targetSpecHint(spec: TargetSpec, attacker: Combatant, target: Combatant): string | null {
  if (spec.faction === "enemy" && sameTeam(target, attacker)) return `${target.name} 是己方，不满足「敌人」目标条件。`;
  if (spec.faction === "ally" && !sameTeam(target, attacker)) return `${target.name} 是敌方，不满足「盟友」目标条件。`;
  if (spec.condTarget) {
    const k = spec.condTarget as ConditionKey;
    if (!target.conditions.includes(k)) return `${target.name} 未处于「${CONDITION_LABEL[k] ?? k}」状态，不满足目标条件。`;
  }
  if (spec.sizeCond && !sizeCondOk(spec.sizeCond, target.size)) return `${target.name} 体型不满足「${spec.sizeCond}」目标条件。`;
  return null;
}

/** 效果语义化中的最大强制移动距离（推/拉/滑）；无 → null（批 1-8：8 方向箭头距离上限） */
function forcedMoveMaxDist(attack: AttackOption): number | null {
  const spec = (attack.effectSpecs ?? []).find((s) => s.kind === "push" || s.kind === "pull" || s.kind === "slide");
  return spec && spec.value && spec.value > 0 ? spec.value : null;
}

/** 物体目标免疫判定（批 4-4a-3）：物体免疫暗蚀/毒素/心灵伤害，且免疫对抗意志的攻击 */
function attackImmuneToObject(a: Pick<AttackOption, "defense" | "damageType">): boolean {
  if (a.defense === "will") return true;
  return a.damageType === "necrotic" || a.damageType === "poison" || a.damageType === "psychic";
}

/** 物体目标 → 结算条伪 Combatant（批 4-4a-3）：仅提供结算条所需字段；will 置极高 → 对抗意志自动未命中 */
function objectAsTarget(o: ObjectTarget): Combatant {
  return {
    cid: o.id,
    name: o.name,
    ac: o.ac,
    fort: o.fort,
    ref: o.ref,
    will: 1e6,
    hp: o.hp,
    maxHp: o.maxHp,
    conditions: [],
    effects: [],
  } as unknown as Combatant;
}

/** 移动结算参数（批 2-3：点击/拖拽/快步共用 finishMove） */
interface MoveOpts {
  power?: AttackOption;
  dist: number;
  limited: boolean;
  shift?: boolean;
  /** 自动寻路分支显示「(N 点移动力)」 */
  costText?: string;
}

interface BattleFlowSegment {
  id: number;
  title: string;
  trace: TraceNode[];
}

/** 待裁决弹窗通知（区域/灵气等含 DM 裁决项的提示，D-053 统一弹窗）。 */
interface PendingNotice {
  title: string;
  lines: string[];
}

/** 逐格移动会话：移动被触发点（借机/区域/灵气裁决）暂停时保存剩余路径。 */
interface MoveSession {
  startAction?:ActionSlot;
  afterShift?:AttackOption;
  journey?:Journey;
  stopKey?:string;
  rangedChoice?:ExtraChoice;
  charge?:{targetId:string;attack:AttackOption};
  mover: Combatant;
  remaining: Point[];
  traveled: Point[];
  startPos: Point;
  opts: MoveOpts;
  /** 本步产生过区域/灵气等副作用 → 等 combatants 落地后重新同步移动者再继续 */
  needsResync?: boolean;
  /** 当前一步已裁决。移动到下一格时重置。 */
  oaChecked?: boolean;
  /** 本次移动会话已触发过的 zoneId（同一移动里，同一效果只触发一次） */
  zonesFired?: Set<string>;
  /** 本次移动会话已触发过的持有者与灵气组合 */
  aurasFired?: Set<string>;
}

/** 遭遇流节点标题截断（详情里保留全文）。 */
function clipFlowText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** 行动槽位中文名（日志/提示用）。 */
const ACTION_SLOT_LABEL: Record<string, string> = {
  standard: "标准",
  move: "移动",
  minor: "次要",
  free: "自由",
  opportunity: "借机",
  immediate: "反应",
};

export default function App() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [movePreview, setMovePreview] = useState<MovePreview | null>(null);
  const [pendingPlace, setPendingPlace] = useState<string | null>(null);
  // 瞄准模式：右侧面板选中威能后，在地图上点选目标
  const [aim, setAim] = useState<{ attackerId: string; attack: AttackOption } | null>(null);
  // 近程爆发的起始格（大型生物可点自身占用格选择；null=默认左上格）
  const [aimOrigin, setAimOrigin] = useState<Point | null>(null);
  /** 复用落点选择及取消操作。快步在提交前另行寻路。 */
  const [grants,setGrants]=useState<PendingGrant[]>([]);
  const [showRemovals,setShowRemovals]=useState(false);
  const [endingGrant,setEndingGrant]=useState(false);
  const [teleportMode, setTeleportMode] = useState<{ cid: string; range: number; grantedShift?:boolean;
    sequence?:TeleportSequence;
    power?: {attack:AttackOption; round:number; origin:Point} } | null>(null);
  // 多目标威能（如 一个或两个生物）已点选的目标 cid 列表
  const [aimSel, setAimSel] = useState<string[]>([]);
  // 选择性近程/区域威能：已确定的效果区域（供地图高亮 + 继续点选目标）
  const [aimArea, setAimArea] = useState<{ cells: Set<string>; label: string; anchor?:Point; candidates?:string[]; teleport?:boolean } | null>(null);
  /** 当前展示的灵气（灵气N）：地图高亮环绕持有者的填满区域 */
  const [auraView, setAuraView] = useState<{ attackerId: string; attack: AttackOption; radius: number } | null>(null);
  const [pendingAttack, setPendingAttack] = useState<{
    responses?:import("./battle/manualResponses").ResponsePick[];
    manualDamage?:string;
    anchor?:Point;
    footprint?:Set<string>;
    review?:AttackResolution;
    declarationId?:string;
    attackerId: string;
    attack: AttackOption;
    targetIds: string[];
    /** 临时瞄准顺序，每段一个目标。结算结果沿用各目标的 segments。 */
    segmentTargets?: string[];
    rangeText: string;
    /** 目标词条是否强制包含全部（弹窗中不可取消勾选） */
    forced: boolean;
    /** 逐目标掩护等级（批 2-4）：AttackDialog 据此自动勾选部分/超级掩护调整值 */
    coverByTarget?: Record<string, CoverLevel>;
    /** P0-9：逐目标是否被夹击（夹击自动 +2） */
    flankByTarget?: Record<string, boolean>;
    /** P0-9：逐目标隐蔽等级（迷雾/隐形 → 部分/全隐蔽） */
    concealByTarget?: Record<string, "partial" | "total">;
  } | null>(null);
  /** 效果型威能：地图「强制移动模式」——8 方向箭头 / 点直线落点，逐个移动目标 */
  const [effectMove, setEffectMove] = useState<{
    attackerId: string;
    attack: AttackOption;
    /** 本次已强制移动的目标 cid */
    moved: string[];
    /** 当前正被选作移动对象的 cid */
    mover: string | null;
    /** 限定可移动目标（攻击+推拉滑命中后才进入）：只允许列出的目标被移动 */
    hitOnly?: string[];
    /** 命中段的可选位移预览，共用原攻击的撤回单元。 */
    segmentMove?: boolean;
    /** 独立强制移动仅预览，确认后才写入战场和触发入格效果。 */
    steps?: {cid:string; from:Point; to:Point; dist:number}[];
    /** 各被移目标在本轮强制移动开始时的原位置（取消时按此还原） */
    origPts: Record<string, Point>;
  } | null>(null);
  /** 效果型威能：移动结束后的效果结算弹窗（状态/持续伤害/再生） */
  const [pendingEffect, setPendingEffect] = useState<{
    attackerId: string;
    attack: AttackOption;
    defaultTargets: string[];
    /** 本次可挂载的语义化效果子集（按 4e 命中/未命中分段过滤）；缺省 = attack.effectSpecs 全部 */
    specsOverride?: EffectSpec[];
    finishMove?: boolean;
    next?:{attackerId:string;attack:AttackOption;defaultTargets:string[];specsOverride?:EffectSpec[]};
  } | null>(null);
  /** 强制移动直线落点被阻挡（批 3 收尾）：路径第 blockedAt+1 格被 blockedBy 阻挡，DM 选择停在障碍前 / 自定义距离 */
  const [blockedMove, setBlockedMove] = useState<{
    moverCid: string;
    attack: AttackOption;
    pts: Point[];
    /** 第一个被阻挡的路径下标（0=第一格即被挡，无法移动） */
    blockedAt: number;
    blockedBy: string;
  } | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  // 待裁决弹窗队列（D-053）：区域/灵气等含 DM 裁决项的提示，逐条弹出
  const [notices, setNotices] = useState<(PendingNotice & { id: number })[]>([]);
  const noticeSeqRef = useRef(0);
  const [formRequest,setFormRequest]=useState<{actor:Combatant;power:AttackOption;rule:import("./types").FormRule}|null>(null);
  const [disguise,setDisguise]=useState<{actor:Combatant;index:number}|null>(null);
  // 遭遇流节点：随结构化战斗日志写入并随遭遇保存；同一撤回单元（同一次操作）合并成一个节点的多个步骤。
  const [branches,setBranches]=useState<RollBranch[]>([]);
  const [flowNodes, setFlowNodes] = useState<FlowNode[]>([]);
  const flowNodeSeqRef = useRef(0);
  /** 是否已进入「记录阶段」：新地图确定先攻前为 false，期间不写任何战斗记录。 */
  const battleRecordEnabledRef = useRef(true);
  // 可撤回操作单元：快照式事务栈（与 combatants/log 平行，供「撤回动作/整回合回滚」）
  const [undoStack, setUndoStack] = useState<UndoUnit[]>([]);
  const undoSeqRef = useRef(0);
  const [lineage,setLineage]=useState<Pick<Moment,"encounter"|"branch">>(()=>({encounter:crypto.randomUUID(),branch:crypto.randomUUID()}));
  const liveMoment=useRef<Moment|null>(null);
  const revision=useRef(0);
  const undoRef = useRef<UndoUnit | null>(null);
  // 仅为本次撤回记住离场灵气持有者原来的位置，不扩展存档或回合字段。
  const removedAuraOwners = useRef(new WeakMap<UndoUnit, Map<string, {row:number; order:number}>>());
  /** 当前场景绘制手势是否真的改动了图层（D-059：无改动的空手势不产生撤回单元） */
  const sceneDirtyRef = useRef(false);
  /** 区域效果放置中（批 2-2b）：zone=点中心格落地；wall=连续点选塑形格；null=无放置 */
  const [zoneBuild, setZoneBuild] = useState<ZoneBuild | null>(null);
  /** 放置期校验失败的红标格（如非法墙格），批 2b-4 */
  const [invalidZoneCell, setInvalidZoneCell] = useState<string | null>(null);
  // 受击反应从栈顶投影，现场与读档共用。移动与威能借机仍使用原续接。
  type PendingOA = {mover:Combatant; protecting?:boolean; protectedOnce?:boolean} & (
    | {kind:"move"|"power"; job?:PowerJob; provokers:OAProvoker[]; restored?:OADraft}
    | ReturnType<typeof reactionView>
  );
  const [pendingOA, setPendingOA] = useState<PendingOA|null>(null);
  type ManualParent={rows:ManualEntry[]; proof?:DamageReceipt; units:Combatant[]; basis:string};
  type WaitingExtra={action:ExtraAction;draft:ExtraDraft;manualParent?:ManualParent};
  const [pendingExtra,setPendingExtra]=useState<WaitingExtra|null>(null);
  const openingExtra=useRef<ExtraRoot|null>(null);
  const liveExtra=useRef<WaitingExtra|null>(null);
  useLayoutEffect(()=>{
    liveExtra.current=pendingExtra;
    return ()=>{liveExtra.current=null};
  },[pendingExtra]);
  const liveAttack=useRef<typeof pendingAttack>(null);
  useLayoutEffect(()=>{
    liveAttack.current=pendingAttack;
    return ()=>{liveAttack.current=null};
  },[pendingAttack]);
  const liveOA=useRef<typeof pendingOA>(null);
  useLayoutEffect(()=>{
    liveOA.current=pendingOA;
    return ()=>{liveOA.current=null};
  },[pendingOA]);
  const oaDeferredRef = useRef<((results: OAResult[] | null) => void) | null>(null);
  // 保存已经确认的检定。等待最新世界提交后只消费一次，不重新打开攻击骰面板。
  const resumePower = useRef<PowerJob|null>(null);
  const [paused,setPaused]=useState(false);
  const pausing=useRef(false);
  const armPower=useCallback((job:PowerJob)=>{
    oaDeferredRef.current=()=>{resumePower.current=job};
  },[]);
  // 批 4-4a-2：召唤兽绑定召出者模式——bindTarget=待绑定的召唤兽 cid；激活时点棋子绑定、点空格取消
  const [bindTarget, setBindTarget] = useState<string | null>(null);
  // 批 6f：守护者绑定主人模式——bindMaster=待绑定的守护者 cid；激活时点棋子设置为主人、点空格取消
  const [bindMaster, setBindMaster] = useState<string | null>(null);
  // 突袭轮：弹窗开关 + 突袭状态
  const [surpriseDlgOpen, setSurpriseDlgOpen] = useState(false);
  const [surpriseView, setSurpriseView] = useState<{ attackers: string[]; active: boolean } | null>(null);
  // 手动录入先攻：弹窗开关
  const [manualInitDlgOpen, setManualInitDlgOpen] = useState(false);
  const [mapCols, setMapCols] = useState(20);
  const [mapRows, setMapRows] = useState(20);
  const [monsters, setMonsters] = useState<CombatantStats[]>([]);
  const [ready, setReady] = useState(false);
  // 私设资源包变更后递增：触发角色派生属性重算（官方数据本身有缓存，重读用户层开销很小）
  const [dataRev, setDataRev] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // 场景图层：墙(障碍) / 困难 / 遮蔽(轻雾/重雾/暗)，三者语义正交
  // 静态地形（墙/困难/水域/坠落/陷阱）与区域 zones 已迁入同一个 World，这里只取投影值与兼容 setter
  const {
    world,
    updateWorld,
    obstacles,
    difficult,
    water,
    chasm,
    traps,
    zones,
    setObstacles,
    setDifficult,
    setWater,
    setChasm,
    setTraps,
    setZones,
  } = useEncounterWorld(mapCols, mapRows);

  // 边框墙体拖动笔画：整段按下→抬起合并成一个撤回单元；obstaclesRef 保证同一帧内连续命中格边时都基于最新集合
  const edgeStrokeRef = useRef(false);
  const obstaclesRef = useRef(obstacles);
  obstaclesRef.current = obstacles;

  // 回合指针与行动经济唯一来源：同一个 World（第 4 阶段）。这里只读投影 + 兼容 setter。
  const { order: turnOrder, index: turnIndex, round, phase } = world.turn;
  const updateTurn = useCallback(
    (fn: (turn: typeof world.turn) => typeof world.turn) => {
      updateWorld((w) => setTurn(w, fn(w.turn)));
    },
    [updateWorld],
  );
  const setTurnOrder = useCallback(
    (next: string[] | ((prev: string[]) => string[])) =>
      updateTurn((t) => {
        const order = resolveValue(next, t.order);
        return order === t.order ? t : { ...t, order };
      }),
    [updateTurn],
  );
  const setTurnIndex = useCallback(
    (next: number | ((prev: number) => number)) =>
      updateTurn((t) => {
        const index = resolveValue(next, t.index);
        return index === t.index ? t : { ...t, index };
      }),
    [updateTurn],
  );
  const setRound = useCallback(
    (next: number | ((prev: number) => number)) =>
      updateTurn((t) => {
        const round = resolveValue(next, t.round);
        return round === t.round ? t : { ...t, round };
      }),
    [updateTurn],
  );
  const setPhase = useCallback(
    (next: typeof world.turn.phase | ((prev: typeof world.turn.phase) => typeof world.turn.phase)) =>
      updateTurn((t) => {
        const phase = resolveValue(next, t.phase);
        return phase === t.phase ? t : { ...t, phase };
      }),
    [updateTurn],
  );

  /** 写一个角色的行动经济（动作预算/行动点），世界为唯一账本。 */
  const writeEconomy = useCallback(
    (cid: string, patch: { actionBudget?: Combatant["actionBudget"]; actionPoints?: number; apUsedThisRound?: boolean }) => {
      updateWorld((w) => patchEconomy(w, cid, patch));
    },
    [updateWorld],
  );

  // 参战者唯一来源：World.combatants（第 5 阶段）。setCombatants 保留原签名，内部写回世界。
  const setCombatants = useCallback(
    (next: Combatant[] | ((prev: Combatant[]) => Combatant[])) => {
      updateWorld((w) => {
        const resolved = withoutExpiredAuras(resolveCombatants(next, w.combatants));
        if (resolved === w.combatants) return w;
        // 清掉重复账本字段（只对真正带字段的棋子新建对象，未变化的保持原引用）。
        let dirty = false;
        const normalized = resolved.map((c) => {
          const n = normalizeRuntime(c);
          if (n !== c) dirty = true;
          return n;
        });
        return syncRemovals({ ...w, combatants: dirty ? normalized : resolved, version: w.version + 1 });
      });
    },
    [updateWorld],
  );

  // 位置唯一来源：World 里的 app:char: 永久物（未放置 → null）；行动经济叠加世界值。
  const characterPositions = useMemo(() => positionsFromWorld(world), [world]);
  const combatants = useMemo(
    () =>
      world.combatants.map((c) => ({
        ...c,
        ...(world.economy.get(c.cid) ?? {}),
        pos: c.removal ? null : characterPositions.get(c.cid) ?? null,
      })),
    [world, characterPositions],
  );
  const mapCombatants = useMemo(() => {
    if (!effectMove?.steps?.length) return combatants;
    const preview = new Map(effectMove.steps.map(step => [step.cid, step.to]));
    return combatants.map(c => preview.has(c.cid) ? {...c, pos:preview.get(c.cid)!} : c);
  }, [combatants, effectMove?.steps]);

  /** 写世界位置与占地（pos=null 表示回到未放置）。 */
  const setCombatantPos = useCallback(
    (cid: string, pos: Point | null, size = 1) => {
      updateWorld((w) => setCharacterPosition(w, cid, pos, size));
    },
    [updateWorld],
  );
  /** 从世界移除角色（棋子离场/被移除时保持账本干净）。 */
  const removeCombatantPos = useCallback(
    (cid: string) => {
      updateWorld((w) => setCharacterPosition(w, cid, null));
    },
    [updateWorld],
  );
  const [fog, setFog] = useState<Record<string, FogLevel>>({});
  const sightFog=useMemo(()=>zoneFog(fog,zones),[fog,zones]);
  // 涂色图层：格 "x,y" → 用户涂抹的地图底色；mapColor 为涂色工具的当前画笔颜色
  const [wallPalette,setWallPalette]=useState<WallPalette>({});
  const [mapTexts, setMapTexts] = useState<import("./types").MapText[]>([]);
  const [cellColors, setCellColors] = useState<Record<string, string>>({});
  const [colorNotes, setColorNotes] = useState<Record<string, string>>({});
  const updateColorNote = useCallback((color: string, text: string) => {
    setColorNotes(prev => readColorNotes({ ...prev, [color]: text }));
  }, []);
  const [mapColor, setMapColor] = useState("#9e9e9e");
  // 历史涂色：最近 16 个使用过的颜色（最新在前），本地持久化
  const [colorHistory, setColorHistory] = useState<string[]>(loadColorHistory);
  const applyMapColor = useCallback((c: string) => {
    setMapColor(c);
    const rgb = c.slice(0, 7);
    setColorHistory((prev) => {
      if (prev[0] === rgb) return prev;
      const n = [rgb, ...prev.filter((x) => x !== rgb)].slice(0, COLOR_HISTORY_LIMIT);
      saveColorHistory(n);
      return n;
    });
  }, []);
  // 物体目标（批 4-4a-3）：墙/陷阱格 → 物体数据（AC/强韧/反射/HP，DM 定值）。id 见 objectIdOf
  const [objects, setObjects] = useState<Record<string, ObjectTarget>>({});
  const [sceneTool, setSceneToolState] = useState<TerrainTool>(null);
  const [view, setView] = useState<AppView>("battle");
  // 遭遇视图阶段：manage=管理遭遇(封存后进入，中心显示存档库卡片) / run=进行遭遇(完整地图)
  const [stage, setStage] = useState<"manage" | "run">("manage");
  // 遭遇存档库（提升到 App，供管理阶段卡片与存档库共用）。
  // 快照体积大，存 IndexedDB（storage/encounterDb），不再写 localStorage。
  const [encLib, setEncLib] = useState<EncounterMeta[]>([]);
  const [encLibReady, setEncLibReady] = useState(false);
  const [libraryError,setLibraryError] = useState(false);
  const [libraryAttempt,retryLibrary] = useState(0);
  const saveDialog = useRef<HTMLDialogElement>(null);
  const libraryBusy = useRef(false);
  // 当前正在进行的遭遇（从存档库打开时记录其 id/name；新建地图则重置）。用于结束遭遇时更新而非重复新增
  const [currentEnc, setCurrentEnc] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    let active = true;
    let failed = false;
    void migrateLegacyEncounterLib(()=>{ failed = true; }).then((lib) => {
      if (!active) return;
      const sorted = [...lib].sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
      setEncLib(sorted);
      setLibraryError(failed);
      setEncLibReady(!failed);
    });
    return () => {
      active = false;
    };
  }, [libraryAttempt]);

  // 万律页预填搜索词（供「场景棋子栏·万律条目」跳转）
  const [rulesPrefill, setRulesPrefill] = useState<string>("");
  // 遭遇视图左/右栏开关（迁移到顶部操作栏控制）
  const [leftTab, setLeftTab] = useState<"setup" | "turn">("setup");
  const [layout]=useState(()=>{
    try{return JSON.parse(localStorage.getItem("ff.battle.layout")??"{}")??{}}catch{return {}}
  });
  const savedOpen=(key:string,fallback=true):boolean=>typeof layout[key]==="boolean"?layout[key]:fallback;
  const [turnOpen,setTurnOpen]=useState(()=>savedOpen("turnOpen",false));
  const [leftOpen, setLeftOpen] = useState(()=>savedOpen("leftOpen"));
  const [sideOpen, setSideOpen] = useState(()=>savedOpen("sideOpen"));
  // 怪物 / 角色详情各自独立成窗，显隐分别由顶部开关控制（互不抢占同一个窗口）
  const [monsterDetailOpen, setMonsterDetailOpen] = useState(()=>savedOpen("monsterDetailOpen"));
  const [characterDetailOpen, setCharacterDetailOpen] = useState(()=>savedOpen("characterDetailOpen"));
  // 左栏布置区 tab（场景 / 怪物 / 角色）
  const [leftSetupTab, setLeftSetupTab] = useState<PanelKey>("scene");
  // 右栏布置区 tab（场景 / 怪物 / 角色，按面板设置停靠）
  const [sideTab, setSideTab] = useState<PanelKey>("scene");
  // 底部「全员数据」数据栏开关（默认常驻显示）
  const [rosterOpen, setRosterOpen] = useState(()=>savedOpen("rosterOpen"));
  // B5 调试指令窗口展开态：入口已移至左侧导航栏（遭遇流上方），仅战斗进行阶段可用
  const [debugOpen, setDebugOpen] = useState(false);
  // 离开战斗进行阶段时自动收起，避免下次进入时残留展开态
  useEffect(() => {
    if (!(view === "battle" && stage === "run")) setDebugOpen(false);
  }, [view, stage]);
  // 旧「工作流」trace 查看器：顶部入口已移除（与遭遇流重复），采集继续保留；
  // 排查结算时把初始值临时改为 true 即可打开对话框。
  const [flowSegments, setFlowSegments] = useState<BattleFlowSegment[]>([]);
  const [flowOpen, setFlowOpen] = useState(false);
  const flowSeqRef = useRef(0);
  const [preferences, setSettings] = useState<Settings>(loadSettings);
  const manual = !!preferences.manualMode;
  const [desk,setDesk]=useState<boolean|string>(false);
  const [reviewEnd,setReviewEnd]=useState(false);
  const settings = useMemo<Settings>(()=>manual ? {...preferences, auto:{
    attack:{roll:false,mods:false,hit:false,critFail:false,damage:false,effects:false},
    turn:{ongoing:false,regen:false,saveEnd:false,deathSave:false,actionBudget:false,stateExpire:true,manualOrder:false},
    life:{bloodied:true,condMods:false,damageMods:false},
    trigger:{aura:false,oppDetect:false,oppResolve:false,provoke:false,zone:false},
    resource:{actionPoint:false}
  }} : preferences,[preferences,manual]);
  const fieldFacts = useMemo(()=>({auras:settings.auto.trigger.aura,terrain:{水域:water,困难地形:difficult}}),
    [settings.auto.trigger.aura,water,difficult]);
  const checkCombatants = useMemo(() => auraCheckView(combatants,mapCols,mapRows,obstacles,fieldFacts),
    [fieldFacts,combatants,mapCols,mapRows,obstacles]);
  const cardCombatants = useMemo(() => mapCombatants === combatants ? checkCombatants :
    auraCheckView(mapCombatants,mapCols,mapRows,obstacles,fieldFacts),
    [mapCombatants,combatants,checkCombatants,fieldFacts,mapCols,mapRows,obstacles]);
  const [teams, setTeams] = useState<MonsterTeam[]>(loadTeams);
  // 怪物编队配色变化时同步地图棋子：带 `mt:${teamId}` 标记的棋子按「成员色 > 队伍色」更新描边与投影颜色
  useEffect(() => {
    setCombatants((prev) => syncTeamTokenColors(prev, teams));
  }, [teams, setCombatants]);
  /** 把指定场上棋子登记到怪物编队（自动识别成队时调用），并按编队当前配色立即上色 */
  const assignTeamToTokens = useCallback(
    (cids: string[], team: string) => {
      if (cids.length === 0) return;
      const set = new Set(cids);
      const teamId = team.startsWith("mt:") ? team.slice(3) : "";
      const t = teams.find((x) => x.id === teamId);
      setCombatants((prev) =>
        prev.map((c) => {
          if (!set.has(c.cid)) return c;
          const desired = t ? resolveTeamColor(t, monsterKeyOf(c), c.name) : undefined;
          if (c.team === team && c.color === desired) return c;
          const next: Combatant = { ...c, team };
          if (desired) next.color = desired;
          else delete next.color;
          return next;
        }),
      );
    },
    [teams, setCombatants],
  );
  const [parties, setParties] = useState<Party[]>(loadParties);
  // 角色池是角色卡界面与车卡存档的唯一数据源；旧版本可从队伍和独立车卡存档回收角色。
  const [charPool, setCharPool] = useState<CombatantStats[]>(loadInitialCharPool);
  const charPoolRef = useRef(charPool);
  charPoolRef.current = charPool;
  const loadEncRef = useRef<HTMLInputElement>(null);
  // 地图背景图（导入地图功能）：图片字节存 IndexedDB，遭遇快照只存缓存键；对齐参数随快照保存
  const [mapBg, setMapBg] = useState<string | null>(null);
  const [mapBgKey, setMapBgKey] = useState<string | null>(null);
  const [mapBgAlign, setMapBgAlign] = useState<MapBgAlign>({ offsetX: 0, offsetY: 0, scale: 1, baseW: 20 * CELL });
  const [mapBgDlg, setMapBgDlg] = useState(false);
  const [mapBgCalib, setMapBgCalib] = useState(false); // 框选校准模式：在地图上框选印刷网格的一个方格
  // 背景图异步加载竞态守卫：导入/加载/清空时自增，旧请求结果不再生效
  const bgSeq = useRef(0);
  const mapBgRef = useRef<HTMLInputElement>(null);

  // 立绘迁移：旧存档把立绘 data URL 直接塞在 es.chars 里。
  // 首次启动把图片字节搬到 IndexedDB，rawChar 只保留引用键，localStorage 只存索引。
  const [charPortraitsReady, setCharPortraitsReady] = useState(false);
  useEffect(() => {
    let active = true;
    void migrateCharPoolPortraits(charPoolRef.current).then((next) => {
      if (!active) return;
      if (next !== charPoolRef.current) setCharPool(next);
      setCharPortraitsReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // 角色池落盘（导入/改卡/玩家名/速览写回后同步保存）；等立绘迁移完成再写，避免先把大图写回去
  useEffect(() => {
    if (!charPortraitsReady) return;
    saveChars(charPool);
    try {
      localStorage.setItem(LEGACY_CARDS_MIGRATED_KEY, "1");
    } catch {
      /* ignore */
    }
  }, [charPool, charPortraitsReady]);

  // 应用 UI 设置（主题色 / 棋子圆角 / 网格）
  useEffect(() => {
    applySettings(settings);
  }, [settings]);

  // 角色推导词条（与速览页 useGlance 同源同缓存）：class / race / feat / item
  const classesRef = useRef<Entry[]>([]);
  const classMap = useRef<Map<string, Entry>>(new Map());
  const raceMap = useRef<Map<string, Entry>>(new Map());
  const featMap = useRef<Map<string, Entry>>(new Map());
  const itemMap = useRef<Map<string, Entry>>(new Map());
  const damageBindings=useMemo(()=>featResponses(combatants,featMap.current,raceMap.current),[combatants,dataRev]);

  /** buildCharacterCombatant 所需的词条上下文快照（取各 ref 当前值） */
  const buildCtx = useCallback((): BuildCharContext => ({
    classes: classesRef.current,
    classMap: classMap.current,
    raceMap: raceMap.current,
    featMap: featMap.current,
    itemMap: itemMap.current,
  }), []);

  /** 重新读取角色推导词条（含已启用的私设资源包），并触发角色派生属性重算。 */
  const reloadCharCategories = useCallback(async () => {
    const [classes, races, feats, items] = await Promise.all([
      loadCategory("class"),
      loadCategory("race"),
      loadCategory("feat"),
      loadCategory("equipment"),
    ]);
    classesRef.current = classes;
    classMap.current.clear();
    raceMap.current.clear();
    featMap.current.clear();
    itemMap.current.clear();
    for (const c of classes) classMap.current.set(c.id, c);
    for (const r of races) raceMap.current.set(r.id, r);
    for (const f of feats) featMap.current.set(f.id, f);
    for (const i of items) itemMap.current.set(i.id, i);
    setDataRev((v) => v + 1);
  }, []);

  // D-063：角色池里每张 PC 卡的「实时派生属性」（以 rawChar 为准，与速览页同一函数）。
  // 角色池/队伍/遭遇快照里存的 AC 等可能是旧口径的陈旧值，这里统一现算，避免出现两套数字。
  const pcDerived = useMemo(() => {
    const m = new Map<string, CombatantStats>();
    if (!ready) return m;
    const ctx = buildCtx();
    for (const p of charPool) {
      const derived = p.rawChar
        ? { ...buildCharacterCombatant(p.rawChar, ctx), id: p.id, rawChar: p.rawChar }
        : p;
      m.set(p.name, derived);
      // 同时按稳定卡片 id 建索引：改名后，队伍旧快照与场上棋子仍指向同一张卡。
      if (p.id) m.set(`id:${p.id}`, derived);
    }
    return m;
  }, [ready, charPool, buildCtx, dataRev]);

  useEffect(() => {
    loadLibrary().then(async (lib) => {
      if (!lib.ready) {
        setError(lib.error ?? "数据加载失败");
        return;
      }
      // 怪物库走 loadLibrary（creatures / creatureClass）
      setMonsters(parseMonsterLibrary(lib.creatures, lib.creatureClass, lib.auraReferences));
      // 角色推导词条走 loadCategory：与速览页共用缓存、含用户自制条目，保证两边计算口径一致
      await reloadCharCategories();
      setReady(true);
    });
  }, [reloadCharCategories]);

  // 离开私设页时重读用户层词条：刚导入/编辑/停用的资源包立即反映到角色卡与战斗棋子。
  const prevViewRef = useRef<AppView>(view);
  useEffect(() => {
    const prev = prevViewRef.current;
    prevViewRef.current = view;
    if (prev === "homebrew" && view !== "homebrew") void reloadCharCategories();
  }, [view, reloadCharCategories]);

  // D-062：数据就绪后，用角色卡（rawChar）重算「角色池」的派生属性。
  // 旧版角色池把 AC 等派生值存成了快照（漏算装备加值），刷新页面/读档后仍是旧值；
  // 这里统一按当前口径重算，避免用户必须手动重新“加入角色池”。
  useEffect(() => {
    if (!ready || charPool.length === 0) return;
    const ctx = buildCtx();
    let changed = false;
    const next = charPool.map((p) => {
      if (!p.rawChar) return p;
      const s = buildCharacterCombatant(p.rawChar, ctx);
      if (
        s.level === p.level && s.ac === p.ac && s.fort === p.fort && s.ref === p.ref && s.will === p.will &&
        s.maxHp === p.maxHp && s.surgeValue === p.surgeValue && s.surges === p.surges &&
        s.speed === p.speed && s.init === p.init &&
        JSON.stringify(refreshBasicAttacks(p.attacks??[],s.attacks))===JSON.stringify(p.attacks)
      ) return p;
      changed = true;
      return { ...p, ...s, attacks:refreshBasicAttacks(p.attacks??[],s.attacks), rawChar: p.rawChar, playerName: p.playerName };
    });
    if (changed) setCharPool(next);
  }, [ready, charPool, buildCtx, dataRev]);

  // D-063：遭遇中同名 PC 的派生属性始终以车卡器推导（pcDerived）为准。
  // 角色池 / 队伍 / 遭遇快照里存的旧值都会在这里被纠正；当前 HP / 位置 / 状态 / 效果保持不变。
  useEffect(() => {
    if (!ready) return;
    setCombatants((prev) => {
      let changed = false;
      const next = prev.map((c) => {
        if (c.kind !== "pc") return c;
        const s = (c.id ? pcDerived.get(`id:${c.id}`) : undefined) ?? pcDerived.get(c.name) ??
          (c.rawChar ? buildCharacterCombatant(c.rawChar, buildCtx()) : undefined);
        if (!s) return c;
        const surgesLeft = remainingSurgesForStats(c, s);
        if (
          (s.id ?? c.id) === c.id && s.name === c.name && s.level === c.level && (c.sizeOverride || s.size === c.size) &&
          s.ac === c.ac && s.fort === c.fort && s.ref === c.ref && s.will === c.will &&
          s.maxHp === c.maxHp && s.bloodied === c.bloodied && s.surgeValue === c.surgeValue && s.surges === c.surges &&
          surgesLeft === c.surgesLeft && s.speed === c.speed && s.init === c.init &&
          JSON.stringify(refreshBasicAttacks(c.attacks,s.attacks)) === JSON.stringify(c.attacks)
        ) return c;
        changed = true;
        return {
          ...c,
          id: s.id ?? c.id,
          name: s.name,
          level: s.level,
          size: c.sizeOverride?c.size:s.size,
          sizeClass:c.sizeOverride?c.sizeClass:s.sizeClass,
          maxHp: s.maxHp,
          bloodied: s.bloodied,
          surgeValue: s.surgeValue,
          surges: s.surges,
          surgesLeft,
          ac: s.ac,
          fort: s.fort,
          ref: s.ref,
          will: s.will,
          init: s.init,
          speed: s.speed,
          attacks: refreshBasicAttacks(c.attacks,s.attacks),
          char: s.char,
          hp: Math.min(c.hp, s.maxHp),
        };
      });
      return changed ? next : prev;
    });
  }, [ready, pcDerived, combatants, setCombatants, buildCtx]);

  // 战斗日志（带元数据：轮次/当前行动者/阶段）
  const pushLog = useCallback((text: string, tone: LogEntry["tone"] = "normal") => {
    // 新地图确定先攻前不记录任何信息：本场遭遇的第一段记录必须是先攻顺序
    if (!battleRecordEnabledRef.current) return;
    const undo = undoRef.current?.id;
    logEvt("battle", text);
    setLog((prev) => [...prev, makeLog(text, tone, undo ? { undo } : undefined)]);
  }, []);

  /** DM 双击回合栏文字后的行内修改：只改该条记录的展示文本，撤回/骰值/世界状态不受影响。 */
  const editLogText = useCallback((id: number, text: string) => {
    const next = applyLogEdit(log, id, text);
    if (next === log) return;
    setLog(next);
    const before = log.find((e) => e.id === id)?.text ?? "";
    logEvt("op", `DM 修改回合记录 #${id}：${before} → ${text.trim()}`);
  }, [log]);

  /** 旋转整张地图 90°（dir=1 顺时针，dir=-1 逆时针）：网格宽高互换，地形/迷雾/涂色/区域/物体/棋子/背景图一起旋转。
   *  旧撤回快照同步换算到新坐标系，保证旋转前操作仍能正确撤回；旋转本身可用「再转 3 次」还原。 */
  const rotateMap = useCallback(async (dir: 1 | -1) => {
    if (liveExtra.current || liveOA.current || oaDeferredRef.current || resumePower.current || moveSessionRef.current) {
      pushLog("请先完成当前移动或触发裁决，再旋转地图。", "warn");
      return;
    }
    const oldCols = mapCols;
    const oldRows = mapRows;
    if (oldCols <= 0 || oldRows <= 0) return;

    const rotKey = (key: string): string => {
      if (key.startsWith("LV")) return "L" + rotKey(key.slice(2));
      if (key.startsWith("L")) return "LV" + rotKey(key.slice(1));
      if (/^T/.test(key)) return key[0] + rotKey(key.slice(1));
      if(validEdge(key,oldCols,oldRows))return dir === 1 ? rotateEdge(key, oldRows) : rotateEdgeCCW(key, oldCols);
      const i = key.indexOf(",");
      if (i < 0) return key;
      const x = Number(key.slice(0, i));
      const y = Number(key.slice(i + 1));
      if (!Number.isInteger(x) || !Number.isInteger(y)) return key;
      return dir === 1 ? `${oldRows - 1 - y},${x}` : `${y},${oldCols - 1 - x}`;
    };
    // 大型生物按整块占地旋转：锚点(左上) 随占地矩形一起转
    const rotPos = (p: Point, size: number): Point => dir === 1
      ? { x: oldRows - p.y - Math.max(1, size || 1), y: p.x }
      : { x: p.y, y: oldCols - p.x - Math.max(1, size || 1) };
    const rotRecord = <T,>(rec: Record<string, T>): Record<string, T> => {
      const out: Record<string, T> = {};
      for (const [k, v] of Object.entries(rec)) out[rotKey(k)] = v;
      return out;
    };
    const rotObjects = (rec: Record<string, ObjectTarget>): Record<string, ObjectTarget> => {
      const out: Record<string, ObjectTarget> = {};
      for (const o of Object.values(rec)) {
        const nx = dir === 1 ? oldRows - 1 - o.y : o.y;
        const ny = dir === 1 ? o.x : oldCols - 1 - o.x;
        const id = objectIdOf(o.kind, nx, ny);
        out[id] = { ...o, id, x: nx, y: ny };
      }
      return out;
    };

    // 背景图：先补齐自然宽高比，再按「可视外框左上角」换算新偏移与累计旋转角。
    // 注意：即使此刻图片还没从缓存读出来（mapBg 为空）也要跟着转——旧实现遇到这种情况会整段跳过，
    // 结果板子转了、图没转，保存/重启后就是「底板转了、插入的图片没跟着转」的错位。
    let bgAspect = mapBgAlign.aspect;
    if (!bgAspect && mapBg) {
      try {
        const s = await imageSizeOf(mapBg);
        bgAspect = s.naturalHeight / s.naturalWidth;
      } catch {
        /* 尺寸读不到：aspect 保持未知，等图片真正加载后再补正（见 backfillBgAspect） */
      }
    }

    // 撤销栈里的快照仍是旧坐标系：全部换算，避免撤回把旧坐标写回旋转后的地图
    if (liveExtra.current || liveOA.current || oaDeferredRef.current || resumePower.current || moveSessionRef.current) return;
    setUndoStack((prev) =>
      prev.map((u) => ({
        ...u,
        before: Object.fromEntries(
          Object.entries(u.before).map(([cid, c]) => [cid, c.pos ? { ...c, pos: rotPos(c.pos, c.size ?? 1) } : c]),
        ),
        zonesBefore: u.zonesBefore?.map((z) => ({ ...z, cells: z.cells.map(rotKey) })),
        obstaclesBefore: u.obstaclesBefore?.map(rotKey),
        waterBefore: u.waterBefore?.map(rotKey),
        chasmBefore: u.chasmBefore?.map(rotKey),
        trapsBefore: u.trapsBefore?.map(rotKey),
        difficultBefore: u.difficultBefore?.map(rotKey),
        fogBefore: u.fogBefore ? rotRecord(u.fogBefore) : undefined,
        mapTextsBefore: u.mapTextsBefore && rotateMapTexts(u.mapTextsBefore, oldCols, oldRows, dir),
        cellColorsBefore: u.cellColorsBefore ? rotRecord(u.cellColorsBefore) : undefined,
        objectsBefore: u.objectsBefore ? rotObjects(u.objectsBefore) : undefined,
      })),
    );

    // 世界（地形 + 区域 + 角色位置）一次性旋转：尺寸与新坐标同时写入，避免被 resizeMap 丢弃
    const sizes = new Map(combatants.map((c) => [c.cid, c.size ?? 1]));
    updateWorld((w) => {
      const rotSet = (s: Set<string>) => new Set(Array.from(s, rotKey));
      let next = {
        ...w,
        map: {
          ...w.map,
          width: oldRows,
          height: oldCols,
          obstacles: rotSet(w.map.obstacles),
          sightBlocking: rotSet(w.map.sightBlocking),
          transparent: rotSet(w.map.transparent),
          difficult: rotSet(w.map.difficult),
          water: rotSet(w.map.water),
          chasm: rotSet(w.map.chasm),
          traps: rotSet(w.map.traps),
        },
        version: w.version + 1,
      };
      const zs = zonesFromWorld(w);
      if (zs.length > 0) next = replaceZones(next, zs.map((z) => ({ ...z, cells: z.cells.map(rotKey) })));
      const chars: [string, Point, number][] = [];
      for (const [cid, pos] of positionsFromWorld(w)) {
        const size = sizes.get(cid) ?? 1;
        chars.push([cid, rotPos(pos, size), size]);
      }
      if (chars.length > 0) next = replaceCharacterPositions(next, chars);
      return next;
    });

    setMapCols(oldRows);
    setMapRows(oldCols);
    setFog((prev) => rotRecord(prev));
    setMapTexts(prev => rotateMapTexts(prev, oldCols, oldRows, dir));
    setCellColors((prev) => rotRecord(prev));
    setObjects((prev) => rotObjects(prev));
    // 背景图对齐参数无条件和板子一起旋转：图片缺失/还没加载完时也不能跳过，否则两者会脱钩
    setMapBgAlign(
      dir === 1
        ? rotateBgAlignCW({ ...mapBgAlign, aspect: bgAspect }, oldCols, oldRows, CELL)
        : rotateBgAlignCCW({ ...mapBgAlign, aspect: bgAspect }, oldCols, oldRows, CELL),
    );
    // 所有指向旧坐标的临时交互全部取消
    setAim(null);
    setAimOrigin(null);
    setAimSel([]);
    setAimArea(null);
    setMovePreview(null);
    setPendingPlace(null);
    setTeleportMode(null);
    setEffectMove(null);
    setZoneBuild(null);
    setPendingAttack(null);
    setPendingOA(null);
    setBindTarget(null);
    setBindMaster(null);
    setMapBgCalib(false);
    pushLog(dir === 1 ? "地图顺时针旋转 90°：网格、地形、棋子与背景图已一起旋转。" : "地图逆时针旋转 90°：网格、地形、棋子与背景图已一起旋转。", "normal");
  }, [mapCols, mapRows, mapBg, mapBgAlign, combatants, updateWorld, pushLog]);
  /** 顺时针旋转整张地图 90°（缩放条按钮） */
  const rotateMapCW = useCallback(() => { void rotateMap(1); }, [rotateMap]);
  /** 逆时针旋转整张地图 90°（缩放条按钮） */
  const rotateMapCCW = useCallback(() => { void rotateMap(-1); }, [rotateMap]);

  /** 待裁决提示入队（弹窗逐条处理）。 */
  const enqueueNotices = useCallback((items: PendingNotice[]) => {
    if (items.length === 0) return;
    setNotices((prev) => [...prev, ...items.map((n) => ({ ...n, id: ++noticeSeqRef.current }))]);
  }, []);

  /** 把一条带元数据的战斗日志记为遭遇流节点（同一次操作的后续记录并成步骤）。 */
  useEffect(() => battleBus.onLimit(chain => {
    pushLog("触发链过长，已截断后续分发。请 DM 核对："+chain.map(e=>e.type+"("+e.cid+")").join(" → "),"warn");
  }),[pushLog]);
  const recordFlowNode = useCallback(
    (entry: LogEntry) => {
      const actorId = entry.actorId ?? entry.turnCid;
      const targetIds = entry.targetIds ?? [];
      const kind: FlowNode["kind"] =
        entry.phase === "start"
          ? "turn-start"
          : entry.phase === "end"
            ? "turn-end"
            : entry.phase === "interrupt"
              ? "trigger"
              : entry.phase === "system"
                ? "system"
                : "action";
      flowNodeSeqRef.current += 1;
      setFlowNodes((prev) =>
        appendFlowNode(prev, {
          id: `n${flowNodeSeqRef.current}`,
          kind,
          round: entry.round ?? 1,
          actorId,
          targetIds: targetIds.length > 0 ? targetIds : undefined,
          label: entry.power ? `【${entry.power}】` : clipFlowText(entry.text, 36),
          detail: entry.text,
          trigger: entry.phase === "interrupt" ? { code: "interrupt", label: "中断 / 反应" } : undefined,
          steps: [{ label: entry.text, ...(entry.dice ? {dice:entry.dice} : {}), ...(entry.tone === "warn" ? { status: "manual" as const } : {}) }],
          undoUnitId: entry.undo,
        }),
      );
    },
    [combatants],
  );

  /** 本场遭遇的第一段记录：先攻顺序 / 突袭轮开始（系统节点，不参与撤回）。 */
  const recordEncounterStartNode = useCallback((label: string, lines: string[], steps?: InitiativeStep[]) => {
    flowNodeSeqRef.current += 1;
    const node = makeFlowNode({
      id: `n${flowNodeSeqRef.current}`,
      kind: "system",
      round: 1,
      label,
      detail: lines.join("；"),
      steps: steps ?? lines.map((line) => ({ label: line })),
    });
    // 先攻之前不应存在任何战斗节点；以本节点作为时间线起点
    setCombatants(prev=>prev.map(c=>({...c,turnResponseHistory:undefined,
      bloodiedThisEncounter:c.hp>0 && c.hp<=c.bloodied || undefined})));
    setBranches([]);
    setFlowNodes([node]);
  }, [setCombatants]);

  // ---------- 可撤回操作单元（快照式事务） ----------
  // 用法：beginUndo →（未改动的每个棋子）snapBefore(cid) → 渲染改动/写日志 → commitUndo。
  // 未画出 before → 不产生可撤回单元（纯日志/系统提示不计入）。
  const beginUndo = useCallback(
    (round: number, turnCid: string | undefined, label: string) => {
      // 批 2-1：zones/obstacles 全量快照（zone 放置/墙落地/到期并入同一 undo 单元）
      // D-059：场景图层（迷雾/涂色/水域/深渊/陷阱/物体/困难地形）一并快照，随场景绘制可撤回
      undoRef.current = {
        id: ++undoSeqRef.current,
        activeCid:turnOrder[turnIndex],surpriseBefore:surpriseView,
        round,
        turnCid,
        label,
        before: {},
        zonesBefore: zones,
        obstaclesBefore: [...obstacles],
        fogBefore: { ...fog },
        mapTextsBefore: mapTexts,
        cellColorsBefore: { ...cellColors },
        waterBefore: [...water],
        chasmBefore: [...chasm],
        trapsBefore: [...traps],
        objectsBefore: { ...objects },
        difficultBefore: [...difficult],
        phase,
      };
    },
    [zones, obstacles, phase, fog, mapTexts, cellColors, water, chasm, traps, objects, difficult,turnOrder,turnIndex,surpriseView],
  );
  const snapBefore = useCallback((cid: string) => {
    const u = undoRef.current;
    if (!u) return;
    snapshotBefore(u,combatants,cid);
  }, [combatants]);
  const commitUndo = useCallback(
    (label?: string, zonesNow?: Zone[], obstaclesNow?: Set<string>) => {
      const u = undoRef.current;
      undoRef.current = null;
      if (!u) return;
      // 批 2-1：仅棋子快照非空或 zones/obstacles 有变化才产生可撤回单元
      // zonesNow/obstaclesNow：调用方即将写入的新状态（zone 放置/到期时闭包 zones/obstacles 仍为旧值，须显式传入）
      const zc = zonesNow ?? zones;
      const oc = obstaclesNow ?? obstacles;
      const zonesChanged = !u.zonesBefore || u.zonesBefore.length !== zc.length || u.zonesBefore.some((z, i) => z.id !== zc[i]?.id);
      const obstaclesChanged = !u.obstaclesBefore || u.obstaclesBefore.length !== oc.size || u.obstaclesBefore.some((k) => !oc.has(k));
      if (Object.keys(u.before).length === 0 && !zonesChanged && !obstaclesChanged) return; // 状态未变 → 无可撤回
      if (label) u.label = label;
      setUndoStack((prev) => [...prev.slice(-199), u]);
    },
    [zones, obstacles],
  );

  // ---------- 场景绘制手势（D-059） ----------
  // 一次按下→抬起 = 一个撤回单元；单击与拖动涂抹都覆盖。
  const beginSceneStroke = useCallback(() => {
    if (!sceneTool) return;
    const label = TERRAIN_TOOLS.find((t) => t.key === sceneTool)?.label ?? "地形";
    beginUndo(round, undefined, `场景绘制【${label}】`);
    sceneDirtyRef.current = false;
  }, [sceneTool, round, beginUndo]);

  const commitSceneStroke = useCallback(() => {
    const u = undoRef.current;
    undoRef.current = null;
    if (!u) return;
    if (!sceneDirtyRef.current) return; // 空手势（没实际改动）不产生撤回单元
    sceneDirtyRef.current = false;
    setUndoStack((prev) => [...prev.slice(-199), u]);
  }, []);

  // 撤回：回滚到指定操作单元之前（丢弃该单元及之后所有单元，按反序还原快照并清除其日志）。
  const correction=useRef<{branch:string;receipt:DamageReceipt}|null>(null);
  const rewindUndo = useCallback(
    (fromUnitId: number) => {
      const idx = undoStack.findIndex((u) => u.id === fromUnitId);
      if (idx < 0) {pushLog("此记录已超出可撤回范围。","warn");return;}
      const newBranch=crypto.randomUUID();
      setLineage(old=>({...old,branch:newBranch}));
      const prior=undoStack[idx].damage;
      correction.current=prior?.burst?{branch:newBranch,receipt:prior}:null;
      const dropped = undoStack.slice(idx); // 含目标单元
      logEvt("op", `用户执行【撤回】，回滚到 "${dropped[0].label}" 操作之前（撤掉了 ${dropped.length} 个单元）`);
      // 反序还原受影响棋子的「操作前」快照（最后应用最先的快照=回到目标单元前）
      const restore = new Map<string, Combatant>();
      const returning = new Map<string, {row:number; order:number}>();
      const restoredOrder = [...turnOrder];
      for (let i = dropped.length - 1; i >= 0; i--) {
        for (const [cid, snap] of Object.entries(dropped[i].before)) restore.set(cid, snap);
        const removed = removedAuraOwners.current.get(dropped[i]);
        if (!removed) continue;
        for (const [id, slot] of [...removed].sort((a,b)=>a[1].order-b[1].order)) {
          returning.set(id,slot);
          if (slot.order >= 0 && !restoredOrder.includes(id)) restoredOrder.splice(slot.order,0,id);
        }
      }
      if (restore.size > 0) {
        setCombatants(prev => restoreCombatants(prev,restore,returning));
        if (returning.size) setTurnOrder(restoredOrder);
        // 位置与行动经济以世界为账本：撤回时把快照里的坐标/预算一起写回世界。
        updateWorld((w) => {
          let next = w;
          for (const [cid, snap] of restore) {
            next = setCharacterPosition(next, cid, snap.pos, snap.size);
            next = setEconomy(next, cid, economyFromCombatant(snap));
          }
          return next;
        });
      }
      // 批 2-1：zones/obstacles 恢复为目标单元（dropped[0]）操作前的快照
      const zBefore = dropped[0].zonesBefore;
      if (zBefore) setZones(zBefore);
      const oBefore = dropped[0].obstaclesBefore;
      if (oBefore) setObstacles(new Set(oBefore));
      // D-059：场景图层恢复为目标单元操作前的全量快照（迷雾/涂色/水域/深渊/陷阱/物体/困难地形）
      const fBefore = dropped[0].fogBefore;
      if (fBefore) setFog({ ...fBefore });
      if (dropped[0].mapTextsBefore) setMapTexts(dropped[0].mapTextsBefore);
      const cBefore = dropped[0].cellColorsBefore;
      if (cBefore) setCellColors({ ...cBefore });
      const wBefore = dropped[0].waterBefore;
      if (wBefore) setWater(new Set(wBefore));
      const chBefore = dropped[0].chasmBefore;
      if (chBefore) setChasm(new Set(chBefore));
      const tpBefore = dropped[0].trapsBefore;
      if (tpBefore) setTraps(new Set(tpBefore));
      const objBefore = dropped[0].objectsBefore;
      if (objBefore) setObjects({ ...objBefore });
      const dBefore = dropped[0].difficultBefore;
      if (dBefore) setDifficult(new Set(dBefore));
      const ids = new Set(dropped.map((u) => u.id));
      setLog(prev=>{
        const cut=prev.findIndex(e=>e.undo!==undefined&&ids.has(e.undo));
        return cut<0?prev:prev.slice(0,cut);
      });
      const first=dropped[0];
      const index=first.activeCid?restoredOrder.indexOf(first.activeCid):-1;
      if(index>=0 && first.phase){
        settledStartRef.current.clear();
        setStartOrderPrompt(null);
        setTurnIndex(index);
        setRound(first.round);
        setSelectedId(first.activeCid!);
        setPhase(first.phase);
        if(first.surpriseBefore!==undefined)setSurpriseView(first.surpriseBefore);
      }
      const branch=forkTimeline(flowNodes,ids);
      if(branch) setBranches(prev=>[...prev,branch]);
      setFlowNodes((prev) => {
        const cut = prev.findIndex((n) => n.undoUnitId !== undefined && ids.has(n.undoUnitId));
        return cut >= 0 ? prev.slice(0, cut) : prev;
      });
      setUndoStack((prev) => prev.filter((u) => !ids.has(u.id)));
    },
    [undoStack, updateWorld, flowNodes,turnOrder,setTurnOrder,setTurnIndex,setRound,setPhase],
  );

  /** 回合开始结算唯一性守卫（与回合开始 effect 共用） */
  const settledStartRef = useRef<Set<string>>(new Set());
  /** 回合开始顺序待选：再生与持续伤害同时存在时弹窗，选完才继续结算 */
  const [startOrderPrompt, setStartOrderPrompt] = useState<(PhasePrompt & {resume?:(choice:PhaseChoice)=>void}) | null>(null);

  /** 撤回后还原回合指针/阶段：从被回滚角色的整回合或「回合开始」单元，退到上一个角色的「回合结束」阶段。
   *  即该回合开始前的状态；再点下一回合可重新结算本回合的开始。 */
  const turnToPrevEnd = useCallback(
    (cid: string | undefined, rd: number) => {
      if (!cid) return;
      const idx = turnOrder.indexOf(cid);
      const len = turnOrder.length;
      if (len === 0) return;
      if (idx > 0) {
        setTurnIndex(idx - 1);
        setPhase("end");
        setRound(rd);
      } else if (rd > 1) {
        // 被回滚者在队首位：前一位是上一轮末位
        setTurnIndex(len - 1);
        setPhase("end");
        setRound(rd - 1);
      }
    },
    [turnOrder],
  );

  // 撤回入口：指定操作单元 / 整回合回滚（均复用 rewindUndo）
  const undoUnit = useCallback(
    (id: number) => {
      const u = undoStack.find((x) => x.id === id);
      rewindUndo(id);
      // 「撤回」的是回合开始单元 → 回到回合开始前的阶段（上一个角色的回合结束），并重置开始结算守卫
      if (u && u.phase === "start") {
        if (u.turnCid) settledStartRef.current.delete(`${u.round}:${u.turnCid}`);
        turnToPrevEnd(u.turnCid, u.round);
      }
    },
    [undoStack, rewindUndo, turnToPrevEnd],
  );
  const undoTurn = useCallback(
    (cid: string, rd: number) => {
      const idx = undoStack.findIndex((u) => (u.activeCid??u.turnCid) === cid && u.round === rd);
      if (idx < 0) {pushLog("该回合已超出可撤回范围。","warn");return;}
      rewindUndo(undoStack[idx].id);
      // 回滚整回合 → 回到上一个角色的「回合结束」阶段，并重置开始结算守卫以便重来
      settledStartRef.current.delete(`${rd}:${cid}`);
      turnToPrevEnd(cid, rd);
    },
    [undoStack, rewindUndo, turnToPrevEnd],
  );

  const pushTurnLog = useCallback(
    (
      text: string,
      tone: LogEntry["tone"],
      phase: NonNullable<LogEntry["phase"]>,
      cidOverride?: string,
      opts?: { undo?:number; act?: AttackKind; power?: string; actorId?: string; targetIds?: string[]; dice?: LogEntry["dice"] },
    ) => {
      // 先攻确定前不写战斗记录（与 pushLog 同一道门槛）
      if (!battleRecordEnabledRef.current) return;
      const cid = cidOverride ?? turnOrder[turnIndex];
      const who = combatants.find((x) => x.cid === cid);
      const undo = opts?.undo ?? undoRef.current?.id;
      logEvt("battle", `${who ? responseName(who) + "：" : ""}${text}`);
      const entry = makeLog(text, tone, {
        round,
        turnCid: cid,
        turnName: who?.rosterHidden ? "隐藏单位" : who && tokenName(who,combatants),
        phase,
        ...(who ? { hp: `${who.hp}/${who.maxHp}` } : {}),
        ...(opts?.act ? { act: opts.act } : {}),
        ...(opts?.power ? { power: opts.power } : {}),
        ...(opts?.actorId ? { actorId: opts.actorId } : {}),
        ...(opts?.targetIds ? { targetIds: opts.targetIds } : {}),
        ...(opts?.dice ? { dice:opts.dice } : {}),
        ...(undo ? { undo } : {}),
      });
      setLog((prev) => [...prev, entry]);
      recordFlowNode(entry);
    },
    [combatants, round, turnIndex, turnOrder, recordFlowNode],
  );

  /** 借机/反应额度过滤：动作预算开启时，已用完额度的生物不再进入结算条（并留一条日志）。 */
  const filterTriggersByEconomy = useCallback(
    (plan: OAProvoker[], slot: "opportunity" | "immediate"): OAProvoker[] => {
      return plan.filter((p) => {
        if (p.enemyCid === turnOrder[turnIndex]) return false;
        const u = combatants.find((c) => c.cid === p.enemyCid);
        if (!u || isDead(u)) return false;
        if(p.power.usageReview || powerPayment(p.power,u.powerUses,round).status==="exhausted"){
          pushLog(u.name+" 的【"+p.power.name+"】次数不足或限制需 DM 核对，跳过自动触发。","warn");
          return false;
        }
        if (!settings.auto.turn.actionBudget) return true;
        const b = u.actionBudget ?? freshActionBudget();
        const ok = slot === "opportunity" ? b.opportunity !== false : b.immediate !== false;
        if (!ok) pushLog(`${u.name} 本回合的${slot === "opportunity" ? "借机" : "反应"}动作已用完，本次不触发。`, "warn");
        return ok;
      });
    },
    [combatants, settings.auto.turn.actionBudget, pushLog, turnOrder, turnIndex, round],
  );

  const selected = combatants.find((c) => c.cid === selectedId) ?? null;

  /** 文字画面快照：把当前所有棋子的关键数值压成一段文字，写入统一日志，供导出还原画面 */
  const snapshotCombatants = useCallback(
    (reason: string, current: Combatant[] = combatants) => {
      const lines = current.map((c) => {
        const pos = c.pos ? `@(${c.pos.x},${c.pos.y})` : "";
        const thp = c.tempHp > 0 ? `临时+${c.tempHp}` : "";
        const tag = c.kind === "pc" ? "PC" : isSummoned(c) ? "召唤" : isObjectCid(c.cid) ? "物体" : "怪";
        const conds = (c.conditions ?? []).map((k) => CONDITION_LABEL[k] ?? k).join("/");
        const od = (c.ongoingDamage ?? []).map((d) => `持续${DAMAGE_TYPE_LABEL[d.type as DamageType] ?? d.type ?? ""}${d.value}`).join("+");
        return `${c.name}[${tag}] HP${c.hp}/${c.maxHp}${thp}${pos}${conds ? `状态[${conds}]` : ""}${od ? `|${od}` : ""}`;
      });
      logEvt("snapshot", `${reason}｜${lines.join("；")}`);
    },
    [combatants],
  );

  // ---------- 更新 combatant 的通用辅助 ----------
  const patchCombatant = useCallback((cid: string, fn: (c: Combatant) => Combatant) => {
    setCombatants((prev) => prev.map((c) => (c.cid === cid ? fn(c) : c)));
  }, []);

  const expireAttackForm=useCallback((actor:Combatant)=>{
    if (!actor.effects?.some(e=>e.form?.ends.includes("attack"))) return;
    snapBefore(actor.cid);
    patchCombatant(actor.cid,endFormOnAttack);
  },[snapBefore,patchCombatant]);

  // ---------- 批 4-4a-2：召唤兽生命周期 ----------
  /** 从遭遇移除指定棋子（召唤兽死亡/解除/召出者死亡联动）：清理 combatants / turnOrder / 选择 / 放置 */
  const releaseHeldTargets=useCallback((sourceId:string)=>{
    for (const target of combatants) {
      if (releaseGrab(target,sourceId)===target) continue;
      if (undoRef.current) snapBefore(target.cid);
      patchCombatant(target.cid,current=>releaseGrab(current,sourceId));
    }
  },[combatants,patchCombatant,snapBefore]);

  const removeCombatantNow = useCallback((cid: string) => {
    // 批 4-4a-2/6f：移除棋子（召唤兽/召出者级联、手动按钮移除）时，turnOrder 收缩但回合指针
    // 不会自动回退——若被移除者位次在指针之前/等于指针，回合指针会越界或错位，
    // 使 nextTurn/runTurnStart 读取到 undefined 或错误棋子，造成「回合结算未执行」。
    // 这里在校正后把指针夹在合法区间，并对「指针之前被移除」回退一位，守住对齐。
    const removed = turnOrder.indexOf(cid);
    const row = combatants.findIndex(c=>c.cid===cid);
    const owner = combatants[row];
    const hasAura = owner && (owner.attacks?.some(p=>p.kind==="aura") ||
      combatants.some(c=>c.effects?.some(e=>e.aura?.ownerCid===cid)));
    const ownUndo = hasAura && !undoRef.current;
    if (ownUndo) beginUndo(round,turnOrder[turnIndex],owner.name+" 灵气持有者离场");
    if (hasAura && undoRef.current) {
      snapBefore(cid);
      const unit = undoRef.current;
      const slots = removedAuraOwners.current.get(unit) ?? new Map();
      slots.set(cid,{row,order:removed});
      removedAuraOwners.current.set(unit,slots);
      pushTurnLog(owner.name+" 离场，移除其灵气修正。","normal","action");
    }
    releaseHeldTargets(cid);
    setCombatants((prev) => prev.filter((x) => x.cid !== cid));
    removeCombatantPos(cid);
    updateWorld((w) => setEconomy(w, cid, null));
    setTurnOrder((prev) => prev.filter((x) => x !== cid));
    setSelectedId((prev) => (prev === cid ? null : prev));
    setPendingPlace((prev) => (prev === cid ? null : prev));
    if (removed >= 0 && removed <= turnIndex) {
      setTurnIndex((ti) => {
        const base = removed < ti ? ti - 1 : Math.min(ti, turnOrder.length - 2);
        return Math.max(0, base);
      });
    }
    if (ownUndo) commitUndo();
  }, [turnIndex, turnOrder, removeCombatantPos, updateWorld,combatants,round,beginUndo,snapBefore,pushTurnLog,commitUndo,releaseHeldTargets]);

  /** 棋子死亡联动（批 4-4a-2）：死者是召出者 → 级联移除其召唤兽；死者自身是召唤兽 → 保留死亡棋子（仅解除召唤才离场）。由各伤害路径在 isDead 后调用。 */
  const onCombatantDied = useCallback(
    (c: Combatant, phase: "action" | "interrupt" | "start" | "end" = "action") => {
      releaseHeldTargets(c.cid);
      // 死者自身是召唤兽（无论是否绑定）→ 与普通棋子一致，保留死亡棋子（仅「解除召唤」才离场）
      if (isSummoned(c)) {
        pushTurnLog(`☠ ${c.name}（召唤兽）死亡。`, "crit", phase);
        return;
      }
      // 死者是召出者：其召唤兽一同消失
      const summons = combatants.filter((x) => isSummoned(x) && x.summonerCid === c.cid);
      for (const s of summons) {
        pushTurnLog(`☠ ${c.name} 死亡，召唤兽 ${s.name} 一同消失。`, "crit", phase);
        removeCombatantNow(s.cid);
      }
    },
    [combatants, pushTurnLog, removeCombatantNow,releaseHeldTargets],
  );

  // ---------- 加入参战者 ----------
  /** 加入参战者。team：所属队伍标识（批 8）；未传时按 kind 兜底（pc→"pc" 玩家队，monster→"monster" 怪物队）。
   * 布置分组时传入：怪物编队传 `mt:${teamId}`、角色队伍成员传 `pt:${partyId}`。 */
  const addCombatant = useCallback(
    (stats: CombatantStats, color?: string, team?: string) => {
      // D-063：PC 入库前用角色卡实时推导覆盖派生属性（角色池/队伍里可能存着旧口径快照）
      const derived =
        stats.kind === "pc"
          ? (stats.id ? pcDerived.get(`id:${stats.id}`) : undefined) ?? pcDerived.get(stats.name) ??
            (stats.rawChar ? buildCharacterCombatant(stats.rawChar, buildCtx()) : undefined)
          : undefined;
      const fresh = derived ? { ...stats, ...derived } : stats;
      const c: Combatant = {
        ...fresh,
        size:gridSize(fresh),
        cid: nextCid(),
        pos: null,
        conditions: [],
        initResult: null,
        actionBudget: freshActionBudget(),
        ...(fresh.kind === "pc" ? { actionPoints: 1, surgesLeft: remainingSurgesForStats(fresh, fresh) ?? 0 } : {}),
        ...(color ? { color } : {}),
        ...(team ? { team } : {}),
      };
      setCombatants((prev) => [...prev, c]);
      // 行动经济写入世界（世界为唯一账本）
      updateWorld((w) => setEconomy(w, c.cid, economyFromCombatant(c)));
      setSceneToolState(null); // 进入放置模式时退出场景画笔，避免画墙拦截点击
      setPendingPlace(c.cid);
      setMovePreview(null);
      pushLog(`${c.name} 已加入，在地图上点击放置。`, "warn");
      // 批 4-4a-2：召唤兽放置后可右键 → 绑定召出者（先攻随召出者；召出者死亡/解除召唤自动移除，自身死亡保留死亡棋子）
      if (isSummoned(c)) {
        pushLog(`${c.name} 是召唤兽：放置后可右键棋子 →「绑定召出者」。`, "normal");
      }
    },
    [pushLog, updateWorld, pcDerived, buildCtx],
  );

  /** 角色卡写回时刷新对应棋子；稳定 id 优先，previousName 用于改名前的旧快照。保留战斗运行时数据。 */
  const refreshCombatantsByName = useCallback(
    (name: string, stats: CombatantStats, previousName?: string) => {
      let refreshed = false;
      setCombatants((prev) => {
        const next = prev.map((c) => {
          if (c.kind !== "pc") return c;
          const matched = (!!stats.id && c.id === stats.id) || c.name === name || (!!previousName && c.name === previousName);
          if (!matched) return c;
          refreshed = true;
          const merged: Combatant = {
            ...c,
            id: stats.id ?? c.id,
            name: stats.name,
            level: stats.level,
            size: c.sizeOverride?c.size:stats.size,
            sizeClass:c.sizeOverride?c.sizeClass:stats.sizeClass,
            maxHp: stats.maxHp,
            bloodied: stats.bloodied,
            surgeValue: stats.surgeValue,
            surges: stats.surges,
            surgesLeft: remainingSurgesForStats(c, stats),
            ac: stats.ac,
            fort: stats.fort,
            ref: stats.ref,
            will: stats.will,
            init: stats.init,
            speed: stats.speed,
            attacks: refreshBasicAttacks(c.attacks,stats.attacks),
            char: stats.char,
            rawChar: stats.rawChar ?? c.rawChar,
            resistances: stats.resistances ?? c.resistances,
            vulnerabilities: stats.vulnerabilities ?? c.vulnerabilities,
            immunities: stats.immunities ?? c.immunities,
            insubstantial: stats.insubstantial ?? c.insubstantial,
            movementModes: stats.movementModes ?? c.movementModes,
            // 当前 HP 保留，但不超过新上限；tempHp / conditions / pos / initResult / actionBudget / effects 等运行时字段原样保留
            hp: Math.min(c.hp, stats.maxHp),
          };
          return merged;
        });
        return refreshed ? next : prev;
      });
      if (refreshed) pushLog(`已用角色池最新属性刷新「${name}」的战斗棋子（生命/位置/状态保持不变）。`, "normal");
    },
    [pushLog],
  );

  // ---------- 角色池：批量导入 .d4e.json ----------
  const importD4eToPool = useCallback(
    (files: File[]) => {
      for (const f of files) {
        const reader = new FileReader();
        reader.onload = async () => {
          const parsed = parseD4eJson(String(reader.result));
          if (!parsed.ok || !parsed.char) {
            pushLog(parsed.error ?? "导入失败", "warn");
            return;
          }
          const id = uid();
          // 立绘字节搬到 IndexedDB，rawChar 只留引用键
          const raw = await stripRawPortraits(parsed.char as Record<string, unknown>, id);
          const stats = buildCharacterCombatant(raw as RawD4e, buildCtx());
          const entry: CombatantStats = { ...stats, id, rawChar: raw, updatedAt: Date.now() };
          setCharPool((prev) => [...prev, entry]);
          refreshCombatantsByName(entry.name, entry);
          pushLog(`已导入角色卡「${stats.name}」→ 角色池。`);
        };
        reader.readAsText(f);
      }
    },
    [pushLog, buildCtx, refreshCombatantsByName],
  );

  // ---------- 车卡视图：加入角色池 / 改卡种子 ----------
  const [activeCardId, setActiveCardId] = useState("");
  const [carSeed, setCarSeed] = useState<Record<string, unknown> | null>(null);

  // 车卡存档直接写入角色池。按稳定 id 更新，重命名时不会误建另一张卡。
  // 同一张卡连续保存时只应用最后一次异步立绘迁移结果。
  const charSaveSeqRef = useRef(new Map<string, number>());
  const saveCharCard = useCallback(
    async (id: string, char: Character, replacing = false) => {
      const old = charPoolRef.current.find(p => (p.id ?? p.name) === id)
        ?? (!replacing ? charPoolRef.current.find(p => p.name === char.name) : undefined);
      if (replacing && !old) throw new Error("找不到要替换的角色卡");
      const stableId = old?.id ?? (id || uid());
      const seq = (charSaveSeqRef.current.get(stableId) ?? 0) + 1;
      charSaveSeqRef.current.set(stableId, seq);
      // 编辑器回存时通常不再携带图片字节，继承旧引用键，避免立绘丢失
      const inherited: Record<string, unknown> = {};
      if (!replacing && old?.rawChar) {
        if (typeof old.rawChar.portraitOriginalKey === "string") inherited.portraitOriginalKey = old.rawChar.portraitOriginalKey;
        if (typeof old.rawChar.portraitCroppedKey === "string") inherited.portraitCroppedKey = old.rawChar.portraitCroppedKey;
      }
      const source: Record<string, unknown> = { ...inherited, ...char };
      // 先验证新卡能够生成战斗数据，再写入当前角色的立绘。
      const replacementStats = replacing ? buildCharacterCombatant(source as RawD4e, buildCtx()) : null;
      const raw = await stripRawPortraits(source, stableId);
      if (charSaveSeqRef.current.get(stableId) !== seq) {
        if (replacing) throw new Error("角色卡已更改");
        return;
      }
      const stats = replacementStats ?? buildCharacterCombatant(raw as RawD4e, buildCtx());
      const entry: CombatantStats = {
        ...stats,
        id: stableId,
        rawChar: raw,
        playerName: old?.playerName,
        updatedAt: Date.now(),
      };
      setCharPool((prev) => {
        const byId = prev.findIndex((p) => p.id === entry.id);
        const idx = byId >= 0 ? byId : prev.findIndex((p) => p.name === (old?.name ?? entry.name));
        return idx >= 0 ? prev.map((p, i) => (i === idx ? entry : p)) : [...prev, entry];
      });
      if (replacing && old) {
        setParties(prev => {
          const next = prev.map(party => ({
            ...party,
            members: party.members.map(member =>
              member.source === "pc" && (member.stats.id ? member.stats.id === stableId : member.name === old.name)
                ? { ...member, name: entry.name, stats: entry }
                : member),
          }));
          saveParties(next);
          return next;
        });
      }
      refreshCombatantsByName(entry.name, entry, old?.name);
    },
    [buildCtx, refreshCombatantsByName],
  );

  // 角色池「改卡」：带入车卡视图编辑（车卡视图内同名卡更新为池内最新版并激活）
  const editCharInCarBuild = useCallback((rawChar: Record<string, unknown>) => {
    setCarSeed(rawChar);
    setView("characters");
  }, []);

  // 角色池「删除」：按角色名移除卡片（只动角色池，不涉及已放入遭遇的棋子）
  const deleteCharFromPool = useCallback((name: string) => {
    setCharPool((prev) => prev.filter((p) => p.name !== name));
    pushLog(`已从角色池删除「${name}」（已放入遭遇的棋子不受影响）。`);
  }, [pushLog]);

  // 角色池「玩家名」：卡片右下角输入框实时写回（静默，不打日志）
  const setCharPlayerName = useCallback((name: string, playerName: string) => {
    setCharPool((prev) => prev.map((p) => (p.name === name ? { ...p, playerName } : p)));
  }, []);

  // ---------- 角色队伍管理 ----------
  const mutateParties = useCallback((fn: (prev: Party[]) => Party[]) => {
    setParties((prev) => {
      const next = fn(prev);
      saveParties(next);
      return next;
    });
  }, []);

  const createParty = useCallback(() => {
    const id = nextPartyId();
    mutateParties((prev) => [...prev, { id, name: "新队伍", members: [] }]);
    pushLog("已创建队伍「新队伍」。", "normal");
  }, [mutateParties, pushLog]);

  const renameParty = useCallback(
    (id: string, name: string) => {
      mutateParties((prev) => prev.map((p) => (p.id === id ? { ...p, name } : p)));
    },
    [mutateParties],
  );

  const deleteParty = useCallback(
    (id: string) => {
      mutateParties((prev) => prev.filter((p) => p.id !== id));
      pushLog("已删除队伍。", "warn");
    },
    [mutateParties, pushLog],
  );

  const addPartyMember = useCallback(
    (partyId: string, member: PartyMember) => {
      mutateParties((prev) => prev.map((p) => (p.id === partyId ? { ...p, members: [...p.members, member] } : p)));
    },
    [mutateParties],
  );

  const removePartyMember = useCallback(
    (partyId: string, memberId: string) => {
      mutateParties((prev) =>
        prev.map((p) => (p.id === partyId ? { ...p, members: p.members.filter((m) => m.id !== memberId) } : p)),
      );
    },
    [mutateParties],
  );

  const memberColor = useCallback((partyId: string, memberId: string, color: string | undefined) => {
    let sync: { name: string; kind: Team; color: string | undefined } | null = null;
    mutateParties((prev) => {
      const next = prev.map((p) => (p.id !== partyId ? p : { ...p, members: p.members.map((m) => (m.id !== memberId ? m : { ...m, color })) }));
      const m = next.find((p) => p.id === partyId)?.members.find((x) => x.id === memberId);
      if (m) sync = { name: m.name, kind: m.source === "pc" ? "pc" : "monster", color };
      return next;
    });
    // 同步已放置的同名同阵营棋子描边
    if (sync) {
      setCombatants((prev) => prev.map((c) => (c.name === sync!.name && c.kind === sync!.kind ? { ...c, color: sync!.color } : c)));
    }
  }, [mutateParties]);

  // 放置队伍成员：以快照构建 combatant 并入遭遇（带描边色）；队伍=所在角色队伍 id（批 8：同队=盟友、异队=敌人）
  const placePartyMember = useCallback(
    (partyId: string, stats: CombatantStats, color?: string) => addCombatant(stats, color, `pt:${partyId}`),
    [addCombatant],
  );

  const openCharacter = useCallback(
    (c: Combatant) => {
      const base = (settings.charcraftUrl || "http://localhost:5174").replace(/\/+$/, "");
      // 地址指向模拟器自身时，开新标签只会再加载一份模拟器（旧默认值 localhost:5173 就是这种情况），
      // 配合下面超长 hash 的 URL 会直接卡死；改为在应用内车卡视图打开。
      let sameOrigin = false;
      try {
        sameOrigin = new URL(base).origin === window.location.origin;
      } catch {
        /* 地址无效时交给下面的 window.open 处理 */
      }
      if (sameOrigin) {
        pushLog(`车卡器地址指向了模拟器自身（${base}），已改在应用内打开车卡视图；可在设置里填写 4E NEXT 地址。`, "warn");
        if (c.rawChar) editCharInCarBuild(c.rawChar);
        return;
      }
      if (!c.rawChar) {
        window.open(base, "_blank");
        pushLog(`【${c.name}】无车卡原始数据，已打开车卡器首页。`, "normal");
        return;
      }
      // Unicode 安全 → base64 → URL 编码后放于 hash，供车卡器 #import= 读取（单向带入）。
      // 角色 json 含头像 base64，常达数百 KB，编码后 URL 可到 0.5–1MB；过长的地址在导航时可能把标签页拖死，
      // 因此超过阈值时只打开车卡器首页，不附带数据。
      const json = JSON.stringify(c.rawChar);
      const b64 = btoa(unescape(encodeURIComponent(json)));
      const hash = "#import=" + encodeURIComponent(b64);
      if (base.length + hash.length > 100_000) {
        window.open(base, "_blank");
        pushLog(`【${c.name}】角色数据过大（URL ${Math.round((base.length + hash.length) / 1024)}KB），已只打开车卡器、未附带角色数据。`, "warn");
        return;
      }
      window.open(base + hash, "_blank");
      pushLog(`【${c.name}】已打开车卡器并在新标签页载入该角色数据。`, "normal");
    },
    [settings.charcraftUrl, pushLog, editCharInCarBuild],
  );

  // ---------- 地图点击 ----------
  const occupantAt = useCallback(
    (x: number, y: number): Combatant | null => {
      for (const c of mapCombatants) {
        if (!c.pos || isDead(c)) continue;
        if (x >= c.pos.x && x < c.pos.x + c.size && y >= c.pos.y && y < c.pos.y + c.size) return c;
      }
      return null;
    },
    [mapCombatants],
  );

  // ---------- 瞄准：在地图上点选目标 / 区域中心 ----------
  // 规则要点（万律书）：近战/远程多目标各目标独立掷攻击骰与伤害骰；
  // 近程/区域各目标独立掷攻击骰、共享一次伤害骰；近程爆发/冲击以使用者整个空间为起始格、不影响创造者；
  // 区域威能：使用者须对起始格（区域中心）与 起始格→目标 有效果线；目标↔使用者不要求。
  /** 区域攻击从区域中心计算，只有远程攻击计入挡线的敌人。 */
  const coverForTargets = useCallback(
    (attacker: Combatant, attack: AttackOption, targetIds: string[], anchorOverride?: Point): Record<string, CoverLevel> => {
      const pr = parseRange(attack.range);
      let anchor: Point | null = null;
      if (pr.type === "melee" || pr.type === "ranged") anchor = attacker.pos ?? null;
      else if (pr.type === "close") anchor = attacker.pos ?? null;
      else if (pr.type === "area") anchor = anchorOverride ?? null;
      if (!anchor) return {};
      const blocked = new Set(obstacles);
      const out: Record<string, CoverLevel> = {};
      for (const tid of targetIds) {
        const t = combatants.find((c) => c.cid === tid);
        if (t?.pos) out[tid] = coverOf(anchor, pr.type === "area" ? 1 : attacker.size, t.pos, t.size, blocked,
          pr.type === "ranged" ? interveningEnemies(attacker, t, combatants) : undefined).cover;
      }
      return out;
    },
    [combatants, obstacles],
  );
  /** P0-9：逐目标夹击判定（近战由 AttackDialog 按射程类型取用） */
  const flankForTargets = useCallback(
    (attacker: Combatant, targetIds: string[]): Record<string, boolean> => {
      const out: Record<string, boolean> = {};
      for (const tid of targetIds) {
        const t = combatants.find((c) => c.cid === tid);
        if (t && flankingAllyOf(attacker, t, combatants, undefined, obstacles)) out[tid] = true;
      }
      return out;
    },
    [combatants, obstacles],
  );
  /** 近战与远程攻击使用与视线工具相同的隐蔽判定。 */
  const concealForTargets = useCallback(
    (actor: Combatant, targetIds: string[]) => {
      const out: Record<string, "partial" | "total"> = {};
      if (!actor.pos) return out;
      for (const t of combatants) {
        if (!t.pos || !targetIds.includes(t.cid)) continue;
        const result = visionBetween({pos:actor.pos,size:actor.size,unit:actor},
          {pos:t.pos,size:t.size,unit:t},obstacles,sightFog);
        if (result.conceal) out[t.cid] = result.conceal;
      }
      return out;
    },
    [combatants, sightFog, obstacles],
  );
  /** 支付动作槽（开关关闭 = 免检）：返回扣除后的新预算；不足返回 null。
   * P0-6：晕眩（dazed）只能做一个动作 → 支付一次后所有槽位清空。 */
  const paySlot = useCallback(
    (c: Combatant, slot: ActionSlot): { standard: boolean; move: boolean; minor: boolean } | null => {
      if (!settings.auto.turn.actionBudget) return c.actionBudget ?? freshActionBudget();
      const spent = spendAction(c.actionBudget ?? freshActionBudget(), slot);
      if (!spent) return null;
      if (maxActionsPerTurn(c) <= 1) return { standard: false, move: false, minor: false };
      return spent;
    },
    [settings.auto.turn.actionBudget],
  );
  const checkSegments = useCallback((attack: AttackOption, ids:string[], fresh?:ObjectTarget) =>
    segmentViolation(segmentRule(attack),ids,id=>{
      const obj = fresh?.id === id ? fresh : objects[id];
      return obj ? {pos:{x:obj.x,y:obj.y},size:1} : combatants.find(c=>c.cid===id);
    }),[combatants,objects]);
  const confirmRequirements=useCallback((actor:Combatant,power:AttackOption)=>{
    const {unknown,unmet}=checkRequirements(actor,power,combatants);
    if (unmet.length) return false;
    return !unknown.length || window.confirm(actor.rosterHidden?"请 DM 核对隐藏卡片，确认当前满足发动前提。":
      "请 DM 确认使用者当前满足以下前提\n"+unknown.join("\n"));
  },[combatants]);
  const settleAttack = useCallback(
    (attacker: Combatant, attack: AttackOption, targetIds: string[], rangeText: string, anchorOverride?: Point, footprint?:Set<string>) => {
      if (attack.key!=="es-act-charge" && !confirmRequirements(attacker,attack)) {
        pushLog("发动前提未满足或未经确认，取消攻击。","warn");
        setAim(null);
        return;
      }
      const segmentTargets = aimTargetSpec(attack).perSegment ? targetIds : undefined;
      if (segmentTargets) {
        if (segmentTargets.length !== attack.multiHits) {
          pushLog("请为每一段指定目标。","warn");
          return;
        }
        targetIds = [...new Set(segmentTargets)];
        rangeText = "已分配 "+segmentTargets.length+" 段攻击，共 "+targetIds.length+" 个目标。";
      }
      const forced = parseTargetSpec(attack.target).forced;
      // 批 2-4：掩护自动计算（近战/远程用攻击者中心；近程用起始格；区域用区域中心）
      const coverByTarget = coverForTargets(attacker, attack, targetIds, anchorOverride);
      // P0-9：夹击 + 隐蔽（迷雾/隐形）
      const flankByTarget = flankForTargets(attacker, targetIds);
      const concealByTarget = concealForTargets(attacker,targetIds);
      setPendingAttack({ segmentTargets, manualDamage:attack.key.startsWith("pcp-") && attack.attack===null && !attack.attackVar?"0":undefined, footprint, anchor:anchorOverride, attackerId: attacker.cid, attack, targetIds, rangeText, forced, coverByTarget, flankByTarget, concealByTarget });
      setAim(null);
      setAimSel([]);
      setAimArea(null);
    },
    [coverForTargets, flankForTargets, concealForTargets, pushLog,confirmRequirements],
  );

  // 多目标（近战/远程 / 选择性近程区域）确认：在 min≤已选<max 时由确认按钮触发
  const onConfirmAim = useCallback(() => {
    if (!aim || aimSel.length === 0) return;
    const attacker = combatants.find((c) => c.cid === aim.attackerId);
    if (!attacker || !attacker.pos) return;
    const spec = aimTargetSpec(aim.attack);
    if (spec.perSegment && spec.min === 1 && aimSel.length === 1) {
      const ids = Array<string>(spec.max).fill(aimSel[0]);
      if (aim.attack.referenceSegments && !settings.manualMode) {
        const reason=invalidTarget(ids[0],attacker,targetRange(aim.attack,ids,ids[0]),combatants,objects,obstacles);
        if (reason) return window.alert(reason);
      }
      const reason = checkSegments(aim.attack,ids);
      if (reason) return window.alert(reason);
      settleAttack(attacker,aim.attack,ids,"");
      return;
    }
    if (aimSel.length < spec.min) {
      pushLog(`【${aim.attack.name}】至少需要 ${spec.min} 个目标，继续点击。`, "warn");
      return;
    }
    const pr = parseRange(aim.attack.range);
    const sharedDmg = pr.type === "close" || pr.type === "area";
    const rangeText = `已选 ${aimSel.length} 个目标（各目标独立掷攻击骰${sharedDmg ? "，共享伤害骰" : "与伤害骰"}）`;
    settleAttack(attacker, aim.attack, aimSel, rangeText, aimArea?.anchor, aimArea?.cells);
  }, [aim, aimSel, aimArea, combatants, pushLog, settleAttack, checkSegments, settings.manualMode, objects, obstacles]);

  // 目标清单条：移除一个已选目标（点已选目标=取消选中的快捷入口）
  const onRemoveAimSel = useCallback(
    (cid: string, fromSegment?:number) => {
      if (fromSegment !== undefined) {
        setAimSel(prev=>prev.slice(0,fromSegment));
        return;
      }
      if(aimArea?.candidates?.includes(cid)){
        setAimSel(prev=>prev.includes(cid)?prev.filter(id=>id!==cid):[...prev,cid]);
        return;
      }
      setAimSel((prev) => prev.filter((id) => id !== cid));
      const c = combatants.find((x) => x.cid === cid);
      if (c) {
        pushLog(`${c.name} 已从目标列表移除。`, "normal");
      } else {
        // 批 4-4a-3：物体目标移除提示
        const o = objects[cid];
        if (o) pushLog(`${o.name} 已从目标列表移除。`, "normal");
      }
    },
    [combatants, objects, pushLog,aimArea],
  );

  const extraPick=useRef<((cid:string)=>void)|null>(null);
  useEffect(()=>{if(!aim)extraPick.current=null},[aim]);
  const handleAimPick = useCallback(
    (x: number, y: number) => {
      if (!aim) return;
      const attacker = combatants.find((c) => c.cid === aim.attackerId);
      if (!attacker || !attacker.pos) {
        setAim(null);
        return;
      }
      const currentRange = segmentRange(aim.attack,aimSel.length);
      const pr = parseRange(currentRange);
      const blocked = new Set(obstacles);
      const spec = aimTargetSpec(aim.attack);
      const pickSegment = (id:string, obj?:ObjectTarget) => {
        const ids = [...aimSel,id];
        const reason = checkSegments(aim.attack,ids,obj);
        if (reason) return window.alert(reason);
        if (obj && !objects[id]) setObjects(prev=>({...prev,[id]:obj}));
        if (ids.length === spec.max) settleAttack(attacker,aim.attack,ids,"");
        else setAimSel(ids);
      };

      if (pr.type === "none") {
        pushLog(`无法解析射程【${aim.attack.range}】，请检查威能射程描述。`, "warn");
        return;
      }

      if(aimArea?.candidates){
        const clicked=occupantAt(x,y);
        if(clicked && aimArea.candidates.includes(clicked.cid))onRemoveAimSel(clicked.cid);
        else pushLog("点击高亮范围内的候选目标切换，或取消瞄准重新选区。","normal");
        return;
      }
      const reviewArea=(affected:Combatant[],anchor:Point,cells:Set<string>)=>{
        if(!manual || affected.length<2)return false;
        const candidates=affected.map(c=>c.cid);
        setAimSel(candidates);
        setAimArea({anchor,cells,candidates,label:"范围目标复核"});
        return true;
      };
      // 以空格为目标的召唤和幻术先选落点，手动记录坐标，不对地块做攻击判定。
      if(aim.attack.key.startsWith("pcp-") && aim.attack.attack===null && /未被占据的|未占据的/.test(aim.attack.target+aim.attack.effectText)){
        const cell={x,y};
        if(!attacker.pos || pr.type!=="ranged" || tokenDistance(attacker.pos,attacker.size,cell,1)>pr.dist || losBlocked(attacker.pos,cell,blocked,attacker.size)){
          pushLog("请在射程及效果线内选择落点。","warn");return;
        }
        if(occupantAt(x,y) && /召唤/.test(aim.attack.effectText)){pushLog("召唤需要空格。","warn");return;}
        settleAttack(attacker,{...aim.attack,name:aim.attack.name+"（落点 "+(x+1)+","+(y+1)+"）"},[attacker.cid],"落点",cell);
        return;
      }
      // 1) 近战 / 远程：个体目标（可多目标）
      if (pr.type === "melee" || pr.type === "ranged") {
        const target = occupantAt(x, y);
        if (!target) {
          if (aim.attack.teleports) {pushLog("请选择生物作为瞬移目标。","warn");return;}
          if (aim.attack.segmentOptions) {pushLog("请为该段选择生物目标。","warn");return;}
          if(aim.attack.key==="es-act-charge"){pushLog("冲锋需选择生物。","warn");return;}
          // 批 4-4a-3：无生物但该格是墙/陷阱 → 物体目标（点墙/陷阱即可攻击）
          const k = x + "," + y;
          const isWall = obstacles.has(k);
          const isTrap = traps.has(k);
          if (isWall || isTrap) {
            const kind = isWall ? "wall" : "trap";
            const line=new Set(obstacles);
            line.delete(k);
            const reason=recheckAttack(currentRange,attacker,{pos:{x,y},size:1},line);
            if(reason){pushLog("物体不可攻击："+reason,"warn");return;}
            const oid = objectIdOf(kind, x, y);
            if (!spec.perSegment && !objects[oid]) {
              // 首次点选：按物体属性表定值创建（DM 可后续在数据栏调整）
              const d = OBJECT_DEFAULTS[kind];
              setObjects((prev) => ({
                ...prev,
                [oid]: { id: oid, kind, x, y, name: kind === "wall" ? "墙" : "陷阱", ...d },
              }));
            }
            const obj = objects[oid] ?? { id: oid, kind, x, y, name: kind === "wall" ? "墙" : "陷阱", ...OBJECT_DEFAULTS[kind] };
            if (obj.hp <= 0) {
              pushLog(`${obj.name} (${x + 1},${y + 1}) 已被破坏。`, "warn");
              return;
            }
            if (spec.perSegment) return pickSegment(oid,obj);
            if (aimSel.includes(oid)) {
              setAimSel((prev) => prev.filter((id) => id !== oid));
              pushLog(`${obj.name} (${x + 1},${y + 1}) 已从目标列表移除。`, "normal");
              return;
            }
            const next = [...aimSel, oid];
            setAimSel(next);
            if (next.length >= spec.max) {
              settleAttack(attacker, aim.attack, next, `已选 ${next.length}/${spec.max} 个目标（含物体，各目标独立掷攻击骰与伤害骰）`);
            } else {
              pushLog(
                next.length >= spec.min
                  ? `已选 ${next.length}/${spec.max} 个目标（含物体），可点「确认」结算或继续选择。`
                  : `已选 ${next.length}/${spec.max} 个目标，继续点击下一个目标（可点墙/陷阱攻击物体）。`,
                "normal",
              );
            }
            return;
          }
          pushLog("请点击一个生物或物体（墙/陷阱）作为目标（点空白处不发起攻击）。", "warn");
          return;
        }
        if (target.cid === attacker.cid) {
          pushLog("不能攻击自己；继续点击其他目标（点空白处可取消瞄准）。", "warn");
          return;
        }
        if (aim.attack.key === "es-act-charge") {
          if(moveSessionRef.current || undoRef.current)return;
          if(!canMove(attacker).ok || !canAct(attacker).ok || attacker.cid!==turnOrder[turnIndex]){
            pushLog("当前无法冲锋。","warn");return;
          }
          const cp=planCharge(attacker,target,combatants,mapCols,mapRows,obstacles,chasm,difficult,water,aim.attack);
          if(!cp){
            pushLog("没有合法冲锋路线。需离起点至少两格，逐格靠近目标，在速度内到达有效近战位置。","warn");return;
          }
          const pay=paySlot(attacker,"standard");
          if(!pay){pushLog("冲锋需要标准动作。","warn");return;}
          if (!confirmRequirements(attacker,aim.attack)) {
            pushLog("冲锋攻击的前提未满足或未经确认。","warn");return;
          }
          const original=aim.attack.charge && attacker.attacks.find(p=>p.key===aim.attack.charge?.powerKey);
          const payment=original && powerPayment(original,attacker.powerUses,round);
          if (aim.attack.charge && (!original || !payment || payment.status!=="accepted" ||
              !replacementCharge(original,attacker.attacks))) {
            pushLog("冲锋威能已失效或次数已用尽。","warn");return;
          }
          const actionBudget={...pay,standard:false,move:false,minor:false};
          beginUndo(round,attacker.cid,attacker.name+" 冲锋 "+target.name);
          snapBefore(attacker.cid);
          if (payment?.status==="accepted" && payment.charges.length)
            patchCombatant(attacker.cid,c=>({...c,powerUses:paidUses(c.powerUses,payment)}));
          writeEconomy(attacker.cid,{actionBudget});
          setAim(null);
          moveSessionRef.current={mover:{...attacker,actionBudget},remaining:cp.path,traveled:[],startPos:attacker.pos,startAction:"standard",
            opts:{dist:cp.path.length,limited:false,costText:String(cp.cost)},charge:{targetId:target.cid,attack:aim.attack}};
          runMoveSessionRef.current();
          return;
        }
        const range = rangeStatus(currentRange, attacker.pos, target.pos, obstacles, attacker.size, target.size);
        if (!range) {
          pushLog("无法判定射程（一方未放置）。", "warn");
          return;
        }
        if (!range.ok && !manual) {
          pushLog(`${range.label}，无法攻击 ${target.name}。`, "warn");
          return;
        }
        if (range.losBlocked && !manual) {
          pushLog(`对 ${target.name} 的效果线被障碍遮挡，无法攻击。`, "warn");
          return;
        }
        if(manual && (!range.ok||range.losBlocked))pushLog("请核对射程及效果线："+range.label,"warn");
        const specHint = targetSpecHint(spec, attacker, target);
        if (specHint && !manual) {
          pushLog(specHint, "warn");
          return;
        }
        if (spec.perSegment) return pickSegment(target.cid);
        if (spec.max >= 2) {
          if (aimSel.includes(target.cid)) {
            // 点击已选目标 = 取消选中（toggle，误点可直接恢复）
            const next = aimSel.filter((id) => id !== target.cid);
            setAimSel(next);
            pushLog(`${target.name} 已从目标列表移除。`, "normal");
            return;
          }
          const next = [...aimSel, target.cid];
          setAimSel(next);
          if (next.length >= spec.max) {
            settleAttack(attacker, aim.attack, next, `已选 ${next.length}/${spec.max} 个目标（各目标独立掷攻击骰与伤害骰）`);
          } else {
            pushLog(
              next.length >= spec.min
                ? `已选 ${next.length}/${spec.max} 个目标，可点「确认」结算或继续选择。`
                : `已选 ${next.length}/${spec.max} 个目标，继续点击下一个目标。`,
              "normal",
            );
          }
          return;
        }
        settleAttack(attacker, aim.attack, [target.cid], range.label + " ✓ 在射程内");
        return;
      }

      // 2) 近程（爆发 / 冲击）
      if (pr.type === "close") {
        const inOwn =
          x >= attacker.pos.x && x < attacker.pos.x + attacker.size && y >= attacker.pos.y && y < attacker.pos.y + attacker.size;
        if(inOwn && /你或|你和|你自己/.test(aim.attack.target)){
          settleAttack(attacker,aim.attack,[attacker.cid],"自身");
          return;
        }
        if (inOwn) {
          setAimOrigin({ x, y });
          pushLog(`已将起始格设为自身 (${x + 1},${y + 1})，再点击目标格结算。`, "normal");
          return;
        }
        const origin = attacker.pos;
        let cells: Set<string>;
        if (aimArea?.anchor && aimSel.length) cells=aimArea.cells;
        else if (pr.areaKind === "blast") {
          const sq = blastSquare(attacker.pos, attacker.size, pr.dist, { x, y }, mapCols, mapRows);
          if (!sq) {
            pushLog("冲击区域超出地图边界，请靠近攻击者点击。", "warn");
            return;
          }
          cells = cellsInRect(sq);
        } else {
          cells = closeBurstCells(attacker.pos, attacker.size, pr.dist, mapCols, mapRows);
        }
        cells = reachableCells(origin, attacker.size, cells, blocked);
        const affected = affectedIn(combatants, cells, attacker.cid).filter(c=>!spec.forced || !aim.attack.key.startsWith("pcp-") || !targetSpecHint(spec,attacker,c)).filter(
          (c) => c.pos && !losBlocked(origin, c.pos, blocked, attacker.size, c.size),
        );
        if(spec.forced && /你和每个盟友/.test(aim.attack.target))affected.unshift(attacker);
        if (affected.length === 0) {
          pushLog(`${pr.areaKind === "blast" ? "冲击" : "爆发"}范围内没有可攻击的目标（需有效果线）。`, "warn");
          return;
        }
        if (spec.forced) {
          if(reviewArea(affected,origin,cells))return;
          const rangeText = `${pr.areaKind === "blast" ? `近程冲击 ${pr.dist}` : `近程爆发 ${pr.dist}`}，影响 ${affected.length} 个目标`;
          settleAttack(attacker, aim.attack, affected.map((c) => c.cid), rangeText, origin, cells);
          return;
        }
        const clicked = occupantAt(x, y);
        if (clicked && clicked.cid !== attacker.cid && affected.some((c) => c.cid === clicked.cid)) {
          const specHint = targetSpecHint(spec, attacker, clicked);
          if (specHint) {
            pushLog(specHint, "warn");
            return;
          }
          if (aimSel.includes(clicked.cid)) {
            // 点击已选目标 = 取消选中（toggle）
            const next = aimSel.filter((id) => id !== clicked.cid);
            setAimSel(next);
            pushLog(`${clicked.name} 已从目标列表移除。`, "normal");
            return;
          }
          const next = [...aimSel, clicked.cid];
          setAimSel(next);
          setAimArea({anchor:origin,cells,label:"近程区域"});
          if (next.length >= spec.max) {
            settleAttack(attacker, aim.attack, next, `已选 ${next.length} 个目标（各目标独立掷攻击骰，共享伤害骰）`, origin, cells);
          } else {
            pushLog(`已选 ${next.length}/${spec.max} 个目标，继续点击范围内的目标。`, "normal");
          }
          return;
        }
        setAimArea({ anchor:origin, cells, label: `${pr.areaKind === "blast" ? "近程冲击" : "近程爆发"} ${pr.dist}` });
        pushLog(`已确定${pr.areaKind === "blast" ? "冲击" : "爆发"}区域，点击区域内的目标生物（目标词条：${aim.attack.target}）。`, "normal");
        return;
      }

      // 3) 区域（区域N爆发M）
      const center = aimSel.length && aimArea?.anchor ? aimArea.anchor : { x, y };
      const centerDist = tokenDistance(attacker.pos, attacker.size, center, 1);
      if (centerDist > pr.dist) {
        pushLog(`区域中心距攻击者 ${centerDist} 格，超出施法距离 ${pr.dist} 格。`, "warn");
        return;
      }
      if (losBlocked(attacker.pos, center, blocked, attacker.size)) {
        pushLog("攻击者到区域中心的效果线被障碍遮挡，无法施放。", "warn");
        return;
      }
      const acells = reachableCells(center,1,burstCells(center, pr.areaSize ?? pr.dist, mapCols, mapRows),obstacles);
      const affected = affectedIn(combatants, acells).filter(c=>!spec.forced || !aim.attack.key.startsWith("pcp-") || !targetSpecHint(spec,attacker,c)).filter(
        (c) => c.pos && !losBlocked(center, c.pos, blocked, 1, c.size),
      );
      if (affected.length === 0) {
        pushLog("该区域内没有可攻击的目标。", "warn");
        return;
      }
      if (spec.forced) {
        if(reviewArea(affected,center,acells))return;
        const rangeText = `区域爆发 ${pr.areaSize ?? pr.dist}，中心距攻击者 ${centerDist} 格，影响 ${affected.length} 个目标`;
        settleAttack(attacker, aim.attack, affected.map((c) => c.cid), rangeText, center);
        return;
      }
      const clicked = occupantAt(x, y);
      if (clicked && affected.some((c) => c.cid === clicked.cid)) {
        if (clicked.cid === attacker.cid) {
          pushLog("不能攻击自己；继续点击区域内的其他目标。", "warn");
          return;
        }
        const specHint = targetSpecHint(spec, attacker, clicked);
        if (specHint) {
          pushLog(specHint, "warn");
          return;
        }
        if (aimSel.includes(clicked.cid)) {
          // 点击已选目标 = 取消选中（toggle）
          const next = aimSel.filter((id) => id !== clicked.cid);
          setAimSel(next);
          pushLog(`${clicked.name} 已从目标列表移除。`, "normal");
          return;
        }
        const next = [...aimSel, clicked.cid];
        setAimSel(next);
        setAimArea({anchor:center,cells:acells,label:"区域爆发"});
        if (next.length >= spec.max) {
          settleAttack(attacker, aim.attack, next, `已选 ${next.length} 个目标（各目标独立掷攻击骰，共享伤害骰）`, center);
        } else {
          pushLog(`已选 ${next.length}/${spec.max} 个目标，继续点击区域内的目标。`, "normal");
        }
        return;
      }
      setAimArea({ anchor:center, cells: acells, label: `区域爆发 ${pr.areaSize ?? pr.dist}` });
      pushLog(`已确定区域，点击区域内的目标生物（目标词条：${aim.attack.target}）。`, "normal");
    },
    [manual, checkSegments, onRemoveAimSel, turnOrder, turnIndex, aim, aimOrigin, aimArea, aimSel, combatants, obstacles, chasm, water, mapCols, mapRows, occupantAt, pushLog, settleAttack, difficult, paySlot, beginUndo, snapBefore, patchCombatant, pushTurnLog, commitUndo, round, objects, writeEconomy],
  );

  const paintTerrain = useCallback(
    (x: number, y: number, apply?: boolean, axis?: "L" | "LV") => {
      if (sceneTool === "text" || sceneTool === "freeWall" || sceneTool === "edgeWall" || isLineTool(sceneTool)) return; // 边框墙体由 MapTools.EdgeLayer 沿格边捕获，不走格绘制手势
      const k = x + "," + y;
      sceneDirtyRef.current = true; // D-059：本手势有改动 → 抬起时提交撤回单元
      if (sceneTool === "lowWall") {
        if (axis) setObstacles(prev => placeLowWall(prev, k, axis, apply));
      } else if (sceneTool === "transparentWall") {
        // 透明墙保留实体格键以复用移动检测；前缀键随笔画一并保存和撤回。
        setObstacles(prev => {
          const next = new Set(prev);
          const marker = "T" + k;
          if (prev.has(k) && !prev.has("T"+k)) return prev;
          next.delete("L"+k); next.delete("LV"+k);
          next.delete("T"+k);
          next.delete(k);
          if (apply || !prev.has(marker)) {
            next.add(marker);
            if (sceneTool === "transparentWall") next.add(k);
          }
          return next;
        });
      } else if (sceneTool === "wall") {
        setObstacles((prev) => {
          const n = new Set(prev);
          n.delete("L"+k); n.delete("LV"+k);
          if (n.delete("T"+k)) return n;
          if (apply) {
            n.add(k);
          } else if (n.has(k)) {
            n.delete(k);
            // 批 4-4a-3：墙体被擦除 → 该格的物体目标数据一并清理
            setObjects((prev2) => {
              const oid = objectIdOf("wall", x, y);
              if (!prev2[oid]) return prev2;
              const n2 = { ...prev2 };
              delete n2[oid];
              return n2;
            });
          } else {
            n.add(k);
          }
          return n;
        });
      } else if (sceneTool === "difficult") {
        setDifficult((prev) => {
          const n = new Set(prev);
          if (apply) n.add(k);
          else if (n.has(k)) n.delete(k);
          else n.add(k);
          return n;
        });
      } else if (sceneTool === "lightFog") {
        setFog((prev) => {
          const n = { ...prev };
          if (apply) n[k] = "light";
          else if (n[k] === "light") delete n[k];
          else n[k] = "light";
          return n;
        });
      } else if (sceneTool === "heavyFog") {
        setFog((prev) => {
          const n = { ...prev };
          if (apply) n[k] = "heavy";
          else if (n[k] === "heavy") delete n[k];
          else n[k] = "heavy";
          return n;
        });
      } else if (sceneTool === "dark") {
        setFog((prev) => {
          const n = { ...prev };
          if (apply) n[k] = "dark";
          else if (n[k] === "dark") delete n[k];
          else n[k] = "dark";
          return n;
        });
      } else if (sceneTool === "dim") {
        setFog((prev) => {
          const n = { ...prev };
          if (apply) n[k] = "dim";
          else if (n[k] === "dim") delete n[k];
          else n[k] = "dim";
          return n;
        });
      } else if (sceneTool === "water") {
        setWater((prev) => (apply ? new Set(prev).add(k) : toggleCell(prev, k)));
      } else if (sceneTool === "chasm") {
        setChasm((prev) => (apply ? new Set(prev).add(k) : toggleCell(prev, k)));
      } else if (sceneTool === "color") {
        // 涂色工具：涂抹所选颜色（拖动=强制上色；单击同色格=清除，其他=上色）
        setCellColors((prev) => {
          const n = { ...prev };
          if (apply) n[k] = mapColor;
          else if (n[k] === mapColor) delete n[k];
          else n[k] = mapColor;
          return n;
        });
      } else if (sceneTool === "erase") {
        // 擦除工具：一键清除该格全部地形与涂色（墙/困难/水域/坠落/迷雾）；墙体被擦除 → 物体目标数据一并清理
        setObstacles((prev) => {
          const hasWall = prev.has(k);
          if (!hasWall && !prev.has("L"+k) && !prev.has("LV"+k) && !prev.has("T"+k)) return prev;
          const n = new Set(prev);
          n.delete(k);
          n.delete("T"+k);
          n.delete("L"+k); n.delete("LV"+k);
          if (hasWall) setObjects((prev2) => {
            const oid = objectIdOf("wall", x, y);
            if (!prev2[oid]) return prev2;
            const n2 = { ...prev2 };
            delete n2[oid];
            return n2;
          });
          return n;
        });
        setDifficult((prev) => removeCell(prev, k));
        setWater((prev) => removeCell(prev, k));
        setChasm((prev) => removeCell(prev, k));
        setFog((prev) => {
          if (!(k in prev)) return prev;
          const n = { ...prev };
          delete n[k];
          return n;
        });
        setCellColors((prev) => {
          if (!(k in prev)) return prev;
          const n = { ...prev };
          delete n[k];
          return n;
        });
      }
      setMovePreview(null);
    },
    [sceneTool, mapColor],
  );

  /** 批 2b-4：区域效果落地（zone=覆盖格集；wall=塑形格序列）。同一 undo 单元（zones+obstacles 恢复）。
   * 效果型威能语义化解析：无 manual → auto 挂载；否则 manual（DM 裁决）。默认触发=进入、时长=到持有者回合结束。 */
  const placeZone = useCallback(
    (zb: ZoneBuild, cells: string[]) => {
      if (cells.length === 0) return;
      const specs = zb.attack.effectSpecs ?? [];
      const hasManual = specs.some((s) => s.kind === "manual");
      let effect: Zone["effect"];
      if (specs.length > 0 && !hasManual) {
        const t = specsToApplyTarget({ cid: zb.attackerId } as Combatant, specs);
        effect = t ? { kind: "auto", target: t } : { kind: "manual", raw: zb.attack.effectText };
      } else {
        effect = { kind: "manual", raw: zb.attack.effectText };
      }
      const z: Zone = {
        id: "z" + nextCid(),
        kind: zb.kind,
        cells,
        source: { name: zb.attack.name, powerKey: zb.attack.key },
        effect,
        trigger: "enter",
        ownerCid: zb.attackerId,
        createdRound: round,
        createdTurnIndex: turnIndex,
        duration: "untilOwnerTurnEnd",
      };
      const owner=combatants.find(c=>c.cid===zb.attackerId);
      const usage=zb.alreadyDeclared?undefined:powerPayment(zb.attack,owner?.powerUses,round);
      if(!owner || usage?.status==="exhausted"){
        pushTurnLog("区域未放置，施放者已离场或次数不足。","warn","action",zb.attackerId);
        setZoneBuild(null);
        return;
      }
      beginUndo(round, zb.attackerId, `放置区域效果【${zb.attack.name}】`);
      // 批 3-3a：效果型威能（区域/墙）落地时消耗动作槽（仅当前行动者）
      if (!zb.alreadyDeclared && zb.attackerId === turnOrder[turnIndex]) {
        const s = actionSlotOf(zb.attack.kind);
        if (s) {
          const zbAttacker = combatants.find((c) => c.cid === zb.attackerId);
          const spent = spendAction(zbAttacker?.actionBudget ?? freshActionBudget(), s);
          if (spent) {
            // P0-6：晕眩只能做一个动作 → 支付后清空全部槽位
            const budget = zbAttacker && maxActionsPerTurn(zbAttacker) <= 1 ? { standard: false, move: false, minor: false } : spent;
            snapBefore(zb.attackerId);
            writeEconomy(zb.attackerId, { actionBudget: budget });
          }
        }
      }
      // 批 3-3c：威能频率计数（区域/墙放置同样计入遭遇/每日/充能）
      if(usage?.count!==undefined){
        const count=usage.count;
        snapBefore(zb.attackerId);
        patchCombatant(zb.attackerId,x=>({...x,powerUses:paidUses(x.powerUses,usage)}));
        pushTurnLog(owner.name+" 宣告【"+zb.attack.name+"】，已用 "+count+"/"+usage.limit+" 次。","normal","action",owner.cid);
      }
      if(zb.manualArea){
        z.manualArea=zb.manualArea;
        z.trigger="none";
        z.duration="manual";
        z.effect={kind:"manual",raw:zb.attack.effectText};
      }
      const nextZones = zb.movingId?zones.map(old=>old.id===zb.movingId?{...old,cells}:old):[...zones,z];
      const nextObs = new Set(obstacles);
      if (zb.kind === "wall") for (const k of cells) nextObs.add(k);
      setZones(nextZones);
      if (zb.kind === "wall") setObstacles(nextObs);
      const action=zb.movingId?"移动":"放置";
      pushTurnLog(`【${zb.attack.name}】${zb.kind === "wall" ? "墙" : "区域效果"}已${action}（${cells.length} 格）`+(zb.manualArea?"，手动移除。":"，进入触发、至持有者回合结束。"), "normal", "action", zb.attackerId);
      commitUndo(action+"区域效果【"+zb.attack.name+"】",nextZones,nextObs);
      setZoneBuild(null);
      setInvalidZoneCell(null);
    },
    [zones, obstacles, round, turnIndex, beginUndo, commitUndo, pushTurnLog, combatants, turnOrder, snapBefore, patchCombatant, writeEconomy],
  );

  /** 批 2b-4：放置期点击格。zone=点中心（距离+效果线校验）后选格集；wall=连续塑形（起始格校验 + 正交相邻 + 不占生物格 + 三定律 + 最大长度）。 */
  const handleZoneBuildClick = useCallback(
    (x: number, y: number) => {
      if (!zoneBuild) return;
      const zb = zoneBuild;
      if(zb.manualArea){
        setZoneBuild({...zb,seq:[...areaCells(zb.manualArea,{x,y},mapCols,mapRows,obstacles)]});
        return;
      }
      const attacker = combatants.find((c) => c.cid === zb.attackerId && c.pos);
      if (!attacker || !attacker.pos) {
        setZoneBuild(null);
        return;
      }
      const key = x + "," + y;
      const pr = parseRange(zb.attack.range);
      const wallM = zb.attack.range.match(/区域(\d+)墙(\d+)/);

      // zone（非墙）：点中心 → 距离 + 效果线校验 → burstCells 选格集
      if (zb.kind === "zone") {
        if (pr.type !== "area") {
          pushLog(`无法解析射程【${zb.attack.range}】，无法放置区域。`, "warn");
          setZoneBuild(null);
          return;
        }
        const centerDist = tokenDistance(attacker.pos, attacker.size, { x, y }, 1);
        if (centerDist > pr.dist) {
          pushLog(`区域中心距攻击者 ${centerDist} 格，超出施法距离 ${pr.dist} 格。`, "warn");
          return;
        }
        if (losBlocked(attacker.pos, { x, y }, obstacles, attacker.size)) {
          pushLog("攻击者到区域中心的效果线被障碍遮挡，无法放置。", "warn");
          return;
        }
        const cells = reachableCells({x,y},1,burstCells({ x, y }, pr.areaSize ?? pr.dist, mapCols, mapRows),obstacles);
        setZoneBuild({ ...zb, seq: [...cells] });
        setInvalidZoneCell(null);
        pushLog(`已选区域中心 (${x + 1},${y + 1})，覆盖 ${cells.size} 格，点「完成」放置。`, "normal");
        return;
      }

      // wall：连续塑形
      const dist = wallM ? parseInt(wallM[1], 10) : pr.dist ?? 0;
      const maxLen = wallM ? parseInt(wallM[2], 10) : Infinity;
      if (zb.seq.length === 0) {
        // 起始格：距离 + 效果线 + 不占生物格
        const centerDist = tokenDistance(attacker.pos, attacker.size, { x, y }, 1);
        if (centerDist > dist) {
          pushLog(`墙起始格距攻击者 ${centerDist} 格，超出施法距离 ${dist} 格。`, "warn");
          return;
        }
        if (losBlocked(attacker.pos, { x, y }, obstacles, attacker.size)) {
          pushLog("攻击者到墙起始格的效果线被障碍遮挡，无法放置。", "warn");
          return;
        }
        if (occupantAt(x, y)) {
          pushLog("墙不能建在生物占据的格子上。", "warn");
          return;
        }
        setZoneBuild({ ...zb, seq: [key] });
        setInvalidZoneCell(null);
        pushLog(`墙起始格 (${x + 1},${y + 1})，继续点击下一格（沿边线直连）或点「完成」落地。`, "normal");
        return;
      }
      const last = zb.seq[zb.seq.length - 1];
      const [lx, ly] = last.split(",").map(Number);
      if (!wallAdjacent({ x: lx, y: ly }, { x, y })) {
        setInvalidZoneCell(key);
        pushLog("墙必须沿边线连续直连（与上一格正交相邻），非法格红标。", "warn");
        return;
      }
      if (zb.seq.includes(key)) {
        // 点最后一格 = 撤销上一格；点更早的格 = 拒绝（防成环）
        if (key === last) {
          setZoneBuild({ ...zb, seq: zb.seq.slice(0, -1) });
          pushLog("已撤销墙的上一格。", "normal");
        } else {
          pushLog("该格已在墙序列中（墙不能成环）。", "warn");
        }
        return;
      }
      if (occupantAt(x, y)) {
        setInvalidZoneCell(key);
        pushLog("墙不能建在生物占据的格子上。", "warn");
        return;
      }
      // 墙只有起始格要求效果线，后续每格仍须在射程内。
      {
        const cellDist = tokenDistance(attacker.pos, attacker.size, { x, y }, 1);
        if (cellDist > dist) {
          setInvalidZoneCell(key);
          pushLog(`墙的第 ${zb.seq.length + 1} 格距攻击者 ${cellDist} 格，超出施法距离 ${dist} 格。`, "warn");
          return;
        }
      }
      if (zb.seq.length >= maxLen) {
        pushLog(`墙最长 ${maxLen} 格，已达上限，点「完成」落地。`, "warn");
        return;
      }
      const pts = [...zb.seq, key].map((k) => {
        const [a, b] = k.split(",").map(Number);
        return { x: a, y: b };
      });
      const wv = wallValidate(pts);
      if (!wv.ok) {
        setInvalidZoneCell(key);
        pushLog(wv.reason ?? "墙形状不合法。", "warn");
        return;
      }
      setZoneBuild({ ...zb, seq: [...zb.seq, key] });
      setInvalidZoneCell(null);
      pushLog(`墙已塑形 ${zb.seq.length + 1} 格，继续点击或点「完成」落地。`, "normal");
    },
    [zoneBuild, combatants, obstacles, mapCols, mapRows, occupantAt, pushLog],
  );

  /** 批 2b-4：放置确认 → placeZone（zone 需已选格；wall 需通过三定律）。 */
  const confirmZoneBuild = useCallback(() => {
    if (!zoneBuild) return;
    if (zoneBuild.seq.length === 0) {
      pushLog(zoneBuild.kind === "wall" ? "墙至少需要 2 格，请继续塑形。" : "请先点击地图选择区域中心。", "warn");
      return;
    }
    if (zoneBuild.kind === "wall") {
      const pts = zoneBuild.seq.map((k) => {
        const [a, b] = k.split(",").map(Number);
        return { x: a, y: b };
      });
      const wv = wallValidate(pts);
      if (!wv.ok) {
        pushLog(wv.reason ?? "墙形状不合法。", "warn");
        return;
      }
    }
    placeZone(zoneBuild, zoneBuild.seq);
  }, [zoneBuild, placeZone, pushLog]);

  /** 批 2b-4：取消放置（右键地图 / 取消按钮 / 已放置后自动清）。 */
  const cancelZoneBuild = useCallback(() => {
    setZoneBuild(null);
    setInvalidZoneCell(null);
    pushLog("已取消放置区域效果。", "normal");
  }, [pushLog]);

  // 与边界共用 PhaseChoice。命中后的裁决保留当前写集，最后一项确认后只续接一次。
  const reviewSeq = useRef(0);
  const askResponses = useCallback((notes:ResponseNote[],resume:(skipped:Set<ResponseNote>)=>void)=>{
    const batch=++reviewSeq.current;
    const reviews=notes.filter(n=>n.review);
    if (!reviews.length) return resume(new Set());
    const items=reviews.map((n,i)=>({...n.review!,id:batch+":"+i}));
    const key=round+":"+turnOrder[turnIndex];
    const finish=(choice:PhaseChoice)=>resume(new Set(reviews.filter((_,i)=>choice.declined.includes(items[i].id))));
    // 一次位移可能同时带动两个棋子进入灵气。
    setStartOrderPrompt(prev=>prev?.resume ? {...prev,items:[...prev.items,...items],
      resume:choice=>{prev.resume!(choice);finish(choice);}} : {key,at:"response",name:"触发裁决",items,resume:finish});
  },[round,turnOrder,turnIndex]);
  const finishResponses = useCallback((notes:ResponseNote[],commit:()=>void)=>{
    const undo=undoRef.current?.id;
    askResponses(notes,skipped=>{
      for (const note of notes) if (!skipped.has(note)) {
        const {text,review,actorId,targetIds,power}=note;
        pushTurnLog(text,review?"warn":"normal","action",turnOrder[turnIndex],{actorId,targetIds,power,undo});
      }
      commit();
    });
  },[askResponses,pushTurnLog,turnOrder,turnIndex]);

  // 只在正式结算提交点派发。与动作共享写集、日志和撤回单元，不在 React 更新函数内派发。
  const respond = useCallback((changed:Map<string,Combatant>,events:ResponseEvent[],stacked=false)=>{
    const notes:ResponseNote[]=[];
    if (!events.length) return notes;
    const field = new Map(combatants.map(c=>[c.cid,changed.get(c.cid)??c]));
    for (const event of events) {
      battleBus.emit(event);
      if (!settings.manualMode) notes.push(...applyResponses(event,field,undefined,stacked,
        settings.auto.trigger.aura ? {cols:mapCols,rows:mapRows,blocked:obstacles} : undefined));
      else if(event.type==="firstBloodied" && field.has(event.cid))
        field.set(event.cid,{...field.get(event.cid)!,bloodiedThisEncounter:true});
    }
    for (const c of combatants) {
      const next=field.get(c.cid)!;
      if (next!==(changed.get(c.cid)??c)) changed.set(c.cid,next);
    }
    return notes;
  },[combatants,settings.manualMode,settings.auto.trigger.aura,mapCols,mapRows,obstacles]);

  // 仅合入响应、伤害涉及的字段，保留同一动作已支付的次数、行动和移动位置。
  const writeResponses = useCallback((changed:Map<string,Combatant>)=>{
    if (!changed.size) return;
    for (const id of changed.keys()) snapBefore(id);
    setCombatants(prev=>prev.map(c=>{
      const next=changed.get(c.cid);
      if (!next) return c;
      const before=combatants.find(x=>x.cid===c.cid);
      const merged={...c};
      const copy=<K extends keyof Combatant>(key:K)=>{
        if (next[key]!==before?.[key]) merged[key]=next[key];
      };
      for (const key of ["hp","tempHp","conditions","condUntil","effects","deathSaveFails","customResources",
        "ongoingDamage","regeneration","turnResponseHistory","bloodiedThisEncounter","removal"] as const) copy(key);
      return merged;
    }));
  },[setCombatants,snapBefore,combatants]);

  // 只在动作已确认后调用。攻击沿用原写集，其余动作在同一个撤回单元内处理受伤响应。
  const actionAura=useCallback((actor:Combatant,slot:ActionSlot|undefined,current=actor)=>{
    if (settings.manualMode || !settings.auto.trigger.aura) return current;
    const {next,logs}=resolveActionAuras(slot,actor,{combatants,cols:mapCols,rows:mapRows,blocked:obstacles},
      current,settings.auto.life.damageMods ? undefined : {noMod:true});
    for (const text of logs) pushTurnLog(text,"warn","action",actor.cid);
    return next;
  },[settings.manualMode,settings.auto.trigger.aura,settings.auto.life.damageMods,combatants,mapCols,mapRows,obstacles,pushTurnLog]);
  const commitActionAura=useCallback((actor:Combatant,slot:ActionSlot|undefined,finish:(next:Combatant)=>void)=>{
    const next=actionAura(actor,slot);
    if (next===actor) return finish(actor);
    const changed=new Map([[actor.cid,next]]);
    const notes=respond(changed,damageResponseEvents(actor,next,round,actor.hp-next.hp));
    finishResponses(notes,()=>{
      writeResponses(changed);
      const after=changed.get(actor.cid)!;
      if (isDead(after)) onCombatantDied(after);
      finish(after);
    });
  },[actionAura,respond,round,finishResponses,writeResponses,onCombatantDied]);

  /** 批 2b-2/2b-5：落子后进入 zone / 灵气的副作用结算（同一 undo 单元内增量应用，不破坏前序修改）。
   * 由 finishMove / 强制移动落子点调用：zone 进入（trigger=enter）+ 进入触发型灵气（emit enterAura）。
   * fired 可选：传入本次移动会话已触发过的区域或灵气键，同一效果只触发一次（用户口径）。 */
  const applyEnterSideEffects = useCallback(
    (
      mover: Combatant,
      from: Point,
      to: Point,
      moverNext: Combatant,
      fired?: { zones?: Set<string>; auras?: Set<string> },
      afterEnter?:()=>void,
    ): {
      notices: PendingNotice[];
      touched: boolean;
      /** 本次新触发的区域与灵气键，供调用方合并进会话 */
      firedNow: { zones: string[]; auras: string[] };
    } => {
      // D-053：可自动结算的效果照旧自动结算并记日志；含 DM 裁决项的进入通过弹窗提示（返回给调用方入队）
      const notices: PendingNotice[] = [];
      let touched = false;
      const notes:ResponseNote[]=[];
      const changed=new Map([[moverNext.cid,moverNext]]);
      const enterEffect=(apply:(c:Combatant)=>Combatant,source?:string)=>{
        const before=changed.get(moverNext.cid)!;
        const next=apply(before);
        changed.set(next.cid,next);
        if (before.hp>next.hp) notes.push(...respond(changed,damageResponseEvents(before,next,round,before.hp-next.hp,source)));
      };
      const firedZones = fired?.zones ?? new Set<string>();
      const firedNow: { zones: string[]; auras: string[] } = { zones: [], auras: [] };
      if (settings.auto.trigger.zone) {
        const enteredZones = zoneEnterDetect(from, to, mover.size ?? 1, zones);
        for (const z of enteredZones) {
          if (firedZones.has(z.id)) continue; // 同一次移动，同一效果只触发一次
          firedNow.zones.push(z.id);
          touched = true;
          // 顶层收窄提取 target，避免闭包内类型收窄丢失
          const zt = z.effect.kind === "auto" ? z.effect.target : null;
          if (zt) {
            const label = effectApplyParts(zt).join("、") || "效果";
            snapBefore(moverNext.cid);
            enterEffect((curc) => applyEffectToCombatant(curc, { ...zt, cid: moverNext.cid }, settings.auto.life.damageMods ? undefined : { noMod: true }));
            pushTurnLog(`${mover.name} 进入区域【${z.source.name}】：${label}。`, "warn", "action", mover.cid, { act: "move" });
            try {
              const ft = runEffectTargetWithFlow({ ...zt, cid: moverNext.cid }, combatants, turnOrder, round, undefined, `区域【${z.source.name}】→ ${mover.name}`);
              if (ft.length) {
                flowSeqRef.current += 1;
                setFlowSegments((prev) => [...prev, { id: flowSeqRef.current, title: `第${round}轮 · 区域【${z.source.name}】→ ${mover.name}（FightFlow）`, trace: ft }].slice(-20));
              }
            } catch (err) { logEvt("op", `FightFlow zone trace 收集失败：${err instanceof Error ? err.message : err}`); }
          } else {
            pushTurnLog(`${mover.name} 进入区域【${z.source.name}】（含 DM 裁决项，请手动结算）。`, "warn", "action", mover.cid, { act: "move" });
            notices.push({
              title: `进入区域【${z.source.name}】`,
              lines: [`${mover.name} 进入区域【${z.source.name}】（${to.x + 1}, ${to.y + 1}）。`, "该区域含无法自动结算的效果，请 DM 手动结算后继续。"],
            });
          }
        }
      }
      if (settings.auto.trigger.aura) {
        const entries = planAuraEntry(moverNext,from,to,{combatants,cols:mapCols,rows:mapRows,blocked:obstacles},
          turnOrder[turnIndex],fired?.auras);
        for (const {key,hit:ea,text,notice} of entries) {
          firedNow.auras.push(key);
          touched = true;
          const event = {type:"enterAura",cid:moverNext.cid,auraOwner:ea.owner.cid,power:ea.power,round} as const;
          if (ea.power.turnResponse && !settings.manualMode) {
            notes.push(...respond(changed,[event]));
            continue;
          }
          battleBus.emit(event);
          if (notice && !settings.manualMode) {
            notes.push(reviewResponse(ea.owner,moverNext,ea.power,"进入灵气"));
            continue;
          }
          const eff = ea.eff;
          pushTurnLog(ea.owner.rosterHidden || mover.rosterHidden ? "进入灵气 · 【隐藏特性】" : text,"warn","action",mover.cid,{act:"move"});
          if (notice) notices.push(notice);
          if (eff && !ea.passive) {
            snapBefore(moverNext.cid);
            enterEffect(curc=>applyAuraHit(curc,ea,settings.auto.life.damageMods ? undefined : {noMod:true}),ea.owner.cid);
            try {
              const ft = runEffectTargetWithFlow({ ...eff, cid: moverNext.cid }, combatants, turnOrder, round, ea.owner.cid, `灵气【${ea.power.name}】→ ${mover.name}`);
              if (ft.length) {
                flowSeqRef.current += 1;
                setFlowSegments((prev) => [...prev, { id: flowSeqRef.current, title: `第${round}轮 · ${ea.owner.name} 灵气【${ea.power.name}】→ ${mover.name}（FightFlow）`, trace: ft }].slice(-20));
              }
            } catch (err) { logEvt("op", `FightFlow aura trace 收集失败：${err instanceof Error ? err.message : err}`); }
          }
        }
      }
      if (changed.get(moverNext.cid)===moverNext) changed.delete(moverNext.cid);
      for (const id of changed.keys()) snapBefore(id);
      finishResponses(notes,()=>{
        writeResponses(changed);
        afterEnter?.();
      });
      return { notices, touched, firedNow };
    },
    [zones, combatants, mapCols, mapRows, obstacles, settings, snapBefore, respond,finishResponses,writeResponses,round,pushTurnLog, turnOrder, turnIndex],
  );

  /** P0-10/P1-4：强制移动落入深渊/落差格 → 标记「坠落」，伤害与后果交 DM（不自动扣血，无高度层）。 */
  const markChasmFall = useCallback(
    (mover: Combatant, to: Point) => {
      if (mover.movementModes?.fly === true) return;
      let inChasm = false;
      for (let dy = 0; dy < (mover.size ?? 1) && !inChasm; dy++) {
        for (let dx = 0; dx < (mover.size ?? 1); dx++) {
          if (chasm.has(to.x + dx + "," + (to.y + dy))) {
            inChasm = true;
            break;
          }
        }
      }
      if (!inChasm) return;
      patchCombatant(mover.cid, (c) =>
        addEffect(c, {
          kind: "other",
          label: "坠落（深渊/落差）",
          source: "地形",
          duration: "DM 处理",
          raw: "落入深渊/落差格：坠落伤害与后果由 DM 裁决",
        }),
      );
      pushTurnLog(`${mover.name} 落入深渊/落差格 (${to.x + 1},${to.y + 1})：已标记「坠落」，坠落伤害由 DM 处理。`, "warn", "action", mover.cid, { act: "move" });
    },
    [chasm, patchCombatant, pushTurnLog],
  );

  /** 强制移动直线落点落子（正常 / 停在障碍前 / DM 裁决距离共用，批 3 收尾）：
   * dist 为实际移动格数（含落点）；to 为落点坐标。移动完成清空当前移动对象。 */
  const applyForcedMoveStraight = useCallback(
    (mover: Combatant, to: Point, dist: number, keepSelected = false) => {
      if (!effectMove || dist <= 0) return;
      const from = mover.pos!;
      if (effectMove.segmentMove || effectMove.hitOnly === undefined) {
        const cid = mover.cid;
        if (effectMove.segmentMove) {
          const used=effectMove.steps?.reduce((n,s)=>n+s.dist,0)??0;
          const left=(forcedMoveMaxDist(effectMove.attack)??0)-used;
          if (dist>left || !effectMove.hitOnly?.includes(cid)) {
            pushLog("该段最多还可滑移 "+left+" 格。","warn");
            return;
          }
        }
        setEffectMove(m => m && {...m, mover:keepSelected ? cid : null,
          moved:m.moved.includes(cid) ? m.moved : [...m.moved,cid],
          steps:[...(m.steps ?? []), {cid,from,to,dist}]});
        return;
      }
      const attacker = combatants.find((c) => c.cid === effectMove.attackerId);
      const push=monsterHitPush(effectMove.attack);
      if (push && (effectMove.moved.includes(mover.cid) || !legalPush(attacker,mover,to,push.value??0))) {
        pushLog("请在威能允许的距离内，一次选定逐格远离来源的推动落点。","warn");return;
      }
      const rush=effectMove.attack.chargeRush;
      if(rush && (!attacker?.pos || gridDistance(from,to)!==1 ||
        tokenDistance(attacker.pos,attacker.size,to,mover.size)<=tokenDistance(attacker.pos,attacker.size,from,mover.size))){
        pushLog("冲撞只能将目标向远离攻击者的方向推 1 格。","warn");return;
      }
      const verb = push ? "推" : forcedVerb(from, to, attacker?.pos ?? null);
      beginUndo(round, mover.cid, `${mover.name} 被【${effectMove.attack.name}】强制移动`);
      snapBefore(mover.cid);
      setCombatantPos(mover.cid, to, mover.size);
      // 批 2b-2/2b-5：强制移动同样进入 zone / 灵气（推入毒云应触发）
      applyEnterSideEffects(mover, from, to, { ...mover, pos: to });
      // P0-10：推入深渊/落差格 → 标记坠落（DM 处理伤害）
      markChasmFall(mover, to);
      if(rush && attacker?.pos){
        const blocked=new Set([...chasm,...difficult,...water]);
        const step=rushShift(attacker,mover,to,combatants,mapCols,mapRows,obstacles,blocked);
        if(step && canMove(attacker).ok){
          snapBefore(attacker.cid);
          setCombatantPos(attacker.cid,step,attacker.size);
          applyEnterSideEffects(attacker,attacker.pos,step,{...attacker,pos:step});
          pushTurnLog(attacker.name+" 冲撞后快步进入腾出的空间。","normal","action",attacker.cid,{act:"move"});
        }else pushLog("目标已推离，无法自动快步，请 DM 核对落点。","warn");
      }
      pushTurnLog(
        `${mover.name} 被【${effectMove.attack.name}】${verb}${dist} 格，至 (${to.x + 1},${to.y + 1})（强制移动不引发借机攻击）。`,
        "normal",
        "action",
        mover.cid,
        { act: "move" },
      );
      commitUndo();
      if(rush){setEffectMove(null);return;}
      setEffectMove((m) =>
        m ? { ...m, moved: m.moved.includes(mover.cid) ? m.moved : [...m.moved, mover.cid], mover: null,
          origPts:push ? {...m.origPts,[mover.cid]:from} : m.origPts } : m,
      );
    },
    [effectMove, combatants, mapCols,mapRows,obstacles,chasm,difficult,water,pushLog,round, beginUndo, snapBefore, patchCombatant, applyEnterSideEffects, markChasmFall, pushTurnLog, commitUndo, setCombatantPos],
  );

  /** P1-4：进入通用传送落点模式（范围内空格；不引发借机、不走路径、不受困难地形影响）。 */
  const startTeleport = useCallback(
    (c: Combatant, range: number, attack?:AttackOption) => {
      if (!c.pos) return;
      setTeleportMode({ cid: c.cid, range, power:attack?{attack,round,origin:c.pos}:undefined });
      setAimArea({ cells: burstCells(c.pos, range, mapCols, mapRows), label: `传送落点（${range} 格内空格）`,teleport:true });
      pushLog(`【传送】点击 ${range} 格内的空格作为 ${c.name} 的落点（不引发借机攻击，右键取消）。`, "normal");
    },
    [mapCols, mapRows, pushLog, round],
  );

  const declarations = useRef(new PowerDeclarations());
  // 预览时不扣费。需要选格时，位置、附效、动作和次数在合法落点一次提交。
  const applyPowerEffects=useCallback((intent:object,attack:AttackOption,actor:Combatant,target:Combatant,dest?:Point,choice?:FormChoice)=>{
    const slot=actionSlotOf(attack.kind);
    const form=choice && previewForm(actor,attack,choice);
    if (form?.coverage==="partial") {window.alert(form.reason);return false}
    const plan=form??previewEffects(attack,actor,target,combatants,obstacles);
    if((manual && !form) || !slot || !plan || !actor.pos || !canAct(actor).ok || actor.cid!==turnOrder[turnIndex] ||
        !!dest!==!!plan.distance || phase!=="action"){
      pushLog("当前不能自动结算，请重新选择或由 DM 裁决。","warn");
      return false;
    }
    const freeForm=form && slot==="free";
    const spent=freeForm?null:spendAction(actor.actionBudget??freshActionBudget(),slot);
    if(!freeForm && !spent && settings.auto.turn.actionBudget){
      pushLog("当前动作额度不足，请重新选择。","warn");return false;
    }
    const payment=declarations.current.declare(intent,attack,actor.powerUses,round);
    if(payment.status!=="accepted"){
      if(payment.status==="exhausted")pushLog("威能次数已耗尽。","warn");
      return false;
    }
    const title=tokenName(actor,combatants)+" · 【"+attack.name+"】";
    beginUndo(round,actor.cid,title);
    snapBefore(actor.cid);
    if(target.cid!==actor.cid)snapBefore(target.cid);
    patchCombatant(target.cid,()=>plan.next);
    const count=payment.count;
    if(count!==undefined)patchCombatant(actor.cid,c=>({...c,powerUses:paidUses(c.powerUses,payment)}));
    if(spent)writeEconomy(actor.cid,{actionBudget:maxActionsPerTurn(actor)<=1?
      {...spent,standard:false,move:false,minor:false}:spent});
    const from=actor.pos;
    commitActionAura(target.cid===actor.cid ? plan.next : actor,slot,after=>{
      if(dest && after.hp>0){
        setCombatantPos(actor.cid,dest,actor.size);
        applyEnterSideEffects(actor,from,dest,{...after,pos:dest});
      }
      battleBus.emit({type:"usePower",cid:actor.cid,power:attack,targetIds:[target.cid]});
      const location=dest && after.hp>0?" · 落点 ("+(dest.x+1)+","+(dest.y+1)+")":"";
      pushTurnLog(title+" → "+tokenName(target,combatants)+" · "+plan.lines.join("，")+location,
        "normal","action",actor.cid,{actorId:actor.cid,power:attack.name,act:attack.kind,targetIds:[target.cid]});
      commitUndo();
    });
    return true;
  },[manual,phase,combatants,obstacles,turnOrder,turnIndex,settings.auto.turn.actionBudget,round,
    pushLog,beginUndo,snapBefore,patchCombatant,writeEconomy,setCombatantPos,applyEnterSideEffects,pushTurnLog,commitUndo,commitActionAura]);

  const moveSessionRef = useRef<MoveSession | null>(null);
  const [waypoint,setWaypoint]=useState<{cid:string;power:AttackOption;journey:Journey}|null>(null);
  const [atStop,setAtStop]=useState<MoveSession|null>(null);
  const runMoveSessionRef = useRef<() => void>(() => {});

  const placeSelfMove = useCallback((intent:NonNullable<typeof teleportMode>, actor:Combatant, dest:Point)=>{
    const power = intent.power;
    const from = actor.pos;
    if (intent.grantedShift) {
      const checked=checkCombatants.find(c=>c.cid===actor.cid)??actor;
      if (!from || pendingAttack || pendingOA || moveSessionRef.current || undoRef.current) return;
      const plan=planSegment(checked,"shift",Math.min(intent.range,effectiveMoveLimit(checked)),dest,
        {cols:mapCols,rows:mapRows,combatants,obstacles,chasm,traps,difficult,water,fog});
      if (typeof plan==="string") {pushLog(plan,"warn");return;}
      beginUndo(round,actor.cid,responseName(actor)+" 受令快步");
      snapBefore(actor.cid);
      setTeleportMode(null);
      setAimArea(null);
      moveSessionRef.current={mover:actor,remaining:plan.path,traveled:[],startPos:from,
        opts:{dist:plan.dist,limited:false,shift:true}};
      runMoveSessionRef.current();
      return;
    }
    const attack = actor.attacks.find(a=>a.key===power?.attack.key);
    if (!power || !from || !attack || attack!==power.attack || round!==power.round ||
        from.x!==power.origin.x || from.y!==power.origin.y || actor.cid!==turnOrder[turnIndex] ||
        phase!=="action" || manual || pendingAttack || pendingOA || moveSessionRef.current || undoRef.current) {
      pushLog("施放条件已变化，请取消后重新选择威能。","warn");
      return;
    }
    const checked = checkCombatants.find(c=>c.cid===actor.cid) ?? actor;
    const plan = planSelfMove(checked,attack,dest,{cols:mapCols,rows:mapRows,combatants,obstacles,chasm,traps,difficult,water,fog});
    if (typeof plan==="string") { pushLog(plan,"warn"); return; }
    const title = tokenName(actor,combatants)+" · 【"+attack.name+"】";
    const payment = beginPowerUse(declarations.current,intent,actor,attack,round,true,()=>{
      beginUndo(round,actor.cid,title);
      snapBefore(actor.cid);
    });
    if (payment.status!=="accepted") { pushLog("威能已使用或次数不足。","warn"); return; }
    const powerUses = paidUses(actor.powerUses,payment);
    const {next,removed}=beforeSelfMove(actor,attack);
    if (payment.count!==undefined || removed.length)
      patchCombatant(actor.cid,c=>({...beforeSelfMove(c,attack).next,powerUses}));
    if (removed.length) pushTurnLog(title+" 解除"+removed.map(k=>CONDITION_LABEL[k]).join("、")+"。","normal","action",actor.cid);
    writeEconomy(actor.cid,{actionBudget:plan.budget});
    const mover = {...next,powerUses,actionBudget:plan.budget};
    setTeleportMode(null);
    setAimArea(null);
    setSelectedId(actor.cid);
    battleBus.emit({type:"usePower",cid:actor.cid,power:attack,targetIds:[actor.cid]});
    if (plan.kind==="shift") {
      moveSessionRef.current = {mover,remaining:plan.path,traveled:[],startPos:from,startAction:actionSlotOf(attack.kind)??undefined,
        afterShift:attack.shiftBefore?attack:undefined,opts:{dist:plan.dist,limited:false,shift:true,power:attack}};
      runMoveSessionRef.current();
    } else {
      commitActionAura(mover,actionSlotOf(attack.kind)??undefined,after=>{
        if (after.hp>0) {
          setCombatantPos(actor.cid,dest,actor.size);
          const enter = applyEnterSideEffects(actor,from,dest,{...after,pos:dest});
          if (enter.notices.length) enqueueNotices(enter.notices);
          pushTurnLog(title+" 瞬移 "+plan.distance+" 格至 ("+(dest.x+1)+","+(dest.y+1)+")。",
            "normal","action",actor.cid,{act:attack.kind,power:attack.name,targetIds:[actor.cid]});
        }
        commitUndo();
      });
    }
  },[round,turnOrder,turnIndex,phase,manual,pendingAttack,pendingOA,pushLog,checkCombatants,mapCols,mapRows,
    combatants,obstacles,chasm,traps,difficult,water,fog,beginUndo,snapBefore,patchCombatant,writeEconomy,
    setCombatantPos,applyEnterSideEffects,enqueueNotices,pushTurnLog,commitUndo,commitActionAura]);

  const promptTeleport=useCallback((sequence:TeleportSequence,landed?:Combatant)=>{
    const {mover,destination}=sequence.steps[0];
    const cid=sequence[mover];
    const adjacent="adjacentTo" in destination;
    const center=adjacent ? sequence[destination.adjacentTo] : cid;
    const anchor=landed?.cid===center ? landed : combatants.find(c=>c.cid===center);
    const size=combatants.find(c=>c.cid===cid)?.size??1;
    const range=adjacent ? Math.max(size,anchor?.size??1) : destination.distance;
    const label="选择"+(mover==="source"?"使用者":"目标")+"瞬移落点（"+(adjacent?"邻接"+(center===sequence.target?"目标":"使用者"):range+" 格内")+"）";
    setTeleportMode({cid,range,sequence});
    const cells=!anchor?.pos ? new Set<string>() : adjacent ? adjacentOrigins(anchor,size,mapCols,mapRows)
      : burstCells(anchor.pos,Math.min(range,Math.max(mapCols,mapRows)),mapCols,mapRows);
    setAimArea({cells,label,teleport:true});
    pushLog(label,"normal");
  },[combatants,mapCols,mapRows,pushLog]);

  const placeTeleport=useCallback((sequence:TeleportSequence,dest:Point)=>{
    if (!undoRef.current || startOrderPrompt) return;
    const result=planTeleportStep(sequence,dest,{combatants,cols:mapCols,rows:mapRows,obstacles,chasm,traps,difficult,water,fog:sightFog});
    if (typeof result==="string") {pushLog(result,"warn");return;}
    const {mover,from,to,next}=result;
    snapBefore(mover.cid);
    setCombatantPos(mover.cid,to,mover.size);
    const landed={...mover,pos:to};
    pushTurnLog(responseName(mover)+" 瞬移至 ("+(to.x+1)+","+(to.y+1)+")。","normal","action",sequence.source,
      {act:sequence.power.kind,power:sequence.power.name,targetIds:[mover.cid]});
    const enter=applyEnterSideEffects(mover,from,to,landed,undefined,()=>{
      if (next) {promptTeleport(next,landed);return;}
      const target=combatants.find(c=>c.cid===sequence.target);
      if (target && sequence.power.effectSpecs?.length) {
        const effect=specsToApplyTarget(target,sequence.power.effectSpecs,undefined,
          {sourceId:sequence.source,activeId:turnOrder[turnIndex]});
        if (effect) {
          snapBefore(target.cid);
          patchCombatant(target.cid,c=>applyEffectToCombatant(c,effect));
          pushTurnLog(responseName(target)+" "+effectApplyParts(effect).join("、"),"normal","action",sequence.source);
        }
      }
      commitUndo();
      setTeleportMode(null);
      setAimArea(null);
    });
    enqueueNotices(enter.notices);
  },[combatants,mapCols,mapRows,obstacles,chasm,traps,difficult,water,sightFog,startOrderPrompt,pushLog,snapBefore,
    setCombatantPos,applyEnterSideEffects,enqueueNotices,pushTurnLog,promptTeleport,turnOrder,turnIndex,patchCombatant,commitUndo]);

  const onCellClick = useCallback(
    (x: number, y: number, apply?: boolean, axis?: "L" | "LV") => {
      // 0) 场景绘制模式（墙体/困难/遮蔽）：apply=true 为画笔拖动涂抹（只上色），否则单击切换
      if (sceneTool) {
        paintTerrain(x, y, apply, axis);
        return;
      }

      // 0.1) 召唤兽绑定召出者模式（批 4-4a-2）：点召出者棋子绑定 / 点空格取消
      if (bindTarget) {
        const occ = occupantAt(x, y);
        const summon = combatants.find((c) => c.cid === bindTarget);
        if (occ && occ.cid === bindTarget) {
          pushLog("不能以自己为召出者。", "warn");
        } else if (occ) {
          if (summon) {
            // 批 8：召唤兽跟随召出者队伍（绑定瞬间同步 team，保证无 combatants 上下文的判断也正确）
            patchCombatant(bindTarget, (c) => ({ ...c, summonerCid: occ.cid, team: teamOf(occ) }));
            pushLog(`${summon.name} 已绑定召出者 ${occ.name}：先攻随召出者，召出者死亡/解除召唤时自动移除，自身死亡保留死亡棋子。`, "normal");
          }
        } else {
          pushLog("已取消绑定召出者。", "normal");
        }
        setBindTarget(null);
        return;
      }

      // 0.2) 守护者绑定主人模式（批 6f）：点一棋子设置为主人 / 点空格取消（与 summoner 绑定同 UX）
      if (bindMaster) {
        const occ = occupantAt(x, y);
        const guard = combatants.find((c) => c.cid === bindMaster);
        if (occ && occ.cid === bindMaster) {
          pushLog("不能以自己为主人。", "warn");
        } else if (occ) {
          if (guard) {
            patchCombatant(bindMaster, (c) => ({ ...c, masterCid: occ.cid }));
            pushLog(
              `${guard.name} 已绑定主人 ${occ.name}：其灵气/特性将围绕主人结算（主人位于灵气内受保护、瞬移至主人邻接等）。`,
              "normal",
            );
          }
        } else {
          pushLog("已取消设置主人。", "normal");
        }
        setBindMaster(null);
        return;
      }

      // 0.3) 区域效果放置模式（zone=点中心选格集；wall=连续塑形墙）
      if (zoneBuild) {
        handleZoneBuildClick(x, y);
        return;
      }

      // 0.4) 效果「强制移动」模式：点目标选中（出现 8 方向箭头）→ 点箭头或直线合法落点移动
      if (effectMove) {
        const occ = occupantAt(x, y);
        if (occ) {
          // 点棋子 → 选为待移动目标（hitOnly 时仅命中目标可选）
          if (effectMove.hitOnly && !effectMove.hitOnly.includes(occ.cid)) {
            pushLog(`${occ.name} 不在本次受影响目标内，无法移动。`, "warn");
            return;
          }
          setEffectMove((m) => (m ? { ...m, mover: occ.cid } : m));
          setSelectedId(occ.cid);
          return;
        }
        // 点空格 → 若已选目标，尝试直线强制移动
        const moverCid = effectMove.mover;
        if (!moverCid) {
          pushLog("请先点击要移动的目标棋子（或点其 8 方向箭头移动 1 格）。", "warn");
          return;
        }
        const mover = mapCombatants.find((c) => c.cid === moverCid);
        if (!mover?.pos) return;
        if (mover.size > 1) {
          pushLog("强制移动的直线落点模式暂时只支持 1×1 棋子；大型棋子请用 8 方向箭头移动。", "warn");
          return;
        }
        const pts = straightMovePath(mover.pos, { x, y });
        if (!pts) {
          pushLog("强制移动必须是 直线（直/斜）路径，请另选落点（或点 8 方向箭头）。", "warn");
          return;
        }
        // 校验路径（含落点）无遮挡：不可越界、不可穿墙、不可穿过其它棋子。
        // 被阻挡时按规则停在障碍前（首个非法格的前一格），弹出 DM 裁决（批 3 收尾）。
        const source = mapCombatants.find(c => c.cid === effectMove.attackerId);
        let blockedAt = -1;
        let blockedBy = "";
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          if (p.x < 0 || p.y < 0 || p.x >= mapCols || p.y >= mapRows) { blockedAt = i; blockedBy = "地图边界"; break; }
          if (obstacles.has(p.x + "," + p.y)) { blockedAt = i; blockedBy = "障碍"; break; }
          if (!validatePath([pts[i-1] ?? mover.pos,p],new Set(),mapCols,mapRows,mover.size,obstacles).ok) {
            blockedAt=i; blockedBy="墙体"; break;
          }
          if (source?.pos && losBlocked(source.pos,p,obstacles,source.size)) {
            blockedAt=i; blockedBy="强制移动来源无效果线"; break;
          }
          const occ2 = occupantAt(p.x, p.y);
          if (occ2 && occ2.cid !== moverCid) { blockedAt = i; blockedBy = `${occ2.name}（棋子）`; break; }
        }
        if (blockedAt >= 0) {
          setBlockedMove({ moverCid, attack: effectMove.attack, pts, blockedAt, blockedBy });
          return;
        }
        applyForcedMoveStraight(mover, { x, y }, pts.length);
        return;
      }

      // 0.45) 传送落点模式（P1-4）：范围内空格，不引发借机、不走路径
      if (teleportMode) {
        if (teleportMode.sequence) {placeTeleport(teleportMode.sequence,{x,y});return;}
        const mover = combatants.find((c) => c.cid === teleportMode.cid);
        if (!mover?.pos) {
          setTeleportMode(null);
          setAimArea(null);
          return;
        }
        const dest = { x, y };
        if (teleportMode.grantedShift || teleportMode.power?.attack.selfMove || teleportMode.power?.attack.shiftBefore) {
          placeSelfMove(teleportMode,mover,dest);
          return;
        }
        if (prohibited(mover,"teleport")) { pushLog("当前不能瞬移。","warn"); return; }
        if (tokenDistance(mover.pos, mover.size, dest, 1) > teleportMode.range) {
          pushLog(`落点超出传送距离 ${teleportMode.range} 格。`, "warn");
          return;
        }
        const occupied = occupantAt(x, y);
        if (occupied && occupied.cid !== mover.cid) {
          pushLog("传送落点必须是没有其它棋子的空格。", "warn");
          return;
        }
        let hasObstacle = insideEdge(obstacles,x,y,mover.size);
        for (let dy = 0; dy < mover.size && !hasObstacle; dy++) {
          for (let dx = 0; dx < mover.size; dx++) {
            if (obstacles.has(x + dx + "," + (y + dy))) {
              hasObstacle = true;
              break;
            }
          }
        }
        if (hasObstacle) {
          pushLog("传送落点包含障碍，无法落位。", "warn");
          return;
        }
        const from = mover.pos;
        const power=teleportMode.power;
        if(power){
          if(round!==power.round || from.x!==power.origin.x || from.y!==power.origin.y || pendingAttack){
            pushLog("施放条件已变化，请重新选择威能。","warn");
          }else{
            const occupiedFootprint=combatants.some(c=>c.cid!==mover.cid && c.pos &&
              tokenDistance(c.pos,c.size,dest,mover.size)===0);
            if(x+mover.size>mapCols || y+mover.size>mapRows || occupiedFootprint ||
                (from.x===x && from.y===y) || losBlocked(from,dest,obstacles,mover.size,mover.size)){
              pushLog("请选择范围内可见、足够容纳棋子的其他空格。","warn");return;
            }
            applyPowerEffects(teleportMode,power.attack,mover,mover,dest);
          }
          setTeleportMode(null);setAimArea(null);setSelectedId(mover.cid);
          return;
        }
        beginUndo(round, mover.cid, `${mover.name} 传送`);
        snapBefore(mover.cid);
        setCombatantPos(mover.cid, dest, mover.size);
        applyEnterSideEffects(mover, from, dest, { ...mover, pos: dest });
        pushTurnLog(`${mover.name} 传送至 (${x + 1},${y + 1})（不引发借机攻击）。`, "normal", "action", mover.cid, { act: "move" });
        commitUndo();
        setTeleportMode(null);
        setAimArea(null);
        setSelectedId(mover.cid);
        return;
      }

      // 0.5) 瞄准模式：点选目标 / 区域中心
      if (aim) {
        if(extraPick.current){
          const target=occupantAt(x,y);
          if(!target)return;
          extraPick.current(target.cid);
          extraPick.current=null;
          setAim(null);
          return;
        }
        handleAimPick(x, y);
        return;
      }

      // 1) 待放置令牌（校验整块占地）
      if (pendingPlace) {
        const target = combatants.find((c) => c.cid === pendingPlace);
        if (target?.removal) { setPendingPlace(null); return; }
        if (target) {
          const size = Math.max(1, target.size);
          let reason = insideEdge(obstacles,x,y,size) ? "棋子不能跨墙放置。" : "";
          outer: for (let dy = 0; dy < size; dy++) {
            for (let dx = 0; dx < size; dx++) {
              const gx = x + dx;
              const gy = y + dy;
              if (gx >= mapCols || gy >= mapRows) {
                reason = "棋子超出地图边界，请选择更靠内的格子。";
                break outer;
              }
              if (obstacles.has(gx + "," + gy)) {
                reason = "该区域包含障碍，无法放置。";
                break outer;
              }
              if (occupantAt(gx, gy)) {
                reason = "该区域已被其它棋子占据，请选择空格放置。";
                break outer;
              }
            }
          }
          if (reason) {
            // 点击的是被其它棋子占据的格：退出放置模式，并选中该棋子（方便直接查看/操作）
            const other = occupantAt(x, y);
            if (other) {
              setPendingPlace(null);
              setMovePreview(null);
              setSelectedId(other.cid);
              return;
            }
            pushLog(reason, "warn");
            return;
          }
          setCombatantPos(target.cid, { x, y }, target.size);
          const next = combatants.find((c) => !c.removal && c.pos == null && c.cid !== target.cid);
          setPendingPlace(next ? next.cid : null);
          pushLog(`${target.name} 已放置于 (${x + 1}, ${y + 1})。`);
          return;
        }
        setPendingPlace(null);
      }

      // 2) 有参战者占据该格 → 选中
      const occupant = occupantAt(x, y);
      if (occupant) {
        setMovePreview(null);
        setSelectedId(occupant.cid);
        return;
      }

      // 3) 空格：取消选择
      if (selected && selected.pos) {
        setMovePreview(null);
        setSelectedId(null);
      } else {
        setMovePreview(null);
      }
    },
    [combatants, mapCombatants, occupantAt, patchCombatant, pendingPlace, pushLog, selected, sceneTool, paintTerrain, obstacles, mapCols, mapRows, aim, handleAimPick, effectMove, applyForcedMoveStraight, beginUndo, snapBefore, commitUndo, round, pushTurnLog, applyEnterSideEffects, zoneBuild, handleZoneBuildClick, bindTarget, bindMaster, teleportMode, setCombatantPos,applyPowerEffects,pendingAttack,placeSelfMove,placeTeleport],
  );

  // ---------- 逐格移动（D-053：触发点暂停 + 弹窗裁决后继续剩余路径） ----------
  // 一次移动只开一个撤回单元，按原动作付费。逐格推进，遇借机/含裁决项的区域或灵气即暂停。
  /** 收尾：写移动日志/事件、提交撤回单元、清理预览与弹窗。stopped=被借机命中停住；aborted=DM 取消剩余路径。 */
  const finalizeMoveSession = useCallback(
    (stopped: boolean, aborted = false) => {
      const s = moveSessionRef.current;
      if (!s) return;
      const mover = s.mover;
      const finalPos = mover.pos;
      moveSessionRef.current = null;
      setPendingOA(null);
      setMovePreview(null);
      if (s.journey && undoRef.current?.powerRecord) {
        undoRef.current.powerRecord.outcome=stopped || aborted?"interrupted":"resolved";
        setWaypoint(null);
        setAtStop(null);
      }
      if (finalPos && (s.traveled.length > 0 || stopped)) {
        battleBus.emit({ type: "move", cid: mover.cid, from: s.startPos, to: finalPos, forced: false, path: s.traveled, shift: s.opts.shift ?? false });
        const text =
          stopped && s.traveled.length === 0
            ? `${mover.name} 被借机拦截，未能移动。`
            : `${mover.name} 移动 ${s.traveled.length} 格${!stopped && s.opts.costText !== undefined ? `（${s.opts.costText} 点移动力）` : ""}至 (${finalPos.x + 1}, ${finalPos.y + 1})${stopped ? "，被借机拦截" : aborted ? "（DM 取消剩余移动）" : s.opts.limited ? "（超出速度，停在最远可达点）" : ""}。`;
        const power = s.opts.power;
        if (power) {
          const path = s.traveled.map(p=>"("+(p.x+1)+","+(p.y+1)+")").join(" → ");
          const mode=power.movingAttack?.mode??"shift";
          const dist=mode==="teleport"?s.journey?.spent:s.traveled.length;
          pushTurnLog(responseName(mover)+" · 【"+(mover.rosterHidden?"隐藏威能":power.name)+"】"+modeName[mode]+" "+dist+
            " 格"+(path?"至 "+path:"")+(stopped || aborted?"（中止）":"。"),
            "normal","action",mover.cid,{act:power.kind,power:power.name,targetIds:[mover.cid]});
        } else pushTurnLog(text, "normal", "action", mover.cid, { act: "move" });
      }
      commitUndo();
      if (s.afterShift && !stopped && !aborted && !s.remaining.length && mover.hp>0 && canAct(mover).ok) {
        // 首段起步时已支付动作与次数，后续攻击仍用原威能的伤害、来源和效果。
        setAim({attackerId:mover.cid,attack:attackAfterShift(s.afterShift)});
        setAimOrigin(null);
        setAimSel([]);
        pushLog("快步完成，请选择攻击目标。","normal");
      }
      if(s.charge && !stopped && !aborted && !s.remaining.length && mover.hp>0 && canAct(mover).ok){
        const {attack,targetId}=s.charge;
        const target=combatants.find(c=>c.cid===targetId);
        const reach=target && rangeStatus(attack.range,finalPos,target.pos,obstacles,mover.size,target.size);
        if(!target || isDead(target) || !reach?.ok || reach.losBlocked){
          pushLog("冲锋目标已失效或不在触及范围，取消攻击。","warn");return;
        }
        settleAttack(mover,attack,[targetId],attack.charge?"冲锋 · 使用原文替代攻击，本回合仅余自由动作":"冲锋 · 攻击骰 +1，本回合仅余自由动作");
      }
    },
    [commitUndo, pushTurnLog,combatants,obstacles,pushLog,settleAttack],
  );

  /** 结算当前格的借机，存活时继续。 */
  const resumeMoveAfterOA = useCallback(
    (results: OAResult[] | null) => {
      const s = moveSessionRef.current;
      if (!s) return;
      let next = { ...s.mover };
      const notes:ResponseNote[]=[];
      const changed=new Map([[next.cid,next]]);
      // 执行动作即消耗额度，放弃时 results 为空。
      if (results && settings.auto.turn.actionBudget) {
        for (const r of results) {
          const user = combatants.find((c) => c.cid === r.provoker.enemyCid);
          if (!user) continue;
          const spent = spendAction(user.actionBudget ?? freshActionBudget(), "opportunity");
          if (spent) {
            snapBefore(user.cid);
            writeEconomy(user.cid, { actionBudget: spent });
          }
        }
      }
      for (const r of results ?? []) {
        if (r.hit && r.applied) {
          const source=r.provoker.enemyCid;
          const before=next;
          next={...before};
          if (r.damage>0) dealDamage(next,r.damage,{noMod:true});
          changed.set(next.cid,next);
          notes.push(...respond(changed,[...damageResponseEvents(before,next,round,r.damage,source),{type:"hit",source,cid:next.cid,round}]));
          next=changed.get(next.cid)!;
        }
        pushTurnLog(
          opportunityLabel(r.provoker)+`${r.enemyName} 对 ${next.name} 借机攻击：d20 ${r.d20} ${fmtMod(r.attackBonus)} = ${r.total} vs ${r.defenseLabel} ${r.defense}，${r.hit ? "命中 " + r.damage + " 点伤害" : "未命中"}。`,
          r.hit ? "hit" : "miss",
          "interrupt",
          next.cid,
          { actorId: r.provoker.enemyCid, targetIds: [next.cid], dice:r.rolls },
        );
      }
      moveSessionRef.current = { ...s, mover: next, oaChecked: true, needsResync: true,
        journey:s.journey && !s.rangedChoice?countAttempts(s.journey,results):s.journey };
      finishResponses(notes,()=>{
        writeResponses(changed);
        if (next.hp <= 0) finalizeMoveSession(true);
      });
    },
    [respond,finishResponses,writeResponses,round,combatants, settings.auto.turn.actionBudget, writeEconomy, pushTurnLog, finalizeMoveSession, snapBefore],
  );

  /** 逐格推进，直到路径走完或遇到需要裁决的触发点（区域/灵气）。
   * 每次只提示本步的触发者，避免提前消耗后续格的动作。 */
  const runMoveSession = useCallback(() => {
    const ctx = { combatants, cols: mapCols, rows: mapRows, obstacles };
    let s = moveSessionRef.current;
    // 起步时取原位置。借机暂停、续走及分段移动都不能再触发一次。
    if (s?.startAction) {
      const {startAction,mover}=s;
      const session=moveSessionRef.current={...s,startAction:undefined};
      commitActionAura(mover,startAction,after=>{
        if (moveSessionRef.current!==session) return;
        if (after!==mover) moveSessionRef.current={...session,needsResync:true};
        else runMoveSessionRef.current();
      });
      return;
    }
    const checked = checkCombatants.find(c=>c.cid===s?.mover.cid);
    while (s && s.remaining.length > 0) {
      const mover = s.mover;
      const from = mover.pos;
      if (!from || mover.hp <= 0) break;
      // 当前格的区域和灵气已落地，先处理进入事件，再检查离开该格的借机。
      const move=s.opts.power?.movingAttack;
      if (move && onEntry(move) && s.journey && s.traveled.length) {
        const journey=s.stopKey?s.journey:nextEntry(move,s.journey,mover,s.traveled.at(-2)??s.startPos,s.traveled.length,combatants);
        if (journey) {
          moveSessionRef.current={...s,journey,stopKey:move.attacks[0].key};
          setAtStop(moveSessionRef.current);
          return;
        }
      }
      if (!settings.manualMode && checked && checked.effects?.some(e=>e.aura?.status) &&
          (!canMove(checked).ok || (checked.conditions.includes("slowed") && s.traveled.length>=effectiveMoveLimit(checked)))) {
        pushLog(checked.name+" 受灵气影响，停止后续移动。","warn");
        finalizeMoveSession(false,true);
        return;
      }
      const to = s.remaining[0];
      if (!s.oaChecked && settings.auto.trigger.oppDetect && !s.opts.shift) {
        const plan = filterTriggersByEconomy(leavingOA(mover,to,ctx,s.opts.power?.movingAttack,s.journey?.target), "opportunity");
        if (plan.length) {
          logEvt("op",mover.name+" 离开 "+(from.x+1)+","+(from.y+1)+"，借机候选 "+plan.map(p=>{
            const c=combatants.find(t=>t.cid===p.enemyCid);
            return c?.name+" "+((c?.pos?.x??-1)+1)+","+((c?.pos?.y??-1)+1);
          }).join("；"));
          oaDeferredRef.current = resumeMoveAfterOA;
          setPendingOA({ kind: "move", mover, provokers: plan });
          return;
        }
      }
      // 1) 进入这一格（只写位置，保留效果等其他字段的并发修改）
      const stepped: Combatant = { ...mover, pos: to };
      setCombatants((prev) => prev.map((c) => (c.cid === stepped.cid ? { ...c, pos: to } : c)));
      setCombatantPos(stepped.cid, to, stepped.size);
      // 2) 本格的区域/灵气进入；有副作用就先暂停，等状态落地/弹窗处理完再继续
      //    同一移动会话内，同一区域/灵气效果只触发一次（firedNow 合并回 MoveSession 供后续步过滤）
      const enter = applyEnterSideEffects(stepped, from, to, stepped, { zones: s.zonesFired, auras: s.aurasFired });
      const nextZonesFired = new Set<string>(s.zonesFired ?? []);
      for (const id of enter.firedNow.zones) nextZonesFired.add(id);
      const nextAurasFired = new Set<string>(s.aurasFired ?? []);
      for (const id of enter.firedNow.auras) nextAurasFired.add(id);
      s = { ...s, oaChecked: false, mover: stepped, remaining: s.remaining.slice(1), traveled: [...s.traveled, to], zonesFired: nextZonesFired, aurasFired: nextAurasFired };
      moveSessionRef.current = s;
      if (enter.touched) {
        if (enter.notices.length > 0) enqueueNotices(enter.notices);
        moveSessionRef.current = { ...s, needsResync: true };
        return;
      }
    }
    if (s?.journey && s.opts.power?.movingAttack) {
      const power=s.opts.power;
      if (s.stopKey) setAtStop(s);
      else if ((!onEntry(power.movingAttack!) && !s.journey.attacked) || left(power.movingAttack!,s.journey)>0)
        setWaypoint({cid:s.mover.cid,power,journey:s.journey});
      else finalizeMoveSession(false);
    } else if (s) finalizeMoveSession(false);
  }, [combatants, checkCombatants, mapCols, mapRows, obstacles, settings.manualMode, settings.auto.trigger.oppDetect, filterTriggersByEconomy, resumeMoveAfterOA, setCombatantPos, applyEnterSideEffects, enqueueNotices, finalizeMoveSession,pushLog,commitActionAura]);

  useEffect(() => {
    runMoveSessionRef.current = runMoveSession;
  }, [runMoveSession]);

  // 逐格移动的“副作用落地后再继续”：等 combatants 反映本步的区域/灵气结算后，用最新移动者继续剩余路径
  useEffect(() => {
    const s = moveSessionRef.current;
    if (!s?.needsResync) return;
    if (pendingOA || startOrderPrompt || notices.length > 0) return;
    const latest = combatants.find((c) => c.cid === s.mover.cid);
    if(s.journey && (!latest?.pos || latest.hp<=0 || !canAct(latest).ok ||
       (s.remaining.length && s.opts.power?.movingAttack?.mode!=="teleport" && !canMove(latest).ok))){
      finalizeMoveSession(true);return;
    }
    if(s.charge && (!latest?.pos || latest.hp<=0 || !canAct(latest).ok || (s.remaining.length && !canMove(latest).ok))){
      finalizeMoveSession(true);return;
    }
    if (!latest) {
      moveSessionRef.current = null;
      return;
    }
    moveSessionRef.current = { ...s, mover: latest, needsResync: false };
    runMoveSessionRef.current();
  }, [combatants, pendingOA, pendingExtra, notices,startOrderPrompt,finalizeMoveSession]);

  /** 开始一次自愿移动：整个移动只扣一次移动动作、只开一个撤回单元，随后逐格推进。 */
  const beginMove = useCallback(
    (mover: Combatant, path: Point[], opts: MoveOpts) => {
      if (pendingOA || moveSessionRef.current) return;
      // P0-6：状态约束移动（定身/束缚/震慑/无助/失去意识/石化/支配）
      const checked = checkCombatants.find(c=>c.cid===mover.cid) ?? mover;
      const gate = opts.shift && prohibited(checked,"shift") ? {ok:false,reason:"不能快步"} : canMove(checked);
      if (!gate.ok && !settings.manualMode) {
        setMovePreview(null);
        setPendingOA(null);
        pushLog(`${mover.name} ${gate.reason}。`, "warn");
        return;
      }
      if (path.length === 0 || !mover.pos) return;
      const check=validatePath([mover.pos,...path],new Set(),mapCols,mapRows,mover.size,obstacles);
      if(!check.ok){pushLog(check.reason??"路径被墙阻挡","warn");return}
      // 批 3-3a：自愿移动消耗「移动」动作（快步同为移动动作；强制移动不经本函数）
      if (mover.cid === turnOrder[turnIndex]) {
        const spent = spendAction(mover.actionBudget ?? freshActionBudget(), "move");
        if (spent) {
          // P0-6：晕眩只能做一个动作 → 支付后清空主动作槽位（借机/即时/自由额度保留）
          const budget = maxActionsPerTurn(mover) <= 1 ? { ...spent, standard: false, move: false, minor: false } : spent;
          writeEconomy(mover.cid, { actionBudget: budget });
        } else if (settings.auto.turn.actionBudget) {
          setMovePreview(null);
          setPendingOA(null);
          pushLog(`${mover.name} 已无可用移动动作（动作预算用尽；可先结束回合或关闭「回合动作预算」）。`, "warn");
          return;
        }
      }
      beginUndo(round, mover.cid, `${mover.name} 移动`);
      snapBefore(mover.cid);
      moveSessionRef.current = { mover, remaining: path, traveled: [], startPos: mover.pos, opts,
        startAction:mover.cid===turnOrder[turnIndex] ? "move" : undefined };
      runMoveSessionRef.current();
    },
    [pendingOA, turnOrder, turnIndex, settings.manualMode, settings.auto.turn.actionBudget, writeEconomy, beginUndo, snapBefore, round, pushLog,mapCols,mapRows,obstacles,checkCombatants],
  );

  const routeField={cols:mapCols,rows:mapRows,combatants,obstacles,chasm,traps,difficult,water,fog};
  const routeActor=waypoint && combatants.find(c=>c.cid===waypoint.cid);
  function chooseWaypoint({dest,key,target,segments}:Waypoint) {
    if (!waypoint || !routeActor?.pos || pendingOA || pendingExtra || manual || phase!=="action" ||
        routeActor.cid!==turnOrder[turnIndex]) return;
    const {power,journey}=waypoint;
    const move=power.movingAttack!;
    const checked=checkCombatants.find(c=>c.cid===routeActor.cid)??routeActor;
    const plan=dest && planSegment(checked,move.mode,left(move,journey),dest,routeField,move.throughEnemies);
    if (typeof plan==="string") {window.alert(plan);return}
    if (!plan && (onEntry(move) || !key || journey.attacked || !move.attacks.some(a=>a.key===key))) return;
    let s=moveSessionRef.current;
    if (s && (s.journey!==journey || s.remaining.length || s.stopKey)) return;
    if (!s) {
      if (undoRef.current || !liveMoment.current || !canAct(checked).ok) return;
      const cost=powerAction(checked,power,true);
      if (!cost?.budget && settings.auto.turn.actionBudget) {window.alert("没有可用动作。");return}
      const title=responseName(routeActor)+" · 【"+(routeActor.rosterHidden?"隐藏威能":power.name)+"】";
      const payment=beginPowerUse(declarations.current,waypoint,routeActor,power,round,true,()=>{
        beginUndo(round,routeActor.cid,title);
        snapBefore(routeActor.cid);
      });
      if (payment.status!=="accepted") {window.alert("该威能已使用。");return}
      const powerUses=paidUses(routeActor.powerUses,payment);
      if (payment.charges.length) patchCombatant(routeActor.cid,c=>({...c,powerUses}));
      const actionBudget=cost?.budget??routeActor.actionBudget;
      if (actionBudget) writeEconomy(routeActor.cid,{actionBudget});
      const unit=undoRef.current as UndoUnit|null;
      if (!unit) throw Error("缺少移动撤回单元");
      unit.powerRecord={id:crypto.randomUUID(),moment:liveMoment.current,actor:routeActor.cid,key:power.key,
        targets:target?[target]:[],outcome:"declared",charges:payment.charges.map(({key,count,limit})=>
          ({role:"original",actor:routeActor.cid,key,before:count-1,after:count,limit}))};
      s={mover:{...routeActor,powerUses,actionBudget},startPos:routeActor.pos,traveled:[],remaining:[],startAction:cost?.slot,
        opts:{power,dist:journey.limit,shift:move.mode==="shift",limited:false}};
      pushTurnLog(title+" 宣告 · "+modeName[move.mode]+" "+journey.limit+" 格"+
        (skipReason(move)?" · "+skipReason(move):"")+(payment.count?" · 已用 "+payment.count+"/"+payment.limit:""),
        "normal","action",routeActor.cid,{act:power.kind,power:power.name,targetIds:unit.powerRecord.targets});
      battleBus.emit({type:"usePower",cid:routeActor.cid,power,targetIds:unit.powerRecord.targets});
    } else s={...s,mover:routeActor};
    setWaypoint(null);
    moveSessionRef.current={...s,remaining:plan?.path??[],stopKey:plan?undefined:key,oaChecked:false,
      journey:{...journey,target,segments,preferred:key,spent:journey.spent+(plan?.cost??0)}};
    runMoveSessionRef.current();
  }

  /** 关闭一条待裁决弹窗；若有暂停中的逐格移动，由副作用同步 effect 负责继续。 */
  const closeNotice = useCallback(() => {
    setNotices((prev) => prev.slice(1));
  }, []);

  const confirmMove = useCallback(() => {
    if (pendingOA || moveSessionRef.current) return; // 裁决/逐格移动中，屏蔽重复移动入口
    if (!movePreview || !selected) return;
    const mover = combatants.find((c) => c.cid === movePreview.cid);
    if (!mover || !mover.pos) return;
    // 逐格推进：借机/区域/灵气触发会在对应格子暂停并弹窗
    beginMove(mover, movePreview.path, { dist: movePreview.dist, limited: movePreview.limited, shift: movePreview.shift });
  }, [movePreview, selected, combatants, pendingOA, beginMove]);

  const cancelMove = useCallback(() => setMovePreview(null), []);

  // ---------- 拖拽移动 ----------
  const moveTokenTo = useCallback(
    (cid: string, end: { x: number; y: number }, path?: Point[], shift?: boolean) => {
      if (pendingOA || moveSessionRef.current) return; // 裁决/逐格移动中，屏蔽重复移动入口
      const mover = combatants.find((c) => c.cid === cid);
      if (!mover || !mover.pos) return;
      if (isDead(mover)) {
        if (end.x < 0 || end.y < 0 || end.x + mover.size > mapCols || end.y + mover.size > mapRows) return;
        setCombatantPos(cid, end, mover.size);
        return;
      }
      const gate = canMove(mover);
      if (!gate.ok && !settings.manualMode) {
        pushTurnLog(`${mover.name} ${gate.reason}。`, "warn", "action", cid, { act: "move" });
        return;
      }
      if (path && path.length > 0) {
        // 逐格推进（含借机预判与区域/灵气进入，触发即暂停弹窗）
        beginMove(mover, path, { dist: path.length, limited: false, shift });
        setSelectedId(cid);
        return;
      }
      const blocked = new Set(obstacles);
      // P0-10：深渊普通移动不可进入（飞行可越过）
      if (mover.movementModes?.fly !== true) for (const k of chasm) blocked.add(k);
      const byCid = new Map(combatants.map((c) => [c.cid, c]));
      for (const c of combatants) {
        if (!c.pos || isDead(c) || c.cid === cid) continue;
        // P1-2：4E 允许穿过盟友空间（不能停在其上）；敌人仍阻挡
        if (sameTeam(c, mover, byCid)) continue;
        for (let ox = c.pos.x; ox < c.pos.x + c.size; ox++) {
          for (let oy = c.pos.y; oy < c.pos.y + c.size; oy++) blocked.add(ox + "," + oy);
        }
      }
      // 终点不能停在其它棋子（含盟友）身上
      const destOccupant = occupantAt(end.x, end.y);
      if (destOccupant && destOccupant.cid !== cid) {
        pushLog(`${destOccupant.name} 占据该格，不能停在其上。`, "warn");
        return;
      }
      const limit = effectiveMoveLimit(checkCombatants.find(c=>c.cid===cid) ?? mover);
      const ml = settings.manualMode ? Math.max(1,mover.speed,limit) : limit;
      const terrain=difficultWithAuras(mover,difficult,combatants,mapCols,mapRows,obstacles);
      const costOf = terrainCostFor(mover, terrain, water);
      const bp =
        ml > 0
          ? buildPath(mover.pos, end, ml, mapCols, mapRows, blocked, new Set(obstacles), costOf, mover.size)
          : { path: [], cost: 0, dist: 0, limited: true };
      if (!bp.limited && bp.path.length > 0) {
        // 自动寻路同样逐格推进（含借机与区域/灵气触发）
        beginMove(mover, bp.path, { dist: bp.dist, limited: false, shift, costText: String(bp.cost) });
      } else if (ml <= 0) {
        pushTurnLog(`${mover.name} 处于定身或束缚状态，无法移动。`, "warn", "action", cid, { act: "move" });
      } else {
        pushLog("目标格被障碍或占位阻挡，或移动力不足，无法到达。", "warn");
      }
      setMovePreview(null);
      setSelectedId(cid);
    },
    [combatants, checkCombatants, obstacles, chasm, water, difficult, mapCols, mapRows, occupantAt, pushTurnLog, pushLog, settings, beginMove, pendingOA, setCombatantPos],
  );

  // ---------- 先攻 / 回合 ----------
  const initiativeEntries = useMemo(() => combatants.map(c => ({
      cid:c.cid, name:c.name, kind:c.kind, init:c.init,
      summonerCid:isSummoned(c) ? c.summonerCid : undefined
    })), [combatants]);
  const beginInitiative = useCallback((rolled: ReturnType<typeof rollInitiativeGroup>, history: RollBranch[] = []) => {
    const byId = new Map(rolled.map(r => [r.c.cid, r]));
    const order = [...rolled].sort((a, b) => b.total - a.total || b.c.init - a.c.init).map((r) => r.c.cid);
    // 确定先攻 = 本场遭遇记录开始：清掉建图/放置阶段的临时日志，先攻顺序成为第一段记录
    battleRecordEnabledRef.current = true;
    setLog([]);
    resetDiagLog();
    settledStartRef.current.clear();
    setStartOrderPrompt(null);
    setPhase("start");
    setTurnOrder(order);
    setTurnIndex(0);
    setRound(1);
    // 把掷出的先攻结果写回棋子，供「全员数据」栏展示真实先攻值；并重置全员动作预算（写入世界）
    setCombatants((prev) => prev.map((c) => (byId.has(c.cid) ? { ...c, initResult: byId.get(c.cid)!.total } : c)));
    updateWorld((w) => patchEconomies(w, combatants.map((c) => c.cid), () => ({ actionBudget: freshActionBudget() })));
    const steps = order.map(cid => byId.get(cid)!.step);
    const lines = steps.map(step => step.label);
    for (const line of lines) pushLog(line, "normal");
    recordEncounterStartNode("先攻顺序", lines, steps);
    if (history.length) setBranches(history);
    logEvt("op", "用户点击【投掷先攻】完成，先攻顺序已按从高到低排定");
    snapshotCombatants("投掷先攻完成后的当前画面");
  }, [combatants, pushLog, recordEncounterStartNode, snapshotCombatants, updateWorld]);

  const [initReview,setInitReview] = useState<{
    rows: ReturnType<typeof rollInitiativeGroup>;
    history: RollBranch[];
  } | null>(null);
  const rollInitiative = useCallback(() => {
    if (turnOrder.length || initReview) return;
    beginInitiative(rollInitiativeGroup(initiativeEntries));
  },[turnOrder.length,initReview,beginInitiative,initiativeEntries]);

  const reviseInitiative = (form: HTMLFormElement) => {
    if (!initReview) return;
    const steps = initReview.rows.map(row=>row.step);
    const id = crypto.randomUUID();
    try {
      if (!form.reportValidity()) return;
      const inputs = new FormData(form);
      const entries = initiativeEntries.map(c => {
        const value = inputs.get("mod-"+c.cid);
        return value === null ? c : {...c,init:Number(value)};
      });
      const rows = retryInitiative(entries,steps,id,"new");
      const node = makeFlowNode({id:"init-"+id,kind:"system",round:1,label:"先攻顺序",steps});
      setInitReview({rows,history:[...initReview.history,{id,nodes:[node]}]});
    } catch (error) {
      pushLog(String(error),"warn");
    }
  };

  /** 手动录入先攻：以 DM 填写的先攻总值为准排序，其余流程与自动掷先攻一致。 */
  const startManualInitiative = useCallback((values: ManualInitValue[]) => {
    const byId = new Map(values.map((v) => [v.cid, v.total]));
    const modOf = new Map(combatants.map((c) => [c.cid, c.init]));
    const order = initiativeOrder(
      values.map((v) => ({ id: v.cid, initiative: v.total, modifier: modOf.get(v.cid) ?? 0 })),
    );
    if (order.length === 0) {
      setManualInitDlgOpen(false);
      return;
    }
    // 确定先攻 = 本场遭遇记录开始：先攻顺序成为第一段记录
    battleRecordEnabledRef.current = true;
    setLog([]);
    resetDiagLog();
    settledStartRef.current.clear();
    setStartOrderPrompt(null);
    setPhase("start");
    setTurnOrder(order);
    setTurnIndex(0);
    setRound(1);
    setCombatants((prev) => prev.map((c) => (byId.has(c.cid) ? { ...c, initResult: byId.get(c.cid)! } : c)));
    updateWorld((w) => patchEconomies(w, combatants.map((c) => c.cid), () => ({ actionBudget: freshActionBudget() })));
    const steps = order.map(cid => manualInitiativeStep(cid, combatants.find(c=>c.cid===cid)?.name ?? cid, byId.get(cid)!));
    const lines = steps.map(step => step.label);
    for (const line of lines) pushLog(line, "normal");
    recordEncounterStartNode("先攻顺序", lines, steps);
    logEvt("op", "用户手动录入先攻，先攻顺序已按从高到低排定");
    snapshotCombatants("手动录入先攻完成后的当前画面");
    setManualInitDlgOpen(false);
  }, [combatants, pushLog, recordEncounterStartNode, snapshotCombatants, updateWorld]);

  /** 战斗数据栏右键修改先攻：更新 initResult；若已在先攻轮序中则按新值重排并保持当前行动者不变。 */
  const onSetInitiative = useCallback((cid: string, total: number) => {
    const c = combatants.find((x) => x.cid === cid);
    if (!c || !Number.isFinite(total)) return;
    const next = Math.trunc(total);
    if (c.initResult === next) return;
    const byCid = new Map(combatants.map((x) => [x.cid, x]));
    const nextOrder = reorderInitiative(
      turnOrder,
      (id) => (id === cid ? next : byCid.get(id)?.initResult ?? byCid.get(id)?.init ?? 0),
      (id) => byCid.get(id)?.init ?? 0,
      cid,
      next,
    );
    const activeCid = turnOrder[turnIndex];
    patchCombatant(cid, (x) => ({ ...x, initResult: next }));
    if (nextOrder.length > 0 && nextOrder.some((id, i) => id !== turnOrder[i])) {
      const nextIndex = followActive(nextOrder, activeCid, turnIndex);
      updateTurn((t) => ({ ...t, order: nextOrder, index: nextIndex }));
    }
    const before = c.initResult != null ? String(c.initResult) : fmtMod(c.init);
    pushTurnLog(`${c.name} 的先攻由 ${before} 改为 ${next}`, "normal", "system");
  }, [combatants, turnOrder, turnIndex, patchCombatant, updateTurn, pushTurnLog]);

  /** 批 2b-3：zone 到期移除（墙按引用计数清 obstacles；并入 undo 单元，一步撤回 zones+obstacles 恢复） */
  const expireZones = useCallback((ids: string[], label: string, phase: "end" | "system", cidOverride?: string) => {
    if (ids.length === 0) return;
    const remaining = zones.filter((z) => !ids.includes(z.id));
    beginUndo(round, cidOverride ?? turnOrder[turnIndex], label);
    const before = wallCellsOwnedBy(zones);
    const after = wallCellsOwnedBy(remaining);
    const nextObs = new Set(obstacles);
    for (const [k] of before) {
      if ((after.get(k) ?? 0) === 0) nextObs.delete(k); // 引用计数归零 → 从 obstacles 清除
    }
    setZones(remaining);
    setObstacles(nextObs);
    for (const z of zones) {
      if (ids.includes(z.id)) {
        pushTurnLog(`区域效果【${z.source.name}】到期，已移除。`, "normal", phase, cidOverride ?? turnOrder[turnIndex]);
      }
    }
    commitUndo(label, remaining, nextObs);
  }, [zones, obstacles, beginUndo, commitUndo, pushTurnLog, round, turnIndex, turnOrder]);

  const nextTurn = useCallback(() => {
    if (turnOrder.length === 0) return;
    // 阶段 0 重构：下一个行动者下标/轮数由纯函数算出（跳死/跨轮逻辑抽到 battle/turn.advanceActor）
    const { nextIndex: next, cid, wrapped, newRound } = advanceActor(combatants, turnOrder, turnIndex, round);
    // 突袭轮结束：突袭者已全部行动，轮到非突袭者时清除突袭标记并进入正常回合
    if (surpriseView?.active && !surpriseView.attackers.includes(cid)) {
      setCombatants((prev) => prev.map((c) =>
        c.conditions.includes("surprised") ? { ...c, conditions: c.conditions.filter((k) => k !== "surprised") } : c,
      ));
      setSurpriseView(null);
      pushLog("突袭轮结束：被突袭者恢复正常。", "normal");
    }
    // 批 3-3a：新行动者回合开始重置动作预算（突袭轮内突袭者仅 1 个标准动作）；
    // 批 3-3b：同时清除该行动者「直到下回合开始」的效果（奔跑/全防御/回气）
    const surpriseBudget = surpriseView?.active && surpriseView.attackers.includes(cid);
    setCombatants((prev) => prev.map((c) => (c.cid === cid ? clearTurnStartEffects(c) : c)));
    updateWorld(w => patchEconomies(w, combatants.map(c => c.cid), (prev, id) => {
      if (id !== cid) return prev.actionBudget ? { actionBudget: refreshOpportunity(prev.actionBudget) } : {};
      return {
        actionBudget: surpriseBudget ? { standard: true, move: false, minor: false } : freshActionBudget(),
        apUsedThisRound: false,
      };
    }));
    setTurnIndex(next);
    // 回合切到该角色时，右栏跟随展示其数据/状态
    setSelectedId(cid);
    if (wrapped) setRound(newRound);
    // 批 2b-3：untilOwnerTurnStart 的区域效果在轮到持有者（新回合开始）前到期
    expireZones(
      zones.filter((z) => z.duration === "untilOwnerTurnStart" && z.ownerCid === cid).map((z) => z.id),
      "区域效果到期",
      "system",
      cid,
    );
    setPhase("start");
    const c = combatants.find((x) => x.cid === cid);
    if (c) {
      const ended = c.effects?.filter(e=>e.untilNextTurn).map(effectText);
      const expiry = ended?.length ? " · 到期移除 " + ended.join("、") : "";
      const entry = makeLog(`→ 轮到 ${c.name} 行动` + expiry, "normal", { round: newRound, turnCid: cid, turnName: tokenName(c,combatants), phase: "system", hp: `${c.hp}/${c.maxHp}` });
      setLog((prev) => [...prev, entry]);
      recordFlowNode(entry);
    }
  }, [combatants, pushLog, round, surpriseView, turnIndex, turnOrder, zones, expireZones, updateWorld, recordFlowNode]);

  // ---------- 死亡豁免（批 3-3c） ----------

  /** 手动死亡豁免（顶栏按钮，自动开关关闭时由 DM 点掷） */
  const deathActor=combatants.find(c=>c.cid===turnOrder[turnIndex]);
  const onDeathSave=()=>{
    const cur=deathActor;
    if(!cur || cur.kind!=="pc" || cur.hp>0 || isDead(cur)){
      pushLog("当前角色无需死亡豁免。","warn");return;
    }
    if(undoRef.current || pendingOA || pendingAttack){
      pushLog("请先完成当前动作。","warn");return;
    }
    beginUndo(round,cur.cid,cur.name+" 死亡豁免");
    snapBefore(cur.cid);
    const check = saveRoll(cur.cid+":死亡豁免");
    const {next,text,tone,dead} = resolveDeathSave(cur,check);
    if (next!==cur) patchCombatant(cur.cid,()=>next);
    const prefix = check.event.branch ? (check.event.choice==="correct"?"纠正":"新尝试")+" · 来源 "+check.event.branch+" · " : "";
    pushTurnLog(prefix+text,tone,"action",cur.cid,{dice:[check.event]});
    if (dead) battleBus.emit({type:"hpZero",cid:cur.cid,hp:next.hp});
    commitUndo();
  };

  // 为这次边界建立执行计划。弹窗只保存描述，确认时按当前状态重新校验。
  const runBoundary = useCallback((at: "start" | "end", choice?: PhaseChoice,done?:()=>void) => {
    const cur = turnOrder[turnIndex];
    const key = `${round}:${cur}`;
    const start = at === "start";
    if (start && settledStartRef.current.has(key)) return false;
    const plan = planBoundary({turnOrder,turnIndex,combatants,round,settings,mapCols,mapRows,obstacles,zones},at,choice);
    if (!plan) return false;
    if (plan.kind==="prompt") {
      const {actor,items} = plan;
      setStartOrderPrompt(prev=>prev?.key===key && prev.at===at && JSON.stringify(prev.items)===JSON.stringify(items)
        ? prev : {key,at,name:responseName(actor),items});
      return false;
    }
    if (start) settledStartRef.current.add(key);
    setStartOrderPrompt(null);
    const {title,ordered} = plan;
    beginUndo(round,cur,title+"结算");
    if(!start && undoRef.current)undoRef.current.turnEnd=cur;
    // 跨回合会刷新所有借机额度和新行动者效果，撤回需同时还原。
    if(!start)for(const c of combatants)snapBefore(c.cid);
    const seq = ++flowSeqRef.current;
    const {events,trace,combatants:after} = applyBoundary(plan,seq,saveRoll);
    askResponses(events.flatMap(e=>e.kind==="log" && e.note?.review ? [e.note] : []),skipped=>{
    const labels=ordered.filter(x=>!x.response);
    if (labels.length && (ordered.length>1 || choice)) pushTurnLog(title+" · "+(choice?"确认顺序":"自动顺序")+"："+labels.map(x=>x.label).join(" → "),"normal",at,cur);
    for (const edge of plan.edges) battleBus.emit(edge);
    for (const event of events) {
      switch (event.kind) {
        case "grant": setGrants(prev=>[...prev,event.order]);break;
        case "battle": battleBus.emit(event.event); break;
        case "snapshot": snapBefore(event.cid); break;
        case "write":
          snapBefore(event.next.cid);
          patchCombatant(event.next.cid,()=>event.next);
          if (event.next.pos && combatants.find(c=>c.cid===event.next.cid)?.removal)
            setCombatantPos(event.next.cid,event.next.pos,event.next.size);
          break;
        case "log":
          if (event.note && skipped.has(event.note)) break;
          if (event.note) snapBefore(event.cid);
          pushTurnLog(event.text,event.tone,at,cur,{targetIds:event.note ? event.note.targetIds : [event.cid],
            actorId:event.note?.actorId,power:event.note?.power,dice:event.dice});
          break;
        case "death": onCombatantDied(event.target,at); break;
        case "hpZero": battleBus.emit({type:"hpZero",cid:event.cid,hp:event.hp}); break;
      }
    }
    if (!ordered.length) pushTurnLog(title+"，无待结算事件。","normal",at,cur);
    else setFlowSegments(prev=>[...prev,{id:seq,title:"第"+round+"轮 · "+title,trace}].slice(-20));
    commitUndo();
    if (start) {
      snapshotCombatants(title+"时画面",after);
      setPhase("action");
    }
    if (!start && events.some(e=>e.kind==="grant")) setEndingGrant(true);
    else done?.();
    });
  },[askResponses,turnOrder,turnIndex,combatants,round,settings,snapBefore,patchCombatant,pushTurnLog,beginUndo,commitUndo,
    snapshotCombatants,mapCols,mapRows,obstacles,zones,onCombatantDied,setCombatantPos]);

  const advanceAfterSaves=useCallback(()=>{
    expireZones(zones.filter(z=>z.duration==="untilOwnerTurnEnd" && z.ownerCid===turnOrder[turnIndex] &&
      (!z.fog || zoneExpired(z,{round,turnIndex}))).map(z=>z.id),"区域效果到期","end");
    nextTurn();
  },[turnOrder,turnIndex,expireZones,zones,nextTurn,round]);
  const finishTurn = useCallback((choice?:PhaseChoice)=>{
    runBoundary("end",choice,advanceAfterSaves);
  },[runBoundary,advanceAfterSaves]);
  const endTurn = useCallback(()=>{
    if (grants.length || endingGrant || teleportMode?.grantedShift || teleportMode?.sequence || pendingAttack?.attack.grantedBy) return;
    if (settings.manualMode && pendingAttack) {
      pushLog("请先确认或取消本次手动记录。","warn");
      return;
    }
    if (liveExtra.current || liveOA.current || oaDeferredRef.current || resumePower.current || moveSessionRef.current) return;
    if (startOrderPrompt || phase==="start") return;
    const active=combatants.find(c=>c.cid===turnOrder[turnIndex]);
    if(settings.manualMode && phase==="action" && active && !active.removal &&
        (tasks(active,round).length || pendingSaves(active,round).length)){
      setReviewEnd(true);
      setDesk(true);
      return;
    }
    if (phase==="end") nextTurn(); // 回退到已结算的回合末，不能重掷。
    else finishTurn();
  },[startOrderPrompt,phase,finishTurn,nextTurn,settings.manualMode,pendingAttack,pushLog,combatants,turnOrder,turnIndex,round,grants,endingGrant,teleportMode]);

  useEffect(()=>{
    if (phase==="start" && !startOrderPrompt) runBoundary("start");
  },[phase,startOrderPrompt,runBoundary]);

  const startSurprise = useCallback((attackers: string[]) => {
    const atks = new Set(attackers);
    const rest = combatants.filter((c) => !atks.has(c.cid));
    const order = [...attackers, ...rest.map((c) => c.cid)];
    // 突袭轮开始 = 本场遭遇记录开始
    settledStartRef.current.clear();
    setStartOrderPrompt(null);
    battleRecordEnabledRef.current = true;
    setLog([]);
    resetDiagLog();
    setTurnOrder(order);
    setTurnIndex(0);
    setRound(1);
    setPhase("start");
    // 被突袭者在突袭轮提供战斗优势；批 3-3a：突袭者仅 1 个标准动作、被突袭者不能行动（预算强制，写入世界）
    setCombatants((prev) =>
      prev.map((c) =>
        atks.has(c.cid)
          ? c
          : { ...c, conditions: [...new Set([...c.conditions, "surprised"] as ConditionKey[])] },
      ),
    );
    updateWorld((w) =>
      patchEconomies(w, combatants.map((c) => c.cid), (_prev, cid) => ({
        actionBudget: atks.has(cid)
          ? { standard: true, move: false, minor: false }
          : { standard: false, move: false, minor: false },
      })),
    );
    setSurpriseView({ attackers: [...attackers], active: true });
    const surpriseLine = `突袭轮开始：${attackers.map((id) => combatants.find((x) => x.cid === id)?.name ?? id).join("、")} 先动，每个突袭者仅做一个动作。`;
    pushLog(surpriseLine, "normal");
    recordEncounterStartNode("突袭轮开始", [surpriseLine]);
    setSurpriseDlgOpen(false);
  }, [combatants, pushLog, recordEncounterStartNode, updateWorld]);

  const surprise = useCallback(() => {
    setSurpriseDlgOpen(true);
  }, []);

  // ---------- 攻击结算 ----------
  // 效果型威能：移动结束后的效果结算——手动/语义化自动施加「状态 / 持续伤害 / 再生 / 临时生命 / 治疗」（一个撤回单元）
  // pe 由调用方传入：弹窗兜底（pendingEffect）或 语义化自动应用（finishEffectMove / afterResolveApplyEffects）共用
  const applyEffect = useCallback(
    (pe: typeof pendingEffect, targets: EffectApplyTarget[]) => {
      if (!pe) return;
      const actCid = turnOrder[turnIndex];
      const named = targets
        .map((t) => ({ t, c: combatants.find((x) => x.cid === t.cid) }))
        .filter((x): x is { t: EffectApplyTarget; c: Combatant } => !!x.c);
      if (!pe.finishMove) {
        if (named.length === 0) {
          setPendingEffect(pe.next??null);
          return;
        }
        beginUndo(round, actCid, `【${pe.attack.name}】结算效果`);
      }
      const changed=new Map<string,Combatant>();
      const notes:ResponseNote[]=[];
      for (const { t, c } of named) {
        const before=changed.get(t.cid)??c;
        const next=applyEffectToCombatant(before,t,settings.auto.life.damageMods ? undefined : {noMod:true});
        changed.set(t.cid,next);
        if (t.damage) notes.push(...respond(changed,damageResponseEvents(before,next,round,t.damage,pe.attackerId)));
        const parts = effectApplyParts(t);
        if (parts.length) pushTurnLog(`${c.name} 受【${pe.attack.name}】影响：${parts.join("；")}。`, "normal", "action");
        // FightFlow 并行 trace
        try {
          const ft = runEffectTargetWithFlow(t, combatants, turnOrder, round, pe.attackerId, `【${pe.attack.name}】效果 → ${c.name}`);
          if (ft.length) {
            flowSeqRef.current += 1;
            setFlowSegments((prev) => [...prev, { id: flowSeqRef.current, title: `第${round}轮 · 【${pe.attack.name}】效果 → ${c.name}（FightFlow）`, trace: ft }].slice(-20));
          }
        } catch (err) {
          logEvt("op", `FightFlow 效果 trace 收集失败：${err instanceof Error ? err.message : err}`);
        }
      }
      finishResponses(notes,()=>{
        writeResponses(changed);
        commitUndo();
        setPendingEffect(pe.next??null);
      });
    },
    [combatants, round, turnIndex, turnOrder, beginUndo, respond,finishResponses,writeResponses, pushTurnLog, commitUndo, settings.auto.life.damageMods],
  );

  // 强制移动方向模式（批 1-8）：点 8 方向箭头移动 1 格（逐格步进，箭头实时校验）
  const handleForcedMoveDir = useCallback(
    (cid: string, dx: number, dy: number) => {
      if (!effectMove) return;
      const mover = mapCombatants.find((c) => c.cid === cid);
      if (!mover?.pos) return;
      const from = mover.pos;
      const spec = effectMove.attack.effectSpecs?.find((s) => s.kind === "push" || s.kind === "pull" || s.kind === "slide");
      const maxDist = spec?.value && spec.value > 0 ? spec.value : 1;
      // 阶段 0 重构：单步可达判定 + 目标格由纯函数算出（battle/turn.forcedStep）
      const { reach, to } = forcedStep(mover, { dx, dy }, maxDist, mapCols, mapRows, obstacles, mapCombatants.filter(c => !isDead(c)), mapCombatants.find(c => c.cid === effectMove.attackerId));
      if (reach < 1) {
        pushLog("该方向无法移动（界外 / 障碍 / 棋子占据 / 来源无效果线）。", "warn");
        return;
      }
      if(effectMove.segmentMove || effectMove.attack.chargeRush || effectMove.hitOnly === undefined ||
          monsterHitPush(effectMove.attack)){
        applyForcedMoveStraight(mover,to,1,true);return;
      }
      beginUndo(round, cid, `${mover.name} 被【${effectMove.attack.name}】强制移动`);
      snapBefore(cid);
      // 记录该目标本轮原位置（首次移动时才记，供取消还原）
      setEffectMove((m) =>
        m && !m.origPts[cid] ? { ...m, origPts: { ...m.origPts, [cid]: from } } : m,
      );
      setCombatantPos(cid, to, mover.size);
      // 批 2b-2/2b-5：强制移动同样进入 zone / 灵气（推入毒云应触发）
      applyEnterSideEffects(mover, mover.pos, to, { ...mover, pos: to });
      markChasmFall(mover, to);
      const attacker = mapCombatants.find((c) => c.cid === effectMove.attackerId);
      const verb = forcedVerb(mover.pos, to, attacker?.pos ?? null);
      pushTurnLog(
        `${mover.name} 被【${effectMove.attack.name}】${verb}1 格，至 (${to.x + 1},${to.y + 1})（强制移动不引发借机攻击）。`,
        "normal",
        "action",
        cid,
        { act: "move" },
      );
      commitUndo();
      setEffectMove((m) => (m ? { ...m, moved: m.moved.includes(cid) ? m.moved : [...m.moved, cid], mover: cid } : m));
    },
    [effectMove, mapCombatants, obstacles, mapCols, mapRows, applyForcedMoveStraight,beginUndo, snapBefore, patchCombatant, pushTurnLog, pushLog, commitUndo, round, applyEnterSideEffects, markChasmFall, setCombatantPos],
  );

  // 取消强制移动：把已移动的目标全部还原到本轮开始前的原位置，再退出模式
  const cancelForcedMove = useCallback(() => {
    if (!effectMove) return;
    if (effectMove.segmentMove) {
      commitUndo();
      setEffectMove(null);
      return;
    }
    for (const [cid, p] of Object.entries(effectMove.origPts)) {
      const c = combatants.find((x) => x.cid === cid);
      if (!c || !c.pos || (c.pos.x === p.x && c.pos.y === p.y)) continue;
      beginUndo(round, cid, `${c.name} 强制移动撤销`);
      snapBefore(cid);
      setCombatantPos(cid, p, c.size);
      pushTurnLog(`${c.name} 强制移动已取消，回到原位 (${p.x + 1},${p.y + 1})。`, "normal", "action", cid, { act: "move" });
      commitUndo();
    }
    setEffectMove(null);
  }, [effectMove, combatants, round, beginUndo, snapBefore, patchCombatant, pushTurnLog, commitUndo, setCombatantPos]);

  // 效果型威能「完成移动并结算效果」：推拉滑已在地图完成；
  // 效果型威能移动完成后：存在可挂载效果（非仅推拉滑/纯伤害）→ 一律弹精简确认窗
  const finishEffectMove = useCallback(() => {
    if (!effectMove) return;
    const {attack,attackerId,moved,steps = []} = effectMove;
    const independent = effectMove.hitOnly === undefined;
    const attacker = combatants.find(c => c.cid === attackerId);
    const movedTargets = combatants.filter(c => moved.includes(c.cid));
    if (independent) {
      // 独立移动只在确有落点时宣告。命中后的推拉滑沿用原攻击的支付。
      if (!attacker || movedTargets.length !== moved.length) {
        setEffectMove(null);
        return;
      }
      const action = powerAction(attacker,attack,attackerId === turnOrder[turnIndex]);
      if (action && !action.budget && settings.auto.turn.actionBudget) {
        pushLog("动作额度不足，已取消移动。","warn");
        setEffectMove(null);
        return;
      }
      const changed = movedTargets.some(c => {
        const dest = mapCombatants.find(m => m.cid === c.cid)?.pos;
        return c.pos && dest && (c.pos.x !== dest.x || c.pos.y !== dest.y);
      });
      const payment = beginPowerUse(declarations.current,effectMove,attacker,attack,round,changed,()=>{
        beginUndo(round,attackerId,attacker.name+" 使用【"+attack.name+"】");
        snapBefore(attackerId);
      });
      if (payment.status !== "accepted") {
        if (payment.status === "exhausted") pushLog("威能次数已用尽，已取消移动。","warn");
        setEffectMove(null);
        return;
      }
      if (payment.count !== undefined)
        patchCombatant(attackerId,c=>({...c,powerUses:paidUses(c.powerUses,payment)}));
      if (action?.budget) writeEconomy(attackerId,{actionBudget:action.budget});
    }
    if ((independent || effectMove.segmentMove) && attacker) {
      for (const {cid,from,to,dist} of steps) {
        const mover = movedTargets.find(c => c.cid === cid)!;
        snapBefore(cid);
        setCombatantPos(cid,to,mover.size);
        applyEnterSideEffects(mover,from,to,{...mover,pos:to});
        markChasmFall(mover,to);
        const verb = forcedVerb(from,to,attacker.pos);
        pushTurnLog(`${mover.name} 被【${attack.name}】${verb}${dist} 格，至 (${to.x+1},${to.y+1})。`,"normal","action",cid,{act:"move"});
      }
    }
    const specs = attack.effectSpecs ?? [];
    const mountable = hasMountableEffect(movedTargets,specs,c=>specsToApplyTarget(c,specs));
    if (mountable) setPendingEffect({attackerId,attack,defaultTargets:moved,finishMove:independent});
    else if (independent || effectMove.segmentMove) commitUndo();
    setEffectMove(null);
  }, [effectMove, combatants, mapCombatants, turnOrder, turnIndex, snapBefore, patchCombatant, writeEconomy, round, beginUndo, commitUndo,
    settings.auto.turn.actionBudget, pushLog, setCombatantPos, applyEnterSideEffects, markChasmFall, pushTurnLog]);

  // 攻击结算提交后的效果应用：无推拉滑（或移动已完成）时语义化效果统一走精简确认窗
  const afterResolveApplyEffects = useCallback(
    (attacker: Combatant, attack: AttackOption, targetIds: string[], specOverride?: EffectSpec[]) => {
      const specs = specOverride ?? attack.effectSpecs ?? [];
      const targetCids = targetIds
        .map((cid) => combatants.find((c) => c.cid === cid))
        .filter((c): c is Combatant => !!c);
      const pe = { attackerId: attacker.cid, attack, defaultTargets: targetIds, specsOverride: specOverride };
      // 存在可挂载效果（非仅推拉滑/纯伤害）→ 一律弹精简确认窗，每类效果结算给一次确认
      // 阶段 0 重构：可挂载判定由纯函数算出（battle/resolve.hasMountableEffect）
      const mountable = hasMountableEffect(targetCids, specs, (c) => specsToApplyTarget(c, specs));
      if (!mountable) return;
      // P1-3：关闭「自动应用命中效果」→ 仍弹手动确认窗，但明确提示 DM 手动结算
      if (!settings.auto.attack.effects) {
        pushTurnLog(`【${attack.name}】命中效果待 DM 手动应用（自动应用已关闭）。`, "warn", "action", attacker.cid);
      }
      // Mixed verdicts enqueue hit and miss effects in the same update.
      setPendingEffect(first=>first?{...first,next:pe}:pe);
    },
    [combatants, settings.auto.attack.effects, pushTurnLog],
  );

  const masterHalfDamage = useCallback(
    (target:Combatant,raw:number)=>masterAuraDamage(target,raw,{combatants,cols:mapCols,rows:mapRows,blocked:obstacles}),
    [combatants,mapCols,mapRows,obstacles],
  );

  /** 受击反应并入原攻击的撤回单元，威能借机独立记录。 */
  const applyOaTo = useCallback(
    (victim: Combatant, results: OAResult[], label: "oa" | "reaction", resume:()=>void) => {
      const ownUndo = !undoRef.current;
      if (ownUndo) beginUndo(round, victim.cid, victim.name + " 被借机攻击");
      for (const r of results) snapBefore(r.provoker.enemyCid);
      // 五种行动经济：借机/反应一旦使用（即使未命中）就扣使用者的额度
      if (settings.auto.turn.actionBudget && results.length > 0) {
        const slot = label === "reaction" ? ("immediate" as const) : ("opportunity" as const);
        const users = [...new Set(results.map((r) => r.provoker.enemyCid))];
        updateWorld((w) => {
          let next = w;
          for (const cid of users) {
            const u = combatants.find((c) => c.cid === cid);
            if (!u) continue;
            const spent = spendAction(u.actionBudget ?? freshActionBudget(), slot);
            if (spent) next = patchEconomy(next, cid, { actionBudget: spent });
          }
          return next;
        });
      }
      // 阶段 0 重构：伤害累积 + 死亡判定 + 命中文案由纯函数算出（battle/triggers.applyOaDamage），App 只做副作用（undo/日志/事件/combatants）
      const { next, hits, died } = applyOaDamage(victim, results, label, settings.auto.life.damageMods ? undefined : { noMod: true });
      for (const r of results) {
        if (r.rolls?.length) {
          const first=r.rolls[0];
          const trace = (first.branch?(first.choice==="correct"?"纠正":"新尝试")+" · 来源 "+first.branch+" · ":"")+r.rolls.map(e => e.key + " " + describeRoll(e)).join("；");
          const basis = r.hit && r.d20 === 20 && r.rolls.length === 1
            ? "；重击取最大 " + (r.damageExpr??r.provoker.power.damageExpr) + " = " + r.rawDamage
            : r.hit && r.manualDamage ? "；手填伤害输入 " + r.manualDamage : "";
          pushTurnLog(r.enemyName + " → " + victim.name + " " + trace + basis + (r.damageReason && !r.damage?" · "+r.damageReason:"") +
            "；攻击总值 " + r.total + " vs " + r.defenseLabel + " " + r.defense,
            r.hit ? "hit" : "miss", "interrupt", victim.cid,
            {actorId:r.provoker.enemyCid,targetIds:[victim.cid],dice:r.rolls});
        }
        if (r.hit && r.damage > 0) continue;
        pushTurnLog(`${r.enemyName} 对 ${victim.name} ${label === "oa" ? "借机" : "反应"}：d20 ${r.d20}，${r.hit ? "命中，未造成伤害" : "未命中"}。`,
          r.hit ? "hit" : "miss", "interrupt", victim.cid, { actorId: r.provoker.enemyCid, targetIds: [victim.cid] });
      }
      const changed=new Map<string,Combatant>();
      if (hits.length) changed.set(victim.cid,next);
      const events:ResponseEvent[]=damageResponseEvents(victim,next,round,hits.reduce((sum,h)=>sum+h.amount,0),hits[0]?.provoker.enemyCid);
      for (const r of results) if (r.hit && r.applied)
        events.push({type:"hit",cid:victim.cid,source:r.provoker.enemyCid,round});
      finishResponses(respond(changed,events),()=>{
      writeResponses(changed);
      const resolved=changed.get(victim.cid)??victim;
      for (const h of hits) {
        pushTurnLog(h.rollText, "warn", "interrupt", victim.cid, { actorId: h.provoker.enemyCid, targetIds: [victim.cid] });
      }
      if (died && isDead(resolved)) {
        pushTurnLog(deathLogText(victim.name, next), "crit", "interrupt", victim.cid);
        onCombatantDied(next, "interrupt"); // 批 4-4a-2：召唤兽死亡/召出者死亡级联移除
      }
      if (ownUndo) commitUndo();
      resume();
      });
    },
    [respond,finishResponses,writeResponses,round, beginUndo, snapBefore, commitUndo, pushTurnLog, onCombatantDied, settings.auto.life.damageMods, settings.auto.turn.actionBudget, combatants, updateWorld],
  );

  // SEQ-05：等主段伤害与响应写回后，按主目标所在格重新核对爆发范围。
  const [follow,setFollow]=useState<{actor:string; origin:string; radius:number; sameTarget?:boolean; attack:AttackOption}>();
  useLayoutEffect(()=>{
    if(!follow)return;
    setFollow(undefined);
    const actor=combatants.find(c=>c.cid===follow.actor);
    const origin=combatants.find(c=>c.cid===follow.origin);
    if(!actor?.pos || isDead(actor) || !canAct(actor).ok || !origin?.pos ||
        (follow.sameTarget ? isDead(origin) : origin.size!==1) || pendingAttack || manual){
      pushLog("次攻击的施放者、起始格或结算条件需 DM 核对，请按原文处理。","warn");
      return;
    }
    if(follow.sameTarget){
      settleAttack(actor,follow.attack,[origin.cid],"次要攻击 · 原目标，不另扣动作与次数");
      return;
    }
    const center=origin.pos;
    const cells=reachableCells(center,1,burstCells(center,follow.radius,mapCols,mapRows),obstacles);
    const blocked=new Set(obstacles);
    const byId=new Map(combatants.map(c=>[c.cid,c]));
    const ids=affectedIn(combatants,cells).filter(c=>c.pos && c.cid!==origin.cid &&
      !isDead(c) && !sameTeam(actor,c,byId) && !losBlocked(center,c.pos,blocked,1,c.size)).map(c=>c.cid);
    if(!ids.length)return pushLog("次攻击范围内没有其他敌人。","normal");
    settleAttack(actor,follow.attack,ids,"主目标周围爆发 "+follow.radius+" · 次攻击不另扣动作与次数",center,cells);
  },[follow,combatants,mapCols,mapRows,obstacles,pendingAttack,manual,pushLog,settleAttack]);

  // Both live and restored hit reactions continue here, after damage and action costs.
  const completeAttack=useCallback((attacker:Combatant,r:AttackResolution)=>{
    setPendingAttack(null);
    const first=r.targets[0];
    const sequence=first && teleportSequence(r.attack,attacker.cid,first.cid,first.hit);
    if (sequence) {
      promptTeleport(sequence);
      return;
    }
    for (const t of r.targets) for (const s of t.segments??[]) {
      const slide=s.hit && s.effectSpecs?.find(e=>e.kind==="slide");
      if (!slide || isObjectCid(t.cid)) continue;
      setEffectMove({attackerId:attacker.cid,attack:{...r.attack,name:s.label??r.attack.name,effectSpecs:[slide]},
        moved:[],mover:t.cid,hitOnly:[t.cid],origPts:{},segmentMove:true});
      return;
    }
    const newZones:Zone[]=[];
    if (r.attack.targetZone) for (const t of r.targets) {
      const target=combatants.find(c=>c.cid===t.cid);
      const zone=target && zoneAroundTarget(r.attack,attacker.cid,target,mapCols,mapRows,round,turnIndex,"z"+nextCid());
      if (zone) newZones.push(zone);
      else pushLog("结界缺少目标位置，请 DM 核对。","warn");
    }
    if (newZones.length) {
      setZones([...zones,...newZones]);
      pushTurnLog(responseName(attacker)+" 生成轻度模糊结界，持续至其下回合结束。","normal","action",attacker.cid);
    }
    commitUndo(undefined,newZones.length?[...zones,...newZones]:undefined);
    const shift=shiftOrder(r.attack,attacker.cid,r.targets.some(t=>t.hit && !isObjectCid(t.cid)));
    if (shift) setGrants(prev=>[...prev,shift]);
    // 攻击命中 + 含推拉滑 → 进入强制移动方向模式（仅命中目标，批 1-8）；无推拉滑 → 直接语义化挂载效果
    // 批 4-4a-3：物体不参与强制移动/状态挂载（墙/陷阱不可被推拉、不受状态影响）
    const hitCids = r.targets.filter((t) => t.hit && !isObjectCid(t.cid)).map((t) => t.cid);
    const rule=r.attack.grant;
    if (rule && hitCids.length) setGrants(prev=>[...prev,...hitCids.map(actor=>({actor,source:attacker.cid,rule}))]);
    const slide=grantedSlide(r.attack,hitCids.length>0);
    if (slide) {
      setEffectMove({...slide,moved:[],mover:attacker.cid,hitOnly:[attacker.cid],origPts:{}});
    }
    const next=r.attack.primary?.onHit;
    if(next && hitCids.length===1 && r.targets.length===1){
      setFollow({actor:attacker.cid,origin:hitCids[0],...next});
      return;
    }
    const missCids = r.targets.filter((t) => !t.hit && !isObjectCid(t.cid)).map((t) => t.cid);
    // 4e 分段语义：命中/失手段按命中与否生效，效果段恒生效（when 缺省 = 命中&未命中都挂载）
    // 阶段 0 重构：效果段拆分由纯函数算出（battle/resolve.splitAttackSpecs）
    const { hitSpecs, missSpecs, fmSpecs } = splitAttackSpecs((r.attack.effectSpecs ?? []).filter(s=>!s.onResolve));
    if (fmSpecs.length > 0 && hitCids.length > 0) {
      // 移动后的确认只接收尚未提交的命中效果，避免再挂一次擒抱或绕过上限。
      const attack=r.attack.monsterSource ? {...r.attack,effectSpecs:hitSpecs} : r.attack;
      setEffectMove({ attackerId: attacker.cid, attack, moved: [], mover: null, hitOnly: hitCids, origPts: {} });
    } else if (hitCids.length > 0 && hitSpecs.length > 0) {
      afterResolveApplyEffects(attacker, r.attack, hitCids, hitSpecs);
    }
    // 未命中但含恒生效/失手段效果 → 仍挂载（如 效果：标记，未命中也生效）
    if (missCids.length > 0 && missSpecs.length > 0) {
      afterResolveApplyEffects(attacker, r.attack, missCids, missSpecs);
    }
  },[commitUndo,afterResolveApplyEffects,combatants,mapCols,mapRows,round,turnIndex,zones,setZones,pushLog,pushTurnLog,promptTeleport]);

  // 先让原攻击的费用、伤害以及既有受击反应落到战场。下一帧再读取实际剩余资格。
  const finishAttack=useCallback((attacker:Combatant,r:AttackResolution)=>{
    const unit=undoRef.current;
    if (unit?.powerRecord && combatants.some(c=>c.attacks.some(isAttackResponse))) {
      const events=attackEvents(unit,r);
      if (events.length) {
        openingExtra.current={record:unit.powerRecord,events,parent:r};
        setPendingAttack(prev=>prev && {...prev});
        return;
      }
    }
    completeAttack(attacker,r);
  },[combatants,completeAttack]);

  /** 攻击结算主体（批 2-3：handleResolve 的 defer 目标；威能借机先独立结算后再进入此函数） */
  const resolveAttackBody = useCallback(
    (r: AttackResolution, interrupted = false) => {
      if (!pendingAttack) return;
      const attacker = combatants.find((c) => c.cid === pendingAttack.attackerId);
      if (!attacker) {

        setPendingAttack(null);
        return;
      }

      const record=undoRef.current?.powerRecord;
      if(record && record.outcome!=="declared")return;
      if(record)record.outcome=interrupted?"interrupted":"resolved";
      if (r.dice?.length) {
        const labels = r.dice.map(e => {
          const [purpose,cid,segment] = JSON.parse(e.key);
          const who = combatants.find(c=>c.cid===cid)?.name ?? cid;
          return [purpose,who,segment>1 ? "第"+segment+"段" : "",describeRoll(e)].filter(Boolean).join(" ");
        });
        const first=r.dice[0];
        const origin=first.branch ? (first.choice==="correct"?"纠正":"新尝试")+" · 来源 "+first.branch+" · ":"";
        pushTurnLog(origin+"骰值记录 · "+labels.join("；"),"normal","action",attacker.cid,
          {power:r.attack.name,dice:r.dice,targetIds:r.targets.map(t=>t.cid)});
      }
      if (!interrupted && !r.attack.secondaryOf && !r.attack.prepaidShift) battleBus.emit({ type: "usePower", cid: attacker.cid, power: r.attack, targetIds: r.targets.map((t) => t.cid) });
      const action = powerAction(attacker,r.attack,attacker.cid === turnOrder[turnIndex]);
      if (action?.budget) {
        snapBefore(attacker.cid);
        writeEconomy(attacker.cid, {actionBudget:action.budget});
      } else if (action) {
        pushTurnLog(`${attacker.name} 已无可用${ACTION_SLOT_LABEL[action.slot] ?? action.slot}动作（本次动作未扣槽）。`, "warn", "action", attacker.cid);
      }
      if (interrupted) {
        pushTurnLog(attacker.name+" 的【"+r.attack.name+"】被中断，失去本次动作，未施加效果。","warn","interrupt",attacker.cid);
        commitUndo();
        setPendingAttack(null);
        return;
      }
      const atkName = r.attack.name;
      const atkKind = r.attack.kind;
      if (r.isEffect) {
        for (const t of r.targets) {
          const c = combatants.find(c=>c.cid===t.cid);
          if (!c) continue;
          pushTurnLog(attacker.name+" 对 "+c.name+" 使用【"+atkName+"】："+r.attack.effectText, "normal", "action", attacker.cid, { act: atkKind, power: atkName });
        }
      }
      const actionSlot=r.attack.secondaryOf || r.attack.grantedBy ? undefined : action?.slot;
      if (r.isEffect && !r.attack.effectDamage) {
        commitActionAura(attacker,actionSlot,after=>{
          if (after.hp<=0) {commitUndo();setPendingAttack(null);return;}
          if (r.attack.teleports) {completeAttack(after,r);return;}
          if (r.attack.recipients && !r.attack.grant) {
            const changed=new Map<string,Combatant>();
            for (const {cid,parts} of applySegmentEffects(r.targets,changed,combatants,after,turnOrder[turnIndex],r.attack)) {
              pushTurnLog(responseName(changed.get(cid)!)+" 受【"+atkName+"】影响："+parts.join("；")+"。","normal","action",after.cid);
            }
            writeResponses(changed);
            commitUndo();
            setPendingAttack(null);
            return;
          }
          commitUndo();
          setPendingAttack(null);
          const rule=r.attack.grant;
          if (rule && r.attack.recipients) {
            setGrants(prev=>[...prev,...r.targets.map(t=>({actor:t.cid,source:attacker.cid,rule}))]);
            return;
          }
          // 批 2b-4：区域效果 zone / 墙（效果型威能射程为 区域N… 或 区域N墙M → 进入放置模式）
          const wallMatch = r.attack.range.match(/区域(\d+)墙(\d+)/);
          const zonePr = parseRange(r.attack.range);
          if (zonePr.type === "area" || wallMatch) {
            setZoneBuild({ kind: wallMatch ? "wall" : "zone", attackerId: attacker.cid, attack: r.attack, seq: [], alreadyDeclared:true });
            setInvalidZoneCell(null);
            pushLog(
              `【${atkName}】进入放置模式：${wallMatch ? "连续点击地图塑形墙体（≥2 格），点结算条「完成」落地，右键取消" : "点击地图选择区域中心，右键取消"}。`,
              "normal",
            );
            return;
          }
          // 效果型：含推拉滑 → 进入强制移动方向模式（批 1-8）；完全解析 → 自动挂载；否则弹窗兜底
          const affected = r.targets.map((t) => t.cid);
          const fmSpecs = (r.attack.effectSpecs ?? []).filter((s) => s.kind === "push" || s.kind === "pull" || s.kind === "slide");
          if (fmSpecs.length > 0 && affected.length > 0) {
            setEffectMove({ attackerId: attacker.cid, attack: r.attack, moved: [], mover: null, hitOnly: affected, origPts: {} });
          } else if (affected.length > 0) {
            afterResolveApplyEffects(after, r.attack, affected);
          }
        });
        return;
      }

      if (!r.isEffect) for (const t of r.targets) {
        const c = combatants.find((x) => x.cid === t.cid);
        if (!c) continue;
        // 多重攻击：逐段独立日志（命中段合计伤害由后续统一结算）
        if (t.segments) {
          for (const sg of t.segments) {
            // 阶段 0 重构：命中/重击/失手文案由纯函数算出（battle/resolve.attackRollLogText）
            pushTurnLog(
              attackRollLogText({
                attackerName: attacker.name,
                targetName: t.name,
                power: atkName,
                seg: { n: sg.n, name: sg.label ?? `${sg.n} 段` },
                crit: sg.crit,
                fumble: sg.fumble,
                roll: sg.roll,
                attackBonus: sg.attackBonus,
                modTotal: sg.modTotal ?? 0,
                total: sg.total,
                defenseLabel: sg.defenseLabel,
                defense: sg.defense,
                hit: sg.hit,
              })+(sg.damageReason??""),
              sg.hit ? "hit" : "miss",
              "action",
              attacker.cid,
              { act: atkKind, power: atkName, targetIds: [t.cid] },
            );
          }
          if (t.hit && t.damageTotal <= 0) {
            pushTurnLog(`${attacker.name} 对 ${t.name}【${atkName}】多段均未造成伤害。`, "normal", "action", attacker.cid, { act: atkKind, power: atkName, targetIds: [t.cid] });
          }
          continue;
        }
        // 阶段 0 重构：命中/重击/失手文案由纯函数算出（battle/resolve.attackRollLogText）
        if (t.crit || t.fumble) {
          const lvl = t.crit ? "crit" : "miss";
          pushTurnLog(
            attackRollLogText({
              attackerName: attacker.name,
              targetName: t.name,
              power: atkName,
              crit: t.crit,
              fumble: t.fumble,
              roll: t.roll,
              attackBonus: t.attackBonus,
              modTotal: t.modTotal ?? 0,
              total: t.total,
              defenseLabel: t.defenseLabel,
              defense: t.defense,
              hit: t.hit,
            })+(t.damageReason??""),
            lvl,
            "action",
            attacker.cid,
            { act: atkKind, power: atkName, targetIds: [t.cid] },
          );
        } else {
          pushTurnLog(
            attackRollLogText({
              attackerName: attacker.name,
              targetName: t.name,
              power: atkName,
              crit: false,
              fumble: false,
              roll: t.roll,
              attackBonus: t.attackBonus,
              modTotal: t.modTotal ?? 0,
              total: t.total,
              defenseLabel: t.defenseLabel,
              defense: t.defense,
              hit: t.hit,
            })+(t.damageReason??""),
            t.hit ? "hit" : "miss",
            "action",
            attacker.cid,
            { act: atkKind, power: atkName, targetIds: [t.cid] },
          );
        }
      }
      if (r.rangeText) pushLog(r.rangeText, "normal");

      // 先克隆结算伤害（纯函数，不突变 state），再一次性提交 + 逐目标日志
      // 批 4-4a-3：物体目标 → 直接扣物体 HP（免疫意志攻击/暗蚀毒素心灵伤害；HP≤0 破坏移除，不参与战斗条/死亡联动）
      for (const t of r.targets) {
        if (!t.hit || t.damageTotal <= 0 || !isObjectCid(t.cid)) continue;
        const o = objects[t.cid];
        if (!o) continue;
        if (attackImmuneToObject(r.attack)) {
          // 阶段 0 重构：免疫文案由纯函数算出（battle/resolve.objectImmuneLogText）
          pushTurnLog(objectImmuneLogText(t.name, r.attack.defense, r.attack.damageType), "normal", "action", attacker.cid, { act: atkKind, power: atkName });
          continue;
        }
        // 阶段 0 重构：物体伤害文案+HP 由纯函数算出（battle/resolve.objectHitLogText）
        const ob = objectHitLogText(t.name, t.damageTotal, o.hp, o.maxHp);
        pushTurnLog(ob.text, ob.level, "action", attacker.cid, { act: atkKind, power: atkName });
        setObjects((prev) => {
          const next = { ...prev };
          if (ob.hp <= 0) delete next[o.id];
          else next[o.id] = { ...o, hp: ob.hp };
          return next;
        });
      }
      // 阶段 0 重构：多重命中伤害合计+吸收由纯编排器算出（battle/resolve.resolveCombatantHitDamages），App 只做 undo/事件/日志/级联/写回
      // B1：伤害类型 + 攻击者虚弱 + 伤害修正开关一并传入，界面「实扣」与实际扣血共用同一管线
      const damageOpts = {
        ...(r.attack.damageType ? { type: r.attack.damageType } : {}),
        ...(checkCombatants.find(c=>c.cid===attacker.cid)?.conditions.includes("weakened") ? { weakened: true } : {}),
        ...(settings.auto.life.damageMods ? {} : { noMod: true }),
      };
      const extra=otherDamageTargets(r.attack,attacker,r.targets,combatants,obstacles,(choices,value)=>{
        const names=choices.map(c=>responseName(c)+" ("+(c.pos!.x+1)+","+(c.pos!.y+1)+")");
        const id=choices.find((_,i)=>window.confirm("选择 "+names[i]+" 承受 "+value+" 点伤害？\n"+
          (i+1<names.length?"取消可查看下一个目标。剩余候选为 "+names.slice(i+1).join("、"):"取消则交 DM 手动处理。")))?.cid;
        if (!id) pushLog("另一个目标的 "+value+" 点伤害未结算，请 DM 裁决。","warn");
        return id;
      });
      const { outcomes, trace: flowTrace } = resolveCombatantHitDamagesWithFlow(
        [...r.targets.filter((t) => !isObjectCid(t.cid)),...extra],
        (cid) => combatants.find((x) => x.cid === cid),
        masterHalfDamage,
        attacker,
        damageOpts,
      );
      const plan=record && outcomes.length ? reviewAttackDamage({
        record,hurt:outcomes,units:combatants,walls:obstacles,bindings:damageBindings,damageType:r.attack.damageType,
      },text=>window.confirm(text),text=>window.alert(text)):undefined;
      if(plan && undoRef.current)undoRef.current.damages=plan.receipts;
      const changed=new Map((plan?.changes??outcomes.map(h=>h.c)).map(c=>[c.cid,c]));
      for (const {cid,label,parts} of applySegmentEffects(r.targets,changed,combatants,attacker,turnOrder[turnIndex],r.attack,confirmRemoval)) {
        pushTurnLog(responseName(changed.get(cid)!)+" 受【"+label+"】影响："+parts.join("；")+"。","normal","action",attacker.cid,
          {act:atkKind,power:atkName,targetIds:[cid]});
      }
      const events:ResponseEvent[]=[];
      for (const h of outcomes) {
        const before=combatants.find(c=>c.cid===h.c.cid);
        if (before) events.push(...damageResponseEvents(before,h.c,round,h.result.actual,attacker.cid));
      }
      if (!r.isEffect) for (const t of r.targets) if (t.hit && !isObjectCid(t.cid))
        events.push(hitEvent(t.cid,attacker.cid,round,r.attack.range));
      const beforeAura=changed.get(attacker.cid)??attacker;
      const afterAction=actionAura(attacker,actionSlot,beforeAura);
      if (afterAction!==beforeAura) {
        changed.set(attacker.cid,afterAction);
        events.push(...damageResponseEvents(beforeAura,afterAction,round,beforeAura.hp-afterAction.hp));
      }
      if (!r.isEffect && !settings.manualMode && settings.auto.trigger.aura && r.targets.length) {
        const view=checkCombatants.find(c=>c.cid===attacker.cid)??attacker;
        for (const t of r.targets) {
          const target=combatants.find(c=>c.cid===t.cid);
          if (target) for (const reason of auraAttackReasons(view,target,combatants))
            pushTurnLog(reason,"normal","action",attacker.cid);
        }
        const multi=r.targets.length!==1 || !!r.attack.multiHits || !!r.targets[0].segments?.length;
        const {next,logs}=resolveAuraEvent("attack",attacker,{combatants,cols:mapCols,rows:mapRows,blocked:obstacles},
          afterAction,settings.auto.life.damageMods ? undefined : {noMod:true},multi,
          {range:r.attack.range,targets:r.targets});
        for (const text of logs) pushTurnLog(text,"warn","action",attacker.cid);
        if (next!==afterAction) {
          changed.set(attacker.cid,next);
          events.push(...damageResponseEvents(afterAction,next,round,afterAction.hp-next.hp));
        }
      }
      finishResponses(respond(changed,events,true),()=>{
      const hurt=outcomes.map(h=>({...h,c:changed.get(h.c.cid)??h.c}));
      flowSeqRef.current += 1;
      const flowId = flowSeqRef.current;
      setFlowSegments((prev) => [...prev, { id: flowId, title: `第${round}轮 · ${attacker.name}【${atkName}】`, trace: flowTrace }].slice(-20));
      writeResponses(changed);
      const afterAura=changed.get(attacker.cid);
      if (afterAura && beforeAura.hp>0 && isDead(afterAura)) onCombatantDied(afterAura,"action");
      for (const h of hurt) {
        if (h.died && isDead(h.c)) {
          pushTurnLog(deathLogText(responseName(h.c), h.c), "crit", "action", attacker.cid);
          onCombatantDied(h.c, "action"); // 批 4-4a-2：召唤兽死亡/召出者死亡级联移除
        }
      }
      for (const h of outcomes) {
        // 阶段 0 重构：命中伤害文案（含吸收/掷骰注记、伤势推导）由纯函数算出（battle/resolve.hitDamageLogText）
        // B1/B4：附上修正链（裸伤害→类型→抗力/易伤→虚弱/虚体→实扣）与临时生命吸收量
        const type=h.t.segments?.find(s=>s.damage>0)?.damageType ?? h.t.damageType ?? r.attack.damageType;
        const dmgTypeLabel = type ? DAMAGE_TYPE_LABEL[type as DamageType] ?? type : "";
        pushTurnLog(
          hitDamageLogText(h.c.rosterHidden ? "隐藏单位" : h.t.name, h.result.actual, h.result.absorbed, h.c, extra.includes(h.t)?[]:h.t.segments?.flatMap(s=>s.damageParts) ?? r.damageParts, {
            half: h.half,
            detail: h.packets?.some(p=>p.damageType) ? packetDetailText(h.packets)
              : type?.includes("+") ? packetDetailText([{raw:h.t.damageTotal,damage:h.result,damageType:type}])
              : damageDetailText(h.t.damageTotal, h.result, dmgTypeLabel),
          }),
          "warn",
          "action",
          attacker.cid,
          { act: atkKind, power: atkName, targetIds: [h.t.cid] },
        );
      }
      if(record && record.targets.length>1 && r.targets.every(t=>!isObjectCid(t.cid))){
        const after=changed;
        record.results=r.targets.flatMap(t=>{
          const before=combatants.find(c=>c.cid===t.cid);
          if(!before)return [];
          const next=after.get(t.cid)??before;
          return [{target:t.cid,hit:t.hit,roll:t.roll,damageTotal:t.damageTotal,hp:next.hp,tempHp:next.tempHp,
            ...attackLoss(plan?.receipts,t.cid)}];
        });
      }
      // 批 7：被命中反应检测——伤害结算后，对每个命中且存活的 victim 检测其 immediate「被命中」威能；
      // 有则挂 reaction 结算条（复用借机结算条机制），DM 应用/跳过后再继续尾部（commitUndo / 效果挂载）
      if (r.isEffect) {completeAttack(attacker,r);return;}
      if (record && settings.auto.trigger.oppDetect) {
        // 阶段 0 重构：被命中反应收集由纯函数算出（battle/resolve.collectHitReactions），仅统计存活命中者
        // P0-4：失手半伤不算「被命中」，不触发被命中反应
        const reactions = filterTriggersByEconomy(
          collectHitReactions(hurt.filter((h) => h.t.hit && !extra.includes(h.t)), (c) => hitReactionDetect(c, attacker, { combatants, cols: mapCols, rows: mapRows, obstacles })),
          "immediate",
        ).filter(p=>!pendingAttack.responses?.some(x=>x.cid===p.enemyCid && x.slot==="immediate"));
        if (reactions.length > 0) {
          const life=hurt.map(({c})=>({target:c.cid,hp:c.hp,tempHp:c.tempHp,...attackLoss(plan?.receipts,c.cid)}));
          const applied=record.results??(life.length===1?life[0]:life);
          const action=startHitReaction(record,{id:record.id,actor:attacker.cid,attack:r,applied},reactions);
          setPendingOA({mover:attacker,...reactionView(action)});
          return;
        }
      }
      finishAttack(attacker,r);
      });
    },
    [actionAura,commitActionAura,respond,finishResponses,writeResponses,finishAttack,completeAttack,combatants,checkCombatants,damageBindings, objects, pendingAttack, pushTurnLog, pushLog, round, beginUndo, snapBefore, commitUndo, afterResolveApplyEffects, turnOrder, turnIndex, onCombatantDied, masterHalfDamage, settings, mapCols, mapRows, obstacles, applyOaTo, hitReactionDetect, writeEconomy, filterTriggersByEconomy],
  );

  useEffect(() => {
    const job = resumePower.current;
    if (!job || pendingOA) return;
    resumePower.current = null;
    const record=undoRef.current?.powerRecord;
    if(!record || record.id!==job.id)return;
    if (pendingAttack?.attackerId !== job.actor) {
      record.outcome="interrupted";
      commitUndo();
      return;
    }
    const actor = combatants.find(c => c.cid === job.actor);
    if (actor && checkRequirements(actor,job.attack.attack,combatants).unmet.length) {
      pushLog("借机后发动前提已不满足，原威能中止。","warn");
      resolveAttackBody(job.attack,true);
      return;
    }
    if(actor && !paymentIntact(record,actor,job.attack.attack.key)){
      pushLog("原威能的扣次记录已变化，停止结算，请 DM 核对。","warn");
      resolveAttackBody(job.attack,true);
      return;
    }
    const reasons:string[]=[];
    const targets=job.attack.targets.filter(t=>{
      if(!actor)return false;
      const range=targetRange(job.attack.attack,pendingAttack.segmentTargets,t.cid);
      const reason=invalidTarget(t.cid,actor,range,combatants,objects,obstacles,pendingAttack.anchor,pendingAttack.footprint);
      if(reason){
        const name=objects[t.cid]?.name??combatants.find(c=>c.cid===t.cid)?.name;
        reasons.push(name?name+"："+reason:reason);
        (record.invalidTargets??=[]).push(t.cid);
      }
      return !reason;
    });
    const able=actor && actor.hp>0 && canPerformAttack(actor,job.attack.attack.grantedBy?.rule);
    if(actor && !able)reasons.push(actor.name+"无法行动");
    if(actor)pushTurnLog("借机后复核 · "+(reasons.join("；")||"目标仍有效，继续原动作"),
      reasons.length?"warn":"normal","interrupt",actor.cid);
    if (!able || (job.attack.targets.length && !targets.length)) {
      if (actor) resolveAttackBody(job.attack,true);
      else {
        record.outcome="interrupted";
        commitUndo();
        setPendingAttack(null);
        pushLog("借机后行动者已离场，原威能中止。", "warn");
      }
      return;
    }
    if (targets.length !== job.attack.targets.length) pushLog("借机后已排除失效目标，保留其余目标的原骰值。","warn");
    const ids=targets.map(t=>t.cid);
    if (pendingAttack.segmentTargets) {
      const reason = checkSegments(job.attack.attack,ids);
      if (reason) {
        pushTurnLog("借机后复核 · "+reason,"warn","interrupt",actor.cid);
        resolveAttackBody(job.attack,true);
        return;
      }
    }
    const coverByTarget=coverForTargets(actor,job.attack.attack,ids,pendingAttack.anchor);
    const flankByTarget=flankForTargets(actor,ids);
    const concealByTarget=concealForTargets(actor,ids);
    const changed=combatants.filter(c=>job.basis.has(c.cid) && (c.cid===actor.cid||ids.includes(c.cid)) &&
      job.basis.get(c.cid)!==attackBasis(c));
    const changedSpace=ids.some(id=>coverByTarget?.[id]!==pendingAttack.coverByTarget?.[id] ||
      flankByTarget?.[id]!==pendingAttack.flankByTarget?.[id] || concealByTarget?.[id]!==pendingAttack.concealByTarget?.[id]);
    const recheckDamage=targets.some(t=>t.damageReason || t.segments?.some(s=>s.damageReason));
    if(!job.attack.isEffect && (changed.length || changedSpace || recheckDamage)){
      const reason=changed.map(c=>c.name).join("、")+(changedSpace?" 掩护、夹击或隐蔽":"")+(recheckDamage?" 条件伤害需复核":"");
      pushTurnLog("中断后计算依据变化："+reason+"。沿用原骰重新核对，不重复扣次。","warn","interrupt",actor.cid);
      setPendingAttack({...pendingAttack,targetIds:ids,coverByTarget,flankByTarget,concealByTarget,
        declarationId:record.id,review:{...job.attack,targets},rangeText:"中断后复核 · 已宣告，沿用原骰 · "+pendingAttack.rangeText});
      return;
    }
    resolveAttackBody({...job.attack, targets});

  }, [pendingOA, pendingAttack, checkSegments, combatants, objects, obstacles, coverForTargets,flankForTargets,concealForTargets,resolveAttackBody, pushLog, pushTurnLog, commitUndo]);

  const reviewed=useRef(new WeakSet<object>());
  function extraScene(units:Combatant[]=combatants):ExtraScene {
    return {units,walls:obstacles,cols:mapCols,rows:mapRows,facts:fieldFacts,bindings:damageBindings,
      enforce:settings.auto.turn.actionBudget,noMod:!settings.auto.life.damageMods,
      manual,inputDice:manual || !settings.auto.trigger.oppResolve};
  }
  function writeExtra(batch:ExtraBatch) {
    const unit=undoRef.current;
    if (!unit || extraPrompt(batch.action)) return;
    if (batch.receipts.length) unit.damages=[...(unit.damages??(unit.damage?[unit.damage]:[])),...batch.receipts];
    const changed=new Map(batch.changes.map(c=>[c.cid,c]));
    for (const next of batch.changes) {
      snapBefore(next.cid);
      if (next.actionBudget) writeEconomy(next.cid,{actionBudget:next.actionBudget});
    }
    if (changed.size) setCombatants(prev=>prev.map(c=>changed.get(c.cid)??c));
    for (const {text,tone,...meta} of batch.logs) pushTurnLog(text,tone,"interrupt",turnOrder[turnIndex],meta);
    for (const event of batch.events) battleBus.emit(event);
    for (const c of batch.changes) {
      const old=combatants.find(x=>x.cid===c.cid);
      if (old && !isDead(old) && isDead(c)) {
        pushTurnLog(deathLogText(responseName(c),c),"crit","interrupt",turnOrder[turnIndex]);
        onCombatantDied(c,"interrupt");
      }
    }
  }
  function continueExtra(batch:ExtraBatch,manualParent?:ManualParent) {
    if (extraPrompt(batch.action)) {
      setPendingExtra({action:batch.action,draft:{d20:"",damage:""},manualParent});
      return;
    }
    setPendingExtra(null);
    if (manualParent) {
      recordManual(manualParent.rows,[],undefined,manualParent.proof,batch);
      return;
    }
    const actor=combatants.find(c=>c.cid===batch.action.actor);
    if (!actor || undoRef.current?.powerRecord?.id!==batch.action.id) return;
    writeExtra(batch);
    if (batch.action.input.stop) {
      const s=moveSessionRef.current;
      if (!s?.journey) return;
      const record=undoRef.current!.powerRecord!;
      record.charges=batch.action.paid.slice();
      for (const {step,choice} of batch.action.input.answers) {
        if (typeof choice==="object" && batch.action.results.some(s=>s.id===step && s.kind==="moveAttack") &&
            !record.targets.includes(choice.target)) record.targets.push(choice.target);
      }
      moveSessionRef.current={...s,journey:s.journey.entries?s.journey:{...s.journey,attacked:true},stopKey:undefined,
        rangedChoice:undefined,needsResync:true,oaChecked:false};
      return;
    }
    completeAttack(actor,batch.action.input.parent!);
  }
  // 先让逐格位置、借机与费用落地，再用同一个场景建立停点步骤，避免读取旧位置。
  useLayoutEffect(()=>{
    const s=atStop,record=undoRef.current?.powerRecord;
    if (!s?.journey || !s.stopKey || !record || moveSessionRef.current!==s || pendingOA || notices.length || startOrderPrompt) return;
    const stop:MoveStop={journey:s.journey,key:s.stopKey,start:s.startPos,path:s.traveled,
      ...(s.journey.entries?{remaining:s.remaining}:{}),
      zones:[...s.zonesFired??[]],auras:[...s.aurasFired??[]]};
    setAtStop(null);
    const scene=extraScene();
    const batch=startExtra({record,events:[],stop},scene);
    if (!s.rangedChoice) return continueExtra(batch);
    const choice=s.rangedChoice;
    const valid=typeof choice==="object" && extraPrompt(batch.action)?.targets.some(t=>t.id===choice.target);
    if (!valid) pushLog("借机后停点攻击已失效，跳过攻击。","warn");
    continueExtra(answerExtra(batch.action,scene,valid?choice:"decline",branches));
  },[atStop,pendingOA,notices,startOrderPrompt]);

  function decideExtra(choice:ExtraChoice) {
    if (!pendingExtra || liveExtra.current!==pendingExtra || pausing.current) return;
    const {action,manualParent}=pendingExtra;
    if (manualParent && manualParent.basis!==JSON.stringify(combatants)) {
      setPendingExtra(null);
      return;
    }
    liveExtra.current=null;
    const s=moveSessionRef.current;
    if (s?.journey && action.steps.at(-1)?.kind==="moveAttack" && typeof choice==="object") {
      const ref=s.mover.attacks.find(a=>a.key===s.stopKey);
      if (ref && parseRange(ref.range).type==="ranged") {
        if (s.opts.power?.movingAttack?.safeRanged)
          pushTurnLog("威能规定本次远程攻击不引发借机攻击。","normal","action",s.mover.cid);
        else if (settings.auto.trigger.oppDetect) {
          const plan=filterTriggersByEconomy(detectPowerOA(s.mover,ref,{combatants,cols:mapCols,rows:mapRows,obstacles}),"opportunity");
          if (plan.length) {
            moveSessionRef.current={...s,rangedChoice:choice};
            oaDeferredRef.current=resumeMoveAfterOA;
            setPendingExtra(null);
            setPendingOA({kind:"move",mover:s.mover,provokers:plan});
            return;
          }
        }
      }
    }
    try {
      continueExtra(answerExtra(action,extraScene(manualParent?.units),choice,branches),manualParent);
    } catch {
      liveExtra.current=pendingExtra;
      window.alert("额外攻击的目标、费用或骰值已变化，请重新核对。");
    }
  }
  useLayoutEffect(()=>{
    const root=openingExtra.current;
    if (!root || pendingOA || !pendingAttack || root.record!==undoRef.current?.powerRecord) return;
    openingExtra.current=null;
    continueExtra(startExtra(root,extraScene(),branches));
  });
  function manualPlan(row:ManualEntry,id:string){
    if(!manual || !pendingAttack || pendingAttack.manualDamage!==undefined || pendingAttack.review ||
      pendingAttack.targetIds.length!==1 || pendingAttack.targetIds[0]!==row.cid ||
      pendingAttack.responses?.length || pendingAttack.forced || aim || pendingOA || pendingEffect ||
      moveSessionRef.current || undoRef.current || view!=="battle" || stage!=="run")return;
    const actor=combatants.find(c=>c.cid===pendingAttack.attackerId);
    if(actor)return previewPower(combatants,actor,pendingAttack.attack,row,moment,id);
  }
  function recordManual(rows:ManualEntry[],picks:import("./battle/manualResponses").ResponsePick[],response?:import("./battle/manualResponses").ResponsePick,proof?:DamageReceipt,extra?:ExtraBatch) {
    if (!pendingAttack || liveAttack.current!==pendingAttack || (!manual && !response && pendingAttack.manualDamage===undefined)) return;
    const {attackerId,attack}=response?.power?{attackerId:response.cid,attack:response.power}:pendingAttack;
    const actor=combatants.find(c=>c.cid===attackerId);
    if (!actor || actor.removal || rows.some(r=>!objects[r.cid] && !combatants.some(c=>c.cid===r.cid && !c.removal))) {
      pushLog("参战者已变化，请重新选择目标。","warn");
      if(!response)setPendingAttack(null);
      return;
    }
    if (checkRequirements(actor,attack,combatants).unmet.length || (response && !confirmRequirements(actor,attack))) {
      pushLog("发动前提未满足或未经确认，未扣费。","warn");
      return;
    }
    if(response && !manual){
      const reason=responseUnavailable(response,actor,settings.auto.turn.actionBudget,pendingAttack.responses);
      if(reason){pushLog(actor.name+" · "+response.name+"："+reason,"warn");return;}
    }
    const plan=proof && !response && !picks.length && rows.length===1
      ?manualPlan(rows[0],proof.operation.id):undefined;
    const title=tokenName(actor,combatants)+" · "+KIND_LABEL[attack.kind]+"【"+attack.name+"】";
    // 手动输入先投影在局部战场。整笔放弃发生在 claim、宣告、写入和日志之前。
    const crossed=new Set<string>();
    if (manual && !response && !picks.length && !extra) {
      const projected=new Map(combatants.map(c=>[c.cid,c]));
      if (attack.attack!==null || attack.attackVar || attack.multiRefs) projected.set(actor.cid,endFormOnAttack(actor));
      const events:ResponseEvent[]=[];
      const payment=powerPayment(attack,actor.powerUses,round);
      if (payment.status==="accepted" && payment.charges.length)
        projected.set(actor.cid,{...projected.get(actor.cid)!,powerUses:paidUses(actor.powerUses,payment)});
      for (const row of rows) {
        const before=projected.get(row.cid);
        if (!before) continue;
        const next=plan?.next??manualResult(before,row,attackerId,turnOrder[turnIndex],title);
        const facts=damageResponseEvents(before,next,round,Math.max(0,before.hp-next.hp),attackerId);
        events.push(...facts);
        if (row.result==="命中" || row.result==="重击") events.push(hitEvent(row.cid,attackerId,round,attack.range));
        if (facts.some(e=>e.type==="firstBloodied")) crossed.add(row.cid);
        projected.set(row.cid,crossed.has(row.cid)?{...next,bloodiedThisEncounter:true}:next);
      }
      const units=[...projected.values()];
      if (payment.status==="accepted" && hasExtra(events,units)) {
        const batch=startExtra({record:{id:crypto.randomUUID(),actor:attackerId,moment,key:attack.key,
          targets:rows.map(r=>r.cid),charges:payment.charges.map(({key,count,limit})=>({
            role:"original",actor:attackerId,key,before:count-1,after:count,limit})),outcome:"resolved"},events},extraScene(units));
        if (extraPrompt(batch.action)) {
          continueExtra(batch,{rows,proof,units,basis:JSON.stringify(combatants)});
          return;
        }
      }
    }
    if (extra) {
      for (const e of extra.action.input.events) if(e.type==="firstBloodied") crossed.add(e.cid);
      if (proof) proof={...proof,moment};
    }
    if(proof && (!plan || plan.receipt.blocked || !claim(liveMoment,proof,plan.receipt,id=>undoStack.some(u=>u.damage?.operation.id===id)))){
      if(liveMoment.current)pushLog("战场或威能已变化，请重新核对。","warn");
      return;
    }
    const payment=declarations.current.declare(response??pendingAttack,attack,actor.powerUses,round);
    if (payment.status==="duplicate") return;
    if (payment.status==="exhausted") {
      pushLog("威能次数已耗尽。","warn");
      if(!response)setPendingAttack(null);
      return;
    }
    beginUndo(round,response?turnOrder[turnIndex]:attackerId,title);
    if (attack.attack!==null || attack.attackVar || attack.multiRefs) expireAttackForm(actor);
    if(plan && undoRef.current)undoRef.current.damage=plan.receipt;
    const immediate=response?.slot==="immediate" || attack.kind==="immediate" || rows.some(r=>r.followup==="即时动作");
    const opportunity=response?.slot==="opportunity" || attack.kind==="opportunity" || rows.some(r=>r.followup==="借机动作");
    const freeAttack=triggeredCost(attack)==="free";
    if(((immediate || opportunity) && attackerId!==turnOrder[turnIndex]) || freeAttack){
      snapBefore(attackerId);
      const budget={...actor.actionBudget??freshActionBudget()};
      if(immediate)budget.immediate=false;
      if(opportunity)budget.opportunity=false;
      if(freeAttack)budget.freeAttack=false;
      writeEconomy(attackerId,{actionBudget:budget});
    }
    for(const cid of new Set(picks.map(p=>p.cid))){
      const responder=combatants.find(c=>c.cid===cid);
      if(!responder)continue;
      snapBefore(cid);
      const budget={...responder.actionBudget??freshActionBudget()};
      for(const p of picks.filter(x=>x.cid===cid)){
        budget[p.slot]=false;
        pushTurnLog(tokenName(responder,combatants)+" · "+(p.slot==="immediate"?"即时":"借机")+"【"+p.name+"】响应 "+title,"normal","action",cid,{power:p.name,targetIds:[attackerId]});
      }
      writeEconomy(cid,{actionBudget:budget});
    }
    if (payment.count!==undefined) {
      snapBefore(attackerId);
      patchCombatant(attackerId,c=>({...c,powerUses:paidUses(c.powerUses,payment)}));
    }
    let segment=0;
    for (const row of rows) {
      const origin=row.segment===undefined?title:title+" · 追加 "+(++segment)+"【"+(row.segment.trim()||attack.name)+"】";
      const target=combatants.find(c=>c.cid===row.cid);
      const object=objects[row.cid];
      if (target) {
        snapBefore(row.cid);
        patchCombatant(row.cid,c=>{
          const next=plan?.next??manualResult(c,row,attackerId,turnOrder[turnIndex],origin);
          return crossed.has(row.cid)?{...next,bloodiedThisEncounter:true}:next;
        });
      } else if (object && Number(row.damage)>0) {
        setObjects(prev=>{
          const next={...prev}, hp=object.hp-Number(row.damage);
          if(hp<=0) delete next[row.cid];
          else next[row.cid]={...object,hp};
          return next;
        });
      }
      const name=target?tokenName(target,combatants):objectAsTarget(object).name;
      pushTurnLog((response?"响应【"+pendingAttack.attack.name+"】 · ":"")+title+(row.segment===undefined?"":" · 追加 "+segment)+" → "+name+" · "+describeManual(row),row.result==="仅效果"?"normal":row.result==="未命中"?"miss":row.result==="重击"?"crit":"hit",
        response?"interrupt":"action",response?turnOrder[turnIndex]:attackerId,{actorId:attackerId,act:row.followup==="自由动作"?"free":row.followup==="即时动作"?"immediate":row.followup==="借机动作"?"none":attack.kind,power:row.segment?.trim()||attack.name,targetIds:[row.cid]});
    }
    if (extra) writeExtra(extra);
    // 手动记录仍以录入的伤害为准。仅命中主段可请求离场，和本次记录一起撤回。
    if (attack.effectSpecs?.some(e=>e.removal)) {
      const hits=rows.filter(r=>r.segment===undefined && (r.result==="命中" || r.result==="重击"));
      const changed=new Map<string,Combatant>();
      for (const row of hits) {
        const target=combatants.find(c=>c.cid===row.cid);
        if (target) changed.set(target.cid,extra?.changes.find(c=>c.cid===target.cid)??plan?.next??
          manualResult(target,row,attackerId,turnOrder[turnIndex],title));
      }
      const targets=hits.map(row=>({cid:row.cid,hit:true,crit:row.result==="重击"}));
      for (const note of applySegmentEffects(targets,changed,combatants,actor,turnOrder[turnIndex],attack,confirmRemoval)) {
        pushTurnLog(responseName(changed.get(note.cid)!)+" · "+note.parts.join("、"),"normal","action",attackerId,{targetIds:[note.cid]});
      }
      writeResponses(changed);
    }
    commitUndo();
    if(!response)setPendingAttack(null);
    else if(!manual)setPendingAttack(prev=>prev && {...prev,responses:[...prev.responses??[],response]});
  }
  /** 远程或区域威能先处理借机，再决定能否继续。 */
  const handleResolve = useCallback(
    (r: AttackResolution) => {
      if (!pendingAttack || liveAttack.current!==pendingAttack) return;
      const attacker = combatants.find((c) => c.cid === pendingAttack.attackerId);
      if (!attacker) {
        setPendingAttack(null);
        return;
      }
      if (attacker.removal || r.targets.some(t=>combatants.find(c=>c.cid===t.cid)?.removal)) {
        pushLog("攻击者或目标已除出游戏，取消攻击。","warn");
        if (pendingAttack.review) resolveAttackBody(pendingAttack.review,true);
        else setPendingAttack(null);
        return;
      }
      if (checkRequirements(attacker,r.attack,combatants).unmet.length) {
        pushLog("发动前提未满足或未经确认，取消攻击。","warn");
        if (pendingAttack.review) resolveAttackBody(pendingAttack.review,true);
        else setPendingAttack(null);
        return;
      }
      if (r.attack.criticalReview && r.targets.some(t=>t.crit) &&
          !window.confirm("重击骰式有歧义，未自动替换。请核对原文和面板伤害后确认，取消可返回修正。\n"+
            (attacker.rosterHidden?"请 DM 核对隐藏卡片。":r.attack.criticalReview))) return;
      if (r.attack.requiresBloodied && !isBloodied(attacker) && !pendingAttack.review) {
        pushLog("重伤前提已不满足，未扣费。","warn");
        setPendingAttack(null);
        return;
      }
      if (pendingAttack.segmentTargets && !pendingAttack.review) {
        const reason = checkSegments(pendingAttack.attack,pendingAttack.segmentTargets);
        if (reason) {
          window.alert(reason);
          setPendingAttack(null);
          return;
        }
      }
      if(pendingAttack.review){
        if(reviewed.current.has(pendingAttack))return;
        reviewed.current.add(pendingAttack);
        const record=undoRef.current?.powerRecord;
        if(!record || record.id!==pendingAttack.declarationId)return;
        record.reviewed=true;
        const valid=paymentIntact(record,attacker,r.attack.key);
        if(!valid)pushLog("复核时原威能的扣次记录已变化，停止结算，请 DM 核对。","warn");
        resolveAttackBody(valid?r:pendingAttack.review,!valid||attacker.hp<=0||!canPerformAttack(attacker,r.attack.grantedBy?.rule));
        return;
      }
      const at=liveMoment.current;
      if(!at || liveOA.current || resumePower.current || r.attack.key!==pendingAttack.attack.key)return;
      if (r.attack.effectDamage && (r.targets.length!==1 ||
          !validDamageTarget(r.attack,attacker,combatants.find(c=>c.cid===r.targets[0].cid),obstacles))) {
        pushLog("效果伤害需要射程内的有效目标，请核对卡面和擒抱来源，未扣费。","warn");
        setPendingAttack(null);
        return;
      }
      if (r.attack.teleports) {
        const target=combatants.find(c=>c.cid===r.targets[0]?.cid);
        if (!target?.pos || target.cid===attacker.cid || isDead(target) || r.targets.length!==1 ||
            recheckAttack(r.attack.range,attacker,target,obstacles)) {
          pushLog("瞬移威能需要射程内的一个有效生物，请重新选择。","warn");
          setPendingAttack(null);
          return;
        }
      }
      if (r.attack.recipients) {
        const rule=r.attack.recipients;
        const choices=recipients(attacker,rule,combatants,obstacles);
        if (!r.targets.length || r.targets.length>rule.max || r.targets.some(t=>!choices.some(c=>c.cid===t.cid))) {
          window.alert("请在范围内选择 1 至 "+rule.max+" 名有效"+(r.attack.grant?"受令者":"目标")+"。");
          return;
        }
      }
      if (r.attack.grantedBy) {
        const options=grantedOptions({...r.attack.grantedBy,actor:attacker.cid},checkCombatants,obstacles,settings.auto.turn.actionBudget);
        if (r.targets.length!==1 || !options?.attacks.some(a=>a.target.cid===r.targets[0].cid && a.attack.key===r.attack.key)) {
          pushLog("受令攻击条件已改变，请 DM 核对。","warn");setPendingAttack(null);return;
        }
      }
      const payment = beginPowerUse(declarations.current,pendingAttack,attacker,r.attack,round,r.targets.length > 0,()=>{
        beginUndo(round, attacker.cid, `${attacker.name} 使用【${r.attack.name}】`);
      });
      if (payment.status === "empty") {
        setPendingAttack(null);
        return;
      }
      if (payment.status === "duplicate") return;
      if (payment.status === "exhausted") {
        pushLog("威能次数已耗尽，未宣告。","warn");
        setPendingAttack(null);
        return;
      }
      if (!r.isEffect) expireAttackForm(attacker);
      const count = payment.count;
      const id=crypto.randomUUID();
      if(undoRef.current)undoRef.current.powerRecord={
        id,moment:at,actor:attacker.cid,key:r.attack.key,targets:r.targets.map(t=>t.cid),
        charges:payment.charges.map(({key,count,limit})=>({role:"original",actor:attacker.cid,key,
          before:count-1,after:count,limit})),
        outcome:"declared"
      };
      if (count !== undefined) {
        snapBefore(attacker.cid);
        patchCombatant(attacker.cid, c=>({...c,powerUses:paidUses(c.powerUses,payment)}));
        pushTurnLog(attacker.name+" 宣告【"+r.attack.name+"】，已用 "+count+"/"+payment.limit+" 次，中断不返还。","normal","action",attacker.cid);
      }
      if(pendingAttack.responses?.length && (attacker.hp<=0 || !canPerformAttack(attacker,r.attack.grantedBy?.rule))){
        resolveAttackBody(r,true);return;
      }
      if (settings.auto.trigger.oppDetect) {
        const oaPlan = filterTriggersByEconomy(detectPowerOA(attacker, r.attack, { combatants, cols: mapCols, rows: mapRows, obstacles }), "opportunity").filter(p=>!pendingAttack.responses?.some(x=>x.cid===p.enemyCid && x.slot==="opportunity"));
        if (oaPlan.length > 0) {
          const involved=new Set([attacker.cid,...r.targets.map(t=>t.cid)]);
          const basis=new Map(combatants.filter(c=>involved.has(c.cid)).map(c=>[c.cid,attackBasis(!r.isEffect && c.cid===attacker.cid?endFormOnAttack(c):c)]));
          const job={id,attack:r,actor:attacker.cid,basis};
          armPower(job);
          setPendingOA({ kind: "power", mover: attacker, provokers: oaPlan,job });
          return;
        }
      }
      resolveAttackBody(r);
    },
    [expireAttackForm,armPower,checkSegments,pendingAttack,combatants,checkCombatants,settings,mapCols,mapRows,obstacles,applyOaTo,resolveAttackBody,filterTriggersByEconomy,pushLog,beginUndo,snapBefore,patchCombatant,round,pushTurnLog],
  );

  /** 批 2-3：借机结算条回调——应用（结算伤害 + 继续原动作）/ 跳过（DM 裁决，继续原动作）/ 取消（放弃原动作） */
  const protectionLock=useRef<typeof pendingOA>(null);
  function previewProtection(choice:Omit<ProtectionChoice,"reason">){
    const record=undoRef.current?.powerRecord;
    if(!pendingAttack || !pendingOA || !record)return "原攻击已变化";
    const ctx={combatants,cols:mapCols,rows:mapRows,obstacles};
    const plan=inspectDestination(ctx,pendingOA.mover.cid,turnOrder[turnIndex],choice,settings.auto.turn.actionBudget);
    if(typeof plan==="string")return plan;
    const {target,from,to,payment}=plan;
    const moved={...target,pos:to};
    const eligible=detectPowerOA(moved,pendingAttack.attack,ctx);
    const count=retainedOpportunities(pendingOA.provokers,eligible).length;
    const reasons=record.targets.map(cid=>invalidTarget(cid,moved,targetRange(pendingAttack.attack,pendingAttack.segmentTargets,cid),
      combatants,objects,obstacles,pendingAttack.anchor,pendingAttack.footprint)).filter(Boolean);
    const entry=zoneEnterDetect(from,to,target.size,zones).length+
      auraEnterDetect(moved,from,to,combatants,mapCols,mapRows,obstacles).length;
    const fee=payment.count===undefined?"":"确认后保护威能剩余 "+(payment.limit-payment.count)+"/"+payment.limit+" 次。";
    const range=reasons.length?reasons.length+" 个原目标失效（"+[...new Set(reasons)].join("、")+"）。":"";
    return fee+"预计保留 "+count+" 项原借机。"+range+(entry?"落点有 "+entry+" 项进入效果，请核对。":"");
  }

  function protectMover(choice:ProtectionChoice) {
    if (!pendingOA || liveOA.current!==pendingOA || pendingOA.kind!=="power" || pendingOA.protectedOnce ||
        !oaDeferredRef.current || protectionLock.current===pendingOA) return "本次中断已处理";
    const record=undoRef.current?.powerRecord;
    const original=combatants.find(c=>c.cid===pendingOA.mover.cid);
    if(!record || !pendingAttack || !original || !paymentIntact(record,original,pendingAttack.attack.key))
      return "原攻击或扣次记录已变化，请返回借机面板核对";
    const result=planProtection({combatants,cols:mapCols,rows:mapRows,obstacles},
      pendingOA.mover.cid,turnOrder[turnIndex],choice,settings.auto.turn.actionBudget);
    if(typeof result==="string")return result;
    protectionLock.current=pendingOA;
    liveOA.current=null;
    const {target,owner,power,payment,budget,from,to,reason}=result;
    snapBefore(owner.cid);
    snapBefore(target.cid);
    if(budget)writeEconomy(owner.cid,{actionBudget:budget});
    if(payment.count!==undefined)undoRef.current?.powerRecord?.charges.push({
      role:"protection",actor:owner.cid,key:power.key,before:payment.count-1,after:payment.count,limit:payment.limit
    });
    if(payment.count!==undefined)patchCombatant(owner.cid,c=>({...c,powerUses:{...c.powerUses,[power.key]:payment.count!}}));
    setCombatantPos(target.cid,to,target.size);
    pushTurnLog(owner.name+" 使用【"+power.name+"】保护 "+target.name+
      "，瞬移至 ("+(to.x+1)+","+(to.y+1)+")。DM 裁决："+reason,
      "normal","interrupt",owner.cid,{targetIds:[target.cid],power:power.name});
    const enter=applyEnterSideEffects(target,from,to,{...target,pos:to});
    record.protection={owner:owner.cid,key:power.key,reason,from,to,...enter.firedNow,
      before:{hp:target.hp,tempHp:target.tempHp}};
    if(enter.notices.length)enqueueNotices(enter.notices);
    setPendingOA({...pendingOA,protecting:true,protectedOnce:true});
  }

  useEffect(()=>{
    if(startOrderPrompt || pendingOA?.kind!=="power" || !pendingOA.protecting || notices.length || !pendingAttack || !oaDeferredRef.current)return;
    const actor=combatants.find(c=>c.cid===pendingOA.mover.cid);
    const eligible=actor && actor.hp>0 && canAct(actor).ok ?
      detectPowerOA(actor,pendingAttack.attack,{combatants,cols:mapCols,rows:mapRows,obstacles}) : [];
    const retained=filterTriggersByEconomy(retainedOpportunities(pendingOA.provokers,eligible),"opportunity");
    const protection=undoRef.current?.powerRecord?.protection;
    if(protection){
      if(actor)protection.landed={hp:actor.hp,tempHp:actor.tempHp};
      protection.retained=retained.map(p=>p.enemyCid);
    }
    pushTurnLog("保护后复核：原借机 "+pendingOA.provokers.length+" 项，仍有效 "+retained.length+" 项。",
      "normal","interrupt",pendingOA.mover.cid);
    if(actor && retained.length){
      setPendingOA({...pendingOA,restored:undefined,protecting:false,mover:actor,provokers:retained});
    }else{
      const resume=oaDeferredRef.current;
      oaDeferredRef.current=null;
      setPendingOA(null);
      resume(null);
    }
  },[startOrderPrompt,pendingOA,notices.length,pendingAttack,combatants,mapCols,mapRows,obstacles,pushTurnLog,filterTriggersByEconomy]);

  // Claim once before spending or logging. No reaction continuation is stored in oaDeferredRef.
  const takeOA=useCallback((oa:PendingOA)=>{
    if(liveOA.current!==oa || oa.protecting || pausing.current)return;
    const deferred=oaDeferredRef.current;
    if(oa.kind==="reaction" ? undoRef.current?.powerRecord?.id!==oa.action.id : !deferred)return;
    liveOA.current=null;
    oaDeferredRef.current=null;
    setPendingOA(null);
    return (results:OAResult[]|null)=>{
      if(oa.kind!=="reaction")return deferred!(results);
      if(undoRef.current?.powerRecord?.id!==oa.action.id)return;
      const finished=finishHitReaction(oa.action,results);
      finishAttack(oa.mover,finished.input);
    };
  },[finishAttack]);

  const onOaApply = useCallback((results: OAResult[]) => {
    if(!pendingOA || results.some(r=>!pendingOA.provokers.includes(r.provoker)))return;
    const d=takeOA(pendingOA);
    if(!d)return;
    const attempted = new Set(results.map(r=>r.provoker));
    const payment=planTriggeredUses(results,combatants.filter(c=>!isDead(c)),settings.auto.turn.actionBudget,
      pendingOA.kind==="reaction" ? "immediate" : "opportunity",round);
    results=payment.accepted;
    for (const {provoker} of results) {
      const actor=combatants.find(c=>c.cid===provoker.enemyCid);
      if (actor && provoker.power.attack!==null) expireAttackForm(actor);
    }
    for(const {result,reason} of payment.rejected)
      pushTurnLog(result.enemyName+"【"+result.provoker.power.name+"】未发动："+reason,"warn","interrupt",pendingOA.mover.cid);
    for(const {cid,key,count,limit} of payment.charges){
      undoRef.current?.powerRecord?.charges.push({
        role:pendingOA.kind==="reaction"?"reaction":"opportunity",actor:cid,key,before:count-1,after:count,limit
      });
      snapBefore(cid);
      patchCombatant(cid,c=>({...c,powerUses:{...c.powerUses,[key]:count}}));
      const actor=combatants.find(c=>c.cid===cid);
      pushTurnLog((actor?.name??cid)+" 宣告【"+(actor?.attacks.find(a=>a.key===key)?.name??key)+"】，已用 "+count+"/"+limit+" 次。","normal","interrupt",cid);
    }
    if (pendingOA) {
      const names = (id:string) => combatants.find(c=>c.cid===id)?.name ?? id;
      const order = results.map(r=>names(r.provoker.enemyCid)+"【"+r.provoker.power.name+"】");
      const skipped = pendingOA.provokers.filter(p=>!attempted.has(p));
      pushTurnLog((pendingOA.kind==="reaction"?"反应":"借机")+"顺序："+(order.join(" → ") || "无可结算动作")+
        (skipped.length ? "；放弃："+skipped.map(p=>names(p.enemyCid)+"【"+p.power.name+"】").join("、") : ""),
        "normal","interrupt",pendingOA.mover.cid);
    }
    if (pendingOA.kind !== "move") {
      const live = combatants.find(c => c.cid === pendingOA.mover.cid);
      if (live && !isDead(live)) return applyOaTo(live,results,pendingOA.kind === "reaction" ? "reaction" : "oa",()=>d(results));
      else pushLog("中断目标已失效，跳过伤害。","warn");
    }
    d(results);
  }, [expireAttackForm,takeOA, pendingOA, combatants, pushTurnLog, applyOaTo, pushLog, settings.auto.turn.actionBudget, snapBefore, patchCombatant]);
  const onOaSkip = useCallback(() => {
    if(!pendingOA)return;
    const d=takeOA(pendingOA);
    if(!d)return;
    pushTurnLog("全部放弃："+pendingOA.provokers.map(p=>p.power.name).join("、"),"normal","interrupt",pendingOA.mover.cid);
    d(null);
  }, [takeOA,pendingOA,pushTurnLog]);
  const onOaCancel = useCallback(() => {
    if(!pendingOA)return;
    const d=takeOA(pendingOA);
    if(!d)return;
    const kind=pendingOA.kind;
    setMovePreview(null);
    if (kind === "reaction") {
      // 被命中反应：原攻击伤害已结算提交，取消=跳过反应并继续原攻击尾部（commitUndo / 效果挂载）
      d(null);
    } else if (kind === "move" && moveSessionRef.current) {
      // 逐格移动中取消 = 放弃剩余路径，已走过的部分保留
      finalizeMoveSession(false, true);
      setPendingAttack(null);
    } else {
      if (kind === "power") {
        const record=undoRef.current?.powerRecord;
        if(record){
          record.outcome="abandoned";
          pushTurnLog("DM 放弃已宣告的原动作"+(record.charges.some(c=>c.role==="original")?"，不返还威能次数。":"。"),"warn","interrupt",record.actor);
        }
        commitUndo();
      }
      setPendingAttack(null);
    }
  }, [takeOA,pendingOA, finalizeMoveSession, commitUndo,pushTurnLog]);

  // ---------- 棋子栏回调 ----------
  const onPatch = useCallback(
    (patch: Partial<Combatant>) => {
      if (!selectedId) return;
      patchCombatant(selectedId, (c) => {
        const next = { ...c, ...patch };
        syncBloodied(next);
        return next;
      });
    },
    [patchCombatant, selectedId],
  );
  /** 按 cid 打补丁（棋子栏速览面板写回：切换棋子时也要能把旧棋子的改动落盘，不能走 selectedId） */
  const onPatchCid = useCallback(
    (cid: string, patch: Partial<Combatant>, groupValues?: string[]) => {
      if (patch.rawText !== undefined && patch.attacks) {
        const actor = combatants.find(c => c.cid === cid);
        if (!actor || actor.kind !== "monster" || undoRef.current) {
          pushLog("当前操作尚未结束，怪物效果未保存。", "warn");
          return;
        }
        if (groupValues) {
          const targets = combatants.filter(c => c.kind === "monster" && c.name === actor.name);
          let changes;
          try {
            changes = applyGroupCard(actor, targets, groupValues);
          } catch (error) {
            pushLog(String(error), "warn");
            return;
          }
          beginUndo(round, turnOrder[turnIndex], actor.name + " · 编辑同名怪物卡 × " + targets.length);
          targets.forEach(c => snapBefore(c.cid));
          const updates = new Map(targets.map((c,i) => [c.cid, changes[i]]));
          setCombatants(prev => prev.map(c => {
            const change = updates.get(c.cid);
            if (!change) return c;
            const next = { ...c, ...change };
            syncBloodied(next);
            return next;
          }));
          commitUndo();
          return;
        }
        beginUndo(round, turnOrder[turnIndex], actor.name + " · 编辑怪物卡");
        snapBefore(cid);
        patchCombatant(cid, c => {
          const next = {...c, ...patch};
          syncBloodied(next);
          return next;
        });
        commitUndo();
        return;
      }
      if(patch.powerUses && Object.keys(patch).length===1 && Object.keys(patch.powerUses).some(k=>k.startsWith("pcp-"))){
        const actor=combatants.find(c=>c.cid===cid);
        const key=Object.keys(patch.powerUses).find(k=>k.startsWith("pcp-") && patch.powerUses?.[k]===0 && actor?.powerUses?.[k]);
        if(!actor || !key || undoRef.current)return;
        const title=actor.name+" · 恢复 "+key.replace(/^pcp-(item:)?/,"").split("#")[0];
        beginUndo(round,turnOrder[turnIndex],title);
        snapBefore(cid);
        patchCombatant(cid,c=>({...c,powerUses:{...c.powerUses,[key]:0}}));
        pushTurnLog(title,"normal","action",turnOrder[turnIndex],{actorId:cid});
        commitUndo();
        return;
      }
      const actor = combatants.find(c=>c.cid===cid);
      const auraChange = actor && patch.hp !== undefined && actor.attacks?.some(p=>p.kind==="aura") &&
        (actor.hp > 0) !== (patch.hp > 0);
      const closing = actor && patch.effects && !patch.effects.some(e=>e.kind==="stance") && currentStance(actor);
      const escaped=actor?.conditions.includes("grabbed") && patch.conditions && !patch.conditions.includes("grabbed");
      const effectChange = escaped ? "解除擒抱" : closing ? "关闭架势「"+closing.source+"」" : "调整当前效果";
      const removalChange=patch.hp!==undefined && combatants.some(c=>c.removal && anchorId(c.removal)===cid);
      const tracksEffects = escaped || !!patch.effects || auraChange || removalChange;
      const ownUndo = tracksEffects && !undoRef.current;
      if (ownUndo) beginUndo(round,turnOrder[turnIndex],effectChange);
      if (tracksEffects) snapBefore(cid);
      patchCombatant(cid, (c) => {
        const next = { ...(patch.effects ? withAuraEffects(c,patch.effects) : c), ...patch };
        if ("rosterHidden" in patch && Object.keys(patch).length === 1) return next;
        syncBloodied(next);
        return escaped || patch.condUntil ? syncGrabDamage(next) : next;
      });
      if (ownUndo) {
        pushTurnLog(actor?.name+" · "+effectChange,"normal","action",turnOrder[turnIndex],{actorId:cid});
        commitUndo();
      }
    },
    [patchCombatant,combatants,beginUndo,round,turnOrder,turnIndex,snapBefore,pushTurnLog,pushLog,commitUndo],
  );
  /** 按 cid 扣血（批 1-9：数据栏 HP 微调共用；日志归属当前行动者） */
  const applyDamageTo = useCallback(
    (cid: string, n: number) => {
      const c = combatants.find((x) => x.cid === cid);
      const actCid = turnOrder[turnIndex];
      if (!c) return;
      beginUndo(round, actCid, c.name + " 受到伤害");
      snapBefore(cid);
      const next = { ...c };
      dealDamage(next, n);
      const changed=new Map([[cid,next]]);
      pushTurnLog(`${responseName(c)} 受到 ${n} 点伤害`, "warn", "action", actCid);
      finishResponses(respond(changed,damageResponseEvents(c,next,round,n,actCid)),()=>{
      writeResponses(changed);
      if (isDead(changed.get(cid)!)) {
        pushTurnLog(`☠ ${responseName(c)} 死亡。`, "crit", "action", actCid);
        onCombatantDied(next, "action"); // 批 4-4a-2：召唤兽死亡/召出者死亡级联移除
      }
      commitUndo();
      });
    },
    [combatants, respond,finishResponses,writeResponses,pushTurnLog, round, beginUndo, snapBefore, commitUndo, turnIndex, turnOrder, onCombatantDied],
  );
  const onApplyDamage = useCallback(
    (n: number) => {
      if (!selectedId) return;
      applyDamageTo(selectedId, n);
    },
    [applyDamageTo, selectedId],
  );
  /** 按 cid 治疗（批 1-9：数据栏 HP 微调共用） */
  const applyHealTo = useCallback(
    (cid: string, n: number) => {
      const c = combatants.find((x) => x.cid === cid);
      const actCid = turnOrder[turnIndex];
      if (!c) return;
      beginUndo(round, actCid, c.name + " 回复生命");
      snapBefore(cid);
      patchCombatant(cid, (x) => {
        const next = { ...x };
        heal(next, n);
        return next;
      });
      pushTurnLog(`${c.name} 回复 ${n} 点生命`, "normal", "action", actCid);
      commitUndo();
    },
    [combatants, patchCombatant, pushTurnLog, round, beginUndo, snapBefore, commitUndo, turnIndex, turnOrder],
  );
  const onApplyHeal = useCallback(
    (n: number) => {
      if (!selectedId) return;
      applyHealTo(selectedId, n);
    },
    [applyHealTo, selectedId],
  );
  const onUseSurge = useCallback(() => {
    if (!selectedId) return;
    const c = combatants.find((x) => x.cid === selectedId);
    const actCid = turnOrder[turnIndex];
    if (!c) return;
    beginUndo(round, actCid, c.name + " 使用回复力");
    snapBefore(selectedId);
    patchCombatant(selectedId, (x) => {
      const next = { ...x };
      useSurge(next);
      return next;
    });
    pushTurnLog(`${c.name} 花费 1 次回复力，回复 ${c.surgeValue} 点生命`, "normal", "action", actCid);
    commitUndo();
  }, [combatants, patchCombatant, pushTurnLog, selectedId, round, beginUndo, snapBefore, commitUndo, turnIndex, turnOrder]);
  const onTokenToggleCondition = useCallback(
    (cid: string, k: ConditionKey) => {
      const c = combatants.find((x) => x.cid === cid);
      const actCid = turnOrder[turnIndex];
      if (!c) return;
      beginUndo(round, actCid, c.name + " 切换状态");
      snapBefore(cid);
      patchCombatant(cid, (c0) => {
        const next = { ...c0, conditions:[...c0.conditions], condUntil:{...c0.condUntil} };
        toggleCondition(next, k);
        if (!next.conditions.includes(k)) {
          delete next.condUntil[k];
          if (next.effects?.some(e=>e.aura?.status===k)) next.effects = next.effects.filter(e=>e.aura?.status!==k);
        }
        return next;
      });
      const active = !(c.conditions ?? []).includes(k);
      pushTurnLog(`${c.name} ${active ? "获得" : "移除"}状态「${CONDITION_LABEL[k]}」。`, "normal", "action", actCid);
      commitUndo();
    },
    [combatants, patchCombatant, round, beginUndo, snapBefore, commitUndo, pushTurnLog, turnIndex, turnOrder],
  );
  const onRemove = useCallback(
    (cidArg?: string) => {
      const cid = cidArg ?? selectedId;
      if (!cid) return;
      const c = combatants.find((x) => x.cid === cid);
      if (c && !c.attacks?.some(p=>p.kind==="aura")) pushLog(`${c.name} 被移出遭遇`, "warn");
      removeCombatantNow(cid);
      if (cid === selectedId) setMovePreview(null);
    },
    [combatants, pushLog, selectedId, removeCombatantNow],
  );
  const onSetAttacks = useCallback(
    (attacks: AttackOption[]) => {
      if (!selectedId) return;
      patchCombatant(selectedId, (c) => ({ ...c, attacks }));
    },
    [patchCombatant, selectedId],
  );

  /** 右键菜单：进入「绑定召出者」模式（点召出者棋子绑定 / 点空格取消） */
  const onBindSummoner = useCallback(
    (cid: string) => {
      const c = combatants.find((x) => x.cid === cid);
      if (!c) return;
      setBindTarget(cid);
      setSelectedId(cid);
      pushLog(`请点击要绑定的召出者棋子（${c.name} 的先攻将随召出者；召出者死亡/解除召唤时自动移除）；点空格取消。`, "normal");
    },
    [combatants, pushLog],
  );

  /** 右键菜单：解除绑定（不再随召出者先攻/移除） */
  const onUnbindSummoner = useCallback(
    (cid: string) => {
      const c = combatants.find((x) => x.cid === cid);
      patchCombatant(cid, (x) => ({ ...x, summonerCid: undefined }));
      pushLog(`${c?.name ?? "该召唤兽"} 已解除绑定（不再随召出者先攻/移除）。`, "normal");
    },
    [combatants, patchCombatant, pushLog],
  );

  /** 右键菜单：解除召唤（手动移除召唤兽） */
  const onDismissSummon = useCallback(
    (cid: string) => {
      const c = combatants.find((x) => x.cid === cid);
      if (!c) return;
      if (!c.attacks?.some(p=>p.kind==="aura")) pushLog(`${c.name} 被解除召唤，离开战场。`, "warn");
      removeCombatantNow(cid);
    },
    [combatants, pushLog, removeCombatantNow],
  );

  /** 批 6f：进入「设定主人」模式（守护者 → 点主人棋子）；如守护者所述依赖外部主人，需先绑定才能自动结算。 */
  const onSetMaster = useCallback(
    (cid: string) => {
      const g = combatants.find((x) => x.cid === cid);
      if (!g) return;
      setBindMaster(cid);
      setSelectedId(cid);
      pushLog(`请点击要设为主人的棋子（${g.name} 的灵气/特性将围绕该主人结算）；点空格取消。`, "normal");
    },
    [combatants, pushLog],
  );

  /** 批 6f：清除主从绑定（改回由 DM 裁决或由他切换主人） */
  const onClearMaster = useCallback(
    (cid: string) => {
      const g = combatants.find((x) => x.cid === cid);
      patchCombatant(cid, (x) => ({ ...x, masterCid: undefined }));
      pushLog(`${g?.name ?? "该棋子"} 已解除主人绑定。`, "normal");
    },
    [combatants, patchCombatant, pushLog],
  );

  /** 批 6f：守护者的呼唤（瞬移）自动结算——守护者已绑定主人，且该威能为「瞬移/传送…邻接其主人」的移动型
   * 效果威能时，自动把守护者瞬移到其主人空间外围的第一个空邻接格；无主人 / 无可落位则返回 false（回退手动强制移动）。 */
  const autoMasterTeleport = useCallback(
    (guard: Combatant, attack: AttackOption): boolean => {
      if (guard.size !== 1 || !guard.masterCid || !guard.pos) return false;
      const master = combatants.find((c) => c.cid === guard.masterCid);
      if (!master?.pos) return false;
      const inBounds = (x: number, y: number) => x >= 0 && y >= 0 && x < mapCols && y < mapRows;
      const free: Point[] = [];
      for (let dx = -1; dx <= master.size; dx++) {
        for (let dy = -1; dy <= master.size; dy++) {
          const insideMaster = dx >= 0 && dx < master.size && dy >= 0 && dy < master.size;
          if (insideMaster) continue;
          const x = master.pos.x + dx;
          const y = master.pos.y + dy;
          if (!inBounds(x, y)) continue;
          if (obstacles.has(`${x},${y}`) || insideEdge(obstacles,x,y)) continue;
          if (occupantAt(x, y)) continue;
          free.push({ x, y });
        }
      }
      if (free.length === 0) return false;
      // 选距守护者当前位置最近的空邻接格
      free.sort((a, b) => gridDistance(guard.pos!, a) - gridDistance(guard.pos!, b));
      const dest = free[0];
      const from = guard.pos;
      const usage=powerPayment(attack,guard.powerUses,round);
      if(usage.status==="exhausted")return false;
      const powerUses=usage.count===undefined?guard.powerUses:paidUses(guard.powerUses,usage);
      beginUndo(round, guard.cid, `${guard.name} 使用【${attack.name}】`);
      snapBefore(guard.cid);
      const pay = paySlot(guard, "move");
      setCombatantPos(guard.cid, dest, guard.size);
      if (pay) writeEconomy(guard.cid, { actionBudget: pay });
      if(usage.count!==undefined)patchCombatant(guard.cid,c=>({...c,powerUses}));
      applyEnterSideEffects(guard, from, dest, { ...guard, powerUses, pos: dest, actionBudget:pay??guard.actionBudget });
      pushTurnLog(
        `${guard.name} 使用【${attack.name}】，瞬移至主人 ${master.name} 的邻接格 (${dest.x + 1},${dest.y + 1})。`,
        "normal",
        "action",
        guard.cid,
        { act: "move" },
      );
      commitUndo();
      return true;
    },
    [combatants, occupantAt, obstacles, mapCols, mapRows, round, paySlot, beginUndo, snapBefore, patchCombatant, applyEnterSideEffects, pushTurnLog, commitUndo, setCombatantPos, writeEconomy],
  );

  // ---------- 攻击瞄准 ----------
  const onPickAttack = useCallback(
    (attackerId: string, attack: AttackOption) => {
      const attacker = combatants.find((c) => c.cid === attackerId);
      if (!attacker) return;
      if(pendingAttack){pushLog("请先完成当前攻击，或从右侧使用响应。","warn");return;}
      if (!attacker.pos) {
        pushLog(`${attacker.name} 尚未放置，请先在地图上放置。`, "warn");
        return;
      }
      if (effectMove || pendingEffect) {
        pushLog("请先完成或取消当前效果。","warn");
        return;
      }
      const entry = powerEntry(attack,attacker.attacks);
      const isEffectLike = entry.kind !== "attack" && entry.kind !== "reference" && entry.kind!=="targetEffect";
      if (entry.kind === "reference") attack = entry.attack;
      const review = (reason:string) => window.alert(attacker.rosterHidden
        ? "请 DM 核对隐藏卡片原文并裁决，未消耗动作或次数。"
        : ["【"+attack.name+"】",attack.effectText,reason,"请 DM 按原文裁决，未消耗动作或次数。"].filter(Boolean).join("\n"));
      if (entry.kind === "review" && (attack.multiRefs !== undefined || attack.segmentOptions || attack.movingAttack)) {
        review(entry.reason);
        return;
      }
      const {unmet}=checkRequirements(attacker,attack,combatants);
      if (unmet.length) {
        review("发动前提未满足，使用者必须"+unmet.join("、")+"。");
        return;
      }
      if (attack.requiresBloodied && !isBloodied(attacker)) {
        review("发动前提未满足，使用者必须处于重伤。");
        return;
      }
      if (!settings.manualMode && attack.monsterSource && attack.coverage==="manual" && entry.kind==="reference") {
        review("引用攻击未能整项核准，需 DM 裁决。");
        return;
      }
      if(teleportMode?.power || teleportMode?.sequence){pushLog("请先选择移动落点，或右键取消。","warn");return;}
      const slot = actionSlotOf(attack.kind);
      // P0-6：状态约束动作入口（震慑/无助/失去意识/石化/支配不能行动）
      if (slot && !settings.manualMode) {
        const gate = canAct(attacker);
        if (!gate.ok) {
          pushLog(`${attacker.name} ${gate.reason}，无法使用【${attack.name}】。`, "warn");
          return;
        }
        if (maxActionsPerTurn(attacker) <= 1 && !settings.auto.turn.actionBudget) {
          pushLog(`${attacker.name} 处于晕眩：本回合只能做一个动作（动作预算已关闭，请 DM 手动限制）。`, "warn");
        }
      }
      if (attacker.kind === "monster" && attack.kind === "trait") return;
      const payment = powerPayment(attack,attacker.powerUses,round);
      if (payment.status === "exhausted") {
        pushLog("【"+attack.name+"】"+(payment.scope==="round"?"本轮次数已用尽。":"威能次数已用尽或无效。"),"warn");
        return;
      }
      if (attack.usageReview && !settings.manualMode) {
        window.alert(attacker.rosterHidden ? "请 DM 核对隐藏卡片的使用限制，改用手动模式裁决。"
          : attack.usageReview+"\n请改用手动模式裁决，尚未消耗动作或次数。");
        return;
      }
      if (attack.monsterSource && /被.+擒抱/.test(attack.target) && !settings.manualMode &&
          !window.confirm((attacker.rosterHidden ? "请核对隐藏卡片的目标条件" : "目标须为"+attack.target)
            +"。请 DM 确认擒抱关系，确认后瞄准。")) return;
      // 批 3-3a：动作预算预检——动作型威能（标准/移动/次要）在当前行动者且开关开启时校验；灵气高亮是查看不消耗
      if (
        slot &&
        !(entry.kind==="form" && slot==="free") &&
        !(isEffectLike && auraRadius(attack.range) !== null) &&
        attacker.cid === turnOrder[turnIndex] &&
        settings.auto.turn.actionBudget &&
        !canSpendAction(attacker.actionBudget ?? freshActionBudget(), slot)
      ) {
        pushLog(`${attacker.name} 已无可用${ACTION_SLOT_LABEL[slot]}动作（动作预算用尽）。`, "warn");
        return;
      }
      if (attack.primary && (settings.manualMode || !attack.primary.onHit)) {
        const scope=attack.primary.fixedAbility ? "此威能的攻击属性一经选定便不能更改。请 DM 核对角色已选属性，按该属性手动处理攻击和伤害。"+(settings.manualMode?"":"请切换到手动模式裁决。") :
          attack.primary.levelDamage ? "请 DM 核对角色等级与伤害条件，按原文手动处理检定、伤害与附效。"+(settings.manualMode?"":"请切换到手动模式裁决。") :
          settings.manualMode || attack.attack===null ? "请 DM 按原文处理各段检定与费用。" :
          "仅提供主攻击检定。请 DM 核对主段数值、特殊条件与附效，按原文另行处理效果栏、次攻击、目标及费用。";
        if(!window.confirm(scope+(attacker.rosterHidden?"":"\n"+attack.effectText)))return;
        if(attack.attack===null && !settings.manualMode){
          pushLog(attack.primary.levelDamage ? "请核对等级伤害并切换手动模式裁决。" :
            attack.primary.fixedAbility ? "请核对已选属性并切换手动模式裁决。" : "主攻击的属性或攻击者不明确，请切换手动模式裁决。","warn");
          return;
        }
      }
      if (attack.triggerAction && (entry.kind !== "review" || attack.key.startsWith("pcp-"))) {
        const cost = triggeredCost(attack);
        if (!settings.manualMode && (cost==="immediate" || cost==="opportunity") &&
            (attackerId===turnOrder[turnIndex] || !canAct(attacker).ok || attacker.conditions.includes("dazed"))) {
          pushLog("自己的回合、晕眩或无法行动时不能使用即时或借机动作。","warn");
          return;
        }
        if (!settings.manualMode && settings.auto.turn.actionBudget && cost &&
            !canSpendAction(attacker.actionBudget,cost)) {
          pushLog("本次所需的动作额度已用尽。","warn");
          return;
        }
        // ACT-01～08：DM 确认实际事件与窗口，未确认不进入瞄准、不扣费。
        const timing = /打断|中断|借机/.test(attack.triggerAction) ? "触发事件完成前" :
          /反应/.test(attack.triggerAction) ? "触发事件完成后" : "按原文判定时点";
        const details = attacker.rosterHidden ? "请核对隐藏卡片原文" :
          [attack.name,attack.freq,attack.effectText].filter(Boolean).join("\n");
        if (!window.confirm([attack.triggerAction+" · "+timing,details,
          "请 DM 确认触发条件、目标和使用限制。额外费用、特殊时序及未支持的效果需手动处理。确认后瞄准。"].join("\n"))) return;
      }
      // 效果型（特性/灵气等无攻击动作，attack=null 且非召唤兽加成）：
      // 不进入「地图点目标」瞄准流；灵气带上半径并在地图高亮，其余仅展示描述。
      if(isEffectLike && entry.kind!=="movingAttack" && attack.key.startsWith("pcp-")){
        setAim(null);setAimOrigin(null);setAimSel([]);setAimArea(null);
        setMovePreview(null);setPendingPlace(null);setSceneToolState(null);setSelectedId(attackerId);
        if(parseRange(attack.range).type==="none" || attack.range==="自身"){
          setPendingAttack({attackerId,attack,targetIds:[attackerId],manualDamage:"0",rangeText:attack.range,forced:false});
        }else{
          setAim({attackerId,attack});
          pushLog("【"+attack.name+"】请在地图上选择效果目标。","normal");
        }
        return;
      }
      if (isEffectLike) {
        // 保留灵气、区域与传送的专用入口。
        setAim(null);
        setAimOrigin(null);
        setAimSel([]);
        setAimArea(null);
        setMovePreview(null);
        setPendingPlace(null);
        setSceneToolState(null);
        setSelectedId(attackerId);
        if (entry.kind==="form") {
          if (entry.form.review && !canAdjudicateDuration(entry.form)) {
            review(entry.form.review.join("\n"));return;
          }
          if (attacker.rosterHidden || phase!=="action" || attackerId!==turnOrder[turnIndex] ||
              pendingOA || moveSessionRef.current || undoRef.current || !canAct(attacker).ok) {
            review("请在自身回合的行动阶段核对发动资格。");return;
          }
          setFormRequest({actor:attacker,power:attack,rule:entry.form});
          return;
        }
        if (entry.kind==="recipients" && !manual) {
          const choices=recipients(attacker,entry.rule,combatants,obstacles);
          if (!choices.length) {pushLog(attack.grant?"范围内没有可选的受令者。":"范围内没有符合条件的目标。","warn");return;}
          settleAttack(attacker,attack,choices.map(c=>c.cid),attack.range+" · 选择"+attack.target);
          return;
        }
        if (entry.kind==="movingAttack") {
          const limit=moveLimit(attacker,entry.move);
          if (manual || phase!=="action" || attackerId!==turnOrder[turnIndex] || pendingOA ||
              moveSessionRef.current || undoRef.current || !Number.isSafeInteger(limit) || limit<1 || !entry.move.attacks.length) {
            review("请在自身回合的自动结算行动阶段使用，并核对移动力和攻击方式。");return;
          }
          setAuraView(null);
          setWaypoint({cid:attackerId,power:attack,journey:{limit,spent:0,attempts:[],attacked:false}});
          return;
        }
        if (entry.kind==="selfMove") {
          if (manual || phase!=="action" || attackerId!==turnOrder[turnIndex] || pendingOA ||
              moveSessionRef.current || undoRef.current) {
            review("仅在自身回合的自动结算行动阶段可选格。");
            return;
          }
          const {distance,kind} = entry.move;
          const label = "【"+attack.name+"】"+(kind==="shift"?"快步":"瞬移")+"落点（"+distance+" 格内，右键取消）";
          setAuraView(null);
          setTeleportMode({cid:attackerId,range:distance,power:{attack,round,origin:attacker.pos}});
          const cells = burstCells(attacker.pos,Math.min(distance,Math.max(mapCols,mapRows)),mapCols,mapRows);
          setAimArea({cells,label,teleport:true});
          pushLog(label,"normal");
          return;
        }
        const r = auraRadius(attack.range);
        if (r !== null) {
          // 再次点击同一灵气 → 关闭高亮
          setAuraView((prev) =>
            prev && prev.attackerId === attackerId && prev.attack.key === attack.key
              ? null
              : { attackerId, attack, radius: r },
          );
          pushLog(`【${attack.name}】灵气半径 ${r} 格。${attack.effectText ? " " + attack.effectText : ""}`, "normal");
        } else {
          // 批 2b-4：效果型威能射程为「区域N…」或「区域N墙M」→ 直接进入放置模式（无攻击骰，无需瞄准目标）
          const wallMatch = attack.range.match(/区域(\d+)墙(\d+)/);
          const zonePr = parseRange(attack.range);
          if (wallMatch || zonePr.type === "area") {
            setZoneBuild({ kind: wallMatch ? "wall" : "zone", attackerId, attack, seq: [] });
            setInvalidZoneCell(null);
            pushLog(
              `【${attack.name}】进入放置模式：${wallMatch ? "连续点击地图塑形墙体（≥2 格），点「完成」落地" : "点击地图选择区域中心（距离+效果线校验），点「完成」落地"}。`,
              "normal",
            );
            return;
          }
          setAuraView(null);
          // 批 6f：守护者的呼唤（瞬移）——守卫已绑定主人且该威能为「瞬移/传送…邻接其主人」→ 自动落位
          const isMasterTeleport = attack.kind === "move" && /主人/.test(`${attack.effectText ?? ""}${attack.name ?? ""}`) && /瞬移|传送/.test(attack.effectText ?? "");
          if (isMasterTeleport) {
            if (attacker.masterCid && autoMasterTeleport(attacker, attack)) {
              setPendingEffect(null);
              return;
            }
            if (!attacker.masterCid) {
              pushLog(`【${attack.name}】需先为该守护者指定主人（右键 → 设定主人）才能自动结算；将回退手动移动。`, "warn");
            } else {
              pushLog(`【${attack.name}】主人周围暂无空邻接格，请手动裁决。`, "warn");
            }
          }
          // P1-4：通用传送落点模式（范围内空格、不引发借机、不走路径）
          const tpSpec = (attack.effectSpecs ?? []).find((s) => s.kind === "teleport");
          // 怪物描述中的局部传送标注不能授权使用者自行选格。
          if (tpSpec && attack.monsterSource) { review("请核对传送对象、条件和附加效果。"); return; }
          if (tpSpec) {
            startTeleport(attacker, tpSpec.value && tpSpec.value > 0 ? tpSpec.value : 5);
            setPendingEffect(null);
            return;
          }
          if (entry.kind !== "move") {
            review(entry.kind === "review" ? entry.reason : "");
            return;
          }
          // 只有已识别的推、拉、滑进入强制移动。
          setEffectMove({ attackerId, attack, moved: [], mover: null, origPts: {} });
          setPendingEffect(null);
          pushLog(`【${attack.name}】进入强制移动：点要移动的目标棋子，再点其直线合法落点（可逐个移多个）；完成后点「结算效果」。`, "normal");
        }
        return;
      }
      if (attack.shiftBefore && !manual) {
        if (attackerId!==turnOrder[turnIndex] || phase!=="action" || !confirmRequirements(attacker,attack)) {
          review("请核对前置快步的行动资格。");return;
        }
        setAim(null);
        setAimSel([]);
        setTeleportMode({cid:attackerId,range:attack.shiftBefore,power:{attack,round,origin:attacker.pos}});
        setAimArea({cells:burstCells(attacker.pos,attack.shiftBefore,mapCols,mapRows),teleport:true,
          label:"先选快步落点，再选攻击目标。右键取消"});
        return;
      }
      if (attack.charge) {
        const replacement=replacementCharge(attack,attacker.attacks);
        if (!replacement) {review("无法唯一确定冲锋替代攻击。");return;}
        attack=replacement;
      }
      setAim({ attackerId, attack });
      setPendingEffect(null);
      setEffectMove(null);
      setAimOrigin(null);
      setAimSel([]);
      setAimArea(null);
      setSelectedId(attackerId);
      setMovePreview(null);
      setPendingPlace(null);
      setSceneToolState(null);
      if (aimTargetSpec(attack).perSegment) {
        pushLog(`【${attack.name}】${attacker.rosterHidden ? "" : attack.effectText} 请按攻击段序点击目标。`, "normal");
      } else {
        pushLog(`选中威能【${attack.name}】：在地图上点击目标（点击攻击者自身可取消瞄准）。`, "normal");
      }
    },
    [pendingAttack, pendingEffect, effectMove, combatants, pushLog, turnOrder, turnIndex, round, settings, autoMasterTeleport, startTeleport,teleportMode,manual,phase,pendingOA,mapCols,mapRows,obstacles,settleAttack,confirmRequirements],
  );

  // ---------- 批 3-3b：基础动作（移动动作/标准动作快捷入口，顶栏动作槽旁按钮组触发） ----------

  /** 起身（移动动作）：移除倒地 */
  const onActionStand = useCallback(() => {
    const cur = combatants.find((c) => c.cid === turnOrder[turnIndex]);
    if (!cur) return;
    const gate = canAct(cur);
    if (!gate.ok) { pushLog(`${cur.name} ${gate.reason}，无法起身。`, "warn"); return; }
    if (prohibited(cur,"stand")) { pushLog("当前不能起身。","warn"); return; }
    if (!cur.conditions.includes("prone")) { pushLog(`${cur.name} 并未倒地，无需起身。`, "warn"); return; }
    if (settings.auto.turn.actionBudget && !canSpendAction(cur.actionBudget ?? freshActionBudget(), "move")) {
      pushLog(`${cur.name} 已无可用移动动作（起身）。`, "warn"); return;
    }
    beginUndo(round, cur.cid, `${cur.name} 起身`);
    snapBefore(cur.cid);
    const pay = paySlot(cur, "move");
    if (pay) writeEconomy(cur.cid, { actionBudget: pay });
    commitActionAura(cur,"move",after=>{
      if (after.hp>0) {
        patchCombatant(cur.cid,x=>({...x,conditions:x.conditions.filter(k=>k!=="prone")}));
        pushTurnLog(`${cur.name} 起身站立。`, "normal", "action", cur.cid, { act: "move" });
      }
      commitUndo();
    });
  }, [combatants, turnOrder, turnIndex, settings.auto.turn.actionBudget, paySlot, pushLog, pushTurnLog, round, beginUndo, snapBefore, patchCombatant, commitUndo, writeEconomy,commitActionAura]);

  /** 卧倒（次要动作）：主动倒地 */
  const onActionProne = useCallback(() => {
    const cur = combatants.find((c) => c.cid === turnOrder[turnIndex]);
    if (!cur) return;
    const gate = canAct(cur);
    if (!gate.ok) { pushLog(`${cur.name} ${gate.reason}，无法卧倒。`, "warn"); return; }
    if (cur.conditions.includes("prone")) { pushLog(`${cur.name} 已倒地。`, "warn"); return; }
    if (settings.auto.turn.actionBudget && !canSpendAction(cur.actionBudget ?? freshActionBudget(), "minor")) {
      pushLog(`${cur.name} 已无可用次要动作（卧倒）。`, "warn"); return;
    }
    beginUndo(round, cur.cid, `${cur.name} 卧倒`);
    snapBefore(cur.cid);
    const pay = paySlot(cur, "minor");
    if (pay) writeEconomy(cur.cid, { actionBudget: pay });
    patchCombatant(cur.cid, (x) => ({
      ...x,
      conditions: [...x.conditions, "prone"],
    }));
    pushTurnLog(`${cur.name} 卧倒。`, "normal", "action", cur.cid, { act: "minor" });
    commitUndo();
  }, [combatants, turnOrder, turnIndex, settings.auto.turn.actionBudget, paySlot, pushLog, pushTurnLog, round, beginUndo, snapBefore, patchCombatant, commitUndo, writeEconomy]);

  /** 全防御（标准动作）：所有防御 +2 直到下回合开始 */
  const onActionDefend = useCallback(() => {
    const cur = combatants.find((c) => c.cid === turnOrder[turnIndex]);
    if (!cur) return;
    const gate = canAct(cur);
    if (!gate.ok) { pushLog(`${cur.name} ${gate.reason}，无法全防御。`, "warn"); return; }
    if (settings.auto.turn.actionBudget && !canSpendAction(cur.actionBudget ?? freshActionBudget(), "standard")) {
      pushLog(`${cur.name} 已无可用标准动作（全防御）。`, "warn"); return;
    }
    beginUndo(round, cur.cid, `${cur.name} 全防御`);
    snapBefore(cur.cid);
    const pay = paySlot(cur, "standard");
    if (pay) writeEconomy(cur.cid, { actionBudget: pay });
    commitActionAura(cur,"standard",after=>{
      if (after.hp>0) {
        patchCombatant(cur.cid, (x) => addEffect(x, {
          kind: "buff",
          label: "全防御",
          source: "全防御",
          duration: "直到下回合开始",
          untilNextTurn: true,
          defMods: { ac: 2, fort: 2, ref: 2, will: 2 },
        }));
        pushTurnLog(`${cur.name} 全防御：AC/强韧/反射/意志 +2 直到下回合开始。`, "normal", "action", cur.cid, { act: "standard" });
      }
      commitUndo();
    });
  }, [combatants, turnOrder, turnIndex, settings.auto.turn.actionBudget, paySlot, pushLog, pushTurnLog, round, beginUndo, snapBefore, patchCombatant, commitUndo, writeEconomy,commitActionAura]);

  /** 回气（标准动作，每遭遇一次）：花费 1 回复力回血 + 所有防御 +2 直到下回合开始 */
  const onActionWind = useCallback(() => {
    const cur = combatants.find((c) => c.cid === turnOrder[turnIndex]);
    if (!cur) return;
    const gate = canAct(cur);
    if (!gate.ok) { pushLog(`${cur.name} ${gate.reason}，无法回气。`, "warn"); return; }
    if (cur.secondWindUsed) { pushLog(`${cur.name} 本遭遇已用过回气（短休息或长休息后恢复）。`, "warn"); return; }
    if ((cur.surgesLeft ?? 0) <= 0) { pushLog(`${cur.name} 没有可用的回复力。`, "warn"); return; }
    if (settings.auto.turn.actionBudget && !canSpendAction(cur.actionBudget ?? freshActionBudget(), "standard")) {
      pushLog(`${cur.name} 已无可用标准动作（回气）。`, "warn"); return;
    }
    beginUndo(round, cur.cid, `${cur.name} 回气`);
    snapBefore(cur.cid);
    const pay = paySlot(cur, "standard");
    if (pay) writeEconomy(cur.cid, { actionBudget: pay });
    commitActionAura(cur,"standard",after=>{
      if (after.hp>0) {
        patchCombatant(cur.cid, (x) => {
          const base = { ...x, secondWindUsed: true };
          useSurge(base);
          return addEffect(base, {
            kind: "buff",
            label: "回气",
            source: "回气",
            duration: "直到下回合开始",
            untilNextTurn: true,
            defMods: { ac: 2, fort: 2, ref: 2, will: 2 },
          });
        });
        pushTurnLog(`${cur.name} 回气：花费 1 次回复力，回复 ${cur.surgeValue} 点生命；AC/强韧/反射/意志 +2 直到下回合开始。`, "normal", "action", cur.cid, { act: "standard" });
      }
      commitUndo();
    });
  }, [combatants, turnOrder, turnIndex, settings.auto.turn.actionBudget, paySlot, pushLog, pushTurnLog, round, beginUndo, snapBefore, patchCombatant, commitUndo, writeEconomy,commitActionAura]);

  /** 奔跑（移动动作）：挂「奔跑」效果（速度 +2、攻击骰 -5、提供战斗优势，直到下回合开始），随后拖拽移动落子时扣移动动作 */
  const onActionRun = useCallback(() => {
    const cur = combatants.find((c) => c.cid === turnOrder[turnIndex]);
    if (!cur) return;
    const gate = canMove(cur);
    if (!gate.ok) { pushLog(`${cur.name} ${gate.reason}，无法奔跑。`, "warn"); return; }
    if (settings.auto.turn.actionBudget && !canSpendAction(cur.actionBudget ?? freshActionBudget(), "move")) {
      pushLog(`${cur.name} 已无可用移动动作（奔跑）。`, "warn"); return;
    }
    beginUndo(round, cur.cid, `${cur.name} 奔跑`);
    snapBefore(cur.cid);
    patchCombatant(cur.cid, (x) => addEffect(x, {
      kind: "buff",
      label: "奔跑",
      source: "奔跑",
      duration: "直到下回合开始",
      untilNextTurn: true,
      runSpeed: true,
      grantCA: true,
    }));
    pushTurnLog(`${cur.name} 开始奔跑：速度 +2、攻击骰 -5、对敌提供战斗优势（直到下回合开始）。长按拖拽移动棋子完成奔跑移动。`, "normal", "action", cur.cid, { act: "move" });
    commitUndo();
    setSelectedId(cur.cid);
  }, [combatants, turnOrder, turnIndex, settings.auto.turn.actionBudget, pushLog, pushTurnLog, round, beginUndo, snapBefore, patchCombatant, commitUndo, setSelectedId]);

  /** 基本攻击（标准动作）：直接进入瞄准（预算由 onPickAttack 检查并扣除） */
  const onActionBasic = useCallback(() => {
    const cur = combatants.find((c) => c.cid === turnOrder[turnIndex]);
    if (!cur || !cur.pos) { pushLog("当前行动者未放置。", "warn"); return; }
    if (cur.kind==="pc" && !cur.attacks.length) { pushLog("未装备武器，请从角色详情选择法器威能。","warn"); return; }
    onPickAttack(cur.cid, basicAttackOf(cur));
  }, [combatants, turnOrder, turnIndex, onPickAttack, pushLog]);

  /** 冲撞（标准动作）：进入瞄准，选邻接目标后力量 vs 强韧，命中推离 1 格（预算由 onPickAttack 检查） */
  const onActionRush = useCallback(() => {
    const cur = combatants.find((c) => c.cid === turnOrder[turnIndex]);
    if (!cur || !cur.pos) { pushLog("当前行动者未放置。", "warn"); return; }
    onPickAttack(cur.cid, rushAttackOf(cur));
  }, [combatants, turnOrder, turnIndex, onPickAttack, pushLog]);

  /** 冲锋移动与攻击共用一次标准动作。 */
  const onActionCharge = useCallback((rush=false) => {
    if(pendingAttack || pendingOA || moveSessionRef.current){pushLog("请先完成当前动作。","warn");return;}
    const cur = combatants.find((c) => c.cid === turnOrder[turnIndex]);
    if (!cur || !cur.pos) { pushLog("当前行动者未放置。", "warn"); return; }
    if (!rush && cur.kind==="pc" && !cur.attacks.some(a=>a.range.startsWith("近战"))) { pushLog("没有可用的近战基本攻击，可切换为冲撞。","warn");rush=true; }
    const gate = canMove(cur);
    if (!gate.ok) { pushLog(`${cur.name} ${gate.reason}，无法冲锋。`, "warn"); return; }
    if (settings.auto.turn.actionBudget && !canSpendAction(cur.actionBudget ?? freshActionBudget(), "standard")) {
      pushLog(`${cur.name} 已无可用标准动作（冲锋）。`, "warn"); return;
    }
    setSceneToolState(null);setPendingPlace(null);
    setAim({ attackerId: cur.cid, attack: chargeAttackOf(cur,rush) });
    setAimOrigin(null);
    setAimSel([]);
    setAimArea(null);
    setPendingEffect(null);
    setEffectMove(null);
    setMovePreview(null);
    setSelectedId(cur.cid);
    pushLog("【冲锋】选择目标，至少移动两格并逐格靠近。攻击骰 +1，之后本回合只能做自由动作。","normal");
  }, [combatants, turnOrder, turnIndex, settings.auto.turn.actionBudget, pushLog, setSelectedId,pendingAttack,pendingOA]);

  /** 行动点（批 3-3c）：每回合一次，花费 1 点获得一个额外标准动作（动作槽刷新为可用） */
  const onSpendActionPoint = useCallback(() => {
    const cur = combatants.find((c) => c.cid === turnOrder[turnIndex]);
    if (!cur) return;
    // P1-3：行动点自动管理开关（关闭时由 DM 手动调整动作预算）
    if (!settings.auto.resource.actionPoint) {
      pushLog("行动点自动管理已关闭：请在棋子栏手动调整动作预算。", "warn");
      return;
    }
    const gate = canAct(cur);
    if (!gate.ok) { pushLog(`${cur.name} ${gate.reason}，无法使用行动点。`, "warn"); return; }
    if (cur.apUsedThisRound) { pushLog(`${cur.name} 本回合已使用过行动点（每回合最多一次）。`, "warn"); return; }
    if ((cur.actionPoints ?? 0) <= 0) { pushLog(`${cur.name} 没有可用的行动点。`, "warn"); return; }
    beginUndo(round, cur.cid, `${cur.name} 花费行动点`);
    snapBefore(cur.cid);
    writeEconomy(cur.cid, {
      actionPoints: (cur.actionPoints ?? 0) - 1,
      apUsedThisRound: true,
      ...(settings.auto.turn.actionBudget
        ? { actionBudget: { ...(cur.actionBudget ?? freshActionBudget()), standard: true } }
        : {}),
    });
    pushTurnLog(`${cur.name} 花费 1 点行动点，获得一个额外标准动作。`, "normal", "action", cur.cid);
    commitUndo();
  }, [combatants, turnOrder, turnIndex, round, beginUndo, snapBefore, commitUndo, pushTurnLog, settings.auto.turn.actionBudget, settings.auto.resource.actionPoint, pushLog, writeEconomy]);

  /** 基础动作按钮组调度器（右键菜单/顶栏用，批 3-3b）：按动作类型分派到具体处理器 */
  const onAction = useCallback(
    (kind: BattleActionKind) => {
      switch (kind) {
        case "basic":
          return onActionBasic();
        case "run":
          return onActionRun();
        case "stand":
          return onActionStand();
        case "prone":
          return onActionProne();
        case "defend":
          return onActionDefend();
        case "wind":
          return onActionWind();
        case "chargeRush":
          return onActionCharge(true);
        case "charge":
          return onActionCharge();
        case "rush":
          return onActionRush();
      }
    },
    [onActionBasic, onActionRun, onActionStand, onActionProne, onActionDefend, onActionWind, onActionCharge, onActionRush],
  );

  // ---------- 批 4b-1：右键菜单「效果」——持续伤害/挂载效果的增删 ----------
  const onRemoveOngoing = useCallback(
    (cid: string, index: number) => {
      const c = combatants.find((x) => x.cid === cid);
      if (!c || !c.ongoingDamage?.[index]) return;
      beginUndo(round, turnOrder[turnIndex], `${c.name} 移除持续伤害`);
      snapBefore(cid);
      const od = c.ongoingDamage[index];
      patchCombatant(cid, x=>removeOngoing(x,index));
      pushTurnLog(`${c.name} 移除了持续伤害：${od.type ?? "无类型"} ${od.value}。`, "normal", "action", cid);
      commitUndo();
    },
    [combatants, round, turnOrder, turnIndex, beginUndo, snapBefore, patchCombatant, pushTurnLog, commitUndo],
  );

  const onAddOngoing = useCallback(
    (cid: string, od: OngoingDamage) => {
      const c = combatants.find((x) => x.cid === cid);
      if (!c) return;
      beginUndo(round, turnOrder[turnIndex], `${c.name} 附加持续伤害`);
      snapBefore(cid);
      patchCombatant(cid, (x) => {
        const next = { ...x };
        addOngoingDamage(next, od);
        return next;
      });
      pushTurnLog(
        `${c.name} 附加持续伤害：${od.type ?? "无类型"} ${od.value}（${od.saveOn === "start" ? "回合开始" : "回合结束"}豁免终止）。`,
        "warn",
        "action",
        cid,
      );
      commitUndo();
    },
    [combatants, round, turnOrder, turnIndex, beginUndo, snapBefore, patchCombatant, pushTurnLog, commitUndo],
  );

  const onRemoveEffect = useCallback(
    (cid: string, index: number) => {
      const c = combatants.find((x) => x.cid === cid);
      if (!c || !c.effects?.[index]) return;
      if (c.effects[index].form?.insightDC && !c.rosterHidden) {
        setDisguise({actor:c,index});return;
      }
      beginUndo(round, turnOrder[turnIndex], `${c.name} 移除效果`);
      snapBefore(cid);
      const eff = c.effects[index];
      patchCombatant(cid, (x) => withAuraEffects(x,withoutEffectAt(x,index)));
      pushTurnLog(`${c.name} 移除了${eff.kind === "note" ? "备注" : "效果"}：${eff.label}${eff.source ? `（${eff.source}）` : ""}。`, "normal", "action", cid);
      commitUndo();
    },
    [combatants, round, turnOrder, turnIndex, beginUndo, snapBefore, patchCombatant, pushTurnLog, commitUndo],
  );

  /** 右键菜单「插入备注」：备注作为一条 kind=other 的效果挂到棋子，展示位置与普通效果一致。 */
  const onAddNote = useCallback(
    (cid: string, text: string) => {
      const content = text.replace(/\s+/g, " ").trim();
      if (!content) return;
      const c = combatants.find((x) => x.cid === cid);
      if (!c) return;
      beginUndo(round, turnOrder[turnIndex], `${c.name} 插入备注`);
      snapBefore(cid);
      patchCombatant(cid, (x) => ({
        ...x,
        effects: [...(x.effects ?? []), { kind: "note", label: content, source: "备注", raw: content }],
      }));
      commitUndo();
    },
    [combatants, round, turnOrder, turnIndex, beginUndo, snapBefore, patchCombatant, commitUndo],
  );

  const cancelAim = useCallback(() => {
    if (teleportMode?.sequence) {
      if (startOrderPrompt || !window.confirm("保留已结算的费用、伤害和移动，剩余瞬移与附效交 DM 裁决？")) return;
      pushLog("剩余瞬移和附效未执行，请 DM 核对原文。","warn");
      commitUndo();
    }
    setAim(null);
    setAimOrigin(null);
    setAimSel([]);
    setAimArea(null);
    setMovePreview(null);
    setAuraView(null);
    setTeleportMode(null);
  }, [teleportMode,startOrderPrompt,commitUndo,pushLog]);

  const clearEncounter = useCallback(() => {
    setGrants([]);
    setEndingGrant(false);
    setCombatants([]);
    // 世界账本一并清空：角色位置、行动经济、回合指针
    updateWorld((w) => setTurn(clearEconomy(clearCharacterPositions(w)), { order: [], index: 0, round: 1 }));
    setSelectedId(null);
    setMovePreview(null);
    setPendingPlace(null);
    setPendingAttack(null);
    setAim(null);
    setAimOrigin(null);
    setAimSel([]);
    setAimArea(null);
    setAuraView(null);
    setTeleportMode(null);
    setPendingEffect(null);
    setEffectMove(null);
    setObstacles(new Set());
    setDifficult(new Set());
    setFog({});
    setWater(new Set());
    setChasm(new Set());
    setTraps(new Set());
    setColorNotes({});
    setWallPalette({});
    setMapTexts([]);
    setCellColors({}); // 涂色图层随遭遇清空
    setObjects({}); // 批 4-4a-3：物体目标随遭遇清空
    setZones([]); // 批 2-2b：区域效果/墙随遭遇清空
    setSceneToolState(null);
    bgSeq.current++; // 使进行中的背景图异步加载失效
    setMapBg(null);
    setMapBgKey(null); // 已封存的遭遇可能仍引用这张图片
    setMapBgAlign({ offsetX: 0, offsetY: 0, scale: 1, baseW: 20 * CELL });
    setMapBgDlg(false);
    setLog([]);
    // 新地图在确定先攻前不记录任何信息：关闭记录并清空上一场的诊断日志
    battleRecordEnabledRef.current = false;
    resetDiagLog();
    // 遭遇流节点与撤回栈随遭遇一起清空，避免旧时间线/旧快照残留
    setBranches([]);
    setFlowNodes([]);
    flowNodeSeqRef.current = 0;
    setLineage({encounter:crypto.randomUUID(),branch:crypto.randomUUID()});
    setUndoStack([]);
    undoSeqRef.current = 0;
    undoRef.current = null;
    setCurrentEnc(null);
  }, [updateWorld]);

  // ---------- 场景画笔切换 ----------
  const setSceneTool = useCallback(
    (tool: TerrainTool) => {
      setSceneToolState(tool);
      setMovePreview(null);
      setPendingPlace(null);
      setSelectedId(null);
    },
    [],
  );

  const setMapSize = useCallback((cols: number, rows: number) => {
    setMapCols(cols);
    setMapRows(rows);
  }, []);

  // ---------- 遭遇阶段切换（管理 ⇄ 进行） ----------
  // 管理阶段：封存后进入，中心显示遭遇地图缩略图；点击缩略图 / 创建地图 进入进行阶段
  const createMap = useCallback(() => {
    clearEncounter();
    setStage("run");
  }, [clearEncounter]);

  // ---------- 地图背景图导入（导入地图） ----------
  /** 图片真正读出来以后补正自然宽高比：老存档缺 aspect、或旋转时图片还没加载完，
      旋转后的背景图会按正方形估算而错位，这里用真实尺寸补上（已有正确值则不动） */
  const backfillBgAspect = useCallback((dataUrl: string) => {
    void imageSizeOf(dataUrl)
      .then(({ naturalWidth, naturalHeight }) => {
        if (!(naturalWidth > 0) || !(naturalHeight > 0)) return;
        const aspect = naturalHeight / naturalWidth;
        setMapBgAlign((prev) => (prev.aspect && prev.aspect > 0 ? prev : { ...prev, aspect }));
      })
      .catch(() => {});
  }, []);

  /** 从 IndexedDB 恢复背景图（按缓存键），带竞态守卫：导入/加载/清空都会自增 bgSeq，旧请求结果丢弃 */
  const loadMapBg = useCallback(
    (key: string) => {
      const seq = ++bgSeq.current;
      setMapBg(null);
      cacheGetImage(key).then((d) => {
        if (seq !== bgSeq.current) return;
        setMapBg(d ?? null);
        if (d) backfillBgAspect(d);
        else pushLog("未能读取地图背景图。请检查本地存档或导入含原图的遭遇文件。", "warn");
      });
    },
    [backfillBgAspect, pushLog],
  );

  /** 读取图片文件并导入为地图背景：压缩 → 缓存 IndexedDB → 清空遭遇 → 进入进行阶段并打开对齐面板 */
  const importMapBg = useCallback(
    async (file: File) => {
      if (!file.type.startsWith("image/")) {
        pushLog("导入失败：请选择图片文件。", "warn");
        return;
      }
      let dataUrl: string;
      try {
        dataUrl = await readFileAsDataUrl(file);
      } catch {
        pushLog("导入失败：无法读取该图片。", "warn");
        return;
      }
      // 压缩到预算内（JPEG 重编码会把 PNG 透明压成黑底，地图图片通常可接受）；失败回退原图
      try {
        dataUrl = await compressDataUrlToBudget(dataUrl, 2 * 1024 * 1024, { maxDim: 2400 });
      } catch {
        /* 压缩失败：尝试用原图 */
      }
      // 自适应初始缩放：图片宽度对齐当前网格宽度；同时记录自然宽高比（旋转地图时按可视外框换算）
      let scale = 1;
      let aspect = 1;
      try {
        const { naturalWidth, naturalHeight } = await imageSizeOf(dataUrl);
        scale = naturalWidth > 0 ? naturalWidth / (mapCols * CELL) : 1;
        aspect = naturalWidth > 0 ? naturalHeight / naturalWidth : 1;
      } catch {
        /* 读不到尺寸则保持 1 */
      }
      const key = "mapbg-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      try {
        await cachePutImage(key, dataUrl);
      } catch {
        pushLog("图片缓存失败：背景仅在本次会话有效。", "warn");
      }
      bgSeq.current++;
      // 管理页导入会创建新遭遇。进行中的遭遇只添加背景，保留棋子、场景和撤回栈。
      if (stage === "manage") clearEncounter();
      setMapBg(dataUrl);
      setMapBgKey(key);
      setMapBgAlign({ offsetX: 0, offsetY: 0, scale, baseW: mapCols * CELL, aspect, rotation: 0 }); // baseW = 当前网格宽度：正常导入下 渲染宽度=网格宽
      setStage("run");
      setMapBgDlg(true);
      setMapBgCalib(true); // 导入后直接进入框选校准：框选印刷网格的一个方格即自动贴合
      pushLog("已导入地图背景图：请框选印刷网格的一个方格校准，再用滑块微调。", "normal");
    },
    [stage, clearEncounter, mapCols, pushLog],
  );

  /** 移除地图背景图（仅解除当前遭遇的引用） */
  const removeMapBg = useCallback(() => {
    bgSeq.current++;
    setMapBgKey(null); // 已封存的遭遇可能仍引用这张图片
    setMapBg(null);
    setMapBgAlign({ offsetX: 0, offsetY: 0, scale: 1, baseW: 20 * CELL });
    setMapBgDlg(false);
    pushLog("已移除地图背景图。", "normal");
  }, [pushLog]);

  // ---------- 遭遇保存 / 读取 ----------
  const clampMap = useCallback((n: number) => {
    if (Number.isNaN(n)) return 20;
    return Math.max(4, Math.min(30, n));
  }, []);

  const buildSnapshot = useCallback((): EncounterSnapshot => ({
    version: 1,
    map: {
      cols: mapCols,
      rows: mapRows,
      // 存档只记录背景图缓存键和对齐参数，导出文件时再回填图片
      ...(mapBgKey ? { bgKey: mapBgKey, bgAlign: mapBgAlign } : {}),
    },
    obstacles: [...obstacles],
    difficult: [...difficult],
    fog,
    water: [...water],
    chasm: [...chasm],
    trap: [...traps],
    mapTexts,wallPalette,
    cellColors,
    colorNotes,
    objects,
    parties,
    combatants: combatants.map((c) => ({ ...c, conditions: [...c.conditions] })),
    turnOrder,
    turnIndex,
    round,
    phase,
    branches,
    nodes: flowNodes,
    turnHistory: log.filter(e=>e.turnCid).map(e=>({...e,undo:undefined})),
    // 区域/墙效果是战斗状态的一部分（进入触发、持续到回合结束），必须随遭遇保存
    zones: zones.map((z) => ({ ...z, cells: [...z.cells] })),
  }), [combatants, mapCols, mapRows, obstacles, difficult, fog, water, chasm, traps, wallPalette, mapTexts, cellColors, colorNotes, objects, parties, turnIndex, turnOrder, round, phase, mapBgKey, mapBgAlign, branches, flowNodes, zones, log]);

  const saveEncounter = useCallback(async (meta: EncounterMeta) => {
    try {
      const snapshot = await hydrateSnapshotPortraits(meta.snapshot);
      const { bgKey, bgData } = snapshot.map;
      const image = bgData || (bgKey ? await cacheGetImage(bgKey) : null);
      if (bgKey && !image && !window.confirm(`无法读取「${meta.name}」的背景图。仍要导出不含背景图的遭遇吗？`)) return;
      const data = image ? { ...snapshot, map: { ...snapshot.map, bgData: image } } : snapshot;
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = (meta.name.trim() || "遭遇").replace(/[\\/:*?"<>|]/g, "_") + ".enc.json";
      link.click();
      URL.revokeObjectURL(url);
      pushLog(`已导出遭遇「${meta.name}」。`, "normal");
    } catch {
      window.alert(`导出「${meta.name}」失败，请检查存档是否完整。`);
    }
  }, [pushLog]);

  /** 遭遇数据（.enc.json / 存档库快照）的结构 */
  interface ParsedEncounter {
    version?: number;
    map?: { cols?: number; rows?: number; bgKey?: string; bgAlign?: { offsetX?: number; offsetY?: number; scale?: number; baseW?: number; gridOpacity?: number; bgOpacity?: number; rotation?: number; aspect?: number }; bgData?: string };
    obstacles?: unknown;
    combatants?: unknown;
    turnOrder?: unknown;
    turnIndex?: number;
    round?: number;
    phase?: unknown;
    difficult?: unknown;
    fog?: unknown;
    water?: unknown;
    chasm?: unknown;
    trap?: unknown;
    wallPalette?: unknown;
    mapTexts?: unknown;
    cellColors?: unknown;
    colorNotes?: unknown;
    objects?: unknown;
    parties?: unknown;
    /** 遭遇流节点（Stage 1 起保存）；旧档缺失 → 空流程 */
    branches?: unknown;
    nodes?: unknown;
    turnHistory?:LogEntry[];
    /** 区域/墙效果；旧档缺失 → 读档时清空 */
    zones?: unknown;
  }

  /** 校验并应用遭遇数据到当前状态；成功返回 true */
  const applyEncounterData = useCallback(
    (data: ParsedEncounter): boolean => {
      if (liveExtra.current || liveOA.current || oaDeferredRef.current || resumePower.current || moveSessionRef.current) {
        pushLog("当前动作尚未完成，请先结束裁决再切换遭遇。","warn");
        return false;
      }
      if (data.version !== 1 || !Array.isArray(data.combatants)) {
        pushLog("文件格式无效：缺少 version / combatants 字段。", "warn");
        return false;
      }
      const obs = new Set<string>();
      if (Array.isArray(data.obstacles)) {
        for (const k of data.obstacles) {
          if (typeof k === "string" && (/^(?:T|LV?)?\d+,\d+$/.test(k)||validEdge(k,10000,10000))) obs.add(k);
        }
      }
      const diff = new Set<string>();
      if (Array.isArray(data.difficult)) {
        for (const k of data.difficult) {
          if (typeof k === "string" && /^\d+,\d+$/.test(k)) diff.add(k);
        }
      }
      const fogNext: Record<string, FogLevel> = {};
      if (data.fog && typeof data.fog === "object") {
        for (const [k, v] of Object.entries(data.fog as Record<string, unknown>)) {
          if (/^\d+,\d+$/.test(k) && (v === "light" || v === "heavy" || v === "dark" || v === "dim")) fogNext[k] = v;
        }
      }
      const parseCells = (raw: unknown): Set<string> => {
        const s = new Set<string>();
        if (Array.isArray(raw)) {
          for (const k of raw) if (typeof k === "string" && /^\d+,\d+$/.test(k)) s.add(k);
        }
        return s;
      };
      const waterNext = parseCells(data.water);
      const chasmNext = parseCells(data.chasm);
      const trapNext = parseCells(data.trap);
      // 区域/墙效果：旧档没有 zones → 清空（读档不能残留上一场区域）；有则逐条校验，坏条目丢弃
      const zoneNext: Zone[] = [];
      if (Array.isArray(data.zones)) {
        for (const raw of data.zones) {
          if (!raw || typeof raw !== "object") continue;
          const z = raw as Partial<Zone>;
          if (typeof z.id !== "string" || (z.kind !== "zone" && z.kind !== "wall")) continue;
          if (!Array.isArray(z.cells) || !z.cells.every((k) => typeof k === "string" && /^\d+,\d+$/.test(k))) continue;
          if (!z.source || typeof z.source.name !== "string") continue;
          const eff = z.effect;
          if (!eff || (eff.kind !== "auto" && eff.kind !== "manual")) continue;
          if (eff.kind === "auto" && (!eff.target || !Array.isArray(eff.target.conditions))) continue;
          if (eff.kind === "manual" && typeof eff.raw !== "string") continue;
          if (z.trigger !== "enter" && z.trigger !== "start" && z.trigger !== "end" && z.trigger !== "none") continue;
          if (typeof z.ownerCid !== "string") continue;
          if (
            z.duration !== "untilOwnerTurnEnd" &&
            z.duration !== "untilOwnerTurnStart" &&
            z.duration !== "encounter" &&
            z.duration !== "manual"
          ) continue;
          zoneNext.push({
            ...(z as Zone),
            source: { name: z.source.name, powerKey: typeof z.source.powerKey === "string" ? z.source.powerKey : "" },
            createdRound: typeof z.createdRound === "number" ? z.createdRound : 1,
            createdTurnIndex: typeof z.createdTurnIndex === "number" ? z.createdTurnIndex : 0,
          });
        }
      }
      setZones(zoneNext);
      const colorNext: Record<string, string> = {};
      if (data.cellColors && typeof data.cellColors === "object") {
        for (const [k, v] of Object.entries(data.cellColors as Record<string, unknown>)) {
          if (/^\d+,\d+$/.test(k) && isCellColor(v)) colorNext[k] = v.toLowerCase();
        }
      }
      const restored: Combatant[] = [];
      for (const c of data.combatants as Combatant[]) {
        if (!c || typeof c.cid !== "string" || typeof c.name !== "string") continue;
        // 自动条目同时刷新攻击、伤害、触及和副手。
        const basic=c.kind==="pc" && c.rawChar?buildCharacterCombatant(c.rawChar,buildCtx()).attacks:[];
        restored.push({
          ...(c.pos ? c : closeStance(c)),
          attacks:c.kind==="pc" && c.rawChar ? refreshBasicAttacks(c.attacks??[],basic) : c.attacks??[],
          size:gridSize(c),
          pos: c.pos && typeof c.pos.x === "number" ? { x: c.pos.x, y: c.pos.y } : null,
          conditions: Array.isArray(c.conditions) ? (c.conditions.filter((k) => typeof k === "string") as Combatant["conditions"]) : [],
          initResult: typeof c.initResult === "number" ? c.initResult : null,
          ...(c.kind === "pc" ? { surgesLeft: remainingSurgesForStats(c, c) ?? 0 } : {}),
        });
      }
      if (restored.length === 0 && data.combatants.length > 0) {
        pushLog("文件中的参战者数据无效。", "warn");
        return false;
      }
      // 遭遇流节点：历史保留；快照撤回单元不随存档保存，所以读档后的节点一律不可回退。
      const restoredNodes: FlowNode[] = Array.isArray(data.nodes)
        ? (data.nodes as FlowNode[])
            .filter(
              (n) =>
                !!n &&
                typeof n.id === "string" &&
                typeof n.label === "string" &&
                typeof n.round === "number" &&
                Array.isArray(n.steps),
            )
            .map((n) => ({
              ...n,
              targetIds: Array.isArray(n.targetIds) ? n.targetIds.filter((x) => typeof x === "string") : undefined,
              steps: n.steps.filter((s) => !!s && typeof s.label === "string"),
              undoUnitId: undefined,
            }))
        : [];
      setBranches(readBranches(data.branches));
      setFlowNodes(restoredNodes);
      setLog(Array.isArray(data.turnHistory)?data.turnHistory.filter(e=>e && typeof e.text==="string" && typeof e.turnCid==="string")
        .map(e=>{
          const owner=restored.find(c=>c.cid===e.turnCid);
          return {...e,turnName:typeof e.turnName==="string" && e.turnName || (owner && tokenName(owner,restored)),id:makeLog("").id,undo:undefined};
        }):[]);
      flowNodeSeqRef.current = restoredNodes.reduce((max, n) => {
        const m = /^n(\d+)$/.exec(n.id);
        return Math.max(max, m ? Number(m[1]) : 0);
      }, 0);
      // 旧快照引用的是上一场遭遇的撤回栈，读档时一并清空
      setLineage({encounter:crypto.randomUUID(),branch:crypto.randomUUID()});
      setUndoStack([]);
      undoSeqRef.current = 0;
      undoRef.current = null;
      setCombatants(restored);
      const loadedOrder = Array.isArray(data.turnOrder) ? data.turnOrder.filter((x) => typeof x === "string") : [];
      settledStartRef.current.clear();
      setStartOrderPrompt(null);
      // 世界账本整体重建：坐标入永久物、行动经济按棋子重建、回合指针按存档恢复。
      updateWorld((w) => {
        let next = replaceCharacterPositions(w, restored.map((c) => [c.cid, c.pos, c.size] as const));
        next = replaceEconomy(next, restored.map((c) => [c.cid, economyFromCombatant(c)] as const));
        return setTurn(next, {
          order: loadedOrder,
          index: typeof data.turnIndex === "number" ? data.turnIndex : 0,
          round: typeof data.round === "number" ? data.round : 1,
          // 旧档没有 phase → 保持当前阶段不变
          ...(data.phase === "start" || data.phase === "action" || data.phase === "end" ? { phase: data.phase } : {}),
        });
      });
      setObstacles(obs);
      setDifficult(diff);
      setFog(fogNext);
      setWater(waterNext);
      setChasm(chasmNext);
      setTraps(trapNext);
      setColorNotes(readColorNotes(data.colorNotes));
      setWallPalette(readPalette(data.wallPalette));
      setMapTexts(readMapTexts(data.mapTexts));
      setCellColors(colorNext);
      if (data.objects && typeof data.objects === "object") setObjects(data.objects as Record<string, ObjectTarget>);
      else setObjects({});
      if (Array.isArray(data.parties)) {
        const pNext = (data.parties as Party[]).filter((p) => p && typeof p.id === "string");
        setParties(pNext);
        saveParties(pNext);
      }
      if (data.map && typeof data.map.cols === "number") setMapCols(clampMap(data.map.cols));
      if (data.map && typeof data.map.rows === "number") setMapRows(clampMap(data.map.rows));
      // 地图背景图恢复：有缓存键则异步从 IndexedDB 取；无键（旧档）显式清空，防残留上一场背景
      const bgKey = data.map?.bgKey;
      const bgAlignRaw = data.map?.bgAlign;
      setMapBgKey(bgKey && typeof bgKey === "string" ? bgKey : null);
      setMapBgAlign({
        offsetX: typeof bgAlignRaw?.offsetX === "number" ? bgAlignRaw.offsetX : 0,
        offsetY: typeof bgAlignRaw?.offsetY === "number" ? bgAlignRaw.offsetY : 0,
        scale: typeof bgAlignRaw?.scale === "number" ? bgAlignRaw.scale : 1,
        // 旧档无 baseW：回退为当前网格宽度，保证既往背景仍按原逻辑铺满
        baseW: typeof bgAlignRaw?.baseW === "number" ? bgAlignRaw.baseW : mapCols * CELL,
        gridOpacity: typeof bgAlignRaw?.gridOpacity === "number" ? bgAlignRaw.gridOpacity : 1,
        bgOpacity: typeof bgAlignRaw?.bgOpacity === "number" ? Math.max(0, Math.min(1, bgAlignRaw.bgOpacity)) : 1,
        rotation: bgAlignRaw?.rotation === 90 || bgAlignRaw?.rotation === 180 || bgAlignRaw?.rotation === 270 ? bgAlignRaw.rotation : 0,
        aspect: typeof bgAlignRaw?.aspect === "number" && bgAlignRaw.aspect > 0 ? bgAlignRaw.aspect : undefined,
      });
      setMapBgDlg(false);
      const bgData = data.map?.bgData;
      if (bgData && typeof bgData === "string" && bgData.startsWith("data:image/")) {
        // 导出文件内嵌背景图：本机缓存同键（有则覆盖），直接展示，换设备也能还原
        const key = bgKey && typeof bgKey === "string" ? bgKey : `mapbg-import-${Date.now()}`;
        bgSeq.current++;
        setMapBgKey(key);
        setMapBg(bgData);
        backfillBgAspect(bgData);
        void cachePutImage(key, bgData).catch(() => {});
      } else if (bgKey && typeof bgKey === "string") loadMapBg(bgKey);
      else {
        bgSeq.current++; // 使进行中的旧背景图请求失效
        setMapBg(null);
      }
      setSelectedId(null);
      setMovePreview(null);
      setPendingPlace(null);
      setPendingAttack(null);
      setSceneToolState(null);
      // 读档视为进入本场遭遇记录：已确定先攻则开启记录；同时清空旧诊断日志
      battleRecordEnabledRef.current = loadedOrder.length > 0;
      resetDiagLog();
      return true;
    },
    [buildCtx, clampMap, loadMapBg, backfillBgAspect, pushLog, updateWorld, setZones],
  );

  const loadEncounter = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(String(reader.result)) as ParsedEncounter;
          const ok = applyEncounterData(data);
          if (ok) {
            const n = Array.isArray(data.combatants) ? data.combatants.length : 0;
            setStage("run");
            pushLog(`遭遇已读取：${n} 名参战者，已进入进行阶段。`, "normal");
          }
        } catch {
          pushLog("读取失败：不是有效的 JSON 文件。", "warn");
        }
      };
      reader.readAsText(file);
    },
    [applyEncounterData, setStage, pushLog],
  );

  /** B5 调试指令执行（只注入状态，不新增规则逻辑）：add/place/hp/temp/cond/terrain/init/turn/save/load/help。 */
  const executeDebugCommand = useCallback(
    (line: string) => {
      const cmd = parseDebugCommand(line);
      const findC = (name: string) =>
        combatants.find((c) => c.name === name) ?? combatants.find((c) => c.name.includes(name));
      const need = (name: string): Combatant | null => {
        const c = findC(name);
        if (!c) pushLog(`调试：找不到棋子「${name}」。`, "warn");
        return c ?? null;
      };
      switch (cmd.kind) {
        case "help":
          for (const l of debugHelpText()) pushLog(l, "normal");
          return;
        case "error":
          pushLog(`调试：${cmd.message || "空指令"}`, "warn");
          return;
        case "add": {
          const stats = monsters.find((m) => m.name === cmd.name) ?? monsters.find((m) => m.name.includes(cmd.name));
          if (!stats) {
            pushLog(`调试：怪物库中没有「${cmd.name}」。`, "warn");
            return;
          }
          for (let i = 0; i < cmd.count; i++) addCombatant(stats);
          pushLog(`调试：加入 ${cmd.count} 只「${stats.name}」（未放置，点地图放置）。`, "normal");
          return;
        }
        case "place": {
          const c = need(cmd.name);
          if (!c) return;
          if (cmd.x < 0 || cmd.y < 0 || cmd.x >= mapCols || cmd.y >= mapRows) {
            pushLog(`调试：坐标 (${cmd.x},${cmd.y}) 超出地图范围。`, "warn");
            return;
          }
          setCombatantPos(c.cid, { x: cmd.x, y: cmd.y }, c.size);
          pushLog(`调试：${c.name} 已放置于 (${cmd.x},${cmd.y})。`, "normal");
          return;
        }
        case "hp": {
          const c = need(cmd.name);
          if (!c) return;
          patchCombatant(c.cid, (x) => {
            // 治疗（正数增量）从 0 起算；伤害（负数）仍从实际负血继续累计
            const base = cmd.relative && cmd.value > 0 ? Math.max(0, x.hp) : x.hp;
            const hp = cmd.relative ? base + cmd.value : cmd.value;
            const next = { ...x, hp: Math.min(x.maxHp, hp) };
            syncBloodied(next);
            return next;
          });
          pushLog(`调试：${c.name} 生命 ${cmd.relative ? `调整 ${cmd.value >= 0 ? "+" : ""}${cmd.value}` : `设为 ${cmd.value}`}。`, "normal");
          return;
        }
        case "temp": {
          const c = need(cmd.name);
          if (!c) return;
          patchCombatant(c.cid, (x) => ({ ...x, tempHp: Math.max(0, cmd.value) }));
          pushLog(`调试：${c.name} 临时生命设为 ${Math.max(0, cmd.value)}。`, "normal");
          return;
        }
        case "cond": {
          const c = need(cmd.name);
          if (!c) return;
          patchCombatant(c.cid, (x) => {
            const has = x.conditions.includes(cmd.condition);
            const want = cmd.on === null ? !has : cmd.on;
            return {
              ...x,
              conditions: want ? (has ? x.conditions : [...x.conditions, cmd.condition]) : x.conditions.filter((k) => k !== cmd.condition),
            };
          });
          const label = CONDITION_LABEL[cmd.condition] ?? cmd.condition;
          pushLog(`调试：${c.name} 状态「${label}」${cmd.on === null ? "已切换" : cmd.on ? "已添加" : "已移除"}。`, "normal");
          return;
        }
        case "terrain": {
          const k = `${cmd.cell.x},${cmd.cell.y}`;
          if (cmd.tool === "wall") setObstacles((prev) => (cmd.on === null ? toggleCell(prev, k) : cmd.on ? new Set(prev).add(k) : removeCell(prev, k)));
          else if (cmd.tool === "difficult") setDifficult((prev) => (cmd.on === null ? toggleCell(prev, k) : cmd.on ? new Set(prev).add(k) : removeCell(prev, k)));
          else if (cmd.tool === "water") setWater((prev) => (cmd.on === null ? toggleCell(prev, k) : cmd.on ? new Set(prev).add(k) : removeCell(prev, k)));
          else if (cmd.tool === "chasm") setChasm((prev) => (cmd.on === null ? toggleCell(prev, k) : cmd.on ? new Set(prev).add(k) : removeCell(prev, k)));
          else {
            const level: FogLevel = cmd.tool === "lightFog" ? "light" : cmd.tool === "heavyFog" ? "heavy" : cmd.tool === "dark" ? "dark" : "light";
            setFog((prev) => {
              const n = { ...prev };
              const has = n[k] === level;
              const want = cmd.on === null ? !has : cmd.on;
              if (want) n[k] = level;
              else delete n[k];
              return n;
            });
          }
          pushLog(`调试：地形「${cmd.tool}」(${cmd.cell.x},${cmd.cell.y}) 已更新。`, "normal");
          return;
        }
        case "init":
          rollInitiative();
          return;
        case "turn":
          endTurn();
          return;
        case "save": {
          const name = cmd.name ?? "default";
          try {
            localStorage.setItem("es.debug.snap." + name, JSON.stringify(buildSnapshot()));
            pushLog(`调试：快照已保存为「${name}」。`, "normal");
          } catch {
            pushLog("调试：快照保存失败（localStorage 不可用）。", "warn");
          }
          return;
        }
        case "load": {
          const name = cmd.name ?? "default";
          try {
            const raw = localStorage.getItem("es.debug.snap." + name);
            if (!raw) {
              pushLog(`调试：没有名为「${name}」的快照。`, "warn");
              return;
            }
            const ok = applyEncounterData(JSON.parse(raw) as ParsedEncounter);
            pushLog(ok ? `调试：已载入快照「${name}」。` : `调试：快照「${name}」载入失败。`, ok ? "normal" : "warn");
          } catch {
            pushLog("调试：快照读取失败。", "warn");
          }
          return;
        }
      }
    },
    [combatants, monsters, addCombatant, patchCombatant, pushLog, rollInitiative, endTurn, buildSnapshot, applyEncounterData, mapCols, mapRows, setCombatantPos],
  );

  /** B5 KPI：本场遭遇需要 DM 裁决/审批的日志条数基线 */
  const dmAdjudicationCount = useMemo(
    () => log.filter((e) => /DM 裁决|DM 处理|待 DM|交 DM|请 DM|DM 手动/.test(e.text)).length,
    [log],
  );

  /** 从存档库卡片加载遭遇并进入进行阶段 */
  const openEncounter = useCallback(
    (meta: EncounterMeta) => {
      const ok = applyEncounterData(meta.snapshot as unknown as ParsedEncounter);
      if (!ok) return;
      setCurrentEnc({ id: meta.id, name: meta.name });
      setStage("run");
      pushLog(`已载入遭遇「${meta.name}」，进入进行阶段。`, "normal");
    },
    [applyEncounterData, pushLog],
  );

  /** 把当前遭遇存入存档库：自存档库打开则更新原条目（保留 id/name，不重复新增），新建遭遇则新增 */
  const removeFromLib = async (id: string) => {
    if (!encLibReady) return pushLog("存档库尚未就绪，无法删除。","warn");
    if (libraryBusy.current) return pushLog("正在保存，请稍后再删除。", "warn");
    libraryBusy.current = true;
    try {
      if (await deleteEncounter(id)) setEncLib(prev => prev.filter(e => e.id !== id));
      else pushLog(legacyPending(id) ? "旧存档尚未完成迁移，已保留此记录。请检查存储空间并重新启动后再删除。" : "删除失败，请重试。", "warn");
    } finally {
      libraryBusy.current = false;
    }
  };

  const addToLib = useCallback(async (ending=false) => {
    if (!encLibReady || libraryBusy.current) {
      pushLog("存档库正在忙，请稍后重试。", "warn");
      return false;
    }
    libraryBusy.current = true;
    try {
      saveDialog.current?.showModal();
      const data = buildSnapshot();
      if (ending) data.combatants = data.combatants.map(endEncounterEffects);
      const snapshot = await stripSnapshotPortraits(data);
      const savedAt = new Date().toISOString();
      const entry: EncounterMeta = {
        id: currentEnc?.id ?? crypto.randomUUID(),
        name: currentEnc?.name ?? "遭遇-" + savedAt.slice(0, 10),
        savedAt, snapshot,
      };
      if (!await putEncounter(entry)) throw new Error("写入失败");
      setEncLib(prev => [entry, ...prev.filter(e => e.id !== entry.id)]);
      if (!currentEnc) setCurrentEnc({id: entry.id, name: entry.name});
      return true;
    } catch {
      pushLog("遭遇未保存，请检查存储空间后重试。", "warn");
      return false;
    } finally {
      saveDialog.current?.close();
      libraryBusy.current = false;
    }
  }, [buildSnapshot, currentEnc, encLibReady, pushLog]);

  const saveToLib = useCallback(async () => {
    if (await addToLib()) pushLog("当前遭遇已保存到存档库。", "normal");
  }, [addToLib, pushLog]);

  // ---------- 热重载：刷新前热存档，启动后自动续档 ----------
  // 桌面外壳（Electron）在 reloadIgnoringCache 之前调用 window.__FIGHTFLOW_HOT__.save()，
  // 把当前遭遇、当前条目、阶段与战斗日志写进 IndexedDB；页面重新挂载、数据就绪后读回来。
  // 这样「改代码 → 重新构建 → 自动刷新」不用重开软件，也不用怕丢掉正在打的这场遭遇。
  const pauseAttack=pendingOA?.kind==="reaction"?pendingOA.action.input:pendingOA?.job?.attack;
  const canPause=!!(pendingOA && pendingOA.kind!=="move" && !pendingOA.protecting && pauseAttack &&
    pendingAttack && (!pendingAttack.review || pendingOA.kind==="reaction") &&
    !pendingAttack.responses?.length && !pendingAttack.footprint &&
    (!pendingAttack.anchor || (pauseAttack.targets.length>1 && parseRange(pendingAttack.attack.range).type==="area")) &&
    !pauseAttack.isEffect && pauseAttack.targets.length>0 &&
    pauseAttack.targets.every((t,_,all)=>!isObjectCid(t.cid) && t.cid!==pendingAttack.attackerId &&
      (all.length===1 || !t.segments?.length)) && pauseAttack.dice?.length &&
    undoRef.current?.powerRecord?.charges.some(c=>c.role==="original") && !manual && stage==="run");
  const hotSaveRef = useRef<(pause?:PowerPause) => Promise<boolean>>(async () => false);
  useLayoutEffect(() => {
    hotSaveRef.current = async (pause) => {
      if (initReview || libraryBusy.current || waypoint ||
          (moveSessionRef.current && !(pause?.version===5 && pause.action.input.stop)) || resumePower.current ||
          pendingEffect || effectMove || zoneBuild || startOrderPrompt || notices.length) return false;
      if(!pause && (oaDeferredRef.current || undoRef.current || pendingOA || pendingAttack))return false;
      const snapshot=buildSnapshot();
      if(pause && !checkPause(pause,snapshot,undoStack,settings.auto))return false;
      return saveHotSession({
        savedAt: Date.now(),pause,snapshot,
        undo: undoStack, diagnostics: diagnosticSnapshot(),
        links: flowNodes.map(n=>[n.id,n.undoUnitId]),
        currentEnc,
        stage,
        log,
      });
    };
  }, [waypoint,settings.auto,undoStack,flowNodes,initReview, buildSnapshot, currentEnc, stage, log, pendingOA, pendingAttack, pendingEffect, effectMove, zoneBuild, startOrderPrompt, notices]);

  useLayoutEffect(() => {
    window.__FIGHTFLOW_HOT__ = { save: () => pendingExtra ? pauseExtra() : pendingOA?.kind==="reaction"
      ? pausePower(pendingOA.restored) : hotSaveRef.current() };
    return () => {
      delete window.__FIGHTFLOW_HOT__;
    };
  });

  async function pauseExtra(){
    const unit=undoRef.current;
    const stop=pendingExtra?.action.input.stop;
    if ((!pendingAttack && !stop) || !pendingExtra || pendingExtra.manualParent || manual || stage!=="run" ||
        liveExtra.current!==pendingExtra || pausing.current || !unit || pendingAttack?.footprint ||
        unit.powerRecord?.id!==pendingExtra.action.id) return false;
    pausing.current=true;
    const {anchor,rangeText,forced,coverByTarget,flankByTarget,concealByTarget}=pendingAttack??{rangeText:"",forced:false};
    try {
      const saved=await hotSaveRef.current({version:5,action:pendingExtra.action,draft:pendingExtra.draft,
        unit,auto:settings.auto,frame:{anchor,rangeText,forced,coverByTarget,flankByTarget,concealByTarget}});
      if (saved) setPaused(true);
      return saved;
    } catch { return false; }
    finally { pausing.current=false; }
  }

  async function pausePower(draft:OADraft){
    const unit=undoRef.current;
    if(!canPause || pausing.current || !pendingOA || !pendingAttack || !unit ||
      pendingOA!==liveOA.current || pendingAttack!==liveAttack.current ||
      (pendingOA.kind!=="reaction" && (!pendingOA.job || !oaDeferredRef.current)))return false;
    pausing.current=true;
    const {anchor,rangeText,forced,coverByTarget,flankByTarget,concealByTarget}=pendingAttack;
    try{
      const context={unit,auto:settings.auto,protectedOnce:pendingOA.protectedOnce,
        frame:{anchor,rangeText,forced,coverByTarget,flankByTarget,concealByTarget}};
      const saved=await hotSaveRef.current(pendingOA.kind==="reaction"
        ? {...context,version:4,action:pendingOA.action}
        : {...context,version:(unit.powerRecord?.targets.length??0)>1?3:1,job:pendingOA.job!,draft,provokers:pendingOA.provokers});
      if(saved)setPaused(true);
      return saved;
    }catch{return false}
    finally{pausing.current=false}
  }

  const hotRestoreStartedRef = useRef(false);
  useEffect(() => {
    // 数据（怪物库/角色派生词条）就绪后再恢复，避免解析出两套数字；只尝试一次
    if (!ready || hotRestoreStartedRef.current) return;
    hotRestoreStartedRef.current = true;
    void (async () => {
      const saved = await loadHotSession();
      if (!saved) return;
      const pause=saved.pause;
      const continuation=pause && readPowerPause(pause,saved.snapshot,saved.undo??[],settings.auto);
      if(pause){
        if(saved.stage!=="run" || manual || !continuation){
          window.alert("暂停的裁决与当前设置或战场记录不一致。原存档已保留，请恢复原自动化设置后重新打开。");
          return;
        }
        // Only the window that consumes this exact revision may resume the declaration.
        if(!await clearHotSession(saved)){
          window.alert("无法取得这笔裁决，请检查是否已在其他窗口恢复。");
          return;
        }
      }
      if (!applyEncounterData(saved.snapshot as ParsedEncounter)){
        if(pause)await saveHotSession(saved);
        return;
      }
      if (saved.currentEnc) setCurrentEnc(saved.currentEnc);
      if (saved.stage === "manage" || saved.stage === "run") setStage(saved.stage);
      const history=saved.undo??[];
      const ids=new Set(history.map(u=>u.id));
      if(pause)ids.add(pause.unit.id);
      const latest=[...history].reverse().find(u=>u.damage || u.powerRecord);
      const prior=pause?.unit.powerRecord?.moment??latest?.damage?.moment??latest?.powerRecord?.moment;
      setLineage({encounter:prior?.encounter??crypto.randomUUID(),branch:crypto.randomUUID()});
      setUndoStack(history);
      undoSeqRef.current=Math.max(0,...ids);
      if(saved.diagnostics) restoreDiagnostics(saved.diagnostics);
      const links=new Map(saved.links);
      setFlowNodes(nodes=>nodes.map(n=>({...n,undoUnitId:links.get(n.id)})));
      if (Array.isArray(saved.log)) setLog((saved.log as LogEntry[]).map(e=>({...e,id:makeLog("").id,undo:e.undo && ids.has(e.undo)?e.undo:undefined})));
      if(pause && continuation){
        const {unit,frame,protectedOnce}=pause;
        if (continuation.kind==="moveStop") {
          const {action,draft,mover,power,stop}=continuation;
          undoRef.current=unit;
          moveSessionRef.current={mover,remaining:stop.remaining??[],traveled:stop.path,startPos:stop.start,
            stopKey:stop.key,journey:stop.journey,zonesFired:new Set(stop.zones),aurasFired:new Set(stop.auras),
            opts:{power,dist:stop.journey.limit,limited:false,shift:power.movingAttack?.mode==="shift"}};
          setPendingExtra({action,draft});
          return;
        }
        if (continuation.kind==="extra") {
          const {action,parent,draft}=continuation;
          undoRef.current=unit;
          setPendingAttack({...frame,attack:parent.attack,attackerId:action.actor,targetIds:parent.targets.map(t=>t.cid)});
          setPendingExtra({action,draft});
          return;
        }
        const reaction=continuation.kind==="reaction";
        const actor=reaction?continuation.action.actor:continuation.job.actor;
        const attack=reaction?continuation.action.input:continuation.job.attack;
        const mover=(saved.snapshot as {combatants:Combatant[]}).combatants.find(c=>c.cid===actor)!;
        undoRef.current=unit;
        if(!reaction)armPower(continuation.job);
        setPendingAttack({...frame,attack:attack.attack,attackerId:actor,targetIds:attack.targets.map(t=>t.cid)});
        setPendingOA({...continuation,mover,protectedOnce});
        pushLog(reaction?"已恢复被命中反应，原攻击伤害已结算。":"已恢复借机裁决，原攻击骰值与已付次数保留。","normal");
      }else{
        void clearHotSession(saved);
        pushLog("界面已刷新，遭遇状态已从热存档恢复。", "normal");
      }
    })();
  }, [ready, applyEncounterData, pushLog,manual,settings.auto,armPower]);

  /** 封存：清空瞬时状态、当前遭遇存入存档库、返回管理阶段 */
  const endEncounter = useCallback(async () => {
    if (!await addToLib(true)) return;
    setCombatants(prev=>prev.map(endEncounterEffects));
    setMovePreview(null);
    setPendingPlace(null);
    setPendingAttack(null);
    setAim(null);
    setAimOrigin(null);
    setAimSel([]);
    setAimArea(null);
    setSceneToolState(null);
    setCurrentEnc(null);
    setGrants([]);
    setEndingGrant(false);
    setStage("manage");
    pushLog("遭遇已封存，存入存档库，返回管理阶段。", "normal");
  }, [addToLib, pushLog, setCombatants]);

  // ---------- 视图导航 ----------
  const handleNav = useCallback((v: AppView) => {
    setView(v);
    // 遭遇流 / 演算是遭遇视图的子页面：切过去时不清空进行中的战斗交互
    if (v !== "battle" && v !== "flow" && v !== "analyze") {
      setMovePreview(null);
      setPendingPlace(null);
      setSceneToolState(null);
      setAim(null);
      setAimOrigin(null);
      setAimSel([]);
      setAimArea(null);
      setPendingAttack(null);
      setTeleportMode(null);
    }
  }, []);

  const pendingPlaceName = pendingPlace ? combatants.find((c) => c.cid === pendingPlace)?.name ?? null : null;
  const pendingCombatant = pendingPlace ? (combatants.find((c) => c.cid === pendingPlace) ?? null) : null;
  const cancelPendingPlace = useCallback(() => setPendingPlace(null), []);

  // 布置面板按「面板设置」分到左右栏的 tab 列表
  const setupTabsBySide = useMemo(
    () => ({
      left: SETUP_TABS.filter((t) => settings.panelLayout[t.key] === "left").map((t) => t.key),
      right: SETUP_TABS.filter((t) => settings.panelLayout[t.key] === "right").map((t) => t.key),
    }),
    [settings.panelLayout],
  );

  const goLeftTab = useCallback((t: "setup" | "turn") => {
    if (t === "turn") {
      setTurnOpen(open=>!open);
      return;
    }
    // 「桌面工具」：按面板设置打开承载布置面板的一侧（两侧都有则一起打开）
    const { left: leftKeys, right: rightKeys } = setupTabsBySide;
    const leftShown = leftKeys.length > 0 && leftOpen && leftTab === "setup";
    const rightShown =
      rightKeys.length > 0 && sideOpen &&
      (sideTab === "scene" || sideTab === "monster" || sideTab === "character");
    if (leftShown || rightShown) {
      if (leftKeys.length) setLeftOpen(false);
      if (rightKeys.length) setSideOpen(false);
      return;
    }
    if (leftKeys.length) {
      setLeftTab("setup");
      setLeftSetupTab(leftKeys[0]);
      setLeftOpen(true);
    }
    if (rightKeys.length) {
      setSideTab(rightKeys[0]);
      setSideOpen(true);
    }
  }, [leftTab, leftOpen, sideTab, sideOpen, setupTabsBySide]);

  // 两个详情窗各自的开关：怪物和角色互不干扰，可同时显示
  const toggleMonsterDetail = useCallback(() => setMonsterDetailOpen((v) => !v), []);
  const toggleCharacterDetail = useCallback(() => setCharacterDetailOpen((v) => !v), []);

  // 底部「全员数据」数据栏开关
  const toggleRoster = useCallback(() => setRosterOpen((v) => !v), []);

  // 修改当前遭遇名称：自存档库打开则沿用其 id；新建遭遇首次改名时生成 id（封存时入库）
  const renameEncounter = useCallback(
    (name: string) => {
      setCurrentEnc((prev) => {
        const next = prev ?? { id: "e" + Date.now().toString(36), name };
        if (next.name === name) return prev;
        return { ...next, name };
      });
      pushLog(`遭遇已更名为「${name}」。`, "normal");
    },
    [pushLog],
  );

  const openRules = useCallback(
    (keyword: string) => {
      setRulesPrefill(keyword);
      setView("rules");
      setMovePreview(null);
      setPendingPlace(null);
      setSceneToolState(null);
      setAim(null);
      setAimOrigin(null);
      setAimSel([]);
      setAimArea(null);
      setPendingAttack(null);
    },
    [],
  );

  // 顶部操作栏（battle 视图·进行阶段）：左侧三栏开关（桌面工具/回合栏/棋子栏）；地图尺寸已迁入场景面板；管理阶段不显示
  // 「桌面工具」高亮：承载布置面板的任一侧栏处于演示状态
  const isSetupTab = (k: PanelKey) => k === "scene" || k === "monster" || k === "character";
  const setupActive =
    (leftOpen && leftTab === "setup" && setupTabsBySide.left.length > 0 && isSetupTab(leftSetupTab)) ||
    (sideOpen && setupTabsBySide.right.length > 0 && isSetupTab(sideTab));
  const [viewBranches,setViewBranches]=useState(false);
  // 先攻轮浮窗开关（顶部「先攻轮」按钮与浮窗关闭按钮同步）
  const [initiativeOpen, setInitiativeOpen] = useState(()=>savedOpen("initiativeOpen"));
  useEffect(()=>{
    try{
      localStorage.setItem("ff.battle.layout",JSON.stringify({turnOpen,leftOpen,sideOpen,monsterDetailOpen,characterDetailOpen,rosterOpen,initiativeOpen}));
    }catch{/* 本地存储不可用时保持本次会话布局 */}
  },[turnOpen,leftOpen,sideOpen,monsterDetailOpen,characterDetailOpen,rosterOpen,initiativeOpen]);
  const branchViewer=useRef<HTMLDialogElement>(null);

  const visibleZones=useMemo(()=>liveAreas(zones,combatants,mapCols,mapRows,obstacles),[zones,combatants,mapCols,mapRows,obstacles]);
  const reminders=manual?[...manualHints(combatants,turnOrder[turnIndex],round),...areaReminders(visibleZones,combatants.find(c=>c.cid===turnOrder[turnIndex]))]:[];
  useEffect(()=>{
    const root=document.documentElement;
    for(const key of ["S","T","L"] as const){
      const value=wallPalette[key];
      if(value)root.style.setProperty("--wall-"+key,value);
      else root.style.removeProperty("--wall-"+key);
    }
    return ()=>{for(const key of ["S","T","L"])root.style.removeProperty("--wall-"+key)};
  },[wallPalette]);
  const absent=combatants.filter(c=>c.removal);
  function resolveRemoval(c:Combatant,event:RemovalEnd,choice?:Point) {
    if (!c.removal || undoRef.current || undoBusy || grantBusy) return;
    const anchor=combatants.find(x=>x.cid===anchorId(c.removal!));
    const ended=endRemoval(c,anchor,event);
    const next=returnToPlay(ended,{combatants,cols:mapCols,rows:mapRows,obstacles},choice);
    const reason=typeof event==="object" ? ("escape" in event?"挣脱检定 "+event.escape:"豁免 "+event.save)
      : c.removal.ended?"选择返场格":event==="release"?"来源自由动作释放":"DM 确认效果终止";
    const text=responseName(c)+" · "+reason+(next.pos?"，返场 ("+(next.pos.x+1)+","+(next.pos.y+1)+")":
      next.removal?.ended?"，等待合法返场格":"，失败");
    // 紧随死亡或豁免的选格继续归入原操作。若期间已有其他操作，另建撤回记录。
    const last=undoStack.at(-1);
    const prior=last?.before[c.cid]?.removal;
    const completing=c.removal.ended && prior && !prior.ended && prior.powerKey===c.removal.powerKey &&
      prior.sourceId===c.removal.sourceId && prior.targetId===c.removal.targetId;
    if (!completing) {
      beginUndo(round,turnOrder[turnIndex],text);
      snapBefore(c.cid);
    }
    if (c.removal.rule.linkedSave && !c.removal.ended && anchor && event==="effect") {
      const link=c.removal.rule.linkedSave;
      const index=anchor.ongoingDamage?.findIndex(d=>d.sourceId===c.cid && d.type===link.type && d.linkedCondition===link.condition)??-1;
      if (index>=0) {
        snapBefore(anchor.cid);
        patchCombatant(anchor.cid,x=>removeOngoing(x,index));
      }
    }
    patchCombatant(c.cid,()=>next);
    if (next.pos) setCombatantPos(c.cid,next.pos,c.size);
    pushTurnLog(text,"normal","action",turnOrder[turnIndex],{targetIds:[c.cid],undo:completing?last?.id:undefined});
    if (!completing) commitUndo();
    if (next.pos && absent.length===1) setShowRemovals(false);
  }
  const topActions =
    view === "battle" && stage === "run" ? (
      <>
        <div className="es-battle-tools">
          {!!absent.length && <button className="es-top-tool on" disabled={!!(pendingAttack||aim||pendingOA||startOrderPrompt)}
            onClick={()=>setShowRemovals(true)}>{absent.some(c=>c.removal?.ended)?"待返场":"离场"} · {absent.length}</button>}
          {manual && <button className={"es-top-tool"+(reminders.length?" on":"")} title={reminders.join("\n")||"记录威能、管理效果和豁免"}
            disabled={!!(pendingAttack||pendingEffect||pendingOA||startOrderPrompt||zoneBuild||aim||effectMove||pendingPlace||teleportMode)} onClick={()=>setDesk(true)}>效果与待办{reminders.length?" · "+reminders.length:""}</button>}
          <SceneExtras cols={mapCols} rows={mapRows} cell={CELL} palette={wallPalette} change={setWallPalette}
            edit={()=>setSceneTool("text")} insert={note=>{
              if(undoRef.current){pushLog("请先结束当前操作再插图","warn");return;}
              setSceneTool("text");
              beginUndo(round,undefined,"插入地图图片");
              sceneDirtyRef.current=true;
              setMapTexts(prev=>[...prev,note]);
              commitSceneStroke();
            }}/>
          <div className="es-top-tools">
            <button className={"es-top-tool" + (setupActive ? " on" : "")} onClick={() => goLeftTab("setup")}>桌面工具</button>
            <button className={"es-top-tool" + (turnOpen ? " on" : "")} onClick={() => goLeftTab("turn")}>回合栏</button>
            <button className={"es-top-tool" + (initiativeOpen ? " on" : "")} onClick={() => setInitiativeOpen((v) => !v)} title={initiativeOpen ? "隐藏先攻轮浮窗" : "显示先攻轮浮窗"}>先攻轮</button>
          </div>
          {!turnOrder.length && combatants.filter(c=>c.pos).length>=2 &&
            <button className="es-top-tool" onClick={()=>setInitReview({rows:rollInitiativeGroup(initiativeEntries),history:[]})}>先攻复核</button>}
          {branches.length>0 && <button className="es-top-tool" onClick={()=>{setViewBranches(true);branchViewer.current?.showModal()}}>历史分支 ({branches.length})</button>}
          <EncounterTitle name={currentEnc?.name ?? "未命名遭遇"} onRename={renameEncounter} />
          <button className={"es-top-tool es-top-tool--right" + (rosterOpen ? " on" : "")} onClick={toggleRoster} title={rosterOpen ? "隐藏底部战斗数据栏" : "显示底部战斗数据栏"}>战斗数据</button>
          <button className={"es-top-tool" + (monsterDetailOpen ? " on" : "")} onClick={toggleMonsterDetail} title="显示 / 隐藏怪物详情窗">怪物详情</button>
          <button className={"es-top-tool" + (characterDetailOpen ? " on" : "")} onClick={toggleCharacterDetail} title="显示 / 隐藏角色详情窗">角色详情</button>
        </div>
      </>
    ) : null;

  // 顶栏最右端：保存 + 结束遭遇按钮（置于右栏列内右对齐，始终在视口最右）
  const topEnd =
    view === "battle" && stage === "run" ? (
      <>
        <dialog ref={saveDialog} onCancel={event => event.preventDefault()} aria-label="保存遭遇">正在保存遭遇…</dialog>
        <button className="md-btn" onClick={saveToLib} title="保存当前遭遇到存档库">
          <span className="material-symbols-outlined">save</span> 保存
        </button>
        <button className="md-btn" onClick={endEncounter} title="保存当前遭遇并返回管理阶段">
          <span className="material-symbols-outlined">check</span> 关闭
        </button>
      </>
    ) : undefined;

  // 强制移动方向模式（批 1-8）：当前选中移动对象 + 可移距离上限 + 已移动目标（地图渲染 8 方向箭头用）
  const forcedMoveView = useMemo(() => {
    if (!effectMove || !effectMove.mover) return null;
    if (monsterHitPush(effectMove.attack) && effectMove.moved.includes(effectMove.mover)) return null;
    const maxDist = forcedMoveMaxDist(effectMove.attack);
    if (maxDist === null) return null;
    const remaining=effectMove.segmentMove ? maxDist-(effectMove.steps??[]).reduce((n,s)=>n+s.dist,0) : maxDist;
    if (remaining<=0) return null;
    return { sourceId: effectMove.attackerId, moverCid: effectMove.mover, maxDist:remaining, moved: effectMove.moved };
  }, [effectMove]);

  // 遭遇流整页视图的数据投影：地图/待决点读当前状态；节点读持久化记录（不再每次从日志临时投影）
  const grantBusy=!!(pendingAttack || pendingOA || pendingEffect || pendingExtra || follow || teleportMode ||
    effectMove || moveSessionRef.current || startOrderPrompt || notices.length || undoRef.current);
  const order=!grantBusy && stage==="run" ? grants[0] : undefined;
  const options=order && grantedOptions(order,checkCombatants,obstacles,settings.auto.turn.actionBudget);
  const grantSource=order?.allyWithin && checkCombatants.find(c=>c.cid===order.source);
  const shiftAllies=grantSource && order?.allyWithin ? recipients(grantSource,
    {distance:order.allyWithin,alliesOnly:true,max:1},checkCombatants,obstacles).filter(c=>
      grantedOptions({...order,actor:c.cid,allyWithin:undefined},checkCombatants,obstacles,settings.auto.turn.actionBudget)?.shift) : [];
  useEffect(()=>{
    if (!endingGrant || grants.length || grantBusy || stage!=="run") return;
    setEndingGrant(false);
    advanceAfterSaves();
  },[endingGrant,grants,grantBusy,stage,advanceAfterSaves]);
  const undoBusy=!!(grants.length || endingGrant || teleportMode?.grantedShift || pendingAttack || pendingOA || pendingEffect || aim || zoneBuild || effectMove || startOrderPrompt || desk || initReview);
  const requestUndo=(run:()=>void)=>{
    if(undoBusy || teleportMode?.power || undoRef.current || moveSessionRef.current){
      pushLog("请先完成或取消当前操作。","warn");
      return;
    }
    run();
  };
  const undoLatest=()=>{
    if(view!=="battle" || stage!=="run") return;
    const last=undoStack.at(-1);
    if(last)requestUndo(()=>undoUnit(last.id));
  };
  useEffect(()=>{
    function key(e:KeyboardEvent){ if(e.key==="Escape" && (extraPick.current || teleportMode)){cancelAim();return} if(undoKey(e)){e.preventDefault();undoLatest()} }
    window.addEventListener("keydown",key);
    return ()=>{window.removeEventListener("keydown",key);};
  });
  const undoUnitIds = useMemo(() => undoStack.map((u) => u.id), [undoStack]);
  const flowProjection = buildBattleFlow({
    combatants,
    obstacles,
    difficult,
    fog,
    water,
    chasm,
    traps,
    zones,
    mapCols,
    mapRows,
    turnOrder,
    turnIndex,
    round,
    log,
    nodes: flowNodes,
    pendingOA,
    auraView: auraView ? { attackerId: auraView.attackerId, radius: auraView.radius } : null,
  });

  // Only the current main-window render can consume this capability, once.
  const moment:Moment={...lineage,version:revision.current+1,round,phase,active:turnOrder[turnIndex]};
  const effectActor=!manual && phase==="action" && pendingAttack?.attack.powerEffects &&
    pendingAttack.attackerId===turnOrder[turnIndex] && pendingAttack.attack.key.startsWith("pcp-")
    ?combatants.find(c=>c.cid===pendingAttack.attackerId && c.kind==="pc"):undefined;
  const effectTarget=effectActor && pendingAttack?.targetIds.length===1?
    combatants.find(c=>c.cid===pendingAttack.targetIds[0]):undefined;
  const effectPreview=effectActor && effectTarget && pendingAttack?
    previewEffects(pendingAttack.attack,effectActor,effectTarget,combatants,obstacles):undefined;
  useLayoutEffect(()=>{
    revision.current=moment.version;
    liveMoment.current=moment;
    return ()=>{liveMoment.current=null};
  });
  if(paused)return <div className="es-overlay"><section className="es-dialog" style={{padding:24,maxWidth:420}} role="status">
    <strong>{pendingExtra?.action.input.stop?.journey.entries?"进入空间攻击":pendingExtra?.action.input.stop?"停点攻击":pendingExtra?"额外攻击":pendingOA?.kind==="reaction"?"被命中反应":"借机裁决"}已保存，可以关闭窗口</strong>
    <p>下次在本机同一应用或浏览器打开时，自动恢复这次裁决。请只在一个窗口继续。</p>
    <button className="md-btn" onClick={()=>window.location.reload()}>现在继续</button>
  </section></div>;
  return (
    <>
      <dialog onClose={()=>setViewBranches(false)} ref={branchViewer} aria-label="历史分支" style={{width:"min(760px,85vw)",maxHeight:"75vh",overflow:"auto",background:"#202638",color:"white",border:"1px solid #657290",borderRadius:10}}>
        <button style={{float:"right"}} onClick={()=>branchViewer.current?.close()}>关闭</button>
        {viewBranches && <BranchHistory branches={branches}/>}
      </dialog>
      <QuickContext.Provider value={manual && view==="battle" && stage==="run" && !initReview && !desk && !pendingAttack && !pendingEffect && !pendingOA && !startOrderPrompt && !zoneBuild && !aim && !effectMove && !pendingPlace && !teleportMode && !moveSessionRef.current ? {
        moment,units:combatants,walls:obstacles,bindings:damageBindings,
        correction:correction.current?.branch===moment.branch?correction.current.receipt:undefined,
        lastDamage:undoStack.at(-1)?.damage,
        desk:cid=>setDesk(cid),
        undo:(()=>{
          const last=undoStack.at(-1);
          if(!last?.label.startsWith("快速记账 · ")||last.round!==round||last.activeCid!==turnOrder[turnIndex])return;
          return {cid:last.damage?.operation.target??Object.keys(last.before)[0],label:last.label,run:()=>undoUnit(last.id)};
        })(),
        record:(cid,mode,n,entry,proof)=>{
          if(liveMoment.current!==moment || moveSessionRef.current || undoRef.current)return false;
          const actor=combatants.find(c=>c.cid===cid);
          if(!actor || entry.amount!==n)return false;
          const plan=mode==="伤害" && proof ?
            prepareQuick(combatants,obstacles,cid,moment,proof.operation.id,entry,damageBindings):undefined;
          if(mode==="伤害" && (!plan || plan.receipt.blocked || !proof || !claim(liveMoment,proof,plan.receipt,
            id=>undoStack.some(u=>u.damage?.operation.id===id))))return false;
          const next=plan?.next??previewHealth(actor,mode,n);
          const type=plan?.receipt.type;
          const prefix=type==="untyped"?"无类型":type?DAMAGE_TYPE_LABEL[type]:"";
          const action=!plan?mode:entry.kind==="hpLoss"?"直接减生命":prefix+
            (entry.kind==="raw"?"原伤 "+n+" → 修正后":"最终伤害");
          const amount=plan?.receipt.result.parts[0]?.afterMods??n;
          const label="快速记账 · "+tokenName(actor,combatants)+" · "+action+" "+amount+" · HP "+actor.hp+" → "+next.hp+
            (actor.tempHp!==next.tempHp?" · 临时 "+actor.tempHp+" → "+next.tempHp:"");
          liveMoment.current=null;
          beginUndo(round,turnOrder[turnIndex],label);
          const unit=undoRef.current as UndoUnit|null;
          if(!unit)return false;
          if(plan)unit.damage=plan.receipt;
          correction.current=null;
          const changes=new Map([next,...(plan?.others??[])].map(c=>[c.cid,c]));
          if (plan) for (const [key,unit] of changes) {
            const old=combatants.find(c=>c.cid===key);
            if (!old) continue;
            const loss = key===cid ? plan.receipt.result.hpLoss : old.hp-unit.hp;
            if (loss<=0) continue;
            // 直接减生命不是伤害，但也可能跨过零点。
            respond(changes,damageResponseEvents(old,{...unit,hp:old.hp-loss},round,entry.kind==="hpLoss"?0:loss));
          }
          for(const key of changes.keys())snapBefore(key);
          setCombatants(prev=>prev.map(c=>changes.get(c.cid)??c));
          pushTurnLog(label,mode==="伤害"?"warn":"normal","action",turnOrder[turnIndex]??cid,{targetIds:[cid]});
          commitUndo();
          return true;
        }
      }:null}>
      <MapTools.Provider value={{
        beginStroke:()=>{edgeStrokeRef.current=true;beginSceneStroke();},
        endStroke:()=>{edgeStrokeRef.current=false;commitSceneStroke();},
        edge:(key,apply,material)=>{
          if(!validEdge(key,mapCols,mapRows))return;
          const cur=obstaclesRef.current;
          // 同一几何位置的边框墙体可能存为旧 H/V 键或不同材质的整格墙段键
          const same=sameWallKeys(key).filter(k=>cur.has(k));
          const has=same.length>0;
          // apply=true=拖动绘制（只加），false=拖动擦除（只删），省略=单击切换
          if(apply===true&&has)return;
          if(apply===false&&!has)return;
          const removing=apply===undefined?has:!apply;
          if(!removing){
            // 不允许把格边墙画进棋子当前占地内部（否则该棋子会被判定为跨墙占格而无法行动）
            if(combatants.some(c=>c.pos&&!isDead(c)&&insideEdge(new Set([key]),c.pos.x,c.pos.y,c.size))){
              pushLog("墙体不能穿过棋子的占格。","warn");
              return false;
            }
          }
          const next=new Set(cur);
          if(removing){for(const k of same)next.delete(k);}
          else {
            // 边框墙体统一存为带材质的整格墙段键（F键）；清掉同几何位置的旧 H/V 键或其他材质
            const target=key.startsWith("F")?key:borderKey(key,material??"S");
            for(const k of sameWallKeys(target))next.delete(k);
            next.add(target);
          }
          obstaclesRef.current=next;
          const label=(removing?"移除":"绘制")+(key.startsWith("F")&&!edgeKeyOfSegment(key)?"自由墙体":"边框墙体");
          if(edgeStrokeRef.current){
            // 拖动笔画中：撤回快照由 beginStroke 建好，抬起时由 endStroke 统一提交
            sceneDirtyRef.current=true;
            setObstacles(next);
            return;
          }
          beginUndo(round,turnOrder[turnIndex],label);
          setObstacles(next);
          commitUndo(label,zones,next);
        },
        resize:(cid,label)=>{
          const c=combatants.find(x=>x.cid===cid);
          if(!c?.pos)return false;
          const size=footprint(label),{x,y}=c.pos;
          if(size>c.size){
            if(x+size>mapCols||y+size>mapRows||insideEdge(obstacles,x,y,size))return false;
            for(let i=x;i<x+size;i++)for(let j=y;j<y+size;j++){
              const other=occupantAt(i,j);
              if(obstacles.has(i+","+j)||(other&&other.cid!==cid))return false;
            }
          }
          const msg=tokenName(c,combatants)+" 改为"+label;
          beginUndo(round,turnOrder[turnIndex],msg);
          snapBefore(cid);
          patchCombatant(cid,v=>({...v,size,sizeClass:label,sizeOverride:true}));
          setCombatantPos(cid,c.pos,size);
          pushTurnLog(msg,"normal","action",turnOrder[turnIndex]??cid);
          commitUndo();
          return true;
        }
      }}>
      <AppShell
          modeButton={<button className={"es-nav-item"+(manual?" on":"")}
            aria-label="自动/手动" aria-pressed={manual} disabled={!!(pendingAttack || pendingOA || pendingEffect || startOrderPrompt)}
            title={manual?"当前手动，点击恢复自动设置":"当前自动，点击切换桌面手动裁定"}
            onClick={()=>{
              const next={...preferences,manualMode:!manual};
              setSettings(next);
              saveSettings(next);
            }}>
            <span className="material-symbols-outlined">{manual?"back_hand":"smart_toy"}</span>
            <span className="es-nav-label">{manual?"手动":"自动"}</span>
          </button>}
          view={view}
          onView={handleNav}
          topActions={topActions}
          topEnd={topEnd}
          debugOpen={debugOpen}
          onToggleDebug={() => setDebugOpen((v) => !v)}
          showDebug={view === "battle" && stage === "run"}
        >
        <div className="es-content">
          {/* 页面切换只隐藏战场，独立窗口继续接收快照和回传操作。 */}
          <div style={{ display: view === "battle" ? "contents" : "none" }}>
            {ready ? (
              <BattleView manualMode={manual}
                combatants={cardCombatants}
                selectedId={selectedId}
                movePreview={movePreview}
                pendingPlaceName={pendingPlaceName}
                pendingCombatant={pendingCombatant}
                onCancelPendingPlace={cancelPendingPlace}
                obstacles={obstacles}
                difficult={difficult}
                fog={sightFog}
                water={water}
                chasm={chasm}
                traps={traps}
                colorNotes={colorNotes}
                onColorNote={updateColorNote}
                mapTexts={mapTexts}
                onMapTexts={next => {
                  if (undoRef.current) return;
                  beginUndo(round, undefined, "地图文字");
                  sceneDirtyRef.current = true;
                  setMapTexts(next);
                  commitSceneStroke();
                }}
                cellColors={cellColors}
                mapColor={mapColor}
                onSetMapColor={applyMapColor}
                colorHistory={colorHistory}
                objects={objects}
                sceneTool={sceneTool}
                mapCols={mapCols}
                mapRows={mapRows}
                onSetMapSize={setMapSize}
                turnOrder={turnOrder}
                turnIndex={turnIndex}
                round={round}
                log={log}
                monsters={monsters}
                teams={teams}
                parties={parties}
                charPool={charPool}
                aim={aim?.attack.referenceSegments
                  ? {...aim,attack:{...aim.attack,range:segmentRange(aim.attack,aimSel.length)}} : aim}
                aimOrigin={aimOrigin}
                aimSel={aimSel}
                aimArea={aimArea}
                auraView={auraView}
                forcedMove={forcedMoveView}
                zones={visibleZones}
                zoneBuild={zoneBuild}
                invalidZoneCell={invalidZoneCell}
                onConfirmZoneBuild={confirmZoneBuild}
                onCancelZoneBuild={cancelZoneBuild}
                onCellClick={onCellClick}
                onSceneStrokeStart={beginSceneStroke}
                onSceneStrokeEnd={commitSceneStroke}
                onConfirmMove={confirmMove}
                onCancelMove={cancelMove}
                onMoveTokenTo={moveTokenTo}
                onToggleCondition={onTokenToggleCondition}
                bindTarget={bindTarget}
                onBindSummoner={onBindSummoner}
                onUnbindSummoner={onUnbindSummoner}
                onDismissSummon={onDismissSummon}
                bindMaster={bindMaster}
                onSetMaster={onSetMaster}
                onClearMaster={onClearMaster}
                onConfirmAim={onConfirmAim}
                onCancelAim={cancelAim}
                onRemoveAimSel={onRemoveAimSel}
                onForcedMoveDir={handleForcedMoveDir}
                onSelectCombatant={setSelectedId}
                onPickAttack={onPickAttack}
                onPatch={onPatch}
                onPatchCid={onPatchCid}
                onSetInitiative={onSetInitiative}
                onApplyDamage={onApplyDamage}
                onApplyHeal={onApplyHeal}
                onApplyDamageTo={applyDamageTo}
                onApplyHealTo={applyHealTo}
                onUseSurge={onUseSurge}
                onRemove={onRemove}
                onSetAttacks={onSetAttacks}
                onSetSceneTool={setSceneTool}
                onRollInitiative={rollInitiative}
                onManualInitiative={() => setManualInitDlgOpen(true)}
                onEndTurn={endTurn}
                autoActionBudget={settings.auto.turn.actionBudget}
                onAction={onAction}
                onRemoveOngoing={onRemoveOngoing}
                onAddOngoing={onAddOngoing}
                onRemoveEffect={onRemoveEffect}
                onAddNote={onAddNote}
                onDeathSave={onDeathSave}
                onToggleSlot={(cid,slot)=>{
                  const actor=combatants.find(c=>c.cid===cid);
                  if(!actor || cid!==turnOrder[turnIndex])return;
                  if(undoRef.current || pendingOA || moveSessionRef.current){
                    pushLog("请先完成当前动作，再调整动作槽。","warn");return;
                  }
                  const budget=toggleActionSlot(actor.actionBudget??freshActionBudget(),slot);
                  const label=slot==="free"?"自由攻击":ACTION_SLOT_LABEL[slot]+"动作";
                  const text=actor.name+" · "+label+(budget[slot==="free"?"freeAttack":slot]?"恢复可用":"标记已用");
                  beginUndo(round,cid,text);
                  snapBefore(cid);
                  writeEconomy(cid,{actionBudget:budget});
                  pushTurnLog(text,"normal","action",cid);
                  commitUndo();
                }}
                onSpendActionPoint={onSpendActionPoint}
                onUndoUnit={id=>id===-1?undoLatest():requestUndo(()=>undoUnit(id))}
                onUndoTurn={(cid,rd)=>requestUndo(()=>undoTurn(cid,rd))}
                onEditLog={editLogText}
                onSurprise={surprise}
                stage={stage}
                onCreateMap={createMap}
                onExportEncounter={saveEncounter}
                onImportEncounter={() => loadEncRef.current?.click()}
                onImportMapBg={() => mapBgRef.current?.click()}
                mapBg={mapBg}
                mapBgAlign={mapBgAlign}
                mapBgDlg={mapBgDlg}
                mapBgCalib={mapBgCalib}
                onOpenMapBg={() => setMapBgDlg(true)}
                onCloseMapBg={() => {
                  setMapBgDlg(false);
                  setMapBgCalib(false);
                }}
                onRemoveMapBg={removeMapBg}
                onMapBgAlign={setMapBgAlign}
                onStartCalib={() => {
                  // 框选校准按未旋转的图片坐标系计算；已旋转时先转回 0°（旋转无损，点 3 次即回）
                  if ((mapBgAlign.rotation ?? 0) !== 0) {
                    pushLog("请先将地图旋转回 0° 再框选校准。", "warn");
                    return;
                  }
                  setMapBgCalib(true);
                }}
                onCancelCalib={() => setMapBgCalib(false)}
                onCalibRect={(rect) => {
                  setMapBgAlign((prev) => calibMapBgFromRect(prev, rect, CELL));
                  setMapBgCalib(false);
                }}
                encLib={encLib}
                onDeleteEncounter={removeFromLib}
                onOpenEncounter={openEncounter}
                onAddCombatant={addCombatant}
                onSaveTeams={(next) => {
                  setTeams(next);
                  saveTeams(next);
                }}
                onAssignTeam={assignTeamToTokens}
                onPlacePartyMember={placePartyMember}
                onImportD4e={importD4eToPool}
                onCreateParty={createParty}
                onRenameParty={renameParty}
                onDeleteParty={deleteParty}
                onAddPartyMember={addPartyMember}
                onRemovePartyMember={removePartyMember}
                onMemberColor={memberColor}
                onOpenCharacter={openCharacter}
                leftTab={leftTab}
                turnOpen={turnOpen} closeTurn={()=>setTurnOpen(false)}
                leftOpen={leftOpen}
                sideOpen={sideOpen}
                monsterDetailOpen={monsterDetailOpen}
                characterDetailOpen={characterDetailOpen}
                onSetMonsterDetailOpen={setMonsterDetailOpen}
                onSetCharacterDetailOpen={setCharacterDetailOpen}
                initiativeOpen={initiativeOpen}
                onSetInitiativeOpen={setInitiativeOpen}
                onSetLeftOpen={setLeftOpen}
                onSetSideOpen={setSideOpen}
                onToggleRoster={toggleRoster}
                onRotateMap={rotateMapCW}
                onRotateMapCCW={rotateMapCCW}
                leftSetupTab={leftSetupTab}
                onSetLeftSetupTab={setLeftSetupTab}
                sideTab={sideTab}
                onSetSideTab={setSideTab}
                panelLayout={settings.panelLayout}
                rosterOpen={rosterOpen}
                showHpBar={settings.showHpBar}
                terrainOpacity={preferences.terrainOpacity}
                onSetTerrainOpacity={(v) => {
                  const next = { ...preferences, terrainOpacity: v };
                  setSettings(next);
                  saveSettings(next);
                }}
                onOpenRules={openRules}
                notify={pushLog}
              />
            ) : (
              <div className="es-loading">
                {error ? `数据加载失败：${error}` : "加载怪物数据…"}
              </div>
            )}
          </div>
          {view === "flow" ? (
            <FlowPage
              encounterName={currentEnc?.name ?? "未命名遭遇"}
              world={flowProjection.world}
              nodes={flowProjection.nodes}
              pending={flowProjection.pending}
              names={flowProjection.names}
              actorOrder={turnOrder}
              activeId={turnOrder[turnIndex] ?? null}
              undoUnitIds={undoUnitIds}
              onRewindNode={(node) => {
                if (node.undoUnitId !== undefined) undoUnit(node.undoUnitId);
              }}
              onBack={() => handleNav("battle")}
            />
          ) : view === "analyze" ? (
            <AnalysisPage
              encounterName={currentEnc?.name ?? "未命名遭遇"}
              combatants={combatants}
              library={monsters}
              onApplyToEncounter={onPatchCid}
              onBack={() => handleNav("battle")}
            />
          ) : view === "battle" ? null : view === "monsters" ? (
            <MonstersView
              monsters={monsters}
              teams={teams}
              onSaveTeams={(t) => {
                setTeams(t);
                saveTeams(t);
              }}
            />
          ) : view === "characters" || view === "carbuild" ? (
            <CharactersView
              parties={parties}
              monsters={monsters}
              charPool={charPool}
              onImportD4e={importD4eToPool}
              onCreateParty={createParty}
              onRenameParty={renameParty}
              onDeleteParty={deleteParty}
              onAddPartyMember={addPartyMember}
              onRemovePartyMember={removePartyMember}
              onMemberColor={memberColor}
              onPlacePartyMember={(id, stats, color) => { placePartyMember(id, stats, color); setView("battle"); }}
              onEditChar={editCharInCarBuild}
              onDeleteChar={deleteCharFromPool}
              onSetPlayerName={setCharPlayerName}
              activeId={activeCardId}
              notify={pushLog}
            >
              <CarBuildView
                onActive={setActiveCardId}
                charPool={charPool}
                onSaveCard={saveCharCard}
                onDeleteCard={deleteCharFromPool}
                seed={carSeed}
                onSeedConsumed={() => setCarSeed(null)}
              />
            </CharactersView>
          ) : view === "homebrew" ? (
            <HomebrewPage />
          ) : view === "builder" ? (
            <MonsterBuilder onDeploy={addCombatant} />
          ) : view === "settings" ? (
            <SettingsView
              settings={preferences}
              onChange={(s) => {
                setSettings(s);
                saveSettings(s);
              }}
            />
          ) : view === "export" ? (
            <ExportView
              combatants={combatants}
              obstacles={obstacles}
              difficult={difficult}
              fog={sightFog}
              water={water}
              chasm={chasm}
              traps={traps}
              parties={parties}
              cols={mapCols}
              rows={mapRows}
              turnOrder={turnOrder}
              turnIndex={turnIndex}
              teams={teams}
              settings={settings}
              notify={pushLog}
            />
          ) : (
            <div className="es-view rules es-library-books"><ThemeScope>
              <Encyclopedia layout="double" initialQuery={rulesPrefill} deploy={name => {
                const stats = monsters.find(m => m.name === name);
                if (!stats) { window.alert("当前遭遇怪物库没有匹配的怪物。"); return false; }
                addCombatant(stats);
                setView("battle");
                return true;
              }} />
            </ThemeScope></div>
          )}
        </div>
      </AppShell>
      </MapTools.Provider>
      </QuickContext.Provider>
      {manual && desk && <ManualDesk aimPower={(cid,power)=>{setDesk(false);onPickAttack(cid,power)}} all={combatants} current={turnOrder[turnIndex]??""} round={round}
        initialActor={typeof desk==="string"?desk:undefined}
        zones={visibleZones}
        remove={z=>expireZones([z.id],"手动移除区域","system",z.ownerCid)}
        place={(attackerId,attack,manualArea,movingId)=>{
          const actor=combatants.find(c=>c.cid===attackerId);
          if(!actor?.pos)return;
          setSceneToolState(null);
          setDesk(false);
          setInvalidZoneCell(null);
          const build:ZoneBuild={kind:"zone",attackerId,attack,manualArea,movingId,alreadyDeclared:!!movingId,seq:[]};
          if(manualArea.mode==="aura")placeZone(build,[...areaCells(manualArea,actor.pos,mapCols,mapRows,obstacles)]);
          else setZoneBuild(build);
        }}
        close={()=>{setDesk(false);setReviewEnd(false)}}
        advance={reviewEnd?()=>{setDesk(false);setReviewEnd(false);finishTurn()}:undefined}
        apply={(task,result)=>{
          const actor=combatants.find(c=>c.cid===turnOrder[turnIndex]);
          if(!actor)return;
          const next=settleTask(actor,round,task,result);
          if(next===actor)return;
          if(task.kind==="save" && result==="失败" && task.od?.failures){
            const step=task.od.failures[task.od.failed??0];
            if(step && "grant" in step) pushLog("首次豁免失败，请手动执行对最近盟友的自由基本攻击。","warn");
          }
          const label=tokenName(actor,combatants)+" · "+task.label+" · "+result+(next.hp!==actor.hp?" HP "+actor.hp+" → "+next.hp:"");
          beginUndo(round,actor.cid,label);
          snapBefore(actor.cid);
          patchCombatant(actor.cid,()=>next);
          pushTurnLog(label,"normal",task.at,actor.cid);
          commitUndo();
        }}
        start={(attackerId,attack,targetIds,manualDamage)=>{
          setDesk(false);
          setPendingAttack({attackerId,attack,targetIds,manualDamage,rangeText:"",forced:false});
        }}
        resolve={(target,keys,index,ok,group)=>{
          const label=tokenName(target,combatants)+" · "+(index===-2?"解除标记":index>=0?"解除 "+target.effects?.[index]?.label:
            keys.map(k=>CONDITION_LABEL[k]).join("、")+" 豁免"+(ok?"成功":"失败"));
          beginUndo(round,target.cid,label);
          snapBefore(target.cid);
          patchCombatant(target.cid,c=>{
            if(!ok)return markDone(c,round,group?["save:"+group]:keys.map(k=>"save:"+k));
            if(index>=0)return withAuraEffects(c,withoutEffectAt(c,index));
            if(index===-1)return finishConditionSave(c,{keys,group});
            const until={...c.condUntil};
            for(const k of keys)removeSavedCondition(until,k);
            const next = {...c,condUntil:until,conditions:c.conditions.filter(k=>!keys.includes(k) || until[k])};
            if (index===-2) next.effects = next.effects?.filter(e=>e.aura?.status!=="marked");
            return next;
          });
          pushTurnLog(label,"normal","action",target.cid,{targetIds:[target.cid]});
          commitUndo();
        }}/>}

      {/* 攻击结算条（底部固定、非模态；瞄准点选目标后出现）。借机结算条弹出时隐藏，避免双条重叠 */}
        {showRemovals && stage==="run" && !!absent.length && <div className="es-overlay">
          <section className="es-dialog" role="dialog" aria-label="离场与返场">
            <h3>离场与返场</h3>
            {absent.map(c=>{
              const r=c.removal!,rule=r.rule;
              const source=combatants.find(x=>x.cid===r.sourceId);
              const anchor=combatants.find(x=>x.cid===anchorId(r));
              const preview=endRemoval(c,anchor,"effect");
              const squares=returnSquares(preview,{combatants,cols:mapCols,rows:mapRows,obstacles});
              return <form key={c.cid} onSubmit={e=>{
                e.preventDefault();
                const data=new FormData(e.currentTarget);
                const action=(e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
                const score=Number(data.get("score"));
                if (!action) return;
                resolveRemoval(c,action==="escape"?{escape:score}:action==="save"?{save:score}:
                  action==="release"?"release":"effect",squares[Number(data.get("square"))]);
              }}>
                <p>{tokenName(c,combatants)} · {source && responseName(source)}【{source?.attacks.find(a=>a.key===r.powerKey)?.name??"离场"}】</p>
                {!r.ended && rule.review && <p>DM 核对{rule.review}</p>}
                {squares.length ? <label>返场格 <select name="square">{squares.map((p,i)=>
                  <option key={i} value={i}>({p.x+1}, {p.y+1})</option>)}</select></label> : "暂无合法返场格"}
                {!r.ended && (rule.escapeDC || rule.saveOn) && <>
                  <input type="number" required name="score" aria-label="检定总值" placeholder="检定总值"/>
                  <button className="md-btn" value={rule.escapeDC?"escape":"save"}>{rule.escapeDC?"挣脱 DC"+rule.escapeDC:"豁免"}</button>
                </>}
                {!r.ended && rule.freeRelease && <button className="md-btn" formNoValidate value="release">来源自由动作释放</button>}
                <button className="md-btn" formNoValidate value="effect" disabled={!!r.ended && !squares.length}>
                  {r.ended?"确认返场":"DM 确认效果已终止"}</button>
              </form>;
            })}
            <button className="md-btn" onClick={()=>setShowRemovals(false)}>关闭</button>
          </section>
        </div>}
        {order && <div className="es-overlay"><section className="es-dialog" role="dialog" aria-label="受令行动"
        style={{padding:20,maxWidth:560,maxHeight:"75vh",overflowY:"auto"}}>
        <strong>{options?responseName(options.unit):"受令者"} · {order.rule.cost==="free"?"自由动作":order.rule.shift?"快步":"受令攻击"}</strong>
        {shiftAllies.map(c=><button key={c.cid} className="md-btn" onClick={()=>
          setGrants(prev=>[{...order,actor:c.cid,allyWithin:undefined},...prev.slice(1)])}>{responseName(c)}</button>)}
        <p>{order.allyWithin?"选择 "+order.allyWithin+" 格内的一名盟友快步":!order.rule.basic.length?"选择快步落点或放弃":order.rule.target==="nearestAlly"?"攻击最近的一个盟友":order.rule.target==="chosen"?
          "由施令者选择攻击目标":"选择基本攻击或快步"}</p>
        {options?.attacks.map(({attack,target,label})=><div key={JSON.stringify([attack.key,target.cid])}>
          <button className="md-btn" onClick={()=>{
            setGrants(prev=>prev.slice(1));
            settleAttack(options.unit,attack,[target.cid],"受令攻击 · "+label);
          }}>{options.unit.rosterHidden?"基本攻击":attack.name} → {responseName(target)} · {label}</button>
        </div>)}
        {options && options.shift>0 && <button className="md-btn" onClick={()=>{
          setGrants(prev=>prev.slice(1));
          setTeleportMode({cid:options.unit.cid,range:options.shift,grantedShift:true});
          setAimArea({cells:burstCells(options.unit.pos!,options.shift,mapCols,mapRows),teleport:true,
            label:"选择快步落点，右键取消"});
        }}>快步至多 {options.shift} 格</button>}
        {!order.rule.basic.length && <button className="md-btn" onClick={()=>setGrants(prev=>prev.slice(1))}>放弃快步</button>}
        {!shiftAllies.length && !options?.attacks.length && !options?.shift && <p>没有可确认的基本攻击或移动，请 DM 核对原文与行动资格。</p>}
        <button className="md-btn" onClick={()=>{
          pushLog("本次受令行动交 DM 裁决。","warn");
          setGrants(prev=>prev.slice(1));
        }}>交 DM 裁决</button>
      </section></div>}
      {waypoint && routeActor?.pos && <MoveStopDialog key={waypoint.journey.spent+"-"+waypoint.journey.attacked}
        actor={routeActor} power={waypoint.power} journey={waypoint.journey} started={!!moveSessionRef.current}
        field={routeField} submit={chooseWaypoint}
        close={()=>moveSessionRef.current?finalizeMoveSession(false):setWaypoint(null)}/>}
      {pendingExtra && <AttackDecisionPanel action={pendingExtra.action} draft={pendingExtra.draft}
        edit={draft=>{if(liveExtra.current===pendingExtra && !pausing.current)setPendingExtra({...pendingExtra,draft})}}
        decide={decideExtra} pause={!pendingExtra.manualParent && !manual && !pendingAttack?.footprint ? pauseExtra : undefined}
        pauseBlocked={pendingExtra.manualParent || manual
          ? "本次裁决不能保存暂停：手动模式下的手动结算攻击不支持暂停，请裁决完这次额外攻击或整笔放弃。"
          : pendingAttack?.footprint ? "本次裁决不能保存暂停：这次攻击包含自动移动，刷新会丢掉落点。" : undefined}
        discard={pendingExtra.manualParent?()=>{
          liveExtra.current=null;
          setPendingExtra(null);
          setPendingAttack(null);
        }:undefined}/>}
      {pendingAttack && !pendingOA && !pendingExtra && !openingExtra.current && !resumePower.current && combatants.some(c=>c.cid===pendingAttack.attackerId) && (
          effectPreview && effectActor && effectTarget ?
          <section className="manual-attack ff-resolution" aria-label="威能效果预览">
            <header><strong>{effectActor.name} · {pendingAttack.attack.name}</strong></header>
            <div className="ff-body"><section>
              <div className="ff-meta">{KIND_LABEL[pendingAttack.attack.kind]}　{pendingAttack.attack.freq}　→ {effectTarget.name}</div>
              <details><summary>查看威能原文</summary>{pendingAttack.attack.effectText}</details>
              {effectPreview.lines.map((line,i)=><p key={i}>{line}</p>)}
              {pendingAttack.attack.powerEffects?.stance && <small>每回合只能进入一个架势，请确认本回合尚未进入过架势。</small>}
              {effectPreview.distance && <small>选定落点后结算全部效果，右键取消不消耗动作或次数。</small>}
            </section></div>
            <div className="manual-target">
              <button type="button" onClick={()=>setPendingAttack(null)}>取消</button>
              <button type="button" onClick={()=>setPendingAttack({...pendingAttack,
                attack:{...pendingAttack.attack,powerEffects:undefined}})}>手动处理</button>
              <button type="button" className="md-btn" onClick={()=>{
                if(liveAttack.current!==pendingAttack)return;
                if(effectPreview.distance){
                  startTeleport(effectActor,effectPreview.distance,pendingAttack.attack);
                  setPendingAttack(null);
                }else if(applyPowerEffects(pendingAttack,pendingAttack.attack,effectActor,effectTarget))setPendingAttack(null);
              }}>{effectPreview.distance?"选择传送落点":"确认并应用"}</button>
            </div>
          </section> :
          (manual || pendingAttack.manualDamage!==undefined) && !pendingAttack.review ?
        <ManualAttack key={JSON.stringify([pendingAttack.attackerId,pendingAttack.attack.key,pendingAttack.targetIds])}
          preview={(row,id)=>manualPlan(row,id)?.receipt}
          picking={!!aim}
          pick={(id,power,callback)=>{
            extraPick.current=callback;
            setAim({attackerId:id,attack:power});
            setAimSel([]);setAimOrigin(null);setAimArea(null);setMovePreview(null);setSceneToolState(null);
          }}
          preset={pendingAttack.manualDamage}
          current={turnOrder[turnIndex]} source={checkCombatants.find(c=>c.cid===pendingAttack.attackerId)!}
          ctx={{combatants:checkCombatants,cols:mapCols,rows:mapRows,obstacles}}
          all={checkCombatants} actor={tokenName(checkCombatants.find(c=>c.cid===pendingAttack.attackerId)!,checkCombatants)}
          attack={pendingAttack.attack}
          targets={pendingAttack.targetIds.flatMap(cid=>{
            const c=checkCombatants.find(x=>x.cid===cid);
            return c?[c]:objects[cid]?[objectAsTarget(objects[cid])]:[];
          })}
          onClose={()=>setPendingAttack(null)} onApply={recordManual}/> :
        <AttackDialog
          battlefield={{combatants:checkCombatants,obstacles,fog:sightFog,anchor:pendingAttack.anchor,
            cover:pendingAttack.coverByTarget,mode:pendingAttack.attack.key==="es-act-charge"?"charge":"normal"}}
          prior={pendingAttack.review?undefined:replayableAttack(branches,round,pendingAttack.attackerId,
            pendingAttack.attack.key,pendingAttack.targetIds,pendingAttack.segmentTargets)}
          responses={pendingAttack.review?undefined:{
            ctx:{combatants:checkCombatants,cols:mapCols,rows:mapRows,obstacles},current:turnOrder[turnIndex],
            enforce:settings.auto.turn.actionBudget,used:pendingAttack.responses,onApply:recordManual,
            picking:!!aim,pick:(id,power,callback)=>{
              extraPick.current=callback;
              setAim({attackerId:id,attack:power});
              setAimSel([]);setAimOrigin(null);setAimArea(null);setMovePreview(null);setSceneToolState(null);
            }
          }}
          review={pendingAttack.review}
          segmentTargets={pendingAttack.segmentTargets}
          attacker={checkCombatants.find((c) => c.cid === pendingAttack.attackerId)!}
          attack={pendingAttack.attack}
          targets={pendingAttack.targetIds
            .map((cid) => {
              const c = checkCombatants.find((x) => x.cid === cid);
              if (c) return c;
              // 批 4-4a-3：物体目标 → 伪 Combatant（防御/HP 取物体数据；will 极高=免疫意志攻击）
              const o = objects[cid];
              return o ? objectAsTarget(o) : null;
            })
            .filter((c): c is Combatant => !!c)}
          rangeText={pendingAttack.rangeText}
          locked={pendingAttack.forced}
          auto={settings.auto}
          rosterOpen={rosterOpen}
          cover={pendingAttack.coverByTarget}
          flanking={pendingAttack.flankByTarget}
          conceal={pendingAttack.concealByTarget}
          onResolve={handleResolve}
          onClose={()=>{
            if(liveAttack.current!==pendingAttack)return;
            if(!pendingAttack.review){setPendingAttack(null);return;}
            if(reviewed.current.has(pendingAttack))return;
            reviewed.current.add(pendingAttack);
            const record=undoRef.current?.powerRecord;
            if(!record || record.id!==pendingAttack.declarationId)return;
            record.reviewed=true;
            resolveAttackBody(pendingAttack.review,true);
          }}
        />
      )}

      {flowOpen && <BattleFlowDialog segments={flowSegments} onClose={() => setFlowOpen(false)} />}

      {/* 借机结算条（批 2-3）：移动/威能借机检测命中后弹出，DM 应用/跳过/取消后再继续原动作 */}
      {pendingOA && !pendingOA.protecting && (
        <OABar
          restored={pendingOA.restored}
          onDraft={pendingOA.kind==="reaction"?draft=>{
            if(liveOA.current!==pendingOA || pausing.current)return;
            const action=saveDecision(pendingOA.action,draft);
            setPendingOA({...pendingOA,...reactionView(action)});
          }:undefined}
          onPause={canPause?pausePower:undefined}
          declared={pendingOA.kind==="power" ? undoRef.current?.powerRecord?.charges.find(c=>c.role==="original") : undefined}
          previewProtection={previewProtection}
          onProtect={pendingOA.kind==="power" && !pendingOA.protectedOnce ? protectMover : undefined}
          key={`${pendingOA.kind}|${pendingOA.mover.cid}|${pendingOA.mover.pos?.x},${pendingOA.mover.pos?.y}|${pendingOA.provokers
            .map((p) => `${p.enemyCid}@${p.fromCell.x},${p.fromCell.y}#${p.atIndex}`)
            .join(";")}`}
          kind={pendingOA.kind}
          mover={chargeDefense(checkCombatants === combatants ? pendingOA.mover : checkCombatants.find(c=>c.cid===pendingOA.mover.cid) ?? pendingOA.mover,
            pendingOA.kind==="move"?moveSessionRef.current?.charge?.attack:undefined)}
          provokers={pendingOA.provokers}
          ctx={{ combatants:checkCombatants, cols: mapCols, rows: mapRows, obstacles,fog:sightFog,noDamageMods:!settings.auto.life.damageMods }}
          autoResolve={settings.auto.trigger.oppResolve}
          enforceBudget={settings.auto.turn.actionBudget}
          rosterOpen={rosterOpen}
          onApply={onOaApply}
          onSkip={onOaSkip}
          onCancel={onOaCancel}
        />
      )}

      {/* D-053 待裁决弹窗队列：区域/灵气等含 DM 裁决项的提示，逐条处理 */}
      {notices.length > 0 && (
        <NoticeDialog title={notices[0].title} lines={notices[0].lines} count={notices.length} onClose={closeNotice} />
      )}

      {/* B5 调试指令窗口：固定在战斗视图底部（仅进行阶段）；展开/收起由左栏导航「调试」入口控制 */}
      {view === "battle" && stage === "run" && (
        <DebugConsole open={debugOpen} onClose={() => setDebugOpen(false)} onCommand={executeDebugCommand} kpi={dmAdjudicationCount} />
      )}

      {/* 存储写入失败提示：宿主存档统一走 safeSetItem 广播，避免写满后静默丢档 */}
      <div className="es-4e">
        <StorageAlert
          backupLabel="前往导出备份"
          onBackup={() => handleNav("export")}
          onInspect={() => handleNav("homebrew")}
        />
      </div>

      {/* 突袭轮：选择突袭者 */}
      {surpriseDlgOpen && (
        <SurpriseDialog
          combatants={combatants}
          onCancel={() => setSurpriseDlgOpen(false)}
          onConfirm={startSurprise}
        />
      )}

      {formRequest && <dialog ref={el=>{if(el && !el.open)el.showModal()}} onCancel={()=>setFormRequest(null)}
        aria-label="选择形态" style={{maxWidth:"34rem",borderRadius:10,padding:24}}>
        <form onSubmit={e=>{
          e.preventDefault();
          const actor=combatants.find(c=>c.cid===formRequest.actor.cid);
          const power=actor?.attacks.find(p=>p.key===formRequest.power.key);
          if (!actor || !power || JSON.stringify(power)!==JSON.stringify(formRequest.power) ||
              actor.rosterHidden || undoRef.current || pendingOA || pendingAttack || moveSessionRef.current) {
            setFormRequest(null);return window.alert("发动条件已变化，请重新选择。");
          }
          const data=new FormData(e.currentTarget);
          if (applyPowerEffects(formRequest,power,actor,actor,undefined,{
            index:Number(data.get("option")),individual:String(data.get("individual")??"").trim()||undefined,
            eligible:data.has("eligible"),seen:data.has("seen") || undefined,manualDuration:data.has("duration")
          })) setFormRequest(null);
        }}>
          <h3>{formRequest.actor.name} · {formRequest.power.name}</h3>
          <p>{formRequest.power.effect}</p>
          <label>形态 <select name="option" required>
            {formRequest.rule.options.length>1 && <option value="">请选择</option>}
            {formRequest.rule.options.map((o,i)=><option key={i} value={i}>{describeForm(o)}</option>)}
          </select></label>
          {formRequest.rule.requiresSeen && <>
            <p><label>复制个体 <input name="individual" placeholder="普通外观留空"/></label></p>
            <p><label><input type="checkbox" name="eligible"/>复制时已核实该个体符合形态限制</label></p>
            <p><label><input type="checkbox" name="seen"/>已确认使用者见过该个体</label></p>
          </>}
          {canAdjudicateDuration(formRequest.rule) && <p><label><input type="checkbox" name="duration" required/>
            卡面未写期限，DM 已裁定并将在到期时手动移除</label></p>}
          {formRequest.rule.insightDC && <p>可从棋子的效果移除入口进行洞察检定。</p>}
          <button type="submit">确认使用</button>{" "}
          <button type="button" onClick={()=>setFormRequest(null)}>取消</button>
        </form>
      </dialog>}
      {disguise && <dialog ref={el=>{if(el && !el.open)el.showModal()}} onCancel={()=>setDisguise(null)}
        aria-label="识破外观" style={{maxWidth:"34rem",borderRadius:10,padding:24}}>
        <form onSubmit={e=>{
          e.preventDefault();
          const {actor,index}=disguise;
          const data=new FormData(e.currentTarget);
          const live=combatants.find(c=>c.cid===actor.cid);
          if (!live || live.rosterHidden || undoRef.current || !live.effects?.[index]?.form ||
              JSON.stringify(live.effects[index])!==JSON.stringify(actor.effects?.[index])) {
            setDisguise(null);return window.alert("效果已变化或有待结算操作，请重新选择。");
          }
          const observer=combatants.find(c=>c.cid===data.get("observer"));
          const remove=(e.nativeEvent as SubmitEvent).submitter?.getAttribute("name")==="remove";
          let next:Combatant,text:string;
          if (remove) {
            next=withAuraEffects(live,withoutEffectAt(live,index));
            text=live.name+" 移除 "+live.effects[index].label;
          } else {
            if (!observer || !data.get("total")) return;
            const result=checkDisguise(live,observer,Number(data.get("total")));
            if (result.coverage==="partial") return window.alert(result.reason);
            next=result.next;
            text=tokenName(observer,combatants)+" 洞察 "+data.get("total")+" 对 DC"+result.dc+
              (result.success?"，已识破":"，未识破")+tokenName(live,combatants)+" 的外观";
          }
          beginUndo(round,turnOrder[turnIndex],text);
          snapBefore(live.cid);
          patchCombatant(live.cid,()=>next);
          pushTurnLog(text,"normal","action",live.cid);
          commitUndo();
          setDisguise(null);
        }}>
          <h3>{disguise.actor.effects?.[disguise.index]?.label}</h3>
          {disguise.actor.effects?.[disguise.index]?.form?.revealedTo.map(id=>{
            const observer=combatants.find(c=>c.cid===id && !c.rosterHidden);
            return observer && <p key={id}>{tokenName(observer,combatants)} 已识破外观</p>;
          })}
          <label>观察者 <select name="observer" required>
            <option value="">请选择</option>
            {combatants.filter(c=>c.cid!==disguise.actor.cid && c.pos && !c.rosterHidden && !isDead(c) &&
              appearanceFor(disguise.actor,c.cid))
              .map(c=><option key={c.cid} value={c.cid}>{tokenName(c,combatants)}</option>)}
          </select></label>
          <p><label>洞察检定总值 <input name="total" type="number" step="1" required/></label></p>
          <button type="submit">判定识破</button>{" "}
          <button type="submit" name="remove" formNoValidate>移除整个效果</button>{" "}
          <button type="button" onClick={()=>setDisguise(null)}>取消</button>
        </form>
      </dialog>}
      {/* 手动录入先攻：填总值后自动排序 */}
      {libraryError && <aside role="alert" style={{position:"fixed",bottom:12,left:12,zIndex:9999,padding:12,background:"#392d22",color:"white"}}>存档库读取失败，已暂停保存和删除。请检查浏览器存储权限和剩余空间。{" "}
        <button onClick={()=>{setLibraryError(false);retryLibrary(n=>n+1)}}>重新读取</button>
      </aside>}
      {initReview && (
        <dialog ref={el=>{if(el && !el.open) el.showModal()}} onCancel={e=>e.preventDefault()}
          aria-label="先攻复核" style={{maxHeight:"80vh",maxWidth:"90vw",borderRadius:10,padding:24}}>
          <form key={initReview.history.length} onSubmit={e=>{e.preventDefault();reviseInitiative(e.currentTarget)}}>
            <h3>先攻复核</h3>
            <p>修改加值后请重新掷骰。确认后开始第一回合。</p>
            {initReview.rows.map(({c,step})=><p key={c.cid}>
              {step.label} {step.initiative?.sourceCid===c.cid &&
              <label>加值 <input type="number" required step={1} min={-9999} max={9999} style={{width:80}}
                name={"mod-"+c.cid} defaultValue={step.initiative.modifier}
                onInput={e=>{const button=e.currentTarget.form?.querySelector<HTMLButtonElement>("[data-accept]");if(button)button.disabled=true}} /></label>}
            </p>)}
            <button type="submit">重新掷先攻</button>{" "}
            <button type="button" data-accept onClick={()=>{beginInitiative(initReview.rows,initReview.history);setInitReview(null)}}>确认先攻</button>{" "}
            <button type="button" onClick={()=>setInitReview(null)}>取消开局</button>
          </form>
        </dialog>
      )}
      {manualInitDlgOpen && (
        <ManualInitiativeDialog
          combatants={combatants}
          onCancel={() => setManualInitDlgOpen(false)}
          onConfirm={startManualInitiative}
        />
      )}

      {/* 回合开始顺序：再生与持续伤害同时存在时，由用户选先后 */}
      {startOrderPrompt && (
        <TurnStartOrderDialog
          key={JSON.stringify(startOrderPrompt)}
          prompt={startOrderPrompt}
          onChoose={choice=>{
            if (startOrderPrompt.key !== `${round}:${turnOrder[turnIndex]}`) {
              setStartOrderPrompt(null); return;
            }
            if (!arrange(startOrderPrompt.items,choice)) return;
            if (startOrderPrompt.resume) {
              setStartOrderPrompt(null);
              startOrderPrompt.resume(choice);
              return;
            }
            if (startOrderPrompt.at==="start") runBoundary("start",choice);
            else finishTurn(choice);
          }}
        />
      )}

      {/* 效果「强制移动」模式浮层栏 */}
      {stage === "run" && effectMove && (
        <div className="es-fmovebar">
          <div className="es-fmovebar-info">
            <b>{effectMove.segmentMove ? effectMove.attack.name+" · 剩余 "+((forcedMoveMaxDist(effectMove.attack)??0)-(effectMove.steps??[]).reduce((n,s)=>n+s.dist,0))+" 格" : "强制移动模式"}</b>
            <span>
              点击要移动的目标棋子 → 周围出现 <b>8 方向箭头</b>（灰=不可达，数字=可移格数），点箭头逐格移动；
              也可直接点其 <b>直线</b>（直/斜）合法落点移动；可逐个移动多个目标。
            </span>
            <span className="es-fmovebar-hint">
              {effectMove.mover
                ? `当前选中移动对象：${combatants.find((c) => c.cid === effectMove.mover)?.name ?? ""}`
                : `${effectMove.moved.length} 个目标已移动`}
            </span>
          </div>
          <div className="es-fmovebar-actions">
            <button className="es-btn-inline" onClick={cancelForcedMove}>{effectMove.segmentMove?"放弃滑移":"取消"}</button>
            <button className="es-btn-apply" onClick={finishEffectMove}>完成移动并结算效果</button>
          </div>
        </div>
      )}

      {/* 效果型威能：移动结束后的效果结算弹窗（仅 DM 裁决兜底时出现；语义化已自动挂载） */}
      {pendingEffect && (
        <EffectDialog
          key={JSON.stringify(pendingEffect.defaultTargets)}
          attack={pendingEffect.attack}
          combatants={combatants}
          attackerId={pendingEffect.attackerId}
          activeId={turnOrder[turnIndex]}
          defaultTargets={pendingEffect.defaultTargets}
          specsOverride={pendingEffect.specsOverride}
          onApply={(targets) => applyEffect(pendingEffect, targets)}
          onClose={() => {
            if (pendingEffect.finishMove) commitUndo();
            setPendingEffect(pendingEffect.next??null);
          }}
        />
      )}

      {/* 强制移动直线落点被阻挡（批 3 收尾）：停在障碍前（规则默认）或 DM 自定义距离 */}
      {blockedMove && (
        <BlockedMoveDialog
          info={blockedMove}
          onMove={(dist) => {
            const mover = mapCombatants.find((c) => c.cid === blockedMove.moverCid);
            if (mover?.pos) applyForcedMoveStraight(mover, dist > 0 ? blockedMove.pts[dist - 1] : { ...mover.pos }, dist);
            setBlockedMove(null);
          }}
          onClose={() => setBlockedMove(null)}
        />
      )}

      {/* 管理阶段「导入遭遇」隐藏文件框（触发按钮位于遭遇视图二层顶栏） */}
      <input
        ref={loadEncRef}
        type="file"
        accept=".json,application/json"
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) loadEncounter(f);
          e.target.value = "";
        }}
      />

      {/* 地图背景图隐藏文件框（「导入地图」按钮触发；导入后进入进行阶段并打开对齐面板） */}
      <input
        ref={mapBgRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) importMapBg(f);
          e.target.value = "";
        }}
      />
    </>
  );
}

/** 最近攻击的 FightFlow 执行记录：切换攻击段，点击节点检查骰值与状态差分。 */
function BattleFlowDialog({ segments, onClose }: { segments: BattleFlowSegment[]; onClose: () => void }) {
  const [activeId, setActiveId] = useState<number | undefined>(() => segments[segments.length - 1]?.id);
  const [selected, setSelected] = useState<TraceNode | null>(null);
  const active = segments.find((s) => s.id === activeId) ?? segments[segments.length - 1];
  return (
    <div className="es-overlay" onClick={onClose}>
      <div className="es-dialog" style={{ width: 1040, height: "82vh", display: "flex", flexDirection: "column", overflow: "hidden" }} onClick={(e) => e.stopPropagation()}>
        <div className="es-dialog-head">
          <span className="es-dialog-title">FightFlow 工作流</span>
          <span className="es-dialog-sub">最近 {segments.length} 次攻击 · 手填骰值不会重新随机</span>
          <button className="es-dialog-close" onClick={onClose}>×</button>
        </div>
        <main className="fl-main">
          <div className="fl-segs">
            {segments.length === 0 ? <span className="fl-muted">尚无攻击结算记录</span> : segments.map((s) => (
              <button key={s.id} className={`fl-seg ${s.id === active?.id ? "active" : ""}`} onClick={() => { setActiveId(s.id); setSelected(null); }}>{s.title}</button>
            ))}
          </div>
          <FlowView trace={active?.trace ?? []} selectedId={selected?.id} onSelect={setSelected} />
          <section className="fl-detail">
            <h2>节点详情</h2>
            {!selected ? <div className="fl-muted">点击上方节点，查看该步输入、骰值与状态差分。</div> : (
              <div>
                <div><b>{selected.label}</b> <span className={`fl-tag ${selected.layer}`}>{selected.layer === "special" ? "特例" : "核心"}</span></div>
                {selected.detail ? <p>{selected.detail}</p> : null}
                {selected.rolls?.map((r, i) => <div key={i}>骰值：{r.expr} = {r.value}{r.manual ? "（手填/已确认）" : "（随机）"}</div>)}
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

/** 强制移动直线落点被阻挡的 DM 裁决对话框（批 3 收尾）：
 * 4E 规则默认停在障碍前一格；DM 可自定义距离（0=原地不动，或任意 ≤ 落点距离）。 */
function BlockedMoveDialog({
  info,
  onMove,
  onClose,
}: {
  info: { moverCid: string; attack: AttackOption; pts: Point[]; blockedAt: number; blockedBy: string };
  onMove: (dist: number) => void;
  onClose: () => void;
}) {
  const max = info.pts.length;
  const [distText, setDistText] = useState(String(Math.max(0, info.blockedAt)));
  const distVal = Math.max(0, Math.min(max, parseInt(distText, 10) || 0));
  const isRuleDefault = info.blockedAt > 0 && distVal === info.blockedAt;
  return (
    <div className="es-overlay" onClick={onClose}>
      <div className="es-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="es-dialog-head">
          <span className="es-dialog-title">强制移动被阻挡</span>
          <span className="es-dialog-sub">【{info.attack.name}】</span>
          <button className="es-dialog-close" onClick={onClose}>×</button>
        </div>

        <div className="es-effect-text">
          {info.blockedAt === 0
            ? <>路径第一格即被「<b>{info.blockedBy}</b>」阻挡，无法移动。</>
            : <>路径第 <b>{info.blockedAt + 1}</b> 格被「<b>{info.blockedBy}</b>」阻挡。</>}
          <br />
          4E 规则默认停在障碍前一格；特殊情况由 DM 裁决（可输入任意距离）。
        </div>

        <div className="es-dmg-section">
          <div className="es-dmg-row">
            <label>移动距离（格；0 = 原地不动，最多 {max} 格）</label>
            <input
              type="number"
              min={0}
              max={max}
              value={distText}
              onChange={(e) => setDistText(e.target.value)}
            />
          </div>
        </div>

        <div className="es-dialog-actions">
          <button className="es-btn-cancel" onClick={onClose}>取消</button>
          <button className="es-btn-apply" onClick={() => onMove(distVal)}>
            {distVal === 0 ? "不移动（原地）" : `移动 ${distVal} 格${isRuleDefault ? "（停在障碍前）" : "（DM 裁决）"}`}
          </button>
        </div>
      </div>
    </div>
  );
}
