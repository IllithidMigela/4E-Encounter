// 设置（UI 偏好）与怪物队伍：读取/写入 localStorage
import type { CombatantStats, Party } from "./types";
import { safeSetItem } from "./4ebuild/lib/storage";

export interface Settings {
  manualMode?: boolean;
  accent: string; // 主色 key
  tokenCorner: number; // 棋子圆角像素
  showGrid: boolean; // 是否显示网格线
  /** 棋子底部 2px 血条（批 1-10：地图增强，可开关） */
  showHpBar: boolean;
  /** 地形工具在地图上的显示不透明度（0~1，缺省 1；只影响显示，不改地形数据） */
  terrainOpacity: number;
  charcraftUrl: string; // 车卡器（4E-NEXT）地址，供「打开角色卡」
  auto: AutoSettings; // 自动化开关（默认全开；关闭后对应环节退回 DM 手动填写）
  panelLayout: PanelLayout; // 各面板停靠的左/右边栏
}

/** 面板可停靠的边栏 */
export type PanelSide = "left" | "right";

/** 各面板的停靠位置（回合栏固定左栏） */
export interface PanelLayout {
  scene: PanelSide;
  monster: PanelSide;
  character: PanelSide;
  /** 怪物详情（选中怪物后的数据与操作） */
  monsterDetail: PanelSide;
  /** 角色详情（选中角色后的数据与操作） */
  characterDetail: PanelSide;
}

/** 布置面板（栏内标签页） */
export type SetupTabKey = "scene" | "monster" | "character";

/** 可移动的面板（含怪物 / 角色详情） */
export type PanelKey = SetupTabKey | "monsterDetail" | "characterDetail";

/** 布置面板定义（label 用于栏内标签页，desc 用于设置页说明） */
export const SETUP_TABS: { key: SetupTabKey; label: string; desc: string }[] = [
  { key: "scene", label: "场景", desc: "场景布置（地形画笔 / 涂色 / 地图尺寸）" },
  { key: "monster", label: "怪物", desc: "怪物库（搜索怪物并放置到地图）" },
  { key: "character", label: "角色", desc: "角色与玩家卡（队伍 / 角色池，放置角色）" },
];

/** 设置页可调整的面板列表（含怪物 / 角色详情） */
export const PANEL_ITEMS: { key: PanelKey; label: string; desc: string }[] = [
  { key: "scene", label: "场景", desc: "场景布置（地形画笔 / 涂色 / 地图尺寸）" },
  { key: "monster", label: "怪物", desc: "怪物库（搜索怪物并放置到地图）" },
  { key: "character", label: "角色", desc: "角色与玩家卡（队伍 / 角色池，放置角色）" },
  { key: "monsterDetail", label: "怪物详情", desc: "怪物详情（选中怪物后的数据与操作）" },
  { key: "characterDetail", label: "角色详情", desc: "角色详情（选中角色后的数据与操作）" },
];

/** 默认布局：布置面板在左栏，怪物 / 角色详情在右栏（与原布局一致） */
export function defaultPanelLayout(): PanelLayout {
  return {
    scene: "left",
    monster: "left",
    character: "left",
    monsterDetail: "right",
    characterDetail: "right",
  };
}

