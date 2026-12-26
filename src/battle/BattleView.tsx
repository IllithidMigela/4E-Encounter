import { PlayerControls, usePlayerDisplay } from "./PlayerDisplay";
import { paintedColors } from "./colorLegend";
import { terrainLegend } from "./terrainLegend";
// 遭遇视图：地图铺满内容区，先攻栏 / 左栏(桌面工具·回合栏) / 右栏棋子栏 / 底部战斗数据四块改为可拖拽悬浮窗（位置与尺寸会记忆）；
// 工具条(地图尺寸+开关)位于顶部操作栏，顶部四个开关继续控制各浮窗显隐。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AttackOption, BattleActionKind, Combatant, CombatantStats, ConditionKey, FogLevel, MovePreview, ObjectTarget, OngoingDamage, Party, PartyMember, TerrainTool, Zone, ZoneBuild } from "../types";
import type { LogEntry } from "../types";
import type { MonsterTeam, PanelKey, PanelLayout } from "../uiPrefs";
import { SETUP_TABS } from "../uiPrefs";
import MapGrid from "../MapGrid";
import ManageCards from "./ManageCards";
import InitiativeBar from "./InitiativeBar";
import type { EncounterMeta, MapBgAlign } from "./encounterLib";
import MapBgDialog from "./MapBgDialog";
import TurnPanel, { exportEncounterLog } from "./TurnPanel";
import SetupPanel from "./SetupPanel";
import TokenSidePanel from "./TokenSidePanel";
import RosterPanel from "./RosterPanel";
import RosterCopyButtons from "./RosterCopyButtons";
import FloatingPanel, { FLOAT_PILL_H } from "./FloatingPanel";
import { loadFloatLayout } from "./floatLayout";
import { getPanelBridge, publishPanelSnapshot, type PanelCommand, type PanelKind, type PanelSnapshot } from "./panelBridge";
import { isDead } from "../engine";
import type { Point } from "../engine";
import { freshActionBudget } from "./resolve";

export interface BattleViewProps {
  /** 遭遇阶段：manage=管理遭遇(存档库卡片总览) / run=进行遭遇(完整地图) */
  stage: "manage" | "run";
  onCreateMap: () => void;
  onExportEncounter: (meta: EncounterMeta) => void;
  onImportEncounter: () => void;
  /** 地图背景图（导入地图）：触发隐藏文件框 / 背景图 data URL / 对齐参数 / 对齐面板开关与回调 */
  onImportMapBg: () => void;
  mapBg: string | null;
  mapBgAlign: MapBgAlign;
  mapBgDlg: boolean;
  mapBgCalib: boolean;
  onOpenMapBg: () => void;
  onCloseMapBg: () => void;
  onRemoveMapBg: () => void;
  onMapBgAlign: (a: MapBgAlign) => void;
  /** 框选校准：进入/取消框选模式，框选完成返回矩形（es-map 表面坐标） */
  onStartCalib: () => void;
  onCancelCalib: () => void;
  onCalibRect: (rect: { x: number; y: number; width: number; height: number }) => void;
  /** 遭遇存档库（管理阶段卡片 + 存档库共用） */
  encLib: EncounterMeta[];
  onDeleteEncounter: (id: string) => void;
  /** 点击卡片：加载该遭遇并进入进行阶段 */
  onOpenEncounter: (meta: EncounterMeta) => void;
  combatants: Combatant[];
  selectedId: string | null;
  movePreview: MovePreview | null;
  pendingPlaceName: string | null;
  /** 待放置的怪物/角色（放置模式下右侧棋子栏展示其完整数据） */
  pendingCombatant: Combatant | null;
  /** 放置模式下在地图上右键 → 取消放置 */
  onCancelPendingPlace: () => void;
  obstacles: Set<string>;
  difficult: Set<string>;
  fog: Record<string, FogLevel>;
  water: Set<string>;
  chasm: Set<string>;
  traps: Set<string>;
  /** 涂色图层：格 "x,y" → 底色；mapColor = 涂色工具当前画笔颜色 */
  mapTexts: import("./../types").MapText[];
  onMapTexts: (next: import("./../types").MapText[]) => void;
  cellColors: Record<string, string>;
  colorNotes: Record<string, string>;
  onColorNote: (color: string, text: string) => void;
  mapColor: string;
  onSetMapColor: (c: string) => void;
  /** 历史涂色（最近 16 个，最新在前） */
  colorHistory: string[];
  /** 物体目标（批 4-4a-3）：墙/陷阱格 → 物体数据；地图上显示 HP 徽标 */
  objects: Record<string, ObjectTarget>;
  manualMode?:boolean;
  sceneTool: TerrainTool;
  mapCols: number;
  mapRows: number;
  onSetMapSize: (cols: number, rows: number) => void;
  turnOrder: string[];
  turnIndex: number;
  round: number;
  log: LogEntry[];
  monsters: CombatantStats[];
  teams: MonsterTeam[];
  parties: Party[];
  charPool: CombatantStats[];
  aim: { attackerId: string; attack: AttackOption } | null;
  aimOrigin: Point | null;
  aimSel: string[];
  aimArea: { cells: Set<string>; label: string; candidates?:string[] } | null;
  /** 当前展示的灵气（灵气N）：地图高亮环绕持有者的填满区域 */
  auraView: { attackerId: string; attack: AttackOption; radius: number } | null;
  /** 已放置的区域效果 / 墙（批 2b-3：地图青绿渲染） */
  zones: Zone[];
  /** 区域效果放置模式（批 2b-4）：zone=点中心选格集；wall=连续塑形墙；null=无放置 */
  zoneBuild: ZoneBuild | null;
  /** 放置期校验失败的红标格（如非法墙格） */
  invalidZoneCell: string | null;
  /** 放置确认（「完成」按钮） */
  onConfirmZoneBuild: () => void;
  /** 放置取消（「取消」按钮 / 右键地图） */
  onCancelZoneBuild: () => void;
  /** 强制移动方向模式（批 1-8）：当前移动对象 + 最大可移距离 + 已移动目标 */
  forcedMove: { sourceId: string; moverCid: string; maxDist: number; moved: string[] } | null;

