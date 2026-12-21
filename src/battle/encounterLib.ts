// 遭遇存档库：类型定义 + 快照解析 + 占用统计（存档字节存 IndexedDB，见 storage/encounterDb）
import type { Combatant, FogLevel, ObjectTarget, Party, Zone } from "../types";
import type { FlowNode } from "../core/nodes";

/** 地图背景图对齐参数（仅本地缓存图片的引用键随遭遇保存，图片字节存 IndexedDB） */
export interface MapBgAlign {
  offsetX: number;
  offsetY: number;
  scale: number;
  /** 图片基准宽度（px）：渲染宽度 = baseW * scale。与网格 cols 解耦——调整列数不再拉伸背景图；
      缺省时回退为当前网格宽度（兼容旧存档） */
  baseW?: number;
  /** 图层最上方虚线对齐网格的透明度（0~1），缺省 1 */
  gridOpacity?: number;
  /** 地图背景图本身的不透明度（0~1），缺省 1 */
  bgOpacity?: number;
  /** 背景图顺时针旋转角度：与地图板一起旋转（0/90/180/270），缺省 0 */
  rotation?: 0 | 90 | 180 | 270;
  /** 图片自然高/宽比：旋转后按可视外框定位（旧档缺省时按未旋转处理） */
  aspect?: number;
}

/** 地图板顺时针旋转 90° 时背景图对齐参数的换算：
 *  offsetX/offsetY 表示旋转后「可视外框」的左上角；按当前可视高度算新偏移，并累计旋转角。 */
export function rotateBgAlignCW(align: MapBgAlign, oldCols: number, oldRows: number, cell: number): MapBgAlign {
  const baseW = align.baseW ?? oldCols * cell;
  // 高宽比未知（图片还没读出来 / 老存档）时保持未知，等图片真正加载后再补正：
  // 这里先按正方形估算可视高度，只影响这一次的偏移换算，写的仍是「未知」
  const aspect = align.aspect && align.aspect > 0 ? align.aspect : undefined;
  const w = baseW * align.scale;
  const h = w * (aspect ?? 1);
  const rot = align.rotation ?? 0;
  // 90/270 时可视外框宽高已互换：用「当前可视高度」参与纵向换算
  const visualH = rot === 90 || rot === 270 ? w : h;
  return {
    ...align,
    baseW,
    aspect,
    offsetX: oldRows * cell - align.offsetY - visualH,
    offsetY: align.offsetX,
    rotation: ((rot + 90) % 360) as MapBgAlign["rotation"],
  };
}

/** 地图板逆时针旋转 90° 时背景图对齐参数的换算：等于连续顺时针转 3 次（宽高逐次互换）。 */
export function rotateBgAlignCCW(align: MapBgAlign, oldCols: number, oldRows: number, cell: number): MapBgAlign {
  let cur = align;
  let cols = oldCols;
  let rows = oldRows;
  for (let i = 0; i < 3; i++) {
    cur = rotateBgAlignCW(cur, cols, rows, cell);
    [cols, rows] = [rows, cols];
  }
  return cur;
}

/** 遭遇快照（与 buildSnapshot 一致的结构） */
export interface EncounterSnapshot {
  version: number;
  map: { cols: number; rows: number; bgKey?: string; bgAlign?: MapBgAlign; /** 导出专用：背景图字节（data URL），让 .enc.json 在别的设备上也能还原地图 */ bgData?: string };
  obstacles: string[];
  difficult: string[];
  fog: Record<string, FogLevel>;
  water: string[];
  chasm: string[];
  trap: string[];
  /** 涂色图层（批 5）：格 "x,y" → 用户涂抹的地图底色；旧档可能缺失 */
  wallPalette?: import("./SceneExtras").WallPalette;
  mapTexts?: import("../types").MapText[];
  cellColors?: Record<string, string>;
  colorNotes?: Record<string, string>;
  /** 物体目标（批 4-4a-3）：墙/陷阱格 → 物体数据；旧档可能缺失 */
  objects?: Record<string, ObjectTarget>;
  parties: Party[];
  combatants: Combatant[];
  turnOrder: string[];
  turnIndex: number;
  round: number;
  /** 回合阶段（第 4 阶段起随世界保存）；旧档可能缺失 → 保持当前阶段 */
  phase?: "start" | "action" | "end";
  /** 遭遇流节点（Stage 1 起随遭遇保存）；旧档可能缺失 → 空流程 */
  branches?: import("../rollBranches").RollBranch[];
  nodes?: FlowNode[];
  turnHistory?: import("../types").LogEntry[];
  /** 区域/墙效果（持续到回合结束、进入触发等）；旧档缺失 → 读档时清空，避免残留上一场 */
  zones?: Zone[];
}

/** 遭遇存档元信息 */
export interface EncounterMeta {
  id: string;
  savedAt: string;
  name: string;
  snapshot: EncounterSnapshot;
}

/** 旧版 localStorage 存档键（仅用于一次性迁移到 IndexedDB） */
export const LIB_KEY = "es-encounter-lib";

/** 单条遭遇的本地占用（JSON 字节数，供管理卡片显示与删除提示）。 */
export function encounterSizeOf(meta: EncounterMeta): number {
  try {
    return new TextEncoder().encode(JSON.stringify(meta)).length;
  } catch {
    return 0;
  }
}

/** 字节数 → 人类可读文本（B / KB / MB）。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const toSet = (raw: unknown): Set<string> => {
  const s = new Set<string>();
  if (Array.isArray(raw)) {
    for (const k of raw) if (typeof k === "string" && /^\d+,\d+$/.test(k)) s.add(k);
  }
  return s;
};

/** 从遭遇快照解析出缩略图渲染所需数据（防御性解析，非法字段忽略） */
export function parseSnapshotForThumb(snap: EncounterSnapshot) {
  const fog: Record<string, FogLevel> = {};
  if (snap.fog && typeof snap.fog === "object") {
    for (const [k, v] of Object.entries(snap.fog as Record<string, unknown>)) {
      if (/^\d+,\d+$/.test(k) && (v === "light" || v === "heavy" || v === "dark" || v === "dim")) fog[k] = v as FogLevel;
    }
  }
  const combatants = Array.isArray(snap.combatants)
    ? snap.combatants.filter((c): c is Combatant => !!c && typeof c.cid === "string" && typeof c.name === "string")
    : [];
  return {
    cols: snap.map && typeof snap.map.cols === "number" ? snap.map.cols : 8,
    rows: snap.map && typeof snap.map.rows === "number" ? snap.map.rows : 8,
    combatants,
    obstacles: toSet(snap.obstacles),
    difficult: toSet(snap.difficult),
    fog,
    water: toSet(snap.water),
    chasm: toSet(snap.chasm),
    traps: toSet(snap.trap),
  };
}