/** 自动化设置：分组见方案文档「三、自动化设置面板」。默认全部开启。 */
export interface AutoSettings {
  /** A 攻击判定 */
  attack: {
    /** 自动掷攻击骰 */
    roll: boolean;
    /** 自动计算调整值（战优/夹击/目盲/倒地/束缚/被标记/掩护/隐蔽/奔跑） */
    mods: boolean;
    /** 自动命中判定 */
    hit: boolean;
    /** 自然 1 失手（自然 20 重击另由 dealDamage 处理） */
    critFail: boolean;
    /** 自动掷伤害 */
    damage: boolean;
    /** 自动应用命中效果 */
    effects: boolean;
  };
  /** B 回合结算 */
  turn: {
    /** 回合开始持续伤害 */
    ongoing: boolean;
    /** 回合开始再生 */
    regen: boolean;
    /** 回合结束豁免 */
    saveEnd: boolean;
    /** 死亡豁免 */
    deathSave: boolean;
    /** 回合动作预算（批 3-3a）：标准/移动/次要 记账与拦截（含替代规则） */
    actionBudget: boolean;
    /** 状态/标记到期自动清除（回合边界清理 condUntil，含被标记等；独立于灵气结算开关，避免关灵气时标记滞留） */
    stateExpire: boolean;
    manualOrder: boolean;
  };
  /** C 状态与生命 */
  life: {
    /** 重伤/濒死自动标记 */
    bloodied: boolean;
    /** 状态修正自动生效（倒地/目盲/束缚/震慑…对防御/速度的修正） */
    condMods: boolean;
    /** 伤害修正自动应用（抗力/易伤/免疫/虚体/虚弱减半） */
    damageMods: boolean;
  };
  /** D 触发与光环 */
  trigger: {
    /** 灵气自动结算 */
    aura: boolean;
    /** 借机自动检测 */
    oppDetect: boolean;
    /** 借机自动结算 */
    oppResolve: boolean;
    /** 触发动作提示 */
    provoke: boolean;
    /** 区域效果 zone 自动结算（批 2-2b） */
    zone: boolean;
  };
  /** E 资源 */
  resource: {
    /** 行动点自动管理 */
    actionPoint: boolean;
  };
}

/** 全自动默认值 */
export function defaultAuto(): AutoSettings {
  return {
    attack: { roll: true, mods: true, hit: true, critFail: true, damage: true, effects: true },
    turn: { ongoing: true, regen: true, saveEnd: true, deathSave: true, actionBudget: true, stateExpire: true, manualOrder: false },
    life: { bloodied: true, condMods: true, damageMods: true },
    trigger: { aura: true, oppDetect: true, oppResolve: true, provoke: true, zone: true },
    resource: { actionPoint: true },
  };
}

/** 深合并旧存档中的 auto（缺字段补默认，保证升级兼容） */
function mergeAuto(raw: Partial<AutoSettings> | undefined): AutoSettings {
  const d = defaultAuto();
  if (!raw || typeof raw !== "object") return d;
  const merge = <T extends object>(src: Partial<T> | undefined, def: T): T => {
    const out = { ...def };
    if (src && typeof src === "object") {
      for (const k of Object.keys(def) as (keyof T)[]) {
        if (src[k] !== undefined) out[k] = src[k] as T[keyof T];
      }
    }
    return out;
  };
  return {
    attack: merge(raw.attack, d.attack),
    turn: merge(raw.turn, d.turn),
    life: merge(raw.life, d.life),
    trigger: merge(raw.trigger, d.trigger),
    resource: merge(raw.resource, d.resource),
  };
}

/** 深合并旧存档中的 panelLayout（缺字段补默认，保证升级兼容；旧版 token 同时迁移给两种详情） */
function mergePanelLayout(raw: (Partial<PanelLayout> & { token?: PanelSide }) | undefined): PanelLayout {
  const d = defaultPanelLayout();
  if (!raw || typeof raw !== "object") return d;
  const pick = (v: PanelSide | undefined, def: PanelSide): PanelSide =>
    v === "left" || v === "right" ? v : def;
  const legacyToken = pick((raw as { token?: PanelSide }).token, d.monsterDetail);
  return {
    scene: pick(raw.scene, d.scene),
    monster: pick(raw.monster, d.monster),
    character: pick(raw.character, d.character),
    monsterDetail: pick(raw.monsterDetail, legacyToken),
    characterDetail: pick(raw.characterDetail, legacyToken),
  };
}

export interface MonsterTeam {
  id: string;
  name: string;
  stats: CombatantStats[];
  /** 队伍级棋子描边颜色（整个队伍放图默认用此色；成员优先级更高） */
  color?: string;
  /** 成员级棋子描边颜色：怪物名 → 描边色（同名怪物共享，覆盖队伍级） */
  memberColors?: Record<string, string>;
}