  onCellClick: (x: number, y: number, apply?: boolean, axis?: "L" | "LV") => void;
  /** 场景绘制手势：按下开始 / 抬起结束（一次手势=一个撤回单元；D-059） */
  onSceneStrokeStart: () => void;
  onSceneStrokeEnd: () => void;
  onConfirmMove: () => void;
  onCancelMove: () => void;
  onMoveTokenTo: (cid: string, end: Point, path?: Point[], shift?: boolean) => void;
  onToggleCondition: (cid: string, k: ConditionKey) => void;
  /** 批 4-4a-2：召唤兽绑定召出者模式 / 绑定 / 解除绑定 / 解除召唤 */
  bindTarget: string | null;
  onBindSummoner: (cid: string) => void;
  onUnbindSummoner: (cid: string) => void;
  onDismissSummon: (cid: string) => void;
  /** 批 6f：守护者绑定主人模式 / 绑定 / 解除绑定 */
  bindMaster: string | null;
  onSetMaster: (cid: string) => void;
  onClearMaster: (cid: string) => void;
  onConfirmAim: () => void;
  onCancelAim: () => void;
  /** 从目标清单条移除一个已选目标（toggle 的快捷入口） */
  onRemoveAimSel: (cid: string, fromSegment?:number) => void;
  /** 强制移动方向模式：沿 (dx,dy) 方向移动 1 格 */
  onForcedMoveDir: (cid: string, dx: number, dy: number) => void;
  onSelectCombatant: (cid: string) => void;
  onPickAttack: (cid: string, attack: AttackOption) => void;
  onPatch: (patch: Partial<Combatant>) => void;
  /** 按 cid 打补丁（棋子栏速览写回：不依赖当前选中） */
  onPatchCid: (cid: string, patch: Partial<Combatant>, groupValues?: string[]) => void;
  /** 战斗数据栏右键修改先攻总值（已掷先攻时同步重排轮序） */
  onSetInitiative: (cid: string, total: number) => void;
  onApplyDamage: (n: number) => void;
  onApplyHeal: (n: number) => void;
  /** 数据栏 HP 微调：按指定棋子扣血/治疗（批 1-9） */
  onApplyDamageTo: (cid: string, n: number) => void;
  onApplyHealTo: (cid: string, n: number) => void;
  onUseSurge: () => void;
  onRemove: (cid?: string) => void;
  onSetAttacks: (attacks: AttackOption[]) => void;
  onSetSceneTool: (tool: TerrainTool) => void;
  onRollInitiative: () => void;
  /** 手动录入先攻总值 */
  onManualInitiative: () => void;
  onEndTurn: () => void;
  /** 批 3-3b：基础动作（动作预算开关 + 动作派发） */
  autoActionBudget: boolean;
  onAction: (kind: BattleActionKind) => void;
  /** 批 4b-1：右键菜单「效果」——持续伤害/挂载效果的增删 */
  onRemoveOngoing: (cid: string, index: number) => void;
  onAddOngoing: (cid: string, od: OngoingDamage) => void;
  onRemoveEffect: (cid: string, index: number) => void;
  /** 右键菜单「插入备注」：把 DM 手写文本挂到棋子的效果列表 */
  onAddNote: (cid: string, text: string) => void;
  /** 批 3-3c：手动死亡豁免 / 行动点 */
  onDeathSave: () => void;
  onToggleSlot: (cid:string,slot:import("./resolve").ActionSlot)=>void;
  onSpendActionPoint: () => void;
  /** 撤回指定操作单元（回滚到该操作之前） */
  onUndoUnit: (unitId: number) => void;
  /** 整回合回滚（撤销该棋子某一回合的全部操作） */
  onUndoTurn: (cid: string, round: number) => void;
  /** DM 双击回合栏文字后修改该条记录（主窗口为唯一状态源） */
  onEditLog: (id: number, text: string) => void;
  onSurprise: () => void;
  /** 保存怪物编队（新建/改名/删除/设色/移除成员） */
  onSaveTeams: (teams: MonsterTeam[]) => void;
  /** 把场上指定棋子登记到怪物编队（`mt:${teamId}`），自动识别场上怪物成队时调用 */
  onAssignTeam: (cids: string[], team: string) => void;
  onAddCombatant: (stats: CombatantStats, color?: string, team?: string) => void;
  onPlacePartyMember: (partyId: string, stats: CombatantStats, color?: string) => void;
  onImportD4e: (files: File[]) => void;
  onCreateParty: () => void;
  onRenameParty: (id: string, name: string) => void;
  onDeleteParty: (id: string) => void;
  onAddPartyMember: (partyId: string, member: PartyMember) => void;
  onRemovePartyMember: (partyId: string, memberId: string) => void;
  onMemberColor: (partyId: string, memberId: string, color: string | undefined) => void;
  onOpenCharacter: (c: Combatant) => void;
  onOpenRules: (keyword: string) => void;
  leftTab: "setup" | "turn";
  turnOpen:boolean;
  closeTurn:()=>void;
  leftOpen: boolean;
  sideOpen: boolean;
  /** 怪物 / 角色详情窗各自的显隐：拆成两个独立浮窗后互不抢占 */
  monsterDetailOpen: boolean;
  characterDetailOpen: boolean;
  onSetMonsterDetailOpen: (open: boolean) => void;
  onSetCharacterDetailOpen: (open: boolean) => void;
  /** 先攻轮浮窗开关（顶部「先攻轮」按钮与浮窗关闭按钮共用） */
  initiativeOpen: boolean;
  onSetInitiativeOpen: (open: boolean) => void;
  /** 悬浮窗关闭按钮：与顶部「桌面工具 / 回合栏」开关同步 */
  onSetLeftOpen: (open: boolean) => void;
  /** 悬浮窗关闭按钮：与顶部「棋子栏」开关同步 */
  onSetSideOpen: (open: boolean) => void;
  /** 悬浮窗关闭按钮：与顶部「战斗数据」开关同步 */
  onToggleRoster: () => void;
  /** 顺时针旋转整张地图 90°（网格、地形、棋子、背景图一起转） */
  onRotateMap: () => void;
  /** 逆时针旋转整张地图 90°（网格、地形、棋子、背景图一起转） */
  onRotateMapCCW: () => void;
  /** 左栏布置区的当前标签 */
  leftSetupTab: PanelKey;
  onSetLeftSetupTab: (t: PanelKey) => void;
  /** 右栏当前标签 */
  sideTab: PanelKey;
  onSetSideTab: (t: PanelKey) => void;
  /** 各面板的停靠边栏 */
  panelLayout: PanelLayout;
  /** 底部「全员数据」数据栏是否显示 */
  rosterOpen: boolean;
  /** 棋子底部 2px 血条（批 1-10） */
  showHpBar: boolean;
  /** 地形工具在地图上的显示不透明度（0~1） */
  terrainOpacity: number;
  onSetTerrainOpacity: (v: number) => void;
  notify: (text: string, tone?: LogEntry["tone"]) => void;
}

