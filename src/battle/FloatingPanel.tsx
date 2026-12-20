// 遭遇视图悬浮窗：覆盖在地图上的可拖拽面板（移动 / 缩放 / 折叠 / 关闭），
// 位置与尺寸按 id 记忆，关闭由调用方同步顶部开关控制显隐。
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { loadFloatLayout, saveFloatRect, type FloatPanelRect } from "./floatLayout";
import { safeSetItem } from "../4ebuild/lib/storage";

interface Props {
  /** 持久化标识：每个浮窗唯一 */
  id: string;
  title: string;
  icon?: string;
  /** 首次打开且没有保存布局时的默认位置与尺寸 */
  defaultRect: FloatPanelRect;
  /** 浮窗舞台尺寸：用于把窗口限制在可见区域内 */
  bounds: { w: number; h: number };
  minW?: number;
  minH?: number;
  /** 高度随内容自适应（如先攻栏），不参与纵向缩放 */
  autoHeight?: boolean;
  /** 初始层级（拖拽时自动置顶） */
  baseZ?: number;
  /** 是否显示关闭按钮（false = 只能用折叠收起） */
  closable?: boolean;
  /** 拖出为独立窗口（桌面版可跨显示器）：不传则不显示按钮 */
  onDetach?: () => void;
  /** 停靠位：收起时固定到对应锚点（left=左上角、right=右上角、top=顶部居中、bottom=底部居中）；展开后从该位置打开并可拖动 */
  dock?: "left" | "right" | "top" | "bottom";
  /** 左侧停靠的纵向位置（回合栏=布置桌面下方）；缺省 8 */
  dockY?: number;
  /** 实际矩形 / 折叠状态变化回调（供联动定位，如回合栏跟随布置桌面） */
  onRect?: (rect: FloatPanelRect, collapsed: boolean) => void;
  className?: string;
  onClose?: () => void;
  children: ReactNode;
  headerActions?: ReactNode;
}

/** 左/右栏收起后固定吸附舞台左上角 / 右上角（胶囊宽度自适应，右栏改用 right 定位） */
const DOCK_CORNER = 8;
/** 上/下停靠窗口（先攻轮 / 战斗数据）收起时距舞台顶 / 底边的间隙 */
const ANCHOR_GAP = 12;
/** 收起胶囊高度估算（头部 34px）：联动窗口（回合栏）按此计算下一个槽位 */
export const FLOAT_PILL_H = 34;

/** 展开态停靠矩形：从收起态展开时回到这里，之后可自由拖动 */
function expandedAnchor(
  dock: NonNullable<Props["dock"]>,
  bounds: { w: number; h: number },
  w: number,
  h: number,
  minH: number,
  dockY?: number,
): { x: number; y: number; h: number } {
  if (dock === "left") {
    const wantY = Math.max(12, dockY ?? 12);
    const maxH = bounds.h ? Math.max(minH, bounds.h - wantY - 12) : h;
    const hh = Math.min(h, maxH);
    const y = bounds.h ? Math.max(12, Math.min(wantY, bounds.h - hh - 12)) : wantY;
    return { x: 12, y, h: hh };
  }
  if (dock === "right") return { x: Math.max(0, bounds.w - w - 12), y: 12, h };
  if (dock === "top") return { x: Math.max(0, Math.round((bounds.w - w) / 2)), y: ANCHOR_GAP, h };
  return { x: Math.max(0, Math.round((bounds.w - w) / 2)), y: Math.max(ANCHOR_GAP, bounds.h - h - ANCHOR_GAP), h };
}

/** 置顶序列：仅在其他浮窗之上，仍低于右键菜单 / 浮卡 / 弹窗等临时层 */
let zSeq = 30;
function nextZ(): number {
  zSeq = zSeq >= 39 ? 31 : zSeq + 1;
  return zSeq;
}

/** 把窗口约束回舞台：宽高不小于最小值，标题栏至少留 96px 可抓取；
 *  收起态宽度会缩成胶囊，左边界改为 0，避免收成小胶囊后整块跑到屏幕外抓不到 */