const SETTINGS_KEY = "es.settings";
const TEAMS_KEY = "es.teams";
const PARTIES_KEY = "es.parties";
const CHARS_KEY = "es.chars";

export const ACCENT_PRESETS: { key: string; label: string; color: string; onSurface: string; container: string }[] = [
  { key: "blue", label: "玄青", color: "#3f5b91", onSurface: "#ffffff", container: "#d9e2ff" },
  { key: "wine", label: "绛紫", color: "#7d3a5c", onSurface: "#ffffff", container: "#f2dbe6" },
  { key: "teal", label: "黛青", color: "#2f6e6a", onSurface: "#ffffff", container: "#d3e8e6" },
  { key: "umber", label: "赭石", color: "#8a5a2b", onSurface: "#ffffff", container: "#f0e0cd" },
  { key: "slate", label: "青灰", color: "#5b6478", onSurface: "#ffffff", container: "#dde2ee" },
];

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Settings>;
      return {
        accent: typeof p.accent === "string" ? p.accent : "blue",
        tokenCorner: typeof p.tokenCorner === "number" ? p.tokenCorner : 12,
        showGrid: typeof p.showGrid === "boolean" ? p.showGrid : true,
        showHpBar: typeof p.showHpBar === "boolean" ? p.showHpBar : true,
        terrainOpacity: typeof p.terrainOpacity === "number" && Number.isFinite(p.terrainOpacity) ? Math.max(0, Math.min(1, p.terrainOpacity)) : 1,
        charcraftUrl: typeof p.charcraftUrl === "string" && p.charcraftUrl ? p.charcraftUrl : "http://localhost:5174",
        manualMode: p.manualMode === true,
        auto: mergeAuto(p.auto),
        panelLayout: mergePanelLayout(p.panelLayout),
      };
    }
  } catch {
    /* ignore */
  }
  return {
    accent: "blue",
    tokenCorner: 12,
    showGrid: true,
    showHpBar: true,
    terrainOpacity: 1,
    charcraftUrl: "http://localhost:5174",
    auto: defaultAuto(),
    panelLayout: defaultPanelLayout(),
  };
}

export function saveSettings(s: Settings): void {
  safeSetItem(SETTINGS_KEY, JSON.stringify(s), "appearance");
}

export function loadTeams(): MonsterTeam[] {
  try {
    const raw = localStorage.getItem(TEAMS_KEY);
    if (raw) return JSON.parse(raw) as MonsterTeam[];
  } catch {
    /* ignore */
  }
  return [];
}

export function saveTeams(teams: MonsterTeam[]): void {
  safeSetItem(TEAMS_KEY, JSON.stringify(teams), "cards");
}

export function loadParties(): Party[] {
  try {
    const raw = localStorage.getItem(PARTIES_KEY);
    if (raw) return JSON.parse(raw) as Party[];
  } catch {
    /* ignore */
  }
  return [];
}

export function saveParties(parties: Party[]): void {
  safeSetItem(PARTIES_KEY, JSON.stringify(parties), "cards");
}

/** 读取角色池；没有任何存档记录时返回 null（用于与「用户主动清空」区分） */
export function loadChars(): CombatantStats[] | null {
  try {
    const raw = localStorage.getItem(CHARS_KEY);
    if (!raw) return null;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as CombatantStats[]) : null;
  } catch {
    return null;
  }
}

export function saveChars(pool: CombatantStats[]): void {
  safeSetItem(CHARS_KEY, JSON.stringify(pool), "cards");
}

export function applySettings(s: Settings): void {
  const pres = ACCENT_PRESETS.find((p) => p.key === s.accent) ?? ACCENT_PRESETS[0];
  const root = document.documentElement;
  root.style.setProperty("--md-sys-color-primary", pres.color);
  root.style.setProperty("--md-sys-color-on-primary", pres.onSurface);
  root.style.setProperty("--md-sys-color-primary-container", pres.container);
  root.style.setProperty("--es-token-radius", s.tokenCorner + "px");
  document.body.classList.toggle("es-no-grid", !s.showGrid);
}