export default function BattleView(props: BattleViewProps) {
  const {
    combatants, selectedId, movePreview, pendingPlaceName, pendingCombatant, obstacles, difficult, fog, water, chasm, traps, mapTexts, onMapTexts, cellColors, colorNotes, onColorNote, mapColor, onSetMapColor, colorHistory, objects, sceneTool,
    mapCols, mapRows, onSetMapSize, turnOrder, turnIndex, round, log, monsters, teams, parties, charPool,
    aim, aimOrigin, aimSel, aimArea, auraView, forcedMove,
    zones, zoneBuild, invalidZoneCell, onConfirmZoneBuild, onCancelZoneBuild,
    stage, onCreateMap, onExportEncounter, onImportEncounter,
    onImportMapBg, mapBg, mapBgAlign, mapBgDlg, mapBgCalib, onOpenMapBg, onCloseMapBg, onRemoveMapBg, onMapBgAlign,
    onStartCalib, onCancelCalib, onCalibRect,
    encLib, onDeleteEncounter, onOpenEncounter,
    onCellClick, onSceneStrokeStart, onSceneStrokeEnd, onConfirmMove, onCancelMove, onMoveTokenTo, onToggleCondition, onConfirmAim,
    bindTarget, onBindSummoner, onUnbindSummoner, onDismissSummon,
    bindMaster, onSetMaster, onClearMaster,
    onCancelAim, onRemoveAimSel, onForcedMoveDir, onSelectCombatant, onPickAttack, onPatch, onPatchCid, onSetInitiative, onApplyDamage, onApplyHeal, onUseSurge,
    onApplyDamageTo, onApplyHealTo,
    onRemove, onSetAttacks, onSetSceneTool, onRollInitiative, onManualInitiative, onEndTurn,
    autoActionBudget, onAction, onRemoveOngoing, onAddOngoing, onRemoveEffect, onAddNote, onDeathSave, onToggleSlot, onSpendActionPoint,
    onUndoUnit, onUndoTurn, onEditLog, onSurprise, onAddCombatant, onSaveTeams, onAssignTeam, onPlacePartyMember, onImportD4e, onCreateParty,
    onRenameParty, onDeleteParty, onAddPartyMember, onRemovePartyMember, onMemberColor, onOpenCharacter, onOpenRules, notify,
    leftTab, turnOpen, closeTurn, leftOpen, sideOpen, monsterDetailOpen, characterDetailOpen, onSetMonsterDetailOpen, onSetCharacterDetailOpen,
    initiativeOpen, onSetInitiativeOpen, leftSetupTab, onSetLeftSetupTab, sideTab, onSetSideTab, panelLayout, rosterOpen, onCancelPendingPlace,
    onSetLeftOpen, onSetSideOpen, onToggleRoster, onRotateMap, onRotateMapCCW,
    showHpBar, terrainOpacity, onSetTerrainOpacity,
  } = props;

  /** 全员数据栏是否展开填满地图区（展开后浮窗隐藏，覆盖地图） */
  const {choice, present} = usePlayerDisplay(stage === "run",combatants,turnOrder,turnIndex,round);
  const playerControls = <PlayerControls list={combatants} choice={choice} present={present} />;
  const [rosterExpanded, setRosterExpanded] = useState(false);
  /** 怪物 / 角色详情各自记住最近查看的棋子：分处两侧时可同时展示，互不覆盖 */
  const [lastMonsterCid, setLastMonsterCid] = useState<string | null>(null);
  const [lastPcCid, setLastPcCid] = useState<string | null>(null);

  /** 浮窗舞台尺寸：四个边栏以悬浮窗覆盖在地图上，默认位置按舞台实际大小计算 */
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (stage !== "run") return;
    const el = stageRef.current;
    if (!el) return;
    const sync = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (w && h) setStageSize({ w, h });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stage]);

  /** 左右栏改为浮窗覆盖：攻击结算条与全屏详情不再按栏宽避让 */
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--es-left-w", "0px");
    root.style.setProperty("--es-right-w", "0px");
    return () => {
      root.style.removeProperty("--es-left-w");
      root.style.removeProperty("--es-right-w");
    };
  }, []);

  /** 四个浮窗的默认位置：先攻栏居中置顶，左 / 右栏分列两侧，战斗数据居中靠下 */
  const viewW = stageSize.w || (typeof window !== "undefined" ? window.innerWidth - 76 : 1200);
  const viewH = stageSize.h || (typeof window !== "undefined" ? window.innerHeight - 48 : 800);
  const floatDefaults = useMemo(() => {
    const initW = Math.min(520, Math.max(440, Math.round(viewW - 24)));
    const leftW = Math.min(340, Math.max(250, Math.round(viewW * 0.24)));
    const rightW = Math.min(400, Math.max(300, Math.round(viewW * 0.27)));
    const rosterW = Math.min(940, Math.max(520, Math.round(viewW * 0.56)));
    // 左右栏默认贴舞台顶部（与先攻栏同高，见用户 12-19 截图）；横向放不下先攻栏时回落到它下方
    const topRowFits = viewW >= 12 + leftW + 12 + initW + 12 + rightW + 12;
    const sideTop = topRowFits ? 12 : 204;
    // 高度沿用原默认（底部给「战斗数据」栏留出空间，避免默认高度铺满整屏）
    const sideH = Math.max(320, viewH - 216);
    // 怪物 / 角色详情拆成两窗：默认同宽、上下错开，避免互相遮挡（各自可拖动 / 缩放 / 记忆位置）
    const detailH = Math.max(220, Math.floor((sideH - 8) / 2));
    return {
      initiative: { x: Math.round((viewW - initW) / 2), y: 12, w: initW, h: 76 },
      left: { x: 12, y: sideTop, w: leftW, h: sideH },
      turn: { x: 12, y: 12, w: 300, h: 320 },
      right: { x: viewW - rightW - 12, y: sideTop, w: rightW, h: sideH },
      monsterDetail: { x: viewW - rightW - 12, y: sideTop, w: rightW, h: detailH },
      characterDetail: { x: viewW - rightW - 12, y: sideTop + detailH + 8, w: rightW, h: detailH },
      roster: { x: Math.round((viewW - rosterW) / 2), y: Math.max(12, viewH - 232), w: rosterW, h: 220 },
    };
  }, [viewW, viewH]);

  /** 桌面工具浮窗的实时矩形：回合栏收起时自动排在它下方；桌面工具关闭 / 收起时按槽位自动上移 */
  const [leftLive, setLeftLive] = useState<{ x: number; y: number; w: number; h: number; collapsed: boolean } | null>(null);
  const turnDockY = !leftOpen
    ? 8
    : leftLive
      ? leftLive.collapsed
        ? 8 + FLOAT_PILL_H + 8
        : leftLive.y + leftLive.h + 8
      : 8 + FLOAT_PILL_H + 8;
  const turnDefaultRect = useMemo(() => {
    const wantY = Math.max(12, turnDockY);
    // 期望高度固定 320：可用空间不足时由浮窗临时压缩显示（保持槽位跟随，不把小高度记成期望值）
    return { ...floatDefaults.turn, x: 12, y: wantY, h: 320 };
  }, [floatDefaults, turnDockY]);

  const selected = combatants.find((c) => c.cid === selectedId) ?? null;

  /** 按面板设置分到左/右栏的布置 tab */
  const leftSetupTabs = useMemo(
    () => SETUP_TABS.filter((t) => panelLayout[t.key] === "left").map((t) => t.key),
    [panelLayout],
  );
  const rightSetupTabs = useMemo(
    () => SETUP_TABS.filter((t) => panelLayout[t.key] === "right").map((t) => t.key),
    [panelLayout],
  );
  /** 详情窗各自停靠哪一侧（面板设置仍生效：决定收起时吸附的角） */
  const leftDockTabs: PanelKey[] = [...leftSetupTabs];
  const rightDockTabs: PanelKey[] = [...rightSetupTabs];

  // 左栏当前标签被移走后回落到第一个可用标签
  useEffect(() => {
    if (!leftDockTabs.includes(leftSetupTab)) onSetLeftSetupTab(leftDockTabs[0] ?? "scene");
  }, [leftSetupTab, leftDockTabs, onSetLeftSetupTab]);

  // 右栏当前标签被移走后回落
  useEffect(() => {
    if (!rightDockTabs.includes(sideTab)) onSetSideTab(rightDockTabs[0] ?? "scene");
  }, [sideTab, rightDockTabs, onSetSideTab]);

  // 选中 / 待放置棋子时只更新「自己那一类」详情最近查看的棋子；两个窗互不覆盖
  useEffect(() => {
    const t = pendingCombatant ?? selected;
    if (!t) return;
    if (t.kind === "pc") setLastPcCid(t.cid);
    else setLastMonsterCid(t.cid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, pendingCombatant?.cid]);

  // 场上已放置棋子的计数（按 阵营|名称 分组；pos 非 null 才算在场上），
  // 供布置栏把「已在场上 / 多只已放置」的队伍与角色成员标记为“已有”，并要求走显式按钮才能再放。
  const onFieldCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of combatants) {
      if (!c.pos) continue;
      // 怪物按条目 id 计数（同名不同书是不同单位）；角色仍按 阵营|名称
      const k = c.kind === "monster" ? "monster|" + (c.id ?? c.name) : c.kind + "|" + c.name;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return counts;
  }, [combatants]);

  // 底部提示栏：按优先级返回「当前此刻」的单条指引。等待操作 / 需完成 / 已完成 三类互斥，每次只现一条。
  const hint = (() => {
    const SLOT_CN: Record<"standard" | "move" | "minor", string> = { standard: "标准", move: "移动", minor: "次要" };
    const slotOk = (c: Combatant, s: "standard" | "move" | "minor") =>
      (c.actionBudget ?? freshActionBudget())[s];
    // 1. 瞄准中
    if (aim) {
      const attackerName = combatants.find((c) => c.cid === aim.attackerId)?.name ?? "";
      return `瞄准中：${attackerName} 使用【${aim.attack.name}】→ 点击地图目标格 / 生物（点攻击者自身取消）`;
    }
    // 2. 场景绘制
    if (sceneTool) return "场景绘制模式：按住左键拖动连续绘制，单格点击切换，右键退出绘制";
    // 3. 放置棋子
    if (pendingPlaceName) return `放置模式：在地图上点击放置「${pendingPlaceName}」（右键取消放置）`;
    // 4. 区域 / 墙体塑形
    if (zoneBuild) return "区域效果塑形中：连续点击地图铺格 / 成墙，点「完成」落地，右键取消";
    // 5. 强制移动
    if (forcedMove) {
      const moverName = combatants.find((c) => c.cid === forcedMove.moverCid)?.name ?? forcedMove.moverCid;
      return forcedMove.moved.length > 0
        ? `强制移动中：<${moverName}> 已移动，继续点 8 方向箭头 / 直线落点，结束后点「结算效果」`
        : `强制移动中：点 8 方向箭头 / 直线合法落点移动 <${moverName}>，逐格步进，结束后点「结算效果」`;
    }
    // 6. 召唤绑定目标
    if (bindTarget) return "选择要绑定为召出者的棋子";
    if (bindMaster) return "选择要设为主人的棋子";
    // 7. 未掷先攻
    if (turnOrder.length === 0) return "先攻尚未确定——地图上放至少两名参战者后点「投掷先攻」或「以突袭轮开始」";
    // 8. 当前行动者
    const cur = combatants.find((c) => c.cid === turnOrder[turnIndex]);
    if (cur) {
      if (!cur.pos) return `轮到 <${cur.name}>：尚未放置，在地图上点击放置`;
      if (cur.kind === "pc" && cur.hp <= 0 && !isDead(cur))
        return `轮到 <${cur.name}>：濒死，掷死亡豁免（已失败 ${cur.deathSaveFails ?? 0}/3）`;
      if (cur.conditions.includes("prone")) return `轮到 <${cur.name}>：倒地，可花移动动作起身`;
      if (autoActionBudget) {
        const remaining = (["standard", "move", "minor"] as const).filter((s) => slotOk(cur, s));
        if (remaining.length > 0)
          return `轮到 <${cur.name}>：还有 ${remaining.map((s) => SLOT_CN[s]).join("、")} 未用，可移动 / 攻击 / 发动次要` ;
        return `轮到 <${cur.name}>：本回合 标准 / 移动 / 次要 动作已用尽，可点「下一回合」结束`;
      }
    }
    // 9. 选中参战者辅助
    if (selected && selected.pos) return "拖拽棋子可移动（长按再拖）并调整路径；右侧面板选威能可发起攻击";
    if (selected) return "该参战者尚未放置：点击格子放置";
    // 10. 兜底
    return "从左侧加入角色/怪物，或创建队伍后点击成员放上地图";
  })();

  /** 怪物 / 角色详情各自解析最近查看的棋子（放置模式优先，其它棋子移除后自然回落空态） */
  const placeMonster = pendingCombatant?.kind === "monster" ? pendingCombatant : null;
  const placePc = pendingCombatant?.kind === "pc" ? pendingCombatant : null;
  const monsterToken = placeMonster ?? combatants.find((c) => c.cid === lastMonsterCid) ?? null;
  const characterToken = placePc ?? combatants.find((c) => c.cid === lastPcCid) ?? null;
  /** 怪物 / 角色详情面板（按面板设置渲染到左栏或右栏的标签页） */
  const [hoverAim,setHoverAim]=useState<BattleViewProps["aim"]>(null);
  const onHoverAttack=useCallback((cid:string,attack:AttackOption|null)=>{
    setHoverAim(old=>attack ? {attackerId:cid,attack} : old?.attackerId===cid ? null : old);
  },[]);
  const detailPaneProps = {
    onHoverAttack,
    combatants,
    onPatch,
    onPatchCid,
    onApplyDamage,
    onApplyHeal,
    onUseSurge,
    onRemove,
    onSetAttacks,
    onSelectAttack: onPickAttack,
    onOpenCharacter,
    onOpenRules,
  };
  const monsterDetailPane = (
    <TokenSidePanel round={round}
      c={monsterToken}
      sceneTool={monsterToken ? null : sceneTool}
      emptyText="点击地图上的怪物查看详情与操作"
      {...detailPaneProps}
      onPatch={patch => monsterToken && onPatchCid(monsterToken.cid,patch)}
    />
  );
  const characterDetailPane = (
    <TokenSidePanel round={round}
      c={characterToken}
      sceneTool={characterToken ? null : sceneTool}
      emptyText="点击地图上的角色查看详情与操作"
      {...detailPaneProps}
    />
  );
  // ---------- 桌面版：把悬浮面板拖出成独立窗口（可放到其它显示器） ----------
  /** 桌面桥：浏览器形态为 null，下面的逻辑全部自动失效（退回内嵌浮窗） */
  const bridge = getPanelBridge();
  const [pins, setPins] = useState<string[]>([]);
  useEffect(() => {
    if (!bridge?.onPins) return;
    const off = bridge.onPins(setPins);
    void bridge.pinned().then(setPins);
    return () => { off(); bridge.closePins(); };
  }, [bridge]);
  useEffect(() => {
    if (stage !== "run" && pins.length) bridge?.closePins?.();
  }, [bridge, stage, pins]);
  /** 已拖出的面板：true = 主窗口不再渲染对应的内嵌浮窗 */
  const [detached, setDetached] = useState<Partial<Record<PanelKind, boolean>>>({});
  const detachedRef = useRef(detached);
  detachedRef.current = detached;
  /** 只能作用于「当前选中棋子」的动作（回气 / 改威能）：先选中，等选中状态生效后再执行 */
  const pendingSelAct = useRef<{ cid: string; kind: "surge" | "setAttacks"; attacks?: AttackOption[] } | null>(null);

  /** 收回一个已拖出的面板：关掉它的窗口，主窗口把内嵌浮窗放回来 */
  const closeDetached = useCallback(
    (id: PanelKind) => {
      bridge?.closePanel(id);
      setDetached((prev) => (prev[id] ? { ...prev, [id]: false } : prev));
    },
    [bridge],
  );

  /** 拖出成独立窗口：初始尺寸沿用浮窗现在的位置尺寸 */
  const detachPanel = useCallback(
    (id: PanelKind) => {
      if (!bridge) return;
      const rect = loadFloatLayout()[id] ?? (id === "turn" ? turnDefaultRect : floatDefaults[id]);
      void bridge.openPanel(id, { x: rect.x, y: rect.y, w: rect.w, h: rect.h }).then((ok) => {
        if (ok) setDetached((prev) => ({ ...prev, [id]: true }));
      });
    },
    [bridge, floatDefaults, turnDefaultRect],
  );

  /** 面板窗口回传的命令一律落到本组件已有的处理函数上，战斗逻辑与存档不外流 */
  const runSelectedAction = (cid: string, kind: "surge" | "setAttacks", attacks?: AttackOption[]) => {
    if (!combatants.some((c) => c.cid === cid)) return;
    if (cid === selectedId) {
      if (kind === "surge") onUseSurge();
      else if (attacks) onSetAttacks(attacks);
      return;
    }
    pendingSelAct.current = { cid, kind, attacks };
    onSelectCombatant(cid);
  };

  const panelCommandRef = useRef<(cmd: PanelCommand) => void>(() => undefined);
  panelCommandRef.current = (cmd) => {
    switch (cmd.type) {
      case "select":
        onSelectCombatant(cmd.cid);
        break;
      case "rollInitiative":
        onRollInitiative();
        break;
      case "manualInitiative":
        onManualInitiative();
        break;
      case "surprise":
        onSurprise();
        break;
      case "endTurn":
        onEndTurn();
        break;
      case "deathSave":
        onDeathSave();
        break;
      case "toggleSlot":
        onToggleSlot(cmd.cid,cmd.slot);
        break;
      case "spendActionPoint":
        onSpendActionPoint();
        break;
      case "present":
        present(cmd.choice);
        break;
      case "setSceneTool":
        onSetSceneTool(cmd.tool);
        break;
      case "setMapSize":
        onSetMapSize(cmd.cols, cmd.rows);
        break;
      case "setColorNote":
        onColorNote(cmd.color, cmd.text);
        break;
      case "setMapColor":
        onSetMapColor(cmd.color);
        break;
      case "setTerrainOpacity":
        onSetTerrainOpacity(cmd.v);
        break;
      case "addCombatant":
        onAddCombatant(cmd.stats, cmd.color, cmd.team);
        break;
      case "saveTeams":
        onSaveTeams(cmd.teams);
        break;
      case "assignTeam":
        onAssignTeam(cmd.cids, cmd.team);
        break;
      case "placePartyMember":
        onPlacePartyMember(cmd.partyId, cmd.stats, cmd.color);
        break;
      case "importD4e":
        // 面板窗口只能传文本，这里还原成 File 交给原来的导入流程
        onImportD4e(cmd.files.map((f) => new File([f.text], f.name, { type: "application/json" })));
        break;
      case "createParty":
        onCreateParty();
        break;
      case "renameParty":
        onRenameParty(cmd.id, cmd.name);
        break;
      case "deleteParty":
        onDeleteParty(cmd.id);
        break;
      case "addPartyMember":
        onAddPartyMember(cmd.partyId, cmd.member);
        break;
      case "removePartyMember":
        onRemovePartyMember(cmd.partyId, cmd.memberId);
        break;
      case "memberColor":
        onMemberColor(cmd.partyId, cmd.memberId, cmd.color);
        break;
      case "notify":
        notify(cmd.text, cmd.tone);
        break;
      case "undoUnit":
        onUndoUnit(cmd.unitId);
        break;
      case "undoTurn":
        onUndoTurn(cmd.cid, cmd.round);
        break;
      case "exportLog":
        exportEncounterLog(cmd.kind, log);
        break;
      case "editLog":
        onEditLog(cmd.id, cmd.text);
        break;
      case "damageTo":
        onApplyDamageTo(cmd.cid, cmd.n);
        break;
      case "healTo":
        onApplyHealTo(cmd.cid, cmd.n);
        break;
      case "toggleCondition":
        onToggleCondition(cmd.cid, cmd.k);
        break;
      case "patchCid":
        onPatchCid(cmd.cid, cmd.patch, cmd.groupValues);
        break;
      case "setInitiative":
        onSetInitiative(cmd.cid, cmd.total);
        break;
      case "remove":
        onRemove(cmd.cid);
        break;
      case "openCharacter":
        onOpenCharacter(cmd.c);
        break;
      case "openRules":
        onOpenRules(cmd.keyword);
        break;
      case "selectTab":
        if (cmd.surface === "left") onSetLeftSetupTab(cmd.key);
        else onSetSideTab(cmd.key);
        break;
      case "hoverAttack":
        onHoverAttack(cmd.cid,cmd.attack);
        break;
      case "selectAttack":
        onPickAttack(cmd.cid, cmd.attack);
        break;
      case "useSurge":
        runSelectedAction(cmd.cid, "surge");
        break;
      case "setAttacks":
        runSelectedAction(cmd.cid, "setAttacks", cmd.attacks);
        break;
    }
  };

  // 订阅面板窗口的命令：只装一次，处理函数始终用最新一次渲染里的 props
  useEffect(() => {
    if (!bridge) return;
    return bridge.onCommand((cmd) => panelCommandRef.current(cmd));
  }, [bridge]);

  // 选中生效后补做「只能作用于选中棋子」的动作
  useEffect(() => {
    const p = pendingSelAct.current;
    if (!p || p.cid !== selectedId) return;
    pendingSelAct.current = null;
    if (p.kind === "surge") onUseSurge();
    else if (p.attacks) onSetAttacks(p.attacks);
  }, [selectedId, onUseSurge, onSetAttacks]);

  // 渲染层刷新（F5 / 热重载）后，按主进程里仍开着的面板窗口恢复「已拖出」状态
  useEffect(() => {
    if (!bridge) return;
    void bridge.openPanels().then((ids) => {
      if (!ids.length) return;
      setDetached(Object.fromEntries(ids.map((id) => [id, true])) as Partial<Record<PanelKind, boolean>>);
    });
    return bridge.onPanelClosed((id) => setDetached((prev) => (prev[id] ? { ...prev, [id]: false } : prev)));
  }, [bridge]);

  // 顶部开关关掉 / 切回管理阶段：对应的独立窗口一并收回，不留悬空窗口
  useEffect(() => {
    if (!bridge) return;
    const wanted: Record<PanelKind, boolean> = {
      initiative: stage === "run" && initiativeOpen,
      left: stage === "run" && leftOpen,
      turn: stage === "run" && turnOpen,
      right: stage === "run" && sideOpen,
      monsterDetail: stage === "run" && monsterDetailOpen,
      characterDetail: stage === "run" && characterDetailOpen,
      roster: stage === "run" && rosterOpen && !rosterExpanded,
    };
    for (const id of Object.keys(detachedRef.current) as PanelKind[]) {
      if (detachedRef.current[id] && !wanted[id]) closeDetached(id);
    }
  }, [bridge, stage, initiativeOpen, leftOpen, turnOpen, sideOpen, monsterDetailOpen, characterDetailOpen, rosterOpen, rosterExpanded, closeDetached]);

  // 战场真正卸载时才收回面板。导航切页仅隐藏战场，继续处理面板命令。
  useEffect(() => {
    if (!bridge) return;
    return () => {
      for (const id of Object.keys(detachedRef.current) as PanelKind[]) {
        if (detachedRef.current[id]) bridge.closePanel(id);
      }
    };
  }, [bridge]);

  /** 推给面板窗口的状态快照：能在这里算好的都算好，面板窗口只负责画 */
  const colors = useMemo(() => paintedColors(cellColors, mapCols, mapRows), [cellColors, mapCols, mapRows]);
  const currentTerrain = useMemo(
    () => terrainLegend(mapCols, mapRows, obstacles, difficult, water, chasm, fog),
    [mapCols, mapRows, obstacles, difficult, water, chasm, fog],
  );
  const panelSnapshot: PanelSnapshot = useMemo(
    () => ({
      stage,
      playerChoice: choice,
      combatants,
      selectedId,
      turnOrder,
      turnIndex,
      round,
      autoActionBudget,
      hint,
      log: log.slice(-300),
      leftTab,
      leftSetupTab,
      sideTab,
      leftSetupTabs,
      rightSetupTabs,
      onFieldCount: Object.fromEntries(onFieldCount),
      sceneTool,
      mapCols,
      mapRows,
      mapColor,
      colorHistory,
      colors, colorNotes, currentTerrain, terrainOpacity,
      monsters,
      teams,
      parties,
      charPool,
      monsterToken,
      characterToken,
    }),
    [choice, stage, combatants, selectedId, turnOrder, turnIndex, round, autoActionBudget, hint, log, leftTab, leftSetupTab, sideTab, leftSetupTabs, rightSetupTabs, onFieldCount, sceneTool, mapCols, mapRows, mapColor, colorHistory, colors, colorNotes, currentTerrain, terrainOpacity, monsters, teams, parties, charPool, monsterToken, characterToken],
  );

  // 有面板在外面才推快照（publishPanelSnapshot 内部限流，约 8 次/秒）
  useEffect(() => {
    if (!bridge || stage !== "run") return;
    if (!pins.length && !Object.values(detached).some(Boolean)) return;
    publishPanelSnapshot(panelSnapshot);
  }, [bridge, stage, detached, pins, panelSnapshot]);


  return (
    <div className="es-body">
      {stage === "manage" ? (
        <div className="es-battle-row">
          <main className="es-center">
            <div className="es-manage-bar">
              <div className="es-manage-bar-title">管理遭遇</div>
              <button className="md-btn" onClick={onCreateMap} title="新建空地图并进入进行阶段">
                <span className="material-symbols-outlined">add</span> 创建地图
              </button>
              <button className="md-btn" onClick={onImportMapBg} title="导入地图图片作为背景，手动对齐方格">
                <span className="material-symbols-outlined">map</span> 导入地图
              </button>
              <span className="es-top-sep" />
              <button className="md-btn" onClick={onImportEncounter} title="导入 .enc.json 遭遇文件">
                <span className="material-symbols-outlined">upload_file</span> 导入遭遇
              </button>
            </div>
            <ManageCards
              lib={encLib}
              onOpen={onOpenEncounter}
              onExport={onExportEncounter}
              onDelete={onDeleteEncounter}
              onCreateMap={onCreateMap}
            />
          </main>
        </div>
      ) : (
        /* 进行阶段：地图铺满，四个边栏作为悬浮窗覆盖其上 */
        <div className="es-float-stage" ref={stageRef}>
          <div className="es-map-area es-map-area--float">
            <MapGrid manualMode={props.manualMode}
              cols={mapCols}
              rows={mapRows}
              mapBg={mapBg}
              mapBgAlign={mapBgAlign}
              calib={mapBgCalib}
              onCalibRect={onCalibRect}
              onCancelCalib={onCancelCalib}
              onOpenMapBg={!mapBg ? onImportMapBg : mapBgDlg ? onCloseMapBg : onOpenMapBg}
              onRotateMap={onRotateMap}
              onRotateMapCCW={onRotateMapCCW}
              combatants={combatants}
              selectedId={selectedId}
              movePreview={movePreview}
              pendingName={pendingPlaceName}
              obstacles={obstacles}
              difficult={difficult}
              fog={fog}
              water={water}
              chasm={chasm}
              traps={traps}
              mapTexts={mapTexts} onMapTexts={onMapTexts} cellColors={cellColors}
              objects={objects}
              onCancelSceneTool={() => onSetSceneTool(null)}
              onCancelPendingPlace={onCancelPendingPlace}
              sceneTool={sceneTool}
              aim={aim} hoverAim={hoverAim}
              aimOrigin={aimOrigin}
              aimSel={aimSel}
              aimArea={aimArea}
              auraView={auraView}
              forcedMove={forcedMove}
              zones={zones}
              zoneBuild={zoneBuild}
              invalidZoneCell={invalidZoneCell}
              onConfirmZoneBuild={onConfirmZoneBuild}
              onCancelZoneBuild={onCancelZoneBuild}
              currentCid={turnOrder[turnIndex] ?? null}
              showHpBar={showHpBar}
              terrainOpacity={terrainOpacity}
              onConfirmAim={onConfirmAim}
              onCellClick={onCellClick}
              onSceneStrokeStart={onSceneStrokeStart}
              onSceneStrokeEnd={onSceneStrokeEnd}
              onConfirmMove={onConfirmMove}
              onCancelMove={onCancelMove}
              onCancelAim={onCancelAim}
              onRemoveAimSel={onRemoveAimSel}
              onForcedMoveDir={onForcedMoveDir}
              onMoveTokenTo={onMoveTokenTo}
              onToggleCondition={onToggleCondition}
              bindTarget={bindTarget}
              onBindSummoner={onBindSummoner}
              onUnbindSummoner={onUnbindSummoner}
              onDismissSummon={onDismissSummon}
              bindMaster={bindMaster}
              onSetMaster={onSetMaster}
              onClearMaster={onClearMaster}
              onAction={onAction}
              onSelectCombatant={onSelectCombatant}
              onRemoveOngoing={onRemoveOngoing}
              onAddOngoing={onAddOngoing}
              onRemoveEffect={onRemoveEffect}
              onAddNote={onAddNote}
              onOpenRules={onOpenRules}
            />
            {/* 地图背景对齐面板（浮层不阻塞地图，滑块实时生效） */}
            {mapBg && mapBgDlg && (
              <MapBgDialog
                align={mapBgAlign}
                onAlign={onMapBgAlign}
                cols={mapCols}
                rows={mapRows}
                onSetMapSize={onSetMapSize}
                calib={mapBgCalib}
                onStartCalib={onStartCalib}
                onCancelCalib={onCancelCalib}
                onRemove={onRemoveMapBg}
                onClose={onCloseMapBg}
              />
            )}
          </div>

          {/* 浮窗一·先攻栏：默认顶部居中，可关闭并从顶部「先攻轮」按钮重新打开 */}
          {initiativeOpen && !detached.initiative && (
            <FloatingPanel
              id="initiative"
              title={turnOrder.length > 0 ? `先攻轮 · 第 ${round} 轮` : "先攻轮"}
              icon="swords"
              defaultRect={floatDefaults.initiative}
              bounds={stageSize}
              minW={420}
              autoHeight
              baseZ={30}
              dock="top"
              className="es-float-win--initiative"
              onClose={() => onSetInitiativeOpen(false)}
              onDetach={bridge ? () => detachPanel("initiative") : undefined}
            >
              <InitiativeBar
                turnOrder={turnOrder}
                turnIndex={turnIndex}
                round={round}
                combatants={combatants}
                canRoll={combatants.filter((c) => c.pos).length >= 2}
                onRollInitiative={onRollInitiative}
                onManualInitiative={onManualInitiative}
                onSurprise={onSurprise}
                onSelectCombatant={onSelectCombatant}
                onEndTurn={onEndTurn}
                autoActionBudget={autoActionBudget}
                onDeathSave={onDeathSave}
                onToggleSlot={onToggleSlot}
                onSpendActionPoint={onSpendActionPoint}
              />
              {/* 当前此刻的操作提示：跟在先攻栏下方，避免被其他浮窗遮挡 */}
              <div className="es-float-hint">{hint}</div>
            </FloatingPanel>
          )}

          {/* 浮窗二·左栏：桌面工具 / 回合栏 */}
          {leftOpen && !detached.left && (
            <FloatingPanel
              id="left"
              title="桌面工具"
              icon="dashboard"
              defaultRect={floatDefaults.left}
              bounds={stageSize}
              minW={240}
              minH={240}
              baseZ={31}
              dock="left"
              onRect={(r, c) => setLeftLive({ x: r.x, y: r.y, w: r.w, h: r.h, collapsed: c })}
              className="es-float-win--left"
              onClose={() => onSetLeftOpen(false)}
              onDetach={bridge ? () => detachPanel("left") : undefined}
            >
              <div className="es-left-body">
                {leftTab === "setup" && (
                  <SetupPanel
                    tabs={leftSetupTabs}
                    activeTab={leftSetupTab}
                    onActiveTab={onSetLeftSetupTab}
                    sceneTool={sceneTool}
                    onSetSceneTool={onSetSceneTool}
                    mapCols={mapCols}
                    mapRows={mapRows}
                    onSetMapSize={onSetMapSize}
                    mapColor={mapColor}
                    onSetMapColor={onSetMapColor}
                    colorHistory={colorHistory}
                    colors={colors} colorNotes={colorNotes} onColorNote={onColorNote}
                    currentTerrain={currentTerrain}
                    terrainOpacity={terrainOpacity}
                    onSetTerrainOpacity={onSetTerrainOpacity}
                    monsters={monsters}
                    teams={teams}
                    combatants={combatants}
                    onAdd={onAddCombatant}
                    onFieldCount={onFieldCount}
                    onSaveTeams={onSaveTeams}
                    onAssignTeam={onAssignTeam}
                    parties={parties}
                    charPool={charPool}
                    onImportD4e={onImportD4e}
                    onCreateParty={onCreateParty}
                    onRenameParty={onRenameParty}
                    onDeleteParty={onDeleteParty}
                    onAddPartyMember={onAddPartyMember}
                    onRemovePartyMember={onRemovePartyMember}
                    onMemberColor={onMemberColor}
                    onPlacePartyMember={onPlacePartyMember}
                    notify={notify}
                  />
                )}
              </div>
            </FloatingPanel>
          )}
          {turnOpen && !detached.turn && (
            <FloatingPanel id="turn" title="回合栏" icon="history"
              defaultRect={turnDefaultRect}
              bounds={stageSize} minW={240} minH={180} baseZ={32}
              dock="left" dockY={turnDockY}
              className="es-float-win--left" onClose={closeTurn}
              onDetach={bridge ? ()=>detachPanel("turn"):undefined}>
              <div className="es-left-body">
                  <TurnPanel
                    round={round}
                    turnOrder={turnOrder}
                    turnIndex={turnIndex}
                    combatants={combatants}
                    log={log}
                    onUndoUnit={onUndoUnit}
                    onUndoTurn={onUndoTurn}
                    onEditLog={onEditLog}
                  />
              </div>
            </FloatingPanel>
          )}

          {/* 浮窗三·棋子栏：仅承载按面板设置停靠到右栏的布置面板（详情已拆成下面两个独立窗） */}
          {sideOpen && rightDockTabs.length > 0 && !detached.right && (
            <FloatingPanel
              id="right"
              title="棋子栏"
              icon="view_sidebar"
              defaultRect={floatDefaults.right}
              bounds={stageSize}
              minW={280}
              minH={260}
              baseZ={32}
              dock="right"
              className="es-float-win--right"
              onClose={() => onSetSideOpen(false)}
              onDetach={bridge ? () => detachPanel("right") : undefined}
            >
              <SetupPanel
                tabs={rightSetupTabs}
                activeTab={sideTab}
                onActiveTab={onSetSideTab}
                sceneTool={sceneTool}
                onSetSceneTool={onSetSceneTool}
                mapCols={mapCols}
                mapRows={mapRows}
                onSetMapSize={onSetMapSize}
                mapColor={mapColor}
                onSetMapColor={onSetMapColor}
                colorHistory={colorHistory}
                colors={colors} colorNotes={colorNotes} onColorNote={onColorNote}
                currentTerrain={currentTerrain}
                terrainOpacity={terrainOpacity}
                onSetTerrainOpacity={onSetTerrainOpacity}
                monsters={monsters}
                teams={teams}
                combatants={combatants}
                onAdd={onAddCombatant}
                onFieldCount={onFieldCount}
                onSaveTeams={onSaveTeams}
                onAssignTeam={onAssignTeam}
                parties={parties}
                charPool={charPool}
                onImportD4e={onImportD4e}
                onCreateParty={onCreateParty}
                onRenameParty={onRenameParty}
                onDeleteParty={onDeleteParty}
                onAddPartyMember={onAddPartyMember}
                onRemovePartyMember={onRemovePartyMember}
                onMemberColor={onMemberColor}
                onPlacePartyMember={onPlacePartyMember}
                notify={notify}
              />
            </FloatingPanel>
          )}

          {/* 浮窗三·怪物详情 / 角色详情：两个独立窗口，怪物与角色互不抢占同一个棋子栏 */}
          {monsterDetailOpen && !detached.monsterDetail && (
            <FloatingPanel
              id="monsterDetail"
              title="怪物详情"
              icon="shield"
              defaultRect={floatDefaults.monsterDetail}
              bounds={stageSize}
              minW={280}
              minH={200}
              baseZ={32}
              dock={panelLayout.monsterDetail}
              className="es-float-win--detail"
              onClose={() => onSetMonsterDetailOpen(false)}
              onDetach={bridge ? () => detachPanel("monsterDetail") : undefined}
            >
              <div className="es-setup-body es-setup-body--flush">{monsterDetailPane}</div>
            </FloatingPanel>
          )}
          {characterDetailOpen && !detached.characterDetail && (
            <FloatingPanel
              id="characterDetail"
              title="角色详情"
              icon="person"
              defaultRect={floatDefaults.characterDetail}
              bounds={stageSize}
              minW={280}
              minH={200}
              baseZ={32}
              dock={panelLayout.characterDetail}
              className="es-float-win--detail"
              onClose={() => onSetCharacterDetailOpen(false)}
              onDetach={bridge ? () => detachPanel("characterDetail") : undefined}
            >
              <div className="es-setup-body es-setup-body--flush">{characterDetailPane}</div>
            </FloatingPanel>
          )}

          {/* 浮窗四·战斗数据：全员速查表；表格内「展开」按钮可铺满地图区 */}
          {!rosterExpanded && rosterOpen && combatants.length > 0 && !detached.roster && (
            <FloatingPanel
              id="roster"
              title="战斗数据"
              icon="table_chart"
              defaultRect={floatDefaults.roster}
              bounds={stageSize}
              minW={420}
              minH={150}
              baseZ={33}
              dock="bottom"
              className="es-float-win--roster"
              headerActions={<>{playerControls}<RosterCopyButtons /></>}
              onClose={onToggleRoster}
              onDetach={bridge ? () => detachPanel("roster") : undefined}
            >
              <RosterPanel
                combatants={combatants}
                turnOrder={turnOrder}
                turnIndex={turnIndex}
                onSelect={onSelectCombatant}
                onApplyDamageTo={onApplyDamageTo}
                onApplyHealTo={onApplyHealTo}
                onToggleCondition={onToggleCondition}
                onPatchCid={onPatchCid}
                onSetInitiative={onSetInitiative}
                expanded={false}
                onToggleExpanded={() => setRosterExpanded(true)}
                onRemove={onRemove}
              />
            </FloatingPanel>
          )}
          {/* 展开态·全员数据：填满地图区（浮窗临时隐藏） */}
          {rosterExpanded && rosterOpen && combatants.length > 0 && (
            <div className="es-roster-expand">
              <div className="player-expanded">{playerControls}玩家展示</div>
              <RosterPanel
                combatants={combatants}
                turnOrder={turnOrder}
                turnIndex={turnIndex}
                onSelect={onSelectCombatant}
                onApplyDamageTo={onApplyDamageTo}
                onApplyHealTo={onApplyHealTo}
                onToggleCondition={onToggleCondition}
                onPatchCid={onPatchCid}
                onSetInitiative={onSetInitiative}
                expanded
                onToggleExpanded={() => setRosterExpanded(false)}
                onRemove={onRemove}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
