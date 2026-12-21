import type { Selection } from "./playerRoster";
import type { TerrainKey } from "./terrainLegend";
// 桌面版「面板独立窗口」桥（渲染层侧）。
//
// 主窗口是唯一状态源：它把四个悬浮面板（先攻栏 / 左栏 / 棋子栏 / 战斗数据）的状态压成一份快照，
// 通过 preload 暴露的 window.fightflow 推给独立窗口；独立窗口把用户的点击变成命令回传，由主窗口
// 调用原来的处理函数执行——战斗逻辑与存档只有一份，面板窗口只是视图。
//
// 浏览器形态（npm run dev）没有 preload，getPanelBridge() 返回 null，调用方自动退回内嵌浮窗。
import type { AttackOption, Combatant, CombatantStats, ConditionKey, LogEntry, Party, PartyMember, TerrainTool } from "../types";
import type { MonsterTeam, PanelKey, SetupTabKey } from "../uiPrefs";

/** 可拖出的面板（与 desktop/main.cjs 的 PANEL_TITLES 一一对应）；怪物 / 角色详情各自独立成窗 */
export type PanelKind = "initiative" | "left" | "turn" | "right" | "roster" | "monsterDetail" | "characterDetail";

/** 面板窗口初始位置尺寸：取内嵌浮窗当前的位置尺寸 */
export interface PanelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 详情面板（怪物 / 角色）在左栏还是右栏 */
export type DetailKey = "monsterDetail" | "characterDetail";

/**
 * 面板窗口渲染所需的全部数据。所有能由主窗口推导出来的东西（当前该展示哪只怪物、
 * 左栏有哪些标签、提示条文案…）都在主窗口算好再发过来，面板窗口不做业务判断。
 */
export interface PanelSnapshot {
  /** 只有 run 阶段才会有面板窗口 */
  stage: "manage" | "run";
  playerChoice: Selection | null;
  combatants: Combatant[];
  selectedId: string | null;
  turnOrder: string[];
  turnIndex: number;
  round: number;
  autoActionBudget: boolean;
  /** 底部操作提示（主窗口按优先级算好的单行文案） */
  hint: string;
  log: LogEntry[];
  leftTab: "setup" | "turn";
  leftSetupTab: PanelKey;
  sideTab: PanelKey;
  leftSetupTabs: SetupTabKey[];
  rightSetupTabs: SetupTabKey[];
  /** 「阵营|名称」→ 场上已放置数量（布置栏「已有」标记） */
  onFieldCount: Record<string, number>;
  sceneTool: TerrainTool;
  mapCols: number;
  mapRows: number;
  mapColor: string;
  colorHistory: string[];
  /** 地形工具在地图上的显示不透明度（0~1），布置面板滑块使用 */
  colors: string[];
  colorNotes: Record<string, string>;
  currentTerrain: TerrainKey[];
  terrainOpacity: number;
  monsters: CombatantStats[];
  teams: MonsterTeam[];
  parties: Party[];
  charPool: CombatantStats[];
  /** 怪物 / 角色详情各自要展示的棋子（已按「放置优先、其次最近查看」解析好） */
  monsterToken: Combatant | null;
  characterToken: Combatant | null;
}