function clampRect(r: FloatPanelRect, b: { w: number; h: number }, minW: number, minH: number, autoHeight: boolean, collapsed: boolean): FloatPanelRect {
  if (!b.w || !b.h) return r;
  const w = Math.max(minW, Math.min(r.w, Math.max(minW, b.w - 8)));
  const h = autoHeight ? r.h : Math.max(minH, Math.min(r.h, Math.max(minH, b.h - 8)));
  const x = Math.max(collapsed ? 0 : 96 - w, Math.min(r.x, b.w - 96));
  const y = Math.max(0, Math.min(r.y, b.h - 34));
  return { ...r, x, y, w, h };
}

export default function FloatingPanel({
  id,
  title,
  icon,
  defaultRect,
  bounds,
  minW = 240,
  minH = 160,
  autoHeight = false,
  baseZ = 30,
  closable = true,
  onDetach,
  dock,
  dockY,
  onRect,
  className,
  onClose,
  children,
  headerActions,
}: Props) {
  // 首次挂载时读取已保存布局（没有则用默认值）
  const first = useRef<FloatPanelRect | null>(null);
  if (!first.current) first.current = loadFloatLayout()[id] ?? defaultRect;
  const initialCollapsed = !!first.current!.collapsed;
  /** 展开态期望高度（可被可用空间临时压缩，空间恢复后还原） */
  const prefHRef = useRef<number>(Math.max(minH, first.current.prefH ?? first.current.h));
  /** 是否仍贴靠停靠锚点：手动拖动后脱离，收起再展开时重新贴靠 */
  const dockedRef = useRef<boolean>(!!dock && !first.current.free);
  /** 动态槽位停靠（回合栏）：展开态也跟随槽位自动排序 */
  const follow = !!dock && dockY !== undefined;

  const [rect, setRect] = useState<FloatPanelRect>(() => {
    const r = clampRect(first.current!, bounds, minW, minH, autoHeight, initialCollapsed);
    if (follow && !initialCollapsed && dockedRef.current && bounds.w && bounds.h) {
      const a = expandedAnchor(dock!, bounds, r.w, Math.max(minH, prefHRef.current), minH, dockY);
      return { ...r, x: a.x, y: a.y, h: autoHeight ? r.h : a.h };
    }
    return r;
  });
  const [collapsed, setCollapsed] = useState<boolean>(initialCollapsed);
  const opacityKey = "es.floatOpacity." + id;
  const minOpacity = 20;
  const [fullSize, setFullSize] = useState<Pick<FloatPanelRect, "w" | "h"> | null>(null);
  const fullSizeRef = useRef(fullSize);
  fullSizeRef.current = fullSize;
  const compact = !!fullSize;
  const [savedOpacity, setOpacity] = useState(() => {
    try {
      const value = Number(localStorage.getItem(opacityKey));
      if (value >= 20 && value <= 100) return value;
    } catch { /* 存储不可用时沿用默认值 */ }
    return 85;
  });
  const opacity = Math.max(minOpacity, savedOpacity);
  const [z, setZ] = useState<number>(baseZ);

  const rectRef = useRef(rect);
  rectRef.current = rect;
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  const dockYRef = useRef(dockY);
  dockYRef.current = dockY;
  const onRectRef = useRef(onRect);
  onRectRef.current = onRect;

  // 把实际矩形 / 折叠状态回报给调用方（回合栏按布置桌面的实时位置排序停靠）
  useEffect(() => {
    onRectRef.current?.({ ...rect }, collapsed);
  }, [rect, collapsed]);

  // 舞台尺寸 / 停靠槽位变化：动态槽位窗口跟随锚点重新排序；其余窗口收回可见区域
  useEffect(() => {
    const b = boundsRef.current;
    if (!b.w || !b.h) return;
    const cur = rectRef.current;
    let target = cur;
    // 先攻栏没有手动缩放柄。热更新或恢复旧布局时跟随设计宽度，保留拖动位置。
    if (id === "initiative" && cur.w !== defaultRect.w) {
      const centered = Math.abs(cur.x + cur.w / 2 - b.w / 2) <= 1;
      const x = centered ? defaultRect.x : Math.max(0, Math.min(cur.x, b.w - defaultRect.w));
      target = { ...cur, x, w: defaultRect.w };
    }
    // 回合栏等动态停靠窗口：未手动拖走时，展开态也按当前槽位（布置桌面下方 / 顶部）重排
    if (follow && !collapsedRef.current && dockedRef.current) {
      const a = expandedAnchor(dock!, b, target.w, Math.max(minH, prefHRef.current), minH, dockY);
      target = { ...target, x: a.x, y: a.y, h: autoHeight ? target.h : a.h };
    }
    const next = clampRect(target, b, minW, minH, autoHeight, collapsedRef.current);
    if (next.x === cur.x && next.y === cur.y && next.w === cur.w && next.h === cur.h) return;
    setRect(next);
    saveFloatRect(id, { ...next, ...fullSizeRef.current, collapsed: collapsedRef.current, free: !dockedRef.current, prefH: prefHRef.current });
    // 不监听 rect.w：正在拖拽缩放时（宽度连续变化）不能被锚点重算打断，否则高度会在期望值与拖拽值之间频闪
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bounds.w, bounds.h, minW, minH, autoHeight, id, defaultRect.w, defaultRect.x, follow, dock, dockY]);

  const raise = () => setZ(nextZ());

  /** 拖拽标题栏移动窗口；按钮与 .es-float-nodrag 内的元素不触发 */
  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // 停靠窗口只在收起态固定位置，展开后可自由拖动
    if (collapsedRef.current && dock) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, input, select, textarea, a, .es-float-nodrag")) return;
    e.preventDefault();
    raise();
    const startX = e.clientX;
    const startY = e.clientY;
    const from = { ...rectRef.current };
    let latest = from;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      latest = clampRect({ ...from, x: from.x + dx, y: from.y + dy }, boundsRef.current, minW, minH, autoHeight, collapsedRef.current);
      setRect(latest);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.cursor = "";
      if (moved) {
        // 手动拖走后不再自动跟随停靠槽位，直到收起再展开
        dockedRef.current = false;
        // 拖离拥挤槽位后，按期望高度与新位置可用空间恢复高度
        if (!autoHeight && !fullSizeRef.current) {
          const b = boundsRef.current;
          const availH = b.h ? Math.max(minH, b.h - latest.y - 8) : prefHRef.current;
          const wantH = Math.max(minH, Math.min(prefHRef.current, availH));
          if (wantH !== latest.h) {
            latest = { ...latest, h: wantH };
            setRect(latest);
          }
        }
        saveFloatRect(id, { ...latest, ...fullSizeRef.current, collapsed: collapsedRef.current, free: true, prefH: prefHRef.current });
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    document.body.style.cursor = "grabbing";
  };

  /** 右下角拖拽缩放（自适应高度的浮窗只缩放宽度） */
  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    raise();
    const startX = e.clientX;
    const startY = e.clientY;
    const from = { ...rectRef.current };
    let latest = from;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      latest = clampRect(
        { ...from, w: from.w + dx, h: autoHeight ? from.h : from.h + dy },
        boundsRef.current,
        minW,
        minH,
        autoHeight,
        collapsedRef.current,
      );
      setRect(latest);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.cursor = "";
      if (!autoHeight) prefHRef.current = Math.max(minH, latest.h);
      saveFloatRect(id, { ...latest, ...fullSizeRef.current, collapsed: collapsedRef.current, free: !dockedRef.current, prefH: prefHRef.current });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    document.body.style.cursor = "nwse-resize";
  };

  const toggleCollapse = () => {
    const next = !collapsedRef.current;
    const cur = rectRef.current;
    const pref = Math.max(minH, prefHRef.current);
    if (next) {
      // 收起：只改折叠态（胶囊固定到停靠锚点），展开时会按锚点重新定位
      setCollapsed(true);
      saveFloatRect(id, { ...cur, ...fullSizeRef.current, collapsed: true, free: !dockedRef.current, prefH: prefHRef.current });
      return;
    }
    // 展开：停靠窗口重新贴靠锚点（不恢复拖动前位置），按期望高度打开并由可用空间临时裁高，之后可自由拖动
    if (dock) dockedRef.current = true;
    const a = dock ? expandedAnchor(dock, boundsRef.current, cur.w, pref, minH, dockYRef.current) : null;
    const target = a
      ? { ...cur, x: a.x, y: a.y, h: autoHeight ? cur.h : a.h }
      : clampRect(cur, boundsRef.current, minW, minH, autoHeight, false);
    setCollapsed(false);
    setRect(target);
    saveFloatRect(id, { ...target, ...fullSizeRef.current, collapsed: false, free: !dockedRef.current, prefH: prefHRef.current });
  };

  /** 收起态固定定位：左侧胶囊贴左上角（按 dockY 纵向排序），右侧贴右上角，上下居中贴顶/底 */
  const dockYClamped =
    (dockY ?? DOCK_CORNER) <= 0 ? DOCK_CORNER : bounds.h ? Math.min(dockY ?? DOCK_CORNER, Math.max(DOCK_CORNER, bounds.h - FLOAT_PILL_H - DOCK_CORNER)) : (dockY ?? DOCK_CORNER);
  const posStyle: CSSProperties =
    collapsed && dock
      ? dock === "left"
        ? { left: DOCK_CORNER, top: dockYClamped }
        : dock === "right"
          ? { left: "auto", right: DOCK_CORNER, top: DOCK_CORNER }
          : dock === "top"
            ? { left: "50%", top: ANCHOR_GAP, transform: "translateX(-50%)" }
            : { left: "50%", bottom: ANCHOR_GAP, top: "auto", transform: "translateX(-50%)" }
      : { left: rect.x, top: rect.y };
  const style: CSSProperties & { "--panel-opacity": string } = {
    ...posStyle,
    width: rect.w, zIndex: z,
    "--panel-opacity": (collapsed ? 100 : opacity) + "%",
  };
  if (!collapsed && !autoHeight) style.height = rect.h;
  const toggleCompact = () => {
    const size = fullSize || { w: Math.min(rect.w, 640), h: Math.min(rect.h, 192) };
    const nextFull = compact ? null : { w: rect.w, h: rect.h };
    const nextRect = clampRect({ ...rect, ...size }, bounds, minW, minH, autoHeight, collapsed);
    setFullSize(nextFull);
    prefHRef.current = Math.max(minH, nextRect.h);
    setRect(nextRect);
    saveFloatRect(id, { ...nextRect, ...(nextFull ?? {}), collapsed, free: !dockedRef.current, prefH: prefHRef.current });
  };

  return (
    <section
      className={"es-float-win" + (compact ? " is-compact" : "") + (collapsed ? " collapsed" : "") + (collapsed && dock ? " docked-corner" : "") + (className ? " " + className : "")}
      style={style}
      onPointerDownCapture={raise}
    >
      <header
        className="es-float-head"
        onPointerDown={startDrag}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest("button, input")) return;
          toggleCollapse();
        }}
      >
        {icon && <span className="material-symbols-outlined es-float-icon">{icon}</span>}
        <span className="es-float-title">{title}</span>
        {!collapsed && (
          <input
            type="range" className="es-panel-opacity" min={minOpacity} max={100} value={opacity}
            aria-label={title + "背景不透明度"} aria-valuetext={opacity + "%"}
            title={`背景不透明度 ${opacity}%`}
            onChange={(e) => {
              setOpacity(e.currentTarget.valueAsNumber);
              safeSetItem(opacityKey, e.currentTarget.value, "appearance");
            }}
          />
        )}
        {!collapsed && id === "roster" && (
          <button className="es-float-btn" aria-pressed={compact} title={compact ? "恢复完整视图" : "精简视图"}
            onClick={toggleCompact}>
            <span className="material-symbols-outlined">{compact ? "open_in_full" : "close_fullscreen"}</span>
          </button>
        )}
        {!collapsed && headerActions}
        {onDetach && (
          <button
            className="es-float-btn"
            title="拖出到独立窗口（可放到其它显示器）"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onDetach}
          >
            <span className="material-symbols-outlined">open_in_new</span>
          </button>
        )}
        <button
          className="es-float-btn"
          title={collapsed ? "展开" : "收起"}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={toggleCollapse}
        >
          <span className="material-symbols-outlined">{collapsed ? "expand_more" : "expand_less"}</span>
        </button>
        {closable && (
          <button
            className="es-float-btn"
            title="关闭（可从顶部开关重新打开）"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onClose}
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        )}
      </header>
      {!collapsed && <div className="es-float-body">{children}</div>}
      {!collapsed && !autoHeight && <div className="es-float-resize" title="拖动调整大小" onPointerDown={startResize} />}
    </section>
  );
}
