// 遭遇视图悬浮窗布局：位置 / 尺寸 / 折叠状态按浮窗 id 持久化（localStorage，归入外观设置统计）
import { safeSetItem } from "../4ebuild/lib/storage";

export interface FloatPanelRect {
  x: number;
  y: number;
  w: number;
  h: number;
  collapsed?: boolean;
  /** 手动拖动后脱离停靠槽位（true=保留拖动位置；false/缺省=展开态继续跟随停靠锚点） */
  free?: boolean;
  /** 展开态期望高度：可用空间不足时临时压缩显示，空间恢复后按此还原 */
  prefH?: number;
}

export type FloatLayout = Record<string, FloatPanelRect>;

const KEY = "es.floatPanels";
/** 布局版本：v2 丢弃旧左/右栏坐标；v3 起先攻轮/战斗数据/回合栏默认贴锚点；
 *  v4 起回合栏展开态跟随布置桌面停靠槽位并记录期望高度（清旧回合栏缓存，其余旧坐标视为手动摆放） */
const VER_KEY = "es.floatPanels.ver";
const LAYOUT_VER = "4";

function isRect(v: unknown): v is FloatPanelRect {
  if (!v || typeof v !== "object") return false;
  const r = v as Partial<FloatPanelRect>;
  return (
    Number.isFinite(r.x) &&
    Number.isFinite(r.y) &&
    Number.isFinite(r.w) &&
    Number.isFinite(r.h)
  );
}

/** 布局迁移：旧版保存的坐标改用新的停靠默认，其它未涉及浮窗的位置保留 */
function migrateLayout(): void {
  try {
    const oldVer = localStorage.getItem(VER_KEY);
    if (oldVer === LAYOUT_VER) return;
    const n = Number(oldVer ?? "0") || 0;
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        const next = { ...(parsed as Record<string, unknown>) };
        if (n < 2) {
          delete next.left;
          delete next.right;
        }
        if (n < 3) {
          delete next.initiative;
          delete next.roster;
          delete next.turn;
        }
        if (n < 4) {
          // 回合栏旧缓存含被压缩成小窗的高度与旧槽位，清掉改用默认；其余已展开浮窗保留当前坐标并标记为手动摆放
          delete next.turn;
          for (const k of Object.keys(next)) {
            const v = next[k];
            if (v && typeof v === "object" && !(v as FloatPanelRect).collapsed) {
              next[k] = { ...(v as Record<string, unknown>), free: true };
            }
          }
        }
        safeSetItem(KEY, JSON.stringify(next), "appearance");
      }
    }
    safeSetItem(VER_KEY, LAYOUT_VER, "appearance");
  } catch {
    /* 存储不可用时沿用默认布局 */
  }
}

export function loadFloatLayout(): FloatLayout {
  migrateLayout();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: FloatLayout = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!isRect(v)) continue;
      const out0: FloatPanelRect = { x: v.x, y: v.y, w: v.w, h: v.h, collapsed: !!v.collapsed };
      if (typeof v.free === "boolean") out0.free = v.free;
      if (typeof v.prefH === "number" && Number.isFinite(v.prefH) && v.prefH > 0) out0.prefH = v.prefH;
      out[k] = out0;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveFloatRect(id: string, rect: FloatPanelRect): void {
  const all = loadFloatLayout();
  all[id] = rect;
  safeSetItem(KEY, JSON.stringify(all), "appearance");
}