/** 面板窗口 → 主窗口：一次用户操作 */
export type PanelCommand =
  | { type: "present"; choice: Selection | null }
  | { type: "select"; cid: string }
  | { type: "rollInitiative" }
  | { type: "manualInitiative" }
  | { type: "surprise" }
  | { type: "endTurn" }
  | { type: "deathSave" }
  | { type:"toggleSlot"; cid:string; slot:import("./resolve").ActionSlot }
  | { type: "spendActionPoint" }
  | { type: "setSceneTool"; tool: TerrainTool }
  | { type: "setMapSize"; cols: number; rows: number }
  | { type: "setColorNote"; color: string; text: string }
  | { type: "setMapColor"; color: string }
  | { type: "setTerrainOpacity"; v: number }
  /** 怪物编队增删改（新建/改名/删除/设色/移除成员）与自动成队标记 */
  | { type: "saveTeams"; teams: MonsterTeam[] }
  | { type: "assignTeam"; cids: string[]; team: string }
  | { type: "addCombatant"; stats: CombatantStats; color?: string; team?: string }
  | { type: "placePartyMember"; partyId: string; stats: CombatantStats; color?: string }
  | { type: "importD4e"; files: { name: string; text: string }[] }
  | { type: "createParty" }
  | { type: "renameParty"; id: string; name: string }
  | { type: "deleteParty"; id: string }
  | { type: "addPartyMember"; partyId: string; member: PartyMember }
  | { type: "removePartyMember"; partyId: string; memberId: string }
  | { type: "memberColor"; partyId: string; memberId: string; color?: string }
  | { type: "notify"; text: string; tone?: LogEntry["tone"] }
  | { type: "undoUnit"; unitId: number }
  | { type: "undoTurn"; cid: string; round: number }
  /** 独立回合栏窗口里双击修改某条记录的文字，回主窗口改唯一账本 */
  | { type: "exportLog"; kind: import("./TurnPanel").LogKind }
  | { type: "editLog"; id: number; text: string }
  | { type: "damageTo"; cid: string; n: number }
  | { type: "healTo"; cid: string; n: number }
  | { type: "toggleCondition"; cid: string; k: ConditionKey }
  | { type: "patchCid"; cid: string; patch: Partial<Combatant>; groupValues?: string[] }
  | { type: "setInitiative"; cid: string; total: number }
  | { type: "remove"; cid: string }
  | { type: "openCharacter"; c: Combatant }
  | { type: "openRules"; keyword: string }
  /** 切换某个面板窗口里的标签页（surface 说明是左栏还是右栏发送的） */
  | { type: "selectTab"; surface: "left" | "right"; key: PanelKey }
  | { type: "hoverAttack"; cid: string; attack: AttackOption | null }
  | { type: "selectAttack"; cid: string; attack: AttackOption }
  /** 只能作用于「当前选中棋子」的动作：主窗口先选中该棋子再执行 */
  | { type: "useSurge"; cid: string }
  | { type: "setAttacks"; cid: string; attacks: AttackOption[] };

/** preload 暴露的桥能力（只读接口，实现见 desktop/preload.cjs） */
export interface DesktopBridge {
  pinMonster(cid: string): Promise<boolean>;
  onPins(cb: (ids: string[]) => void): () => void;
  pinned(): Promise<string[]>;
  closePins(): void;
  openPlayers?(id: string): Promise<void>;
  openPanel(id: PanelKind, rect: PanelRect): Promise<boolean>;
  closePanel(id: PanelKind): void;
  openPanels(): Promise<PanelKind[]>;
  onPanelClosed(cb: (id: PanelKind) => void): () => void;
  publishSnapshot(snapshot: PanelSnapshot): void;
  onSnapshot(cb: (snapshot: PanelSnapshot) => void): () => void;
  /** 面板窗口挂载完监听后主动要一次最新快照 */
  requestSnapshot(): void;
  sendCommand(command: PanelCommand): void;
  onCommand(cb: (command: PanelCommand) => void): () => void;
  setRosterOpacity?(value: number): void;
  minimizeRoster?(): void;
  dockSelf(): void;
}

declare global {
  interface Window {
    fightflow?: DesktopBridge;
  }
}

/** 桌面版才有桥；浏览器形态返回 null */
export function getPanelBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  return window.fightflow ?? null;
}

/** 当前地址栏里的面板参数（?panel=left）；不是面板窗口返回 null */
export function panelKindFromLocation(): PanelKind | null {
  if (typeof window === "undefined") return null;
  const kind = new URLSearchParams(window.location.search).get("panel");
  return kind === "initiative" || kind === "left" || kind === "turn" || kind === "right" || kind === "roster" ||
    kind === "monsterDetail" || kind === "characterDetail" ? kind : null;
}

/** 快照推送节流：最多约 8 次/秒，尾部补发最后一次，避免高频渲染把 IPC 塞满 */
const PUBLISH_INTERVAL = 120;
let lastPublishAt = 0;
let pendingSnapshot: PanelSnapshot | null = null;
let pendingTimer: number | null = null;

function pushSnapshot(bridge: DesktopBridge, snapshot: PanelSnapshot) {
  lastPublishAt = Date.now();
  pendingSnapshot = null;
  bridge.publishSnapshot(snapshot);
}

/** 主窗口调用：把当前状态推给所有面板窗口（桌面版之外什么都不做） */
export function publishPanelSnapshot(snapshot: PanelSnapshot): void {
  const bridge = getPanelBridge();
  if (!bridge) return;
  const wait = PUBLISH_INTERVAL - (Date.now() - lastPublishAt);
  if (wait <= 0) {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    pushSnapshot(bridge, snapshot);
    return;
  }
  pendingSnapshot = snapshot;
  if (pendingTimer !== null) return;
  pendingTimer = window.setTimeout(() => {
    pendingTimer = null;
    if (pendingSnapshot) pushSnapshot(bridge, pendingSnapshot);
  }, wait);
}
