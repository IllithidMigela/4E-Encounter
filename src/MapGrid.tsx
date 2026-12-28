import { isBloodied } from "./core/rules/hp";
import { MapTextLayer, NOTE_LINK_GUIDE } from "./battle/MapTextLayer";
import FreeWallLayer from "./battle/FreeWallLayer";
import { panAxis } from "./battle/mapPan";
import { lowWallAt } from "./battle/lowWall";
import { buildAimView } from "./battle/aimView";
import { reachableCells } from "./battle/effectLine";
import EffectLineLayer from "./battle/EffectLineLayer";
// 方形网格地图：CSS Grid + 令牌绝对定位 + 移动预览（效果线 + 终点确认）+ 拖拽移动
// 拖拽：按住棋子拖到落点 → 生成可编辑路径（每个格子中心有可拖动锚点）→ 点击确认落地
// 右键棋子：弹出快捷菜单（状态操作等）
import { useCallback, useMemo, useRef, useState, useLayoutEffect, useEffect } from "react";
import { tokenNumbers } from "./battle/tokenNumbers";
import QuickHealth from "./battle/QuickHealth";
import {EdgeLayer,SizePicker,footprint,sizeLabel} from "./battle/MapTools";
import { mapBadges,mapLinks } from "./battle/mapStatus";
import {areaCells} from "./battle/manualAreas";
import type { AttackOption, BattleActionKind, Combatant, ConditionKey, DamageType, FogLevel, MovePreview, ObjectTarget, OngoingDamage, TerrainTool, Zone, ZoneBuild } from "./types";
import { ALL_CONDITIONS, CONDITION_LABEL, DAMAGE_TYPE_LABEL, isLineTool, TERRAIN_TOOLS } from "./types";
import { aimTargetSpec, segmentRule } from "./battle/segmentTargets";
import { isDead, planCharge, buildPath, validatePath, parseRange, centerOf, burstCells, losBlocked, tokenDistance, effectiveMoveLimit, cellCostOf, pathMoveCost, closeBurstCells, parseTargetSpec, forcedMoveReach, wallValidate, isSummoned, summonerNameOf, sameTeam, terrainCostFor, difficultWithAuras } from "./engine";
import { effectiveStatsOf, effectText, isRangeEffect } from "./battle/effectiveStats";
import { StatValue } from "./battle/StatValue";
import { toCanvas } from "html-to-image"; // 地图复制为 PNG：捕获 es-map 网格 div（临时去除 transform 后按真实尺寸渲染）
import { RuleTip } from "./rules"; // 批 4b-2：状态名 hover 联动万律
import TokenArtImage, { TokenArtDialog } from "./battle/TokenArt";
import type { Point } from "./engine";

export const CELL = 46;
export const LONG_PRESS_MS = 300; // 按住该时长达成“长按”，之后才允许拖拽移动

/** 把格子集合的外轮廓合并为一条 SVG 路径（fill-rule: evenodd 时自动挖出孔洞，
 * 例如近战范围环内的大型生物自身占地）。返回 null 表示空集。 */
function cellsOutlinePath(cells: ReadonlySet<string>, scale: number): string | null {
  if (cells.size === 0) return null;
  const has = (x: number, y: number) => cells.has(x + "," + y);
  const byVertex = new Map<string, { a: string; b: string; used: boolean }[]>();
  const seen = new Set<string>();
  const addEdge = (ax: number, ay: number, bx: number, by: number) => {
    const a = ax + "," + ay;
    const b = bx + "," + by;
    const k = a < b ? a + "|" + b : b + "|" + a;
    if (seen.has(k)) return;
    seen.add(k);
    const e = { a, b, used: false };
    for (const v of [a, b]) {
      let arr = byVertex.get(v);
      if (!arr) byVertex.set(v, (arr = []));
      arr.push(e);
    }
  };
  for (const key of cells) {
    const [x, y] = key.split(",").map(Number);
    if (!has(x, y - 1)) addEdge(x, y, x + 1, y); // 上边
    if (!has(x, y + 1)) addEdge(x, y + 1, x + 1, y + 1); // 下边
    if (!has(x - 1, y)) addEdge(x, y, x, y + 1); // 左边
    if (!has(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1); // 右边
  }
  const parts: string[] = [];
  for (const [, edges] of byVertex) {
    const first = edges.find((e) => !e.used);
    if (!first) continue;
    first.used = true;
    const start = first.a;
    const pts: string[] = [start.split(",").map((n) => Number(n) * scale).join(",")];
    let at = first.b;
    let guard = 0;
    while (at !== start && guard++ < 1e6) {
      const next = byVertex.get(at)!.find((e) => !e.used);
      if (!next) break;
      next.used = true;
      pts.push(at.split(",").map((n) => Number(n) * scale).join(","));
      at = next.a === at ? next.b : next.a;
    }
    parts.push("M" + pts.join("L") + "Z");
  }
  return parts.length ? parts.join("") : null;
}

interface Props {
  manualMode?:boolean;
  cols: number;
  rows: number;
  combatants: Combatant[];
  selectedId: string | null;
  movePreview: MovePreview | null;
  pendingName: string | null;
  obstacles: Set<string>;
  difficult: Set<string>;
  fog: Record<string, FogLevel>;
  water: Set<string>;
  chasm: Set<string>;
  traps: Set<string>;
  /** 涂色图层：格 "x,y" → 底色（用户涂抹的地图底色，位于地形覆盖层之下） */
  mapTexts: import("./types").MapText[];
  onMapTexts: (next: import("./types").MapText[]) => void;
  cellColors: Record<string, string>;
  /** 物体目标（批 4-4a-3）：墙/陷阱格 → 物体数据；受损/完好的物体显示 HP 徽标 */
  objects: Record<string, ObjectTarget>;
  /** 场景画笔工具（墙体/困难/轻雾/重雾/暗/清理）；非 null 时进入绘制模式，屏蔽拖拽与瞄准 */
  sceneTool: TerrainTool;
  /** 右键取消场景绘制（退出绘制模式） */
  onCancelSceneTool: () => void;
  /** 放置模式下右键取消放置（清除待放置令牌） */
  onCancelPendingPlace: () => void;
  hoverAim?: Props["aim"];
  aim: { attackerId: string; attack: AttackOption } | null;
  aimOrigin: Point | null;
  aimSel: string[];
  aimArea: { cells: Set<string>; label: string; candidates?:string[]; teleport?:boolean } | null;
  /** 当前展示的灵气（灵气N，环绕持有者自身）：在地图上高亮填满区域 */
  auraView: { attackerId: string; attack: AttackOption; radius: number } | null;
  /** 已放置的区域效果 / 墙（批 2b-3：zone=青绿覆盖；wall=青绿描边石纹，与普通障碍区分） */
  zones: Zone[];
  /** 区域效果放置模式（批 2b-4）：zone=点中心选格集；wall=连续塑形墙；null=无放置 */
  zoneBuild: ZoneBuild | null;
  /** 放置期校验失败的红标格（如非法墙格） */
  invalidZoneCell: string | null;
  /** 放置确认（「完成」） */
  onConfirmZoneBuild: () => void;
  /** 放置取消（「取消」按钮 / 右键地图） */
  onCancelZoneBuild: () => void;
  /** 强制移动方向模式：当前被选作移动对象的目标 + 最大可移距离 + 已移动目标（批 1-8：8 方向箭头实时校验） */
  forcedMove: { sourceId: string; moverCid: string; maxDist: number; moved: string[] } | null;
  /** 当前行动者 cid（批 1-10：白色呼吸高亮；null=无） */
  currentCid: string | null;
  /** 棋子底部 2px 血条开关（批 1-10） */
  showHpBar: boolean;
  /** 地形工具在地图上的显示不透明度（0~1，只影响显示层） */
  terrainOpacity: number;
  onConfirmAim: () => void;
  /** 格子点击：单击切换地形；apply=true 时强制涂抹（画笔拖动语义，只上色不切换） */
  onCellClick: (x: number, y: number, apply?: boolean, axis?: "L" | "LV") => void;
  /** 场景绘制手势：按下开始 / 抬起结束（一次手势=一个撤回单元；D-059） */
  onSceneStrokeStart?: () => void;
  onSceneStrokeEnd?: () => void;
  onConfirmMove: () => void;
  onCancelMove: () => void;
  onCancelAim: () => void;
  /** 目标清单条：移除一个已选目标 */
  onRemoveAimSel: (cid: string, fromSegment?:number) => void;
  /** 强制移动方向模式：沿 (dx,dy) 方向移动 1 格（App 侧再校验并落子） */
  onForcedMoveDir: (cid: string, dx: number, dy: number) => void;
  onMoveTokenTo: (cid: string, end: Point, path?: Point[], shift?: boolean) => void;
  onToggleCondition: (cid: string, k: ConditionKey) => void;
  /** 召唤兽绑定召出者模式（批 4-4a-2）：bindTarget=待绑定的召唤兽 cid；非 null 时该棋子高亮 */
  bindTarget: string | null;
  /** 右键菜单：进入「绑定召出者」模式 */
  onBindSummoner: (cid: string) => void;
  /** 右键菜单：解除绑定（不再随召出者先攻/移除） */
  onUnbindSummoner: (cid: string) => void;
  /** 右键菜单：解除召唤（手动移除召唤兽） */
  onDismissSummon: (cid: string) => void;
  /** 批 6f：守护者绑定主人模式——bindMaster=待绑定主人 cid；非 null 时该守护者高亮 */
  bindMaster: string | null;
  /** 右键菜单：进入「设定主人」模式（守护者依赖外部主人时） */
  onSetMaster: (cid: string) => void;
  /** 右键菜单：清除主人绑定 */
  onClearMaster: (cid: string) => void;
  /** 批 4b-1：右键菜单「行动」——基础动作快捷（复用顶栏回调；仅当前行动者可用） */
  onAction: (kind: BattleActionKind) => void;
  /** 右键菜单「数据」：选中该棋子（等价点击选中） */
  onSelectCombatant: (cid: string) => void;
  /** 右键菜单「效果」：移除持续伤害 / 添加持续伤害 / 移除挂载效果 */
  onRemoveOngoing: (cid: string, index: number) => void;
  onAddOngoing: (cid: string, od: OngoingDamage) => void;
  onRemoveEffect: (cid: string, index: number) => void;
  /** 右键菜单「插入备注」：把 DM 手写文本挂到棋子的效果列表 */
  onAddNote: (cid: string, text: string) => void;
  /** 批 4b-2：状态名 hover 迷你规则卡「查看全文」跳转万律 */
  onOpenRules: (keyword: string) => void;
  /** 地图背景图（导入地图）：data URL + 对齐参数 + 重开对齐面板（背景存在时缩放控件区显示按钮） */
  mapBg: string | null;
  mapBgAlign: { offsetX: number; offsetY: number; scale: number; baseW?: number; gridOpacity?: number; bgOpacity?: number; rotation?: 0 | 90 | 180 | 270; aspect?: number };
  onOpenMapBg: () => void;
  /** 顺时针旋转整张地图 90°（网格宽高互换，地形/棋子/背景图一起旋转） */
  onRotateMap: () => void;
  /** 逆时针旋转整张地图 90°（网格宽高互换，地形/棋子/背景图一起旋转） */
  onRotateMapCCW: () => void;
  /** 框选校准：在地图上框选印刷网格的一个方格（es-map 表面坐标）自动校准；calib 为 true 时进入框选模式 */
  calib: boolean;
  onCalibRect: (rect: { x: number; y: number; width: number; height: number }) => void;
  onCancelCalib: () => void;
}

/** 拖拽重路由使用的临时路径（含合规性） */
interface EditorPath {
  cid: string;
  path: Point[];
  dist: number;
  limited: boolean;
}

/** 右键快捷菜单 */
interface TokenMenu {
  cid: string;
  x: number;
  y: number;
  sub: "status" | "action" | "effect" | "note" | "data" | null; // 当前展开的子菜单（状态/行动/效果/备注/数据）
}

/** 列坐标字母：0→A、1→B、25→Z、26→AA…（A1 格标注） */
function indexToLabel(i: number): string {
  let n = i;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

export default function MapGrid({ manualMode,cols, rows, mapBg, mapBgAlign, onOpenMapBg, calib, onCalibRect, onCancelCalib, combatants: allTokens, selectedId, movePreview, pendingName, obstacles, difficult, fog, water, chasm, traps, mapTexts, onMapTexts, cellColors, objects, sceneTool, onCancelSceneTool, onCancelPendingPlace, aim, hoverAim, aimOrigin, aimSel, aimArea, auraView, zones, zoneBuild, invalidZoneCell, onConfirmZoneBuild, onCancelZoneBuild, forcedMove, currentCid, showHpBar, terrainOpacity, onConfirmAim, onCellClick, onSceneStrokeStart, onSceneStrokeEnd, onConfirmMove, onCancelMove, onCancelAim, onRemoveAimSel, onForcedMoveDir, onMoveTokenTo, onToggleCondition, bindTarget, onBindSummoner, onUnbindSummoner, onDismissSummon, bindMaster, onSetMaster, onClearMaster, onAction, onSelectCombatant, onRemoveOngoing, onAddOngoing, onRemoveEffect, onAddNote, onOpenRules, onRotateMap, onRotateMapCCW }: Props) {
  const combatants = useMemo(() => allTokens.filter(c => !isDead(c)), [allTokens]);
  const corpseDrag = useRef<{cid:string; start:Point; pointer:number} | null>(null);
  const mapRef = useRef<HTMLDivElement>(null); // 地图网格（transform: scale 缩放视觉；坐标换算按 CELL*zoom 反解）
  const wrapRef = useRef<HTMLDivElement>(null); // 地图滚动容器：Excel 式原生滚动（滚轮纵向 + Shift 横向），Ctrl+滚轮缩放
  const [textLinking, setTextLinking] = useState(false); // 文本框角点指向模式：提示交给统一提示层，避免被浮窗挡住
  const [zoom, setZoom] = useState(1); // 缩放 0.5~2：网格用 transform: scale 缩放，外层滚动容器按 CELL*zoom 撑开以支持原生滚动
  // 初始居中与中键自由平移分别计算。
  const [wrapSize, setWrapSize] = useState({ w: 0, h: 0 });
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  // 框选校准（导入地图背景对齐）：框选矩形的表面坐标 + 拖拽起点
  const [calibRect, setCalibRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const calibStart = useRef<{ x: number; y: number } | null>(null);
  // 使用覆盖层的内侧原点，避开地图边框，按实际渲染比例还原坐标。
  function calibrationPoint(e: React.PointerEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * el.clientWidth / r.width,
      y: (e.clientY - r.top) * el.clientHeight / r.height,
    };
  }
  function calibrationBox(start: { x: number; y: number }, e: React.PointerEvent<HTMLDivElement>) {
    const { x, y } = calibrationPoint(e);
    return {
      x: Math.min(start.x, x), y: Math.min(start.y, y),
      width: Math.abs(x - start.x), height: Math.abs(y - start.y),
    };
  }
  // 框选校准模式：Esc 取消
  useEffect(() => {
    if (!calib) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && wrapRef.current?.getClientRects().length) onCancelCalib();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [calib, onCancelCalib]);
  // 画笔模式：松开左键（任意位置）结束绘制。若本次手势拖动涂过，则吞掉随之而来的 click
  // （click 在 pointerup 之后同步触发，setTimeout(0) 在其后清除标记，防单格被双切换）
  useEffect(() => {
    const stop = () => {
      const wasStroke = strokeActiveRef.current;
      strokeActiveRef.current = false;
      paintingRef.current = false;
      lastPaintCellRef.current = null;
      if (dragPaintedRef.current) {
        paintGuardRef.current = true;
        setTimeout(() => {
          paintGuardRef.current = false;
        }, 0);
      } else {
        paintGuardRef.current = false;
      }
      dragPaintedRef.current = false;
      // D-059：延迟到本轮 click 之后再结束手势（单击的落笔在 pointerup 之后的 click 里执行）
      if (wasStroke) setTimeout(() => onSceneStrokeEndRef.current?.(), 0);
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, []);
  // Ctrl+滚轮缩放时阻止浏览器页面缩放：React onWheel 以 passive 挂载、preventDefault 无效，
  // 需在 wrap 容器挂原生非 passive 监听器（目标阶段先于委托处理器执行），仅拦截默认行为，不阻断地图缩放逻辑
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const onWheelGuard = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    wrap.addEventListener("wheel", onWheelGuard, { passive: false });
    return () => wrap.removeEventListener("wheel", onWheelGuard);
  }, []);
  // 记录视口尺寸，用于小地图居中。
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const sync = () => {
      const { clientWidth: w, clientHeight: h } = wrap;
      if (w && h) setWrapSize({ w, h });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);
  // Excel 式冻结行列标注的固定栏位（html px，不随 zoom 变化）
  const GUTTER_W = 22; // 左侧行标栏宽度（容纳 AA/AB…）
  const GUTTER_H = 16; // 顶部列标栏高度
  const C = CELL * zoom; // 当前缩放下单元格的物理渲染尺寸（CSS 像素）
  const contentW = GUTTER_W + cols * C;
  const contentH = GUTTER_H + rows * C;
  const fitX = wrapSize.w > 0 && contentW <= wrapSize.w - 1;
  const fitY = wrapSize.h > 0 && contentH <= wrapSize.h - 1;
  const basePanX = fitX ? (wrapSize.w - contentW) / 2 : 0;
  const basePanY = fitY ? (wrapSize.h - contentH) / 2 : 0;
  // 先用原生滚动，越过边缘的位移交给地图本身，两轴独立处理。
  const handlePanStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 1) return;
    const wrap = wrapRef.current;
    if (!wrap) return;
    e.preventDefault();
    // 中键只用于平移：拦住子元素（棋子拖拽 / 场景绘制 / 校准框选）的 pointerdown
    e.stopPropagation();
    setPanning(true);
    const start = { x: e.clientX, y: e.clientY, sx: wrap.scrollLeft, sy: wrap.scrollTop, px: pan.x, py: pan.y };
    const move = (ev: PointerEvent) => {
      const x = start.px - start.sx + ev.clientX - start.x;
      const y = start.py - start.sy + ev.clientY - start.y;
      const horizontal = panAxis(x, contentW, wrap.clientWidth);
      const vertical = panAxis(y, contentH, wrap.clientHeight);
      wrap.scrollLeft = horizontal.scroll;
      wrap.scrollTop = vertical.scroll;
      setPan({ x: horizontal.offset, y: vertical.offset });
    };
    const end = () => {
      setPanning(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      document.body.style.cursor = "";
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    document.body.style.cursor = "grabbing";
  };
  const [dragCell, setDragCell] = useState<{ cid: string; cell: Point } | null>(null);
  const [moveMode, setMoveMode] = useState<string | null>(null); // 长按达成、进入移动模式的棋子
  const [editor, setEditor] = useState<EditorPath | null>(null);
  // 批 2-3：快步 toggle（path.length===1 时确认条显示；快步移动不引发借机攻击）
  const [shiftMove, setShiftMove] = useState(false);
  const [tokenMenu, setTokenMenu] = useState<TokenMenu | null>(null);
  /** 贴图弹窗目标：按角色身份全局保存，所有遭遇共用 */
  const [artCid, setArtCid] = useState<string | null>(null);
  const [hoverCell, setHoverCell] = useState<Point | null>(null); // 瞄准时的悬停格
  const [mapCopied, setMapCopied] = useState(false); // 复制地图为 PNG 后的短暂成功反馈
  const [mapCopying, setMapCopying] = useState(false); // 复制地图为 PNG 进行中（遮罩盖住捕获瞬间的布局变化）
  const [linkCid, setLinkCid] = useState<string>();
  const dragOn = useRef(false); // 本次拖拽是否真正发生了位移（用于抑制点击）
  const pressRef = useRef<{ cid: string; x: number; y: number } | null>(null); // 按下起点块（长按由各触发）
  const armRef = useRef(false); // 长按达成，允许移动
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null); // 长按计时器
  const tokenEls = useRef(new Map<string, HTMLDivElement>()); // 棋子 DOM 引用，供移动动画使用
  const animRef = useRef<{ cid: string; from: Point; path: Point[] } | null>(null); // 待播放的移动动画
  const anchorIndex = useRef<number>(-1); // 正在被拖动的锚点下标（-1 表示无）
  // 画笔模式（批 5）：按住左键拖动连续绘制（涂抹语义，划过格全部上色；单格点击仍为切换）。
  // paintingRef=手势绘制中；lastPaintCellRef=本次手势最后涂过的格（同格不重复涂）；
  // dragPaintedRef=本次手势真正拖动涂过（区分「单击切换」与「拖动涂抹」，拖动后吞掉随后的 click）；
  // paintGuardRef=需要吞掉的 click 标记
  const paintingRef = useRef(false);
  const lastPaintCellRef = useRef<string | null>(null);
  const dragPaintedRef = useRef(false);
  const paintGuardRef = useRef(false);
  // D-059：场景绘制手势（按下→抬起）边界，用于把整笔涂抹合并成一个撤回单元
  const strokeActiveRef = useRef(false);
  const onSceneStrokeEndRef = useRef(onSceneStrokeEnd);
  onSceneStrokeEndRef.current = onSceneStrokeEnd;

  // 供路径重路由使用：被移动者自身的格子不计入阻挡
  const startOf = (cid: string): Point | null => combatants.find((c) => c.cid === cid)?.pos ?? null;
  const moverOf = (cid: string): Combatant | undefined => combatants.find((c) => c.cid === cid);
  /** 允许进入的判定（P1-2/P0-10）：障碍 + 异队棋子占地 + 深渊（飞行除外）；
   * 同队盟友空间可穿过（不能停在其上，落点由 stopBlockedFor/legal 校验）。 */
  const blockedFor = (moverCid: string): Set<string> => {
    const s = new Set(obstacles);
    const mover = moverOf(moverCid);
    if (mover && mover.movementModes?.fly !== true) for (const k of chasm) s.add(k);
    const byCid = new Map(combatants.map((c) => [c.cid, c]));
    for (const c of combatants) {
      if (!c.pos || c.cid === moverCid) continue;
      if (mover && sameTeam(c, mover, byCid)) continue;
      for (let ox = c.pos.x; ox < c.pos.x + c.size; ox++) {
        for (let oy = c.pos.y; oy < c.pos.y + c.size; oy++) s.add(ox + "," + oy);
      }
    }
    return s;
  };
  /** 斜穿拐角判据只用障碍（墙），生物不填满格子 */
  const wallSet = useMemo(() => new Set(obstacles), [obstacles]);
  /** 每格移动消耗（P0-10/P1-1）：困难地形/水域耗 2；飞行/游泳按移动模式减免 */
  const costFor = (cid: string): ((x: number, y: number) => number) => {
    const m = moverOf(cid);
    return m ? terrainCostFor(m,difficultWithAuras(m,difficult,combatants,cols,rows,obstacles),water) : cellCostOf(difficult, water);
  };
  /** 同名同阵营同体型棋子分组内的序号（规格 2.2.2：右下角标 1、2…，仅组内 ≥2 时标注） */
  const seqOf = useMemo(() => tokenNumbers(combatants), [combatants]);
  const links=useMemo(()=>mapLinks(combatants,linkCid),[combatants,linkCid]);
  /** 该棋子的实际可用移动力（含状态修正） */
  const moveLimitOf = (cid: string): number => {
    const c = moverOf(cid);
    return c ? (manualMode?Math.max(1,c.speed,effectiveMoveLimit(c)):effectiveMoveLimit(c)) : 6;
  };

  // ---------- 瞄准模式：范围 / 效果线可视化 ----------
  const aimView = useMemo(()=>buildAimView({
    aim,hoverAim:mapCopying?null:hoverAim,hoverCell,aimOrigin,combatants,obstacles,cols,rows,chasm,difficult,water
  }),[aim,hoverAim,mapCopying,hoverCell,aimOrigin,combatants,obstacles,cols,rows,chasm,difficult,water]);

  // 已点选目标（多目标威能）的占用格集合：地图高亮
  const selCells = useMemo(() => {
    const s = new Set<string>();
    for (const c of combatants) {
      if (!c.pos || !aimSel.includes(c.cid)) continue;
      for (let ox = c.pos.x; ox < c.pos.x + c.size; ox++)
        for (let oy = c.pos.y; oy < c.pos.y + c.size; oy++) s.add(ox + "," + oy);
    }
    return s;
  }, [combatants, aimSel]);

  // 瞄准形状：把各格集合并为连续 SVG 外轮廓（fill-rule: evenodd 挖出孔洞，如近战环内的大型生物占地）
  const aimShapes = useMemo(() => {
    if (!aimView) return null;
    return {
      ring: cellsOutlinePath(aimView.ringCells, CELL),
      cells: cellsOutlinePath(aimView.cells, CELL),
      area: aimArea ? cellsOutlinePath(aimArea.cells, CELL) : null,
      sel: cellsOutlinePath(selCells, CELL),
    };
  }, [aimView, aimArea, selCells]);

  // 当前展示的灵气区域：环绕持有者自身填满 N 格（含效果线），复用近程爆发取格逻辑
  const auraCellSet = useMemo(() => {
    if (!auraView) return null;
    const holder = combatants.find((c) => c.cid === auraView.attackerId && c.pos);
    if (!holder || !holder.pos) return null;
    return reachableCells(holder.pos,holder.size,closeBurstCells(holder.pos, holder.size, auraView.radius, cols, rows),obstacles);
  }, [auraView, combatants, cols, rows, obstacles]);
  const auraShape = useMemo(() => (auraCellSet ? cellsOutlinePath(auraCellSet, CELL) : null), [auraCellSet]);

  // ---------- 区域效果放置期（批 2b-4）----------
  // zone：悬停中心 → 爆发格集预览（与瞄准预览同风格，校验在 App 侧点击时做）
  const zoneHoverCells = useMemo(() => {
    if (!zoneBuild || zoneBuild.kind !== "zone" || !hoverCell) return null;
    if(zoneBuild.manualArea)return areaCells(zoneBuild.manualArea,hoverCell,cols,rows,obstacles);
    const pr = parseRange(zoneBuild.attack.range);
    if (pr.type !== "area") return null;
    return reachableCells(hoverCell,1,burstCells(hoverCell, pr.areaSize ?? pr.dist, cols, rows),obstacles);
  }, [zoneBuild, hoverCell, cols, rows, obstacles]);

  // wall：悬停格实时反馈（与上一格正交相邻且不占生物格 → 青绿可落；否则红标）
  const wallHoverState = useMemo(() => {
    if (!zoneBuild || zoneBuild.kind !== "wall" || !hoverCell || zoneBuild.seq.length === 0) return null;
    const last = zoneBuild.seq[zoneBuild.seq.length - 1];
    const [lx, ly] = last.split(",").map(Number);
    const adjacent = Math.abs(lx - hoverCell.x) + Math.abs(ly - hoverCell.y) === 1;
    const dup = zoneBuild.seq.includes(hoverCell.x + "," + hoverCell.y);
    const occupied = combatants.some(
      (c) =>
        c.pos &&
        hoverCell.x >= c.pos.x &&
        hoverCell.x < c.pos.x + c.size &&
        hoverCell.y >= c.pos.y &&
        hoverCell.y < c.pos.y + c.size,
    );
    return { ok: adjacent && !dup && !occupied };
  }, [zoneBuild, hoverCell, combatants]);

  // 「完成」按钮可用性：zone=已选格；wall=≥2 格且通过三定律
  const zoneBuildValid = useMemo(() => {
    if (!zoneBuild) return false;
    if (zoneBuild.kind === "zone") return zoneBuild.seq.length > 0;
    if (zoneBuild.seq.length < 2) return false;
    const pts = zoneBuild.seq.map((k) => {
      const [a, b] = k.split(",").map(Number);
      return { x: a, y: b };
    });
    return wallValidate(pts).ok;
  }, [zoneBuild]);

  // 目标词条解析：瞄准条显示「已选 / 最多目标数」
  const aimSpec = useMemo(() => (aim ? aimTargetSpec(aim.attack) : null), [aim]);
  const rule = aim && aimSpec?.perSegment ? segmentRule(aim.attack) : undefined;

  /** 目标棋子是否占用 cells 中的任一格（整个占地判定） */
  const cellsOverlap = useCallback(
    (c: Combatant, cells: Set<string>): boolean => {
      if (!c.pos) return false;
      for (let ox = c.pos.x; ox < c.pos.x + c.size; ox++)
        for (let oy = c.pos.y; oy < c.pos.y + c.size; oy++) if (cells.has(ox + "," + oy)) return true;
      return false;
    },
    [],
  );

  /** 体型条件校验（sizeCond 形如「中型或更小」「大型或更大」）→ 目标占格是否满足 */
  const sizeCondOk = useCallback((cond: string, grid: number): boolean => {
    const m = cond.match(/(超巨型|巨型|大型|中型|小型|微型)(?:或(更大|更小))?/);
    if (!m) return true;
    const cellBase = footprint(m[1]);
    const dir = m[2] ?? "";
    if (!dir) return grid === cellBase;
    return dir === "更大" ? grid >= cellBase : grid <= cellBase;
  }, []);

  // 可达性着色：瞄准时按「射程+效果线+目标定义」预判每个棋子——ok=绿边（可命中）/ no=灰暗（不可达或被过滤）
  const aimMark = useMemo(() => {
    if (!aim || !aimView) return null;
    const attacker = combatants.find((c) => c.cid === aim.attackerId && c.pos);
    if (!attacker || !attacker.pos) return null;
    const spec = parseTargetSpec(aim.attack.target);
    const pr = parseRange(aim.attack.range);
    const blocked = new Set(obstacles);
    const aCenter = centerOf(attacker.pos, attacker.size);
    const origin = aimOrigin ?? attacker.pos;
    const cells = aimView.cells; // 近程爆发/已放置冲击/已放置区域的受击格
    const ok = new Set<string>();
    const no = new Set<string>();
    for (const c of combatants) {
      if (!c.pos || c.cid === attacker.cid) continue;

      if(aim.attack.key==="es-act-charge"){
        (planCharge(attacker,c,combatants,cols,rows,blocked,chasm,difficult,water,aim.attack)?ok:no).add(c.cid);
        continue;
      }
      const cDist = tokenDistance(attacker.pos, attacker.size, c.pos, c.size);
      // 空间范围：近战/远程按射程距离；近程/区域按受击格
      let inScope = false;
      if (pr.type === "melee" || pr.type === "ranged") inScope = cDist <= (pr.dist ?? 0);
      else if (pr.type === "close" || pr.type === "area") inScope = cells.size > 0 && cellsOverlap(c, cells);
      if (!inScope) continue; // 范围外：不标注
      // 目标定义过滤：不满足 → 灰暗（可达性着色，点击会提示）
      if (spec.faction === "enemy" && c.kind === attacker.kind) { no.add(c.cid); continue; }
      if (spec.faction === "ally" && c.kind !== attacker.kind) { no.add(c.cid); continue; }
      if (spec.condTarget && !c.conditions.includes(spec.condTarget as never)) { no.add(c.cid); continue; }
      if (spec.sizeCond && !sizeCondOk(spec.sizeCond, c.size)) { no.add(c.cid); continue; }
      // 效果线
      const from = pr.type === "area" ? (aimView.lineTo ?? aCenter) : origin;
      const reach = !losBlocked(pr.type === "area" ? from : attacker.pos, c.pos, blocked, pr.type === "area" ? 1 : attacker.size, c.size);
      if (reach) ok.add(c.cid);
      else no.add(c.cid);
    }
    return { ok, no };
  }, [aim, aimView, aimOrigin, combatants, obstacles, cellsOverlap, sizeCondOk,cols,rows,chasm,difficult,water]);

  // 强制移动方向模式（批 1-8）：当前移动对象周围的 8 方向箭头 + 实时可达距离
  const forcedArrows = useMemo(() => {
    if (!forcedMove) return null;
    const mover = combatants.find((c) => c.cid === forcedMove.moverCid && c.pos);
    if (!mover?.pos) return null;
    // 障碍或其它棋子占据 → 该格不可推入（目标自身起点不参与判定）
    const isBlocked = (x: number, y: number) => {
      if (obstacles.has(x + "," + y)) return true;
      return combatants.some(
        (c) => c.pos && c.cid !== mover.cid && x >= c.pos.x && x < c.pos.x + c.size && y >= c.pos.y && y < c.pos.y + c.size,
      );
    };
    const dirs: { dx: number; dy: number; label: string; title: string }[] = [
      { dx: 0, dy: -1, label: "↑", title: "上" },
      { dx: 1, dy: -1, label: "↗", title: "右上" },
      { dx: 1, dy: 0, label: "→", title: "右" },
      { dx: 1, dy: 1, label: "↘", title: "右下" },
      { dx: 0, dy: 1, label: "↓", title: "下" },
      { dx: -1, dy: 1, label: "↙", title: "左下" },
      { dx: -1, dy: 0, label: "←", title: "左" },
      { dx: -1, dy: -1, label: "↖", title: "左上" },
    ];
    return {
      cid: mover.cid,
      size: mover.size,
      center: { x: mover.pos.x * CELL + (mover.size * CELL) / 2, y: mover.pos.y * CELL + (mover.size * CELL) / 2 },
      arrows: dirs.map((d) => ({
        ...d,
        reach: forcedMoveReach(mover.pos!, mover.size, d, forcedMove.maxDist, cols, rows, isBlocked, obstacles, combatants.find(c=>c.cid===forcedMove.sourceId)),
      })),
    };
  }, [forcedMove, combatants, obstacles, cols, rows]);

  // 拖拽中实时预览的移动者（仅拖拽尚无编辑路径时）
  const dragMover =
    dragCell && !editor ? (combatants.find((c) => c.cid === dragCell.cid && c.pos) ?? null) : null;

  // 拖拽中实时的预览路径：从棋子当前位置到鼠标所在格
  const dragPreview: MovePreview | null = useMemo(() => {
    const mover = dragMover;
    if (!mover || !mover.pos || !dragCell?.cell) return null;
    const ml = (manualMode?Math.max(1,mover.speed,effectiveMoveLimit(mover)):effectiveMoveLimit(mover));
    if (ml <= 0) return { cid: mover.cid, path: [], dist: 0, limited: true };
    const bp = buildPath(mover.pos, dragCell.cell, ml, cols, rows, blockedFor(mover.cid), wallSet, costFor(mover.cid), mover.size);
    return { cid: mover.cid, path: bp.path, dist: bp.dist, limited: bp.limited };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manualMode, dragMover, dragCell, obstacles, difficult, water, chasm, combatants, cols, rows]);

  // 当前展示的路径：优先已确认待落的编辑路径，其次拖拽实时预览，再次两步式点击路径
  useEffect(() => {
    if (!editor) return;
    if (!combatants.some(c=>c.cid===editor.cid && c.pos)) { setEditor(null); return; }
    const escape = (e:KeyboardEvent) => {
      if (e.key==="Escape" && !(e.target as HTMLElement)?.closest?.("input,textarea,[contenteditable=true]")) {
        setEditor(null);
        setShiftMove(false);
      }
    };
    window.addEventListener("keydown",escape);
    return ()=>window.removeEventListener("keydown",escape);
  },[editor,combatants]);
  const dragConflict = !!dragCell || !!editor;
  const shownPreview: MovePreview | null = editor ?? dragPreview;
  const activePreview: MovePreview | null = dragConflict ? shownPreview : movePreview;

  // 路径合规性校验（按棋子完整占地逐格检查；布置失败、落点不可达或超过移动力也视为不合法）
  const legal = useMemo(() => {
    if (!activePreview || activePreview.path.length === 0) return { ok: false, index: -1 };
    const mover = moverOf(activePreview.cid);
    if (!mover) return { ok: false, index: -1 };
    const moverSize = mover.size;
    const moverLimit = moveLimitOf(activePreview.cid);
    if (moverLimit <= 0) {
      const why = mover.conditions.includes("restrained")
        ? "束缚"
        : mover.conditions.includes("immobilized")
          ? "定身"
          : mover.conditions.includes("stunned")
            ? "震慑"
            : mover.conditions.includes("helpless") || mover.conditions.includes("unconscious")
              ? "失去行动能力"
              : "当前状态";
      return { ok: false, index: -1, reason: `${why}：该棋子无法移动。` };
    }
    if (activePreview.limited) return { ok: false, index: -1, reason: "路径无法连通：落点被障碍/占位封闭，或移动力不足。" };
    const cost = pathMoveCost(activePreview.path, costFor(activePreview.cid), moverSize);
    if (cost > moverLimit) {
      return { ok: false, index: -1, reason: `路径经过困难地形/水域，总消耗 ${cost} 点，超过移动力 ${moverLimit} 点，移动不成立。` };
    }
    // 路径逐格校验用 blockedFor：盟友格可穿过；落点是否能停由下面的占位检查单独判定
    const origin=combatants.find(c=>c.cid===activePreview.cid)?.pos;
    const stop = validatePath(origin?[origin,...activePreview.path]:activePreview.path, blockedFor(activePreview.cid), cols, rows, moverSize, wallSet);
    if(origin && !stop.ok)stop.index=Math.max(0,stop.index-1);
    if (!stop.ok) return stop;
    // P1-2：落点不能停在其它棋子（含盟友）身上
    const end = activePreview.path[activePreview.path.length - 1];
    const occupant = combatants.find(
      (c) =>
        c.pos &&
        c.cid !== activePreview.cid &&
        end.x < c.pos.x + c.size &&
        end.x + moverSize > c.pos.x &&
        end.y < c.pos.y + c.size &&
        end.y + moverSize > c.pos.y,
    );
    if (occupant) return { ok: false, index: activePreview.path.length - 1, reason: `落点被 ${occupant.name} 占据（可穿过盟友，但不能停在盟友格上）。` };
    return { ok: true, index: -1 };
  }, [activePreview, costFor, wallSet, cols, rows, combatants]);

  // 鼠标坐标 → 格（批 2-0b：transform: scale 缩放后 getBoundingClientRect 返回缩放后尺寸，
  // 坐标换算须按 CELL*zoom 反解，避免 CSS transform 后 offsetX 失真）
  const cellFromEvent = (clientX: number, clientY: number): Point | null => {
    const el = mapRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const x = Math.floor((clientX - r.left) / (CELL * zoom));
    const y = Math.floor((clientY - r.top) / (CELL * zoom));
    if (x < 0 || y < 0 || x >= cols || y >= rows) return null;
    return { x, y };
  };

  // ---------- 棋子拖拽（长按触发） ----------
  // 简短轻按 = 点击选择；按住不放（超过一定时长）达成“长按”后才允许拖拽移动，
  // 可从棋子任意位置按下，避免“按下即移动”在轻按时误触发。
  const clearLongPress = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };
  const onTokenDragStart = (cid: string, e: React.PointerEvent<HTMLDivElement>) => {
    // 任何新的按压先清掉拖拽标记：瞄准/场景绘制/区域放置模式下本函数会早退，
    // 若上一次拖动把 dragOn 置为 true 而此处未清零，则随后的点击会被 onClick 的 `if (dragOn.current) return` 吞掉，
    // 导致「瞄准中点击目标毫无反应」。先清零可保证每次点击都真正落到 onCellClick。
    dragOn.current = false;
    if (sceneTool || aim || zoneBuild) return; // 场景绘制、瞄准、区域放置模式下不拖拽
    e.preventDefault();
    e.stopPropagation();
    armRef.current = false;
    pressRef.current = { cid, x: e.clientX, y: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    clearLongPress();
    longPressTimer.current = setTimeout(() => {
      if (!pressRef.current || pressRef.current.cid !== cid) return;
      armRef.current = true; // 长按达成：允许移动
      setMoveMode(cid); // 进入移动模式：棋子半透明悬浮
    }, LONG_PRESS_MS);
  };

  const onTokenDragMove = (cid: string, e: React.PointerEvent<HTMLDivElement>) => {
    if (!pressRef.current || pressRef.current.cid !== cid) return;
    if (!armRef.current) {
      // 未长按就大幅移动：视为快速滑动（不移动棋子），取消长按
      const st = pressRef.current;
      if (Math.hypot(e.clientX - st.x, e.clientY - st.y) > CELL) clearLongPress();
      return;
    }
    // 已长按：进入移动
    const st = pressRef.current;
    if (Math.hypot(e.clientX - st.x, e.clientY - st.y) > CELL) dragOn.current = true;
    const cell = cellFromEvent(e.clientX, e.clientY);
    if (cell) setDragCell({ cid, cell });
  };

  const [pathFailure,setPathFailure] = useState(0);
  useEffect(()=>{
    if (!pathFailure) return;
    const timer = window.setTimeout(()=>setPathFailure(0),2200);
    return ()=>window.clearTimeout(timer);
  },[pathFailure]);
  const onTokenDragEnd = (cid: string, e: React.PointerEvent<HTMLDivElement>) => {
    clearLongPress();
    setMoveMode(null);
    if (!pressRef.current || pressRef.current.cid !== cid) {
      pressRef.current = null;
      armRef.current = false;
      return;
    }
    if (armRef.current) {
      // 长按后拖到新格且与起点不同 → 生成可编辑路径，等待点击确认落地
      const cell = cellFromEvent(e.clientX, e.clientY);
      const start = startOf(cid);
      if (dragOn.current && cell && start && !(cell.x === start.x && cell.y === start.y)) {
        const mover = moverOf(cid);
        const limit = mover ? (manualMode?Math.max(1,mover.speed,effectiveMoveLimit(mover)):effectiveMoveLimit(mover)) : 6;
        const size = mover?.size ?? 1;
        const bp = limit > 0 ? buildPath(start, cell, limit, cols, rows, blockedFor(cid), wallSet, costFor(cid), size) : { path: [], cost: 0, dist: 0, limited: true };
        setPathFailure(bp.path.length ? 0 : Date.now());
        setEditor(bp.path.length ? { cid, path: bp.path, dist: bp.dist, limited: bp.limited } : null);
        setShiftMove(false); // 新路径重置快步 toggle
      }
      setDragCell(null);
    }
    pressRef.current = null;
    armRef.current = false;
  };

  // ---------- 锚点拖拽重路由 ----------
  // 思路：把要拖动的锚点作为唯一间接点，整体重算「起点 → 该锚点 → 终点」两段最短路径。
  // 拖终点锚点则只算「起点 → 终点」。不把其它中间锚点当硬性约束，
  // 避免多垂锚点互相拉扯而“织网”。新路径的每个格子仍会派生为可再拖的锚点。
  const onAnchorDown = (index: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (!editor) return;
    e.preventDefault();
    e.stopPropagation();
    anchorIndex.current = index;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onAnchorMove = (index: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (anchorIndex.current !== index || !editor) return;
    const cell = cellFromEvent(e.clientX, e.clientY);
    if (!cell) return;
    rerouteEditor(index, cell);
  };
  const onAnchorUp = (index: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (anchorIndex.current === index) {
      const cell = cellFromEvent(e.clientX, e.clientY);
      if (cell && editor) rerouteEditor(index, cell);
    }
    anchorIndex.current = -1;
  };
  const rerouteEditor = (index: number, cell: Point) => {
    setEditor((cur) => {
      if (!cur) return cur;
      const start = startOf(cur.cid);
      const mover = moverOf(cur.cid);
      if (!start || !mover) return cur;
      const limit = (manualMode?Math.max(1,mover.speed,effectiveMoveLimit(mover)):effectiveMoveLimit(mover));
      if (limit <= 0) return null;
      const isEndAnchor = index >= cur.path.length - 1;
      const end = cur.path[cur.path.length - 1];
      const blocked = blockedFor(cur.cid);
      const segs: Point[] = [];
      let lim = false;
      let spent = 0;
      const pushSegment = (a: Point, b: Point) => {
        if (a.x === b.x && a.y === b.y) return;
        const bp = buildPath(a, b, Math.max(1, limit - spent), cols, rows, blocked, wallSet, costFor(cur.cid), mover.size);
        if (bp.limited && bp.path.length === 0) lim = true;
        segs.push(...bp.path);
        spent += bp.cost;
      };
      pushSegment(start, cell);
      if (!isEndAnchor && end) pushSegment(cell, end);
      if (lim || !segs.length) return cur;
      return { cid: cur.cid, path: segs, dist: segs.length, limited: lim };
    });
  };

  // ----- 路径格 / 效果线 / 锚点 -----
  const pathCells = activePreview
    ? activePreview.path.map((p, i) => {
        const last = i === activePreview.path.length - 1;
        return (
          <div
            key={"p" + i}
            className={"es-move-path" + (last ? " es-move-path-end" : "")}
            style={{ left: p.x * CELL, top: p.y * CELL, width: CELL, height: CELL }}
          />
        );
      })
    : [];

  // 路径只存移动后的各格，绘制时补上棋子起点，不改变移动消耗。
  const origin = activePreview && moverOf(activePreview.cid)?.pos;
  const polylinePoints = activePreview
    ? (origin ? [origin, ...activePreview.path] : activePreview.path)
        .map(p => [(p.x + .5) * CELL, (p.y + .5) * CELL].join(","))
        .join(" ")
    : "";

  // 锚点：仅编辑路径（拖拽确认待落）时，在每格中心显示可拖动圆点
  const anchorDots =
    editor && editor.path.length > 0
      ? editor.path.map((p, i) => (
          <div
            key={"a" + i}
            className="es-anchor"
            style={{ left: p.x * CELL + CELL / 2, top: p.y * CELL + CELL / 2 }}
            onPointerDown={(e) => onAnchorDown(i, e)}
            onPointerMove={(e) => onAnchorMove(i, e)}
            onPointerUp={(e) => onAnchorUp(i, e)}
            onPointerCancel={(e) => onAnchorUp(i, e)}
          />
        ))
      : [];

  const moving = activePreview ? combatants.find((c) => c.cid === activePreview.cid) ?? null : null;
  const moveEnd = activePreview && activePreview.path.length > 0 ? activePreview.path[activePreview.path.length - 1] : null;

  // 确认/取消操作（拖拽编辑用本地，两步式用 App）。路径非法时仍显示，但确认按钮禁用。
  const confirmHandler = () => {
    if (!legal.ok) return; // 非法时确认不生效
    if (editor && moveEnd) {
      const from = moverOf(editor.cid)?.pos;
      if (from) animRef.current = { cid: editor.cid, from, path: editor.path }; // 记录待播放的移动动画
      onMoveTokenTo(editor.cid, moveEnd, editor.path, shiftMove); // 批 2-3：快步标记传入（不引发借机）
      setEditor(null);
      setShiftMove(false);
    } else if (!dragConflict) {
      onConfirmMove();
    }
  };

  // 确认移动后，沿路径用 transform 播放滑动动画（不改状态，结束后归零）
  useLayoutEffect(() => {
    const a = animRef.current;
    if (!a) return;
    animRef.current = null;
    const el = tokenEls.current.get(a.cid);
    const mover = combatants.find((c) => c.cid === a.cid);
    if (!el || !mover || !mover.pos || a.path.length === 0) return;
    const fin = mover.pos;
    const kf: Keyframe[] = [
      { transform: `translate3d(${(a.from.x - fin.x) * CELL}px, ${(a.from.y - fin.y) * CELL}px, 0)`, offset: 0 },
      ...a.path.map((p, i) => ({
        transform: `translate3d(${(p.x - fin.x) * CELL}px, ${(p.y - fin.y) * CELL}px, 0)`,
        offset: (i + 1) / a.path.length,
      })),
    ];
    el.animate(kf, { duration: Math.max(220, a.path.length * 120), easing: "ease-in-out" });
  }, [combatants]);
  const cancelHandler = () => {
    if (editor) {
      setEditor(null);
      setShiftMove(false);
    } else if (!dragConflict) onCancelMove();
  };

  // 有路径即显示按钮（哪怕非法）。浮条左下角锚定终点格右上角：
  // 不随顶行/边界翻转到格子下方或居中，始终保持「终点右上角」这一方位。
  const lastCell = activePreview && activePreview.path.length > 0 ? activePreview.path[activePreview.path.length - 1] : null;
  const actionsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = actionsRef.current, map = mapRef.current, wrap = wrapRef.current;
    const area = bar?.offsetParent;
    if (!lastCell || !bar || !map || !wrap || !area) return;
    const position = () => {
      const bounds = area.getBoundingClientRect(), grid = map.getBoundingClientRect();
      const cell = grid.width / cols;
      const gap = 4;
      const rightX = grid.left - bounds.left + (lastCell.x + 1) * cell; // 终点格右边界
      const topY = grid.top - bounds.top + lastCell.y * cell;           // 终点格上边界
      // 右侧空间不足时贴到格右边界内侧，避免被裁掉又不脱离右上角方位
      let left = rightX + gap;
      if (left + bar.offsetWidth > bounds.width - 4) left = rightX - bar.offsetWidth - gap;
      bar.style.left = Math.max(4, Math.min(left, bounds.width - bar.offsetWidth - 4)) + "px";
      bar.style.top = Math.max(4, Math.min(topY - bar.offsetHeight - gap, bounds.height - bar.offsetHeight - 4)) + "px";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(area);
    observer.observe(bar);
    wrap.addEventListener("scroll", position);
    return () => { observer.disconnect(); wrap.removeEventListener("scroll", position); };
  }, [lastCell, cols, zoom, pan, basePanX, basePanY]);
  const moveActions = lastCell ? (
    <div ref={actionsRef} className="es-move-actions">
      <div className="es-move-actions-row">
        {/* 批 2-3：1 格移动显示「快步」toggle（不引发借机攻击） */}
        {((editor && editor.path.length === 1) || (!dragConflict && activePreview!.path.length === 1)) && (
          <button
            className={"es-move-shift" + (shiftMove ? " on" : "")}
            title="快步：只移动 1 格，不引发借机攻击"
            onClick={(e) => {
              e.stopPropagation();
              setShiftMove((v) => !v);
            }}
          >
            快步
          </button>
        )}
        <button className="es-move-confirm" disabled={!legal.ok} title={legal.ok ? "确认移动" : "路径不合法，无法确认"} onClick={(e) => { e.stopPropagation(); confirmHandler(); }}>✓</button>
        <button className="es-move-cancel" title="取消" onClick={(e) => { e.stopPropagation(); cancelHandler(); }}>×</button>
      </div>
      {/* B4：移动消耗组成（路径消耗 / 移动力；困难地形与水域已计入每格 2 点），置于按钮行下方 */}
      <span
        className="es-move-cost"
        title="路径移动力消耗 / 当前可用移动力（困难地形与水域每格 2 点）"
      >
        {pathMoveCost(activePreview!.path, costFor(activePreview!.cid), moverOf(activePreview!.cid)?.size ?? 1)} / {moveLimitOf(activePreview!.cid)} 点
      </span>
    </div>
  ) : null;

  const invalidHint =
    !dragConflict
      ? null
      : activePreview && activePreview.path.length === 0
        ? "无法移动到目标格（落点不可达或目标已封闭）"
        : activePreview && !legal.ok
          ? "路径不合法：" + (legal.reason ?? "落点不可达，请调整锚点。")
          : null;

  const [wallHint, setWallHint] = useState<string | null>(null);
  const firstAxis = useRef<"L" | "LV" | null>(null);
  useEffect(() => setWallHint(null), [sceneTool, zoom, panning, obstacles]);
  function wallAt(e: {clientX:number; clientY:number}) {
    const rect = mapRef.current?.getBoundingClientRect();
    if (!rect || sceneTool !== "lowWall") return null;
    return lowWallAt((e.clientX - rect.left) / C, (e.clientY - rect.top) / C);
  }

  // 网格底格
  const cells = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      cells.push(
        <div
          key={`${x}-${y}`}
          className="es-cell"
          style={{ gridColumn: x + 1, gridRow: y + 1 }}
          onClick={(e) => {
            // 拖动涂抹后：click 随手势而来，吞掉防双上色；未拖动（单击）时走正常切换
            if (paintGuardRef.current) return;
            const axis = wallAt(e);
            if (sceneTool !== "lowWall" || axis) onCellClick(x, y, false, axis ?? undefined);
          }}
          onPointerDown={(e) => {
            if (!sceneTool || e.button !== 0) return;
            firstAxis.current = wallAt(e);
            if (sceneTool === "lowWall" && !firstAxis.current) return;
            e.preventDefault(); // 阻止拖动过程中的文本选择 / 图片拖拽等默认行为
            paintingRef.current = true;
            strokeActiveRef.current = true;
            onSceneStrokeStart?.();
            lastPaintCellRef.current = `${x},${y}`;
            dragPaintedRef.current = false;
          }}
        />,
      );
    }
  }

  // 涂色层（批 5）：按格渲染用户涂抹的地图底色，位于地形覆盖层（z-index:1）之下
  const colorCells = Object.entries(cellColors).map(([k, color]) => {
    const [ox, oy] = k.split(",").map((n) => parseInt(n, 10));
    if (Number.isNaN(ox) || Number.isNaN(oy)) return null;
    return (
      <div
        key={"cc" + k}
        className="es-cell-color"
        style={{ left: ox * CELL, top: oy * CELL, width: CELL, height: CELL, backgroundColor: color }}
      />
    );
  });

  // 障碍格
  const preview = sceneTool === "lowWall" && !panning ? wallHint : null;
  const obstacleCells = [...obstacles, ...(preview ? [preview] : [])].map((k, index) => {
    const ghost = index === obstacles.size;
    const vertical = k.startsWith("LV");
    if (!ghost && preview && k.startsWith("L") && k.replace(/^LV?/, "") === preview.replace(/^LV?/, "")) return null;
    const low = k.startsWith("L");
    const [ox, oy] = (low ? k.slice(vertical ? 2 : 1) : k).split(",").map((n) => parseInt(n, 10));
    if (Number.isNaN(ox) || Number.isNaN(oy)) return null;
    return (
      <div
        key={(ghost ? "preview" : "o") + k}
        className={"es-obstacle" + (low ? " es-low-wall" : obstacles.has("T"+k) ? " es-glass-wall" : "")}
        style={{ left: ox * CELL, top: oy * CELL, width: CELL, height: CELL,
          transform: vertical ? "rotate(90deg)" : undefined,
          ...(ghost ? {opacity: .75, outline: "2px solid var(--md-sys-color-primary)", zIndex: 3} : {}) }}
      />
    );
  });

  // 物体目标 HP 徽标（批 4-4a-3）：被攻击过的墙/陷阱显示剩余 HP；完好的不显示避免遮挡
  const objectBadges = Object.values(objects)
    .filter((o) => o.hp < o.maxHp)
    .map((o) => (
      <div
        key={"ob" + o.id}
        className={"es-object-hp" + (o.hp <= 0 ? " broken" : "")}
        style={{ left: o.x * CELL, top: o.y * CELL, width: CELL, height: CELL }}
        title={`${o.name}：${o.hp}/${o.maxHp}（AC ${o.ac} / 强韧 ${o.fort} / 反射 ${o.ref}）`}
      >
        <span>{o.hp <= 0 ? "破" : `${o.hp}/${o.maxHp}`}</span>
      </div>
    ));

  // 困难地形格
  const difficultCells = [...difficult].map((k) => {
    const [ox, oy] = k.split(",").map((n) => parseInt(n, 10));
    if (Number.isNaN(ox) || Number.isNaN(oy)) return null;
    return (
      <div
        key={"d" + k}
        className="es-difficult"
        style={{ left: ox * CELL, top: oy * CELL, width: CELL, height: CELL }}
      />
    );
  });

  // 遮蔽层（轻迷雾 / 重迷雾 / 黑暗）
  const fogCells = Object.entries(fog).map(([k, level]) => {
    const [ox, oy] = k.split(",").map((n) => parseInt(n, 10));
    if (Number.isNaN(ox) || Number.isNaN(oy)) return null;
    return (
      <div
        key={"f" + k}
        className={"es-fog es-fog-" + level}
        style={{ left: ox * CELL, top: oy * CELL, width: CELL, height: CELL }}
      />
    );
  });

  // 通用：把一组"x,y"格渲染为指定 class 的覆盖层
  const terrainCells = (set: Set<string>, cls: string, prefix: string) =>
    [...set].map((k) => {
      const [ox, oy] = k.split(",").map((n) => parseInt(n, 10));
      if (Number.isNaN(ox) || Number.isNaN(oy)) return null;
      return (
        <div key={prefix + k} className={cls} style={{ left: ox * CELL, top: oy * CELL, width: CELL, height: CELL }} />
      );
    });

  // 当前场景画笔的悬停提示文案（擦除/涂色为清除/上色工具，不称"绘制"）
  const sceneHint = sceneTool
    ? (sceneTool === "erase" || sceneTool === "color" ? TERRAIN_TOOLS.find((t) => t.key === sceneTool)?.label + "模式：" : TERRAIN_TOOLS.find((t) => t.key === sceneTool)?.label + "绘制模式：") +
      TERRAIN_TOOLS.find((t) => t.key === sceneTool)?.desc
    : null;

  // Ctrl+滚轮缩放（Excel 式）：普通滚轮不拦截、交由 es-map-wrap 原生滚动（纵向；Shift/横向滚轮 → 横向）
  const handleMapWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const z0 = zoom;
    const z1 = Math.max(0.5, Math.min(2, Math.round((z0 + (e.deltaY < 0 ? 0.1 : -0.1)) * 10) / 10));
    if (z1 === z0) return;
    const wrap = wrapRef.current;
    if (!wrap) { setZoom(z1); return; }
    const k = z1 / z0;
    const wr = wrap.getBoundingClientRect();
    const dispX = e.clientX - wr.left;
    const dispY = e.clientY - wr.top;
    // 保留光标下的网格点，包括已拖出滚动范围的偏移。
    const nextW = GUTTER_W + cols * CELL * z1;
    const nextH = GUTTER_H + rows * CELL * z1;
    const x = dispX - GUTTER_W - (dispX + wrap.scrollLeft - basePanX - pan.x - GUTTER_W) * k;
    const y = dispY - GUTTER_H - (dispY + wrap.scrollTop - basePanY - pan.y - GUTTER_H) * k;
    setZoom(z1);
    requestAnimationFrame(() => {
      const horizontal = panAxis(x, nextW, wrap.clientWidth);
      const vertical = panAxis(y, nextH, wrap.clientHeight);
      wrap.scrollLeft = horizontal.scroll;
      wrap.scrollTop = vertical.scroll;
      setPan({ x: horizontal.offset - Math.max(0, (wrap.clientWidth - nextW) / 2),
               y: vertical.offset - Math.max(0, (wrap.clientHeight - nextH) / 2) });
    });
  };

  // 复制地图为 PNG 到剪贴板：整体捕获 es-map-scale（列标栏/行标栏/网格一体），
  // 行列标由浏览器按页面样式原生渲染，与格子像素级对齐（无需 canvas 手绘，避免样式差异）；
  // 捕获期间临时把 colhead/rowhead 从 sticky 改为 absolute 定位、尺寸改为无缩放格宽(CELL)，
  // 行标文字临时居中（页面默认右对齐），es-map transform:none + 背景 z-index 提升；生成中遮罩盖住布局变化，捕获后全部还原；
  // 剪贴板写入受浏览器焦点/权限限制（如 "Document is not focused"），失败时自动降级为下载 PNG 文件
  const copyMapToClipboard = async () => {
    const el = mapRef.current;
    if (!el) return;
    const scaleEl = el.parentElement as HTMLElement | null;
    if (!scaleEl) return;
    // 抢回文档焦点：Chrome 的 clipboard.write 要求 "Document is focused"，
    // 若焦点跑了（如点过 DevTools/地址栏）会直接抛错，先同步聚焦一次
    try {
      if (!document.hasFocus()) window.focus();
    } catch { /* 忽略跨域/策略限制 */ }
    const pr = 2; // 导出像素比
    const BORDER = 2; // es-map 边框宽（styles.css .es-map border: 2px）
    setMapCopying(true); // 生成中遮罩：盖住捕获瞬间布局变化，避免画面闪烁
    // 收集临时改动（捕获期间统一为"无缩放 + 绝对定位"，finally 全部还原）
    const saved: Array<[HTMLElement, string, string]> = [];
    const setTmp = (e: HTMLElement, prop: string, val: string) => {
      saved.push([e, prop, e.style.getPropertyValue(prop)]);
      e.style.setProperty(prop, val, "important");
    };
    const prevTransform = el.style.transform;
    el.style.transform = "none"; // 去除 scale，避免 html-to-image 双重缩放
    // 背景图 z-index:-1 会被 html-to-image 的 foreignObject 渲染丢弃（负 z-index 元素不可见），
    // 捕获期间临时把背景提升到 z-index:0：仍低于地形(1)/token(3)/虚线网格(4)，只盖住 static 的格子层
    const bgEl = el.querySelector<HTMLElement>(".es-map-bg");
    const prevBgZ = bgEl?.style.zIndex;
    if (bgEl) bgEl.style.zIndex = "0";
    try {
      // es-map-scale：临时撑开为无缩放尺寸（含边框），避免右/下边缘裁剪
      setTmp(scaleEl, "width", `${GUTTER_W + cols * CELL + BORDER * 2}px`);
      setTmp(scaleEl, "height", `${GUTTER_H + rows * CELL + BORDER * 2}px`);
      // 列标栏：sticky → absolute 固定到顶部，坐标从缩放值(C)改为原始格宽(CELL)
      const colhead = scaleEl.querySelector<HTMLElement>(".es-map-colhead");
      if (colhead) {
        setTmp(colhead, "position", "absolute");
        setTmp(colhead, "left", `${GUTTER_W}px`);
        setTmp(colhead, "top", "0");
        setTmp(colhead, "margin", "0");
        setTmp(colhead, "width", `${cols * CELL}px`);
        setTmp(colhead, "height", `${GUTTER_H}px`);
        colhead.querySelectorAll<HTMLElement>(".es-coord-col").forEach((elc) => {
          const i = Math.round(parseFloat(elc.style.left) / C);
          setTmp(elc, "left", `${i * CELL}px`);
          setTmp(elc, "width", `${CELL}px`);
        });
      }
      // 行标栏：sticky → absolute 固定到左侧，坐标改为原始格高(CELL)，文字临时居中（页面默认右对齐）
      const rowhead = scaleEl.querySelector<HTMLElement>(".es-map-rowhead");
      if (rowhead) {
        setTmp(rowhead, "position", "absolute");
        setTmp(rowhead, "left", "0");
        setTmp(rowhead, "top", `${GUTTER_H}px`);
        setTmp(rowhead, "width", `${GUTTER_W}px`);
        setTmp(rowhead, "height", `${rows * CELL}px`);
        rowhead.querySelectorAll<HTMLElement>(".es-coord-row").forEach((elr) => {
          const i = Math.round(parseFloat(elr.style.top) / C);
          setTmp(elr, "top", `${i * CELL}px`);
          setTmp(elr, "height", `${CELL}px`);
          setTmp(elr, "justifyContent", "center");
          setTmp(elr, "textAlign", "center");
          setTmp(elr, "paddingRight", "0");
        });
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // 等两帧，让无缩放布局生效
      // cacheBust:false —— 背景图是 blob: URL（IndexedDB 缓存），加 query 会破坏 blob 取回
      // 仅在导出副本去掉视口居中和拖动产生的外间距，避免整张图偏移后被画布裁切。
      const mapCanvas = await toCanvas(scaleEl, {
        backgroundColor: "#ffffff", pixelRatio: pr, cacheBust: false, skipFonts: true,
        style: { margin: "0", left: "0", top: "0" },
      });
      const blob = await new Promise<Blob>((res, rej) => mapCanvas.toBlob((b) => (b ? res(b) : rej(new Error("PNG 编码失败"))), "image/png"));
      try {
        if (!navigator.clipboard?.write) throw new Error("浏览器不支持剪贴板写入");
        // 生成耗时期间焦点可能已跑掉，写入前再抢一次焦点并等一帧（Chrome 要求 Document is focused）
        if (!document.hasFocus()) window.focus();
        await new Promise((r) => requestAnimationFrame(r));
        await Promise.race([
          navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error("剪贴板写入超时")), 5000)),
        ]);
        setMapCopied(true);
        setTimeout(() => setMapCopied(false), 1500);
      } catch (err) {
        // 剪贴板不可用（文档失焦/权限拒绝）→ 降级为下载 PNG 文件
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "map-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + ".png";
        a.click();
        URL.revokeObjectURL(url);
        alert("剪贴板写入失败（" + (err instanceof Error ? err.message : String(err)) + "），已改为下载 PNG 图片。");
      }
    } catch (err) {
      alert("生成地图图片失败：" + (err instanceof Error ? err.message : String(err)));
    } finally {
      for (const [e, prop, val] of saved) {
        if (val) e.style.setProperty(prop, val);
        else e.style.removeProperty(prop);
      }
      if (bgEl) bgEl.style.zIndex = prevBgZ ?? "";
      el.style.transform = prevTransform;
      setMapCopying(false);
    }
  };

  return (
    <>
      <div
        ref={wrapRef}
        className={"es-map-wrap" + (panning ? " panning" : "")}
        onPointerDownCapture={handlePanStart}
        onContextMenuCapture={sceneTool === "freeWall" ? (e) => {
          // 优先于棋子菜单处理，平移后的地图空白区也可以结束绘制。
          e.preventDefault();
          e.stopPropagation();
          onCancelSceneTool();
        } : aim || aimArea?.teleport ? (e) => {
          // 在棋子的右键菜单前处理，也覆盖平移后露出的地图空白。
          e.preventDefault();
          e.stopPropagation();
          setHoverCell(null);
          onCancelAim();
        } : undefined}
        onMouseDown={(e) => {
          // 阻止浏览器中键自动滚动；拖动由 handlePanStart 接管
          if (e.button === 1) e.preventDefault();
        }}
        onAuxClick={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
      >
      {/* 缩放容器：按 CELL*zoom 撑开真实尺寸供原生滚动；内含冻结行列标注 + 网格（网格 transform: scale 缩放）。
          地图较小时默认居中，中键可在任意缩放比例下自由平移 */}
      <div className="es-map-scale" style={{ width: contentW, height: contentH, marginLeft: basePanX, marginTop: basePanY, left: pan.x, top: pan.y }}>
        {/* 左上角（含义格）：冻结固定 */}
        <div className="es-map-corner" />
        {/* 顶部列标 A/B/C…：sticky 顶部 + 横向随列滚动，始终可见 */}
        <div className="es-map-colhead" style={{ width: cols * C, height: GUTTER_H }}>
          {Array.from({ length: cols }, (_, i) => (
            <div key={"cl" + i} className="es-coord es-coord-col" style={{ left: i * C, width: C, margin: 0 }}>
              {indexToLabel(i)}
            </div>
          ))}
        </div>
        {/* 左侧行标 1/2/3…：sticky 左侧 + 纵向随行滚动，始终可见 */}
        <div className="es-map-rowhead" style={{ width: GUTTER_W, height: rows * C }}>
          {Array.from({ length: rows }, (_, i) => (
            <div key={"rl" + i} className="es-coord es-coord-row" style={{ top: i * C, height: C, margin: 0 }}>
              {i + 1}
            </div>
          ))}
        </div>
      <div
        ref={mapRef}
        className={"es-map" + (sceneTool ? " scene-editing" : "") + (dragCell || editor ? " dragging" : "") + (aim ? " aiming" : "") + (zoneBuild ? " zone-building" : "") + (mapBg ? " has-bg" : "")}
        style={{
          position: "absolute",
          left: GUTTER_W,
          top: GUTTER_H,
          gridTemplateColumns: `repeat(${cols}, ${CELL}px)`,
          gridTemplateRows: `repeat(${rows}, ${CELL}px)`,
          width: cols * CELL,
          height: rows * CELL,
          transform: `scale(${zoom})`,
          transformOrigin: "top left",
          // 地形覆盖层（墙/边框墙/困难/水域/坠落/迷雾）显示不透明度，由场景面板滑块控制
          ["--es-terrain-opacity" as string]: terrainOpacity,
        }}
        onWheel={handleMapWheel}
        onPointerMove={(e) => {
          const axis = wallAt(e);
          if (sceneTool === "lowWall") {
            const cell = cellFromEvent(e.clientX, e.clientY);
            const k = cell && cell.x + "," + cell.y;
            const valid = axis && k && (!obstacles.has(k) || obstacles.has("T" + k));
            setWallHint(valid && !dragPaintedRef.current ? axis + k : null);
            if (!valid) return;
          }
          // 画笔模式：按住左键拖动 → 划过的格连续涂抹（apply=true 只上色不切换，可延伸已画线条）；
          // 滑到新格才触发一次，同一格不重复涂
          if (paintingRef.current && sceneTool) {
            const cell = cellFromEvent(e.clientX, e.clientY);
            if (cell) {
              const key = cell.x + "," + cell.y;
              if (lastPaintCellRef.current !== key) {
                if (!dragPaintedRef.current) {
                  // 首次滑入新格：确定是拖动而非单击，起点格一并涂抹
                  setWallHint(null);
                  dragPaintedRef.current = true;
                  const [sx, sy] = lastPaintCellRef.current!.split(",").map(Number);
                  onCellClick(sx, sy, true, firstAxis.current ?? undefined);
                }
                lastPaintCellRef.current = key;
                onCellClick(cell.x, cell.y, true, axis ?? undefined);
              }
            }
            return;
          }
          if (!aim && !zoneBuild) return;
          setHoverCell(cellFromEvent(e.clientX, e.clientY));
        }}
        onPointerLeave={() => { setHoverCell(null); setWallHint(null); }}
        onContextMenu={(e) => {
          // 场景绘制模式下右键 → 退出绘制；待放置模式下右键 → 取消放置；区域放置模式下右键 → 取消放置；均阻止 token 右键菜单弹出
          if (sceneTool) {
            e.preventDefault();
            e.stopPropagation();
            onCancelSceneTool();
          } else if (pendingName) {
            e.preventDefault();
            e.stopPropagation();
            onCancelPendingPlace();
          } else if (zoneBuild) {
            e.preventDefault();
            e.stopPropagation();
            onCancelZoneBuild();
          }
        }}
      >
        {/* 地图背景图（导入地图）：置于方格下方（z-index:-1），保持纵横比不拉伸；对齐参数控制位置与缩放 */}
        {mapBg && (() => {
          // 宽度 = 基准宽度(baseW) * scale：与网格 cols 解耦，调整列数不拉伸背景图；旧档无 baseW 回退为当前网格宽
          const bgW = (mapBgAlign.baseW ?? cols * CELL) * mapBgAlign.scale;
          const bgH = mapBgAlign.aspect ? bgW * mapBgAlign.aspect : undefined;
          const rot = mapBgAlign.rotation ?? 0;
          // offsetX/offsetY 表示旋转后可视外框的左上角；按旋转角反推未旋转图片的摆放位置（围绕左上角旋转）
          let bgLeft = mapBgAlign.offsetX;
          let bgTop = mapBgAlign.offsetY;
          if (bgH && rot === 90) bgLeft += bgH;
          else if (bgH && rot === 180) {
            bgLeft += bgW;
            bgTop += bgH;
          } else if (bgH && rot === 270) bgTop += bgW;
          return (
            <img
              className="es-map-bg"
              src={mapBg}
              alt=""
              draggable={false}
              style={{
                left: bgLeft,
                top: bgTop,
                width: bgW,
                height: bgH,
                transform: rot ? `rotate(${rot}deg)` : undefined,
                transformOrigin: "top left",
                opacity: mapBgAlign.bgOpacity ?? 1,
              }}
            />
          );
        })()}
        {/* 虚线对齐网格（导入地图后）：盖在所有图层最上方（z-index:4 > token 3），pointer-events:none 不挡交互；
           框选校准期间隐藏，避免与框选矩形干扰；校准结束（退出校准模式）后再显示 */}
        {mapBg && !calib && (
          <svg className="es-map-gridlines" width={cols * CELL} height={rows * CELL} style={{ opacity: mapBgAlign.gridOpacity ?? 1 }} aria-hidden="true">
            {Array.from({ length: cols + 1 }, (_, i) => (
              <g key={"gv" + i}>
                <line className="dark" x1={i * CELL} y1={0} x2={i * CELL} y2={rows * CELL} />
                <line className="light" x1={i * CELL} y1={0} x2={i * CELL} y2={rows * CELL} />
              </g>
            ))}
            {Array.from({ length: rows + 1 }, (_, i) => (
              <g key={"gh" + i}>
                <line className="dark" x1={0} y1={i * CELL} x2={cols * CELL} y2={i * CELL} />
                <line className="light" x1={0} y1={i * CELL} x2={cols * CELL} y2={i * CELL} />
              </g>
            ))}
          </svg>
        )}
        {/* 框选校准覆盖层：拦截所有交互，拖出矩形框住印刷网格的一个方格；松开后回调自动校准 */}
        {calib && (
          <div
            className="es-map-calib"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.stopPropagation();
              const { x, y } = calibrationPoint(e);
              calibStart.current = { x, y };
              setCalibRect({ x, y, width: 0, height: 0 });
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (calibStart.current) setCalibRect(calibrationBox(calibStart.current, e));
            }}
            onPointerUp={(e) => {
              if (!calibStart.current) return;
              const rect = calibrationBox(calibStart.current, e);
              calibStart.current = null;
              setCalibRect(null);
              if (rect && rect.width > 4 && rect.height > 4) onCalibRect(rect);
            }}
            onPointerCancel={() => {
              calibStart.current = null;
              setCalibRect(null);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onCancelCalib();
            }}
          >

            {calibRect && calibRect.width > 0 && (
              <div
                className="es-map-calib-rect"
                style={{ left: calibRect.x, top: calibRect.y, width: calibRect.width, height: calibRect.height }}
              />
            )}
          </div>
        )}
        {cells}
        {colorCells}
        {sceneTool!=="text" && sceneTool!=="erase" && mapTexts.map(n=>n.image && (
          <img key={n.id} className="es-scene-image" alt={n.text} src={n.image} draggable={false}
            style={{position:"absolute",pointerEvents:"none",zIndex:1,width:n.width,height:n.height,
              left:n.x*CELL,top:n.y*CELL,transform:"translate(-50%,-50%)"}}/>
        ))}
        {obstacleCells}
        <FreeWallLayer key={"free-wall:"+(sceneTool ?? "")+":"+cols+":"+rows} walls={obstacles} cols={cols} rows={rows}
          cell={CELL} draw={sceneTool==="freeWall"} erase={sceneTool==="erase"}/>
        <EdgeLayer key={"edge-wall:" + sceneTool} walls={obstacles} cols={cols} rows={rows} cell={CELL}
          active={sceneTool==="edgeWall" || sceneTool==="erase"}
          onEraseCell={sceneTool==="erase" ? (x,y) => {
            // 格内起笔沿用地图的连续涂抹；边框起笔只交给 EdgeLayer。
            paintingRef.current = strokeActiveRef.current = dragPaintedRef.current = true;
            lastPaintCellRef.current = x + "," + y;
            onSceneStrokeStart?.();
            onCellClick(x,y,true);
          } : undefined}
        />
        {objectBadges}
        {difficultCells}
        {fogCells}
        {terrainCells(water, "es-water", "w")}
        {terrainCells(chasm, "es-chasm", "c")}
        {terrainCells(traps, "es-trap", "t")}
        {/* 已放置的区域效果（zone=青绿覆盖；wall=青绿描边石纹）批 2b-3 */}
        {zones.flatMap((z) =>
          z.cells.map((k) => {
            const [zx, zy] = k.split(",").map(Number);
            if (Number.isNaN(zx) || Number.isNaN(zy)) return null;
            return (
              <div
                key={z.id + k}
                className={z.kind === "wall" ? "es-zone-wall" : z.manualArea?.mode==="aura"?"es-zone manual-aura":"es-zone"}
                style={{ left: zx * CELL, top: zy * CELL, width: CELL, height: CELL }}
              />
            );
          }),
        )}
        {/* 放置期预览：已选格（zone=青绿覆盖；wall=青绿+序号+末格高亮）批 2b-4 */}
        {zoneBuild &&
          zoneBuild.seq.map((k, i) => {
            const [zx, zy] = k.split(",").map(Number);
            if (Number.isNaN(zx) || Number.isNaN(zy)) return null;
            const last = i === zoneBuild.seq.length - 1;
            return (
              <div
                key={"zb" + k}
                className={
                  (zoneBuild.kind === "wall" ? "es-zone-wall" : "es-zone") +
                  " placing" +
                  (zoneBuild.kind === "wall" && last ? " last" : "")
                }
                style={{ left: zx * CELL, top: zy * CELL, width: CELL, height: CELL }}
              >
                {zoneBuild.kind === "wall" && <span className="es-zone-seq">{i + 1}</span>}
              </div>
            );
          })}
        {/* 放置期 zone 悬停预览：以悬停格为中心的爆发格集（青绿半透明） */}
        {zoneHoverCells &&
          [...zoneHoverCells].map((k) => {
            const [zx, zy] = k.split(",").map(Number);
            if (Number.isNaN(zx) || Number.isNaN(zy)) return null;
            return (
              <div
                key={"zh" + k}
                className={"es-zone" + (zoneBuild?.seq.includes(k) ? " placed" : " hover")}
                style={{ left: zx * CELL, top: zy * CELL, width: CELL, height: CELL }}
              />
            );
          })}
        {/* 放置期 wall 悬停反馈：与上一格直连且可落 → 青绿；否则红标 */}
        {wallHoverState && !wallHoverState.ok && (
          <div
            className="es-zone-invalid hover"
            style={{ left: hoverCell!.x * CELL, top: hoverCell!.y * CELL, width: CELL, height: CELL }}
          />
        )}
        {/* 放置期校验失败红标（App 侧点击校验，如非法墙格） */}
        {invalidZoneCell &&
          (() => {
            const [zx, zy] = invalidZoneCell.split(",").map(Number);
            if (Number.isNaN(zx) || Number.isNaN(zy)) return null;
            return (
              <div
                className="es-zone-invalid"
                style={{ left: zx * CELL, top: zy * CELL, width: CELL, height: CELL }}
              />
            );
          })()}
        <MapTextLayer key={"map-text:" + sceneTool} notes={mapTexts} change={onMapTexts}
          active={sceneTool==="text" && !calib} erase={sceneTool==="erase"} copying={mapCopying}
          selectable={!sceneTool && !aim && !zoneBuild && !calib && !pendingName && !forcedMove && !bindTarget && !bindMaster}
          onLinkingChange={setTextLinking}
          targets={{combatants,obstacles,ground:[difficult,water,chasm,traps],fog,cellColors}}
          cols={cols} rows={rows} cell={CELL} />
        {isLineTool(sceneTool) ? <EffectLineLayer fog={fog} mode={sceneTool} combatants={combatants} key={(sceneTool === "freeLine" ? "free" : "grid") + cols + ":" + rows} walls={obstacles} cols={cols} rows={rows} cell={CELL} /> : null}


        {allTokens.map(c => {
          if (!c.pos || !isDead(c)) return null;
          const stack = allTokens.filter(t => isDead(t) && t.pos?.x === c.pos?.x && t.pos?.y === c.pos?.y);
          const height = c.size * CELL / stack.length;
          return <div key={c.cid} className={"es-corpse" + (stack.length > 1 ? " stacked" : "")} title={c.name + " · 已死亡，可拖动，不占格"}
            style={{ left:c.pos.x*CELL, top:c.pos.y*CELL + stack.indexOf(c)*height, width:c.size*CELL, height,
              pointerEvents: sceneTool || aim || zoneBuild || pendingName || calib || forcedMove || bindMaster || bindTarget || editor ? "none" : undefined }}
            onPointerDown={e => {
              if (e.button !== 0) return;
              const start = cellFromEvent(e.clientX,e.clientY);
              if (!start) return;
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              corpseDrag.current = {cid:c.cid,start,pointer:e.pointerId};
            }}
            onPointerUp={e => {
              const drag = corpseDrag.current;
              if (!drag || drag.cid !== c.cid || drag.pointer !== e.pointerId || !c.pos) return;
              e.stopPropagation();
              corpseDrag.current = null;
              const to = cellFromEvent(e.clientX,e.clientY);
              if (!to) return;
              const x = c.pos.x + to.x - drag.start.x, y = c.pos.y + to.y - drag.start.y;
              if (x !== c.pos.x || y !== c.pos.y) onMoveTokenTo(c.cid,{x,y});
              else onSelectCombatant(c.cid);
            }}
            onPointerCancel={() => {corpseDrag.current = null}}
            onClick={e=>e.stopPropagation()}>
            <span aria-hidden="true">☠</span>{stack.length > 1 ? c.name.replace("骑士 ", "") : c.name}
          </div>;
        })}
        {combatants.map((c) =>
          c.pos ? (
            <div
              key={c.cid}
              ref={(el) => {
                if (el) tokenEls.current.set(c.cid, el);
                else tokenEls.current.delete(c.cid);
              }}
              className={
                "es-token" +
                (c.kind === "pc" ? " es-token-pc" : " es-token-monster") +
                (c.cid === selectedId ? " selected" : "") +
                (c.cid === currentCid ? " es-token-current" : "") +
                (c.hp <= 0 ? " dead" : isBloodied(c) ? " bloodied" : "") +
                (dragCell?.cid === c.cid || editor?.cid === c.cid ? " dragging" : "") +
                (moveMode === c.cid ? " moving" : "") +
                (aimMark ? (aimMark.ok.has(c.cid) ? " es-token-aim-ok" : aimMark.no.has(c.cid) ? " es-token-aim-no" : "") : "") +
                (forcedMove?.moverCid === c.cid ? " es-token-forced-active" : "") +
                (forcedMove && forcedMove.moved.includes(c.cid) ? " es-token-forced-moved" : "") +
                (bindTarget === c.cid ? " es-token-bind-target" : "") +
                (bindMaster === c.cid ? " es-token-bind-target" : "") +
                (isSummoned(c) ? " es-token-summon" : "")
              }
              style={{
                left: c.pos.x * CELL,
                top: c.pos.y * CELL,
                width: (sizeLabel(c)==="超小型" ? 0.5 : c.size) * CELL,
                height: (sizeLabel(c)==="超小型" ? 0.5 : c.size) * CELL,
                ...(c.color ? ({ "--tok-color": c.color } as React.CSSProperties) : {}),
                ...(moveMode === c.cid || dragCell?.cid === c.cid || editor?.cid === c.cid ? { zIndex: 8 } : {}),
              }}
              onPointerDown={(e) => onTokenDragStart(c.cid, e)}
              onPointerMove={(e) => onTokenDragMove(c.cid, e)}
              onPointerUp={(e) => onTokenDragEnd(c.cid, e)}
              onPointerCancel={(e) => {
                // 拖拽被系统中断：只清理拖拽状态，不生成待确认路径
                e.stopPropagation();
                clearLongPress();
                setMoveMode(null);
                pressRef.current = null;
                armRef.current = false;
                setDragCell(null);
              }}
              onClick={(e) => {
                e.stopPropagation();
                // 瞄准/绘制/区域模式不拖拽，dragOn 只可能在进入这些模式前被遗留为 true
                // （拖拽棋子后未清零）。此时绝不能把「点击目标」当成点击误触吞掉，
                // 否则瞄准中点击目标会毫无反应。非瞄准模式仍按原逻辑忽略拖拽后误触。
                if (dragOn.current && !aim && !sceneTool && !zoneBuild) return;
                if (sceneTool === "lowWall") {
                  const cell = cellFromEvent(e.clientX, e.clientY), axis = wallAt(e);
                  if (cell && axis) onCellClick(cell.x, cell.y, false, axis);
                } else onCellClick(c.pos!.x, c.pos!.y);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setLinkCid(undefined);
                setTokenMenu({ cid: c.cid, x: e.clientX, y: e.clientY, sub: null });
              }}
              onMouseEnter={() => {
                if (!sceneTool && !aim && !forcedMove) setLinkCid(c.cid);
              }}
              onMouseLeave={() => setLinkCid(id => id === c.cid ? undefined : id)}
            >
              <TokenArtImage combatant={c} />
              {(links.sources.has(c.cid)||links.targets.has(c.cid)) && <span className={"map-link-ring "+(links.sources.has(c.cid)?"source":"target")}/>}
              <span className="es-token-name">{c.name}</span>
              {isSummoned(c) && (
                <span className="es-token-summon-mark" title={c.summonerCid ? `召唤兽，绑定召出者：${summonerNameOf(c, combatants) ?? ""}` : "召唤兽（未绑定召出者）"}>
                  {c.summonerCid ? "召" : "唤"}
                </span>
              )}
              {seqOf.has(c.cid) && <span className="es-token-seq">{seqOf.get(c.cid)}</span>}
              {showHpBar && !c.rosterHidden && (
                <span className="es-token-hpbar">
                  <i style={{ width: `${Math.max(0, Math.min(100, (c.hp / c.maxHp) * 100))}%` }} />
                </span>
              )}
              {[false,true].map(lower=>{
                const badges=mapBadges(c).filter(b=>lower===["harm","hold","damage","mark"].includes(b.tone));
                return badges.length>0 && <span key={String(lower)} className="es-token-cond-row"
                  style={lower?{top:"auto",bottom:c.pos!.y+c.size>=rows?0:-16}:c.pos!.y===0?{top:0}:undefined}>
                  {badges.map(({text,tone},i)=><span key={i} className={"es-token-cond es-token-cond--"+tone}>
                    {tone==="harm"?condShort(text):text}
                  </span>)}
                </span>;
              })}
            </div>
          ) : null,
        )}



        {/* 强制移动方向模式：当前移动对象周围的 8 方向箭头（实时校验：灰暗=不可达，数字=可移格数；点箭头移动 1 格） */}
        {forcedArrows && (
          <div className="es-forced-arrows">
            {forcedArrows.arrows.map((a) => {
              const radius = (forcedArrows.size * CELL) / 2 + CELL * 0.85;
              const px = forcedArrows.center.x + a.dx * radius;
              const py = forcedArrows.center.y + a.dy * radius;
              return (
                <button
                  key={a.dx + "," + a.dy}
                  className={"es-forced-arrow" + (a.reach > 0 ? " ok" : " no")}
                  style={{ left: px, top: py }}
                  disabled={a.reach === 0}
                  title={a.reach > 0 ? `向${a.title}移动 ${a.reach} 格` : `向${a.title}：无法移动`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (a.reach > 0) onForcedMoveDir(forcedArrows.cid, a.dx, a.dy);
                  }}
                >
                  {a.label}
                  {a.reach > 0 && <span className="es-forced-arrow-n">{a.reach}</span>}
                </button>
              );
            })}
          </div>
        )}

        {pathCells}
        {activePreview && activePreview.path.length > 0 && (
          <svg className="es-move-line" width={cols * CELL} height={rows * CELL}>
            <polyline
              points={polylinePoints}
              fill="none"
              stroke={legal.ok ? "#f9c74f" : "#e5484d"}
              strokeWidth={4}
              strokeDasharray="2 8"
              strokeLinecap="round"
              filter="drop-shadow(0 1px 1px rgba(0,0,0,0.5))"
            />
          </svg>
        )}

        {/* 终点位置状态预览：半透明幽灵棋子 */}
        {moveEnd && moving && legal.ok && (
          <div
            className={"es-token es-token-ghost" + (moving.kind === "pc" ? " es-token-pc" : " es-token-monster")}
            style={{
              left: moveEnd.x * CELL,
              top: moveEnd.y * CELL,
              width: (sizeLabel(moving)==="超小型" ? 0.5 : moving.size) * CELL,
              height: (sizeLabel(moving)==="超小型" ? 0.5 : moving.size) * CELL,
            }}
          >
            <span className="es-token-name">{moving.name}</span>
          </div>
        )}

        {anchorDots}

        {/* 瞄准模式：范围 / 效果线覆盖层 */}
        {auraShape && (
          <svg className="es-aim-shapes" width={cols * CELL} height={rows * CELL}>
            <path className="es-aura-path" fillRule="evenodd" d={auraShape} />
          </svg>
        )}
        {aimShapes && (
          <svg className="es-aim-shapes" width={cols * CELL} height={rows * CELL}>
            {aimShapes.ring && <path className={aim ? "es-aim-ring-path" : "es-aim-cell-path"} fillRule="evenodd" d={aimShapes.ring} />}
            {aimShapes.cells && <path className="es-aim-cell-path" fillRule="evenodd" d={aimShapes.cells} />}
            {aimShapes.area && <path className="es-aim-area-path" fillRule="evenodd" d={aimShapes.area} />}
          </svg>
        )}
        {aimShapes?.sel && (
          <svg className="es-aim-shapes es-aim-shapes-sel" width={cols * CELL} height={rows * CELL}>
            <path className="es-aim-sel-path" fillRule="evenodd" d={aimShapes.sel} />
          </svg>
        )}
        {aimView && (
          <>
            {aimView.previewPoint && (
              <div
                className="es-aim-hover"
                style={{ left: aimView.previewPoint.x * CELL, top: aimView.previewPoint.y * CELL, width: CELL, height: CELL }}
              />
            )}
            {aimView.origin && (
              <div
                className="es-aim-origin"
                style={{ left: aimView.origin.x * CELL, top: aimView.origin.y * CELL, width: CELL, height: CELL }}
              />
            )}
            {aimView.lineTo && (
              <svg className="es-aim-line" width={cols * CELL} height={rows * CELL}>
                {aimView.cover ? aimView.cover.rays.map(({end,blocked,enemy,partial},i)=>
                  <line key={i} x1={aimView.cover!.start.x*CELL} y1={aimView.cover!.start.y*CELL}
                    x2={end.x*CELL} y2={end.y*CELL} strokeWidth={3}
                    stroke={blocked||!aimView.trace?"#dc4545":enemy||partial?"#ce7912":"#07866a"}
                    strokeDasharray={blocked||enemy||partial||!aimView.trace?"7 4":undefined}/>) :
                <line
                  x1={(aimView.trace?.start.x ?? aimView.from.x + .5) * CELL}
                  y1={(aimView.trace?.start.y ?? aimView.from.y + .5) * CELL}
                  x2={(aimView.trace?.end.x ?? aimView.lineTo.x + .5) * CELL}
                  y2={(aimView.trace?.end.y ?? aimView.lineTo.y + .5) * CELL}
                  stroke={aimView.lineOk ? "#4cc9f0" : "#e5484d"}
                  strokeWidth={3}
                  strokeDasharray="4 6"
                  strokeLinecap="round"
                />}
              </svg>
            )}
          </>
        )}

        </div>
      </div>
    </div>
      {moveActions}
      {!!pathFailure && <div role="status" style={{position:"absolute",bottom:16,left:"50%",transform:"translateX(-50%)",background:"#552e24",color:"white",padding:"8px 14px",borderRadius:8,pointerEvents:"none",zIndex:80}}>无法到达，请检查占位、墙体和移动力</div>}
      {/* 复制地图生成中遮罩：盖住捕获瞬间 transform:none 的布局变化，避免画面闪烁 */}
      {mapCopying && (
        <div className="es-map-copying">
          <span>正在生成地图图片…</span>
        </div>
      )}
      {/* 瞄准结算条：置于滚动容器外（与缩放控件同级，锚定 es-map-area），地图平移/缩放时始终可见 */}
      {aim && (
        <div className="es-aim-bar">
          {aim.attack.key==="es-act-charge" && <select aria-label="冲锋攻击方式" value={aim.attack.chargeRush?"chargeRush":"charge"}
            onChange={e=>onAction(e.target.value==="chargeRush"?"chargeRush":"charge")}>
            <option value="charge">近战基本攻击</option><option value="chargeRush">冲撞</option>
          </select>}
          <span className="es-aim-label">{aimView?.label ?? "…"}</span>
          {rule && <span>第 {aimSel.length+1}/{aimSpec?.max} 段 · {rule.distinct ? "须选不同目标" : "可重复选择"}
            {rule.maxDistance !== undefined && " · 目标相距不超过 "+rule.maxDistance+" 格"}</span>}
          {aimArea?.candidates && <><span>范围复核 · 已选 {aimSel.length}/{aimArea.candidates.length}</span>
            <div className="es-aim-strip">{aimArea.candidates.map(id=>{
              const c=combatants.find(t=>t.cid===id), selected=aimSel.includes(id);
              return c && <button type="button" key={id} aria-pressed={selected} className="es-aim-chip"
                style={selected?undefined:{opacity:.68,textDecoration:"line-through"}} onClick={()=>onRemoveAimSel(id)}>
                {selected?"✓ ":"＋ "}{c.name}{seqOf.has(id)?" #"+seqOf.get(id):""}</button>;
            })}</div></>}
          {!aimArea?.candidates && aimSel.length > 0 && (
            <div className="es-aim-strip">
              {aimSel.map((cid,index) => {
                if (rule) return <button type="button" className="es-aim-chip" key={index}
                  title="从此段开始重新选择" onClick={e=>{e.stopPropagation();onRemoveAimSel(cid,index)}}>
                  {index+1} · {combatants.find(c=>c.cid===cid)?.name ?? objects[cid]?.name} ✕
                </button>;
                const c = combatants.find((x) => x.cid === cid);
                if (!c) {
                  // 批 4-4a-3：物体目标（墙/陷阱）同样显示为可移除的已选芯片
                  const o = objects[cid];
                  if (!o) return null;
                  return (
                    <span
                      key={cid}
                      className="es-aim-chip es-aim-chip-obj"
                      title="点击移除该目标"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveAimSel(cid);
                      }}
                    >
                      {o.name}（{o.x + 1},{o.y + 1}）<i>✕</i>
                    </span>
                  );
                }
                return (
                  <span
                    key={cid}
                    className="es-aim-chip"
                    title="点击移除该目标"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveAimSel(cid);
                    }}
                  >
                    {c.name} <i>✕</i>
                  </span>
                );
              })}
            </div>
          )}
          {!rule && !aimArea?.candidates && aimSel.length > 0 && aimSpec && (
            <span className="es-aim-selected">
              已选：{aimSel.length}/{aimSpec.max}
            </span>
          )}
          {aimSpec && (!rule || aimSel.length===1) && aimSel.length >= aimSpec.min && (aimArea?.candidates || aimSel.length < aimSpec.max) && (
            <button
              className="es-aim-confirm"
              onClick={(e) => {
                e.stopPropagation();
                onConfirmAim();
              }}
            >
              {rule ? "全部集中" : "确认"}
            </button>
          )}
          <button
            className="es-aim-cancel"
            onClick={(e) => {
              e.stopPropagation();
              onCancelAim();
            }}
          >
            取消瞄准（右键）✕
          </button>
        </div>
      )}
      <div className="es-map-notices">
        {textLinking && <div className="note-guide">{NOTE_LINK_GUIDE}</div>}
        {calib && <div className="es-map-calib-tip">在图片上框选印刷网格的一个方格（Esc / 右键取消）</div>}
        {sceneTool!=="freeWall" && sceneTool!=="edgeWall" && !isLineTool(sceneTool) && sceneHint && <div className="es-obstacle-hint">{sceneHint}</div>}
        {pendingName && <div className="es-pending-hint">在地图上点击放置「{pendingName}」</div>}
        {invalidHint && <div className={"es-drop-invalid" + (legal.ok ? "" : " long")}>{invalidHint}</div>}
      </div>
        {/* 放置期确认/取消条（批 2b-4）：zone=点中心后「完成」落地；wall=塑形 ≥2 格后「完成」落地 */}
        {zoneBuild && (
          <div className="es-zone-bar">
            <span className="es-zone-bar-label">
              {zoneBuild.kind === "wall"
                ? `塑形墙体【${zoneBuild.attack.name}】· 连续点击直连（≥2 格）`
                : (zoneBuild.movingId?"移动":"放置")+"区域【"+zoneBuild.attack.name+"】· "+(zoneBuild.manualArea?.mode==="close"?"点击选择起始空间左上格":"点击选择中心")}
              {zoneBuild.seq.length > 0 && (
                <b>
                  {" · "}
                  {zoneBuild.kind === "wall" ? `已塑形 ${zoneBuild.seq.length} 格` : `已选 ${zoneBuild.seq.length} 格`}
                </b>
              )}
            </span>
            <button
              className="es-zone-confirm"
              disabled={!zoneBuildValid}
              title={zoneBuildValid ? "确认放置" : zoneBuild.kind === "wall" ? "墙至少需 2 格且直连无分叉" : "请先点击选择区域中心"}
              onClick={(e) => {
                e.stopPropagation();
                onConfirmZoneBuild();
              }}
            >
              完成
            </button>
            <button
              className="es-zone-cancel"
              title="取消放置"
              onClick={(e) => {
                e.stopPropagation();
                onCancelZoneBuild();
              }}
            >
              取消 ✕
            </button>
          </div>
        )}

      {/* 缩放控件：置于滚动容器 es-map-wrap 之外，absolute 锚定 es-map-area 右下角（见 styles.css），不随地图滚动/缩放偏移 */}
      <div className="es-map-zoom-controls" title="Ctrl+滚轮或点击缩放地图">
        <button className="es-map-zoom-btn es-map-copy-btn" onClick={copyMapToClipboard} title={mapCopied ? "已复制地图为 PNG" : "复制地图为 PNG 图片到剪贴板"}>
          <span className={"material-symbols-outlined" + (mapCopied ? " check" : "")}>{mapCopied ? "check" : "image"}</span>
        </button>
        <button className="es-map-zoom-btn" onClick={onRotateMapCCW} title="逆时针旋转地图 90°（网格、地形、棋子与背景图一起旋转）">
          <span className="material-symbols-outlined">rotate_90_degrees_ccw</span>
        </button>
        <button className="es-map-zoom-btn" onClick={onRotateMap} title="顺时针旋转地图 90°（网格、地形、棋子与背景图一起旋转）">
          <span className="material-symbols-outlined">rotate_90_degrees_cw</span>
        </button>
        <button className="es-map-zoom-btn" onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 10) / 10))}>
          −
        </button>
        <span className="es-map-zoom-pct">{Math.round(zoom * 100)}%</span>
        <button className="es-map-zoom-btn" onClick={() => setZoom((z) => Math.min(2, Math.round((z + 0.1) * 10) / 10))}>
          +
        </button>
        <button className="es-map-zoom-btn es-map-zoom-reset" onClick={() => {
          setZoom(1);
          setPan({ x: 0, y: 0 });
          if (wrapRef.current) { wrapRef.current.scrollLeft = 0; wrapRef.current.scrollTop = 0; }
        }} title="重置缩放与滚动">
          ⟳
        </button>
        <button className="es-map-zoom-btn es-map-bg-align-btn" onClick={onOpenMapBg}
          title={mapBg ? "打开或关闭背景对齐" : "添加背景图层"}
          aria-label={mapBg ? "打开或关闭背景对齐" : "添加背景图层"}>
          <span className="material-symbols-outlined">{mapBg ? "tune" : "add_photo_alternate"}</span>
        </button>
      </div>
      {/* 右键快捷菜单：置于滚动/缩放容器之外，position:fixed 锚定视口，避免受 transform 影响 */}
      {tokenMenu && (
        <PortalMenu
          menu={tokenMenu}
          combatants={combatants}
          currentCid={currentCid}
          onToggleCondition={onToggleCondition}
          onBindSummoner={onBindSummoner}
          onUnbindSummoner={onUnbindSummoner}
          onDismissSummon={onDismissSummon}
          onSetMaster={onSetMaster}
          onClearMaster={onClearMaster}
          onAction={onAction}
          onSelectCombatant={onSelectCombatant}
          onRemoveOngoing={onRemoveOngoing}
          onAddOngoing={onAddOngoing}
          onRemoveEffect={onRemoveEffect}
          onAddNote={onAddNote}
          onOpenArt={(cid) => {
            setTokenMenu(null);
            setArtCid(cid);
          }}
          onOpenRules={onOpenRules}
          onSetSub={(sub) => setTokenMenu((m) => (m ? { ...m, sub } : m))}
          onClose={() => setTokenMenu(null)}
        />
      )}
      {artCid &&
        (() => {
          const target = combatants.find((c) => c.cid === artCid);
          return target ? <TokenArtDialog combatant={target} onClose={() => setArtCid(null)} /> : null;
        })()}
    </>
  );
}

/** 右键菜单「行动」：基础动作快捷（批 4b-1，复用顶栏回调；仅当前行动者可用） */
const MENU_ACTIONS: { kind: BattleActionKind; label: string; slot: string; title: string; show: (c: Combatant) => boolean }[] = [
  { kind: "basic", label: "基本攻击", slot: "标准", title: "标准动作：用基本近战/远程武器攻击一个目标", show: () => true },
  { kind: "charge", label: "冲锋", slot: "标准", title: "标准动作：向目标冲去（至少 2 格、每格更近），到达后做基本近战攻击；攻击骰 +1，之后只能做自由动作", show: () => true },
  { kind: "rush", label: "冲撞", slot: "标准", title: "标准动作：对邻接目标力量 vs 强韧，命中将其推离 1 格", show: () => true },
  { kind: "defend", label: "全防御", slot: "标准", title: "标准动作：AC/强韧/反射/意志 +2 直到下回合开始", show: () => true },
  { kind: "wind", label: "回气", slot: "标准", title: "标准动作（每遭遇一次）：花费 1 次回复力回血，防御 +2 直到下回合开始", show: (c) => (c.surgesLeft ?? 0) > 0 },
  { kind: "run", label: "奔跑", slot: "移动", title: "移动动作：速度 +2、攻击骰 -5、对敌提供战斗优势（直到下回合开始）", show: () => true },
  { kind: "stand", label: "起身", slot: "移动", title: "移动动作：从倒地状态站起", show: (c) => c.conditions.includes("prone") },
  { kind: "prone", label: "卧倒", slot: "次要", title: "次要动作：主动倒地（对近战提供战斗优势、远程防御 +2）", show: (c) => !c.conditions.includes("prone") },
];

/** 右键快捷菜单（固定定位到视口坐标；含全屏遮罩用于点击关闭） */
function PortalMenu({
  menu,
  combatants,
  currentCid,
  onToggleCondition,
  onBindSummoner,
  onUnbindSummoner,
  onDismissSummon,
  onSetMaster,
  onClearMaster,
  onAction,
  onSelectCombatant,
  onRemoveOngoing,
  onAddOngoing,
  onRemoveEffect,
  onAddNote,
  onOpenArt,
  onOpenRules,
  onSetSub,
  onClose,
}: {
  menu: TokenMenu;
  combatants: Combatant[];
  currentCid: string | null;
  onToggleCondition: (cid: string, k: ConditionKey) => void;
  onBindSummoner: (cid: string) => void;
  onUnbindSummoner: (cid: string) => void;
  onDismissSummon: (cid: string) => void;
  onSetMaster: (cid: string) => void;
  onClearMaster: (cid: string) => void;
  onAction: (kind: BattleActionKind) => void;
  onSelectCombatant: (cid: string) => void;
  onRemoveOngoing: (cid: string, index: number) => void;
  onAddOngoing: (cid: string, od: OngoingDamage) => void;
  onRemoveEffect: (cid: string, index: number) => void;
  onAddNote: (cid: string, text: string) => void;
  onOpenArt: (cid: string) => void;
  onOpenRules: (keyword: string) => void;
  onSetSub: (sub: "status" | "action" | "effect" | "note" | "data" | null) => void;
  onClose: () => void;
}) {
  const c = combatants.find((x) => x.cid === menu.cid);
  const [addingOd, setAddingOd] = useState(false);
  const [odType, setOdType] = useState("fire");
  const [odVal, setOdVal] = useState(5);
  const [odSaveOn, setOdSaveOn] = useState<"end" | "start">("end");
  const [noteText, setNoteText] = useState("");
  if (!c) return null;
  // 批 6f：该棋子是否作为「依赖外部主人」的守护者（其任一威能效果引用「主人」）→ 显示设定主人/清除主人入口
  const needsMaster = (c.attacks ?? []).some((a) => `${a.effectText ?? ""}${a.hit ?? ""}${a.trigger ?? ""}`.includes("主人"));
  const W = 248;
  const subH: Record<string, number> = { status: 330, action: 320, effect: 420, note: 260, data: 210 };
  const H = menu.sub ? subH[menu.sub] ?? 160 : 260;
  const x = Math.max(0, Math.min(menu.x, window.innerWidth - W - 8));
  const y = Math.max(0, Math.min(menu.y, window.innerHeight - H - 8));
  const isActor = c.cid === currentCid;
  const conds = c.conditions.filter((k) => k !== "bloodied");
  const ongoing = c.ongoingDamage ?? [];
  const effects = c.effects ?? [];
  const stats = effectiveStatsOf(c);
  const doAction = (kind: BattleActionKind) => {
    onClose();
    onAction(kind);
  };
  return (
    <>
      <div className="es-token-menu-overlay" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div className="es-token-menu" style={{ left: x, top: y }} ref={el=>{
        if(el)el.style.top=Math.max(4,Math.min(y,window.innerHeight-el.offsetHeight-8))+"px";
      }}>
        <div className="es-token-menu-head">{c.name}</div>
        {menu.sub === null && (
          <>
            <QuickHealth key={c.cid} actor={c} close={onClose}/>
            <SizePicker c={c} close={onClose}/>
            <button className="es-token-menu-item" onClick={() => onSetSub("status")}>
              状态
            </button>
            <button className="es-token-menu-item" onClick={() => onSetSub("action")}>
              行动
            </button>
            <button className="es-token-menu-item" onClick={() => onSetSub("effect")}>
              效果
            </button>
            <button
              className="es-token-menu-item"
              title="输入自由文本，作为一条效果显示在悬浮卡、右栏与数据栏"
              onClick={() => onSetSub("note")}
            >
              插入备注…
            </button>
            <button
              className="es-token-menu-item"
              onClick={() => {
                onClose();
                onSelectCombatant(menu.cid);
              }}
            >
              数据
            </button>
            <button className="es-token-menu-item" onClick={() => onOpenArt(menu.cid)}>
              贴图
            </button>
            {/* 批 4-4a-4：坐骑战斗评估——大型+生物可为坐骑，但骑手共享空间/动作等规则未自动化，标注 DM 裁决 */}
            {(c.size ?? 1) >= 2 && (
              <div className="es-token-menu-item es-token-menu-disabled" title="坐骑规则（骑手进入坐骑空间、共享空间/动作、冲锋/倒地等）未自动化，由 DM 按万律书裁决。">
                坐骑战斗：DM 裁决
              </div>
            )}
            {/* 批 4-4a-2：召唤兽专属操作——绑定召出者/解除绑定/解除召唤 */}
            {isSummoned(c) && !c.summonerCid && (
              <button
                className="es-token-menu-item"
                onClick={() => {
                  onClose();
                  onBindSummoner(menu.cid);
                }}
              >
                绑定召出者…
              </button>
            )}
            {isSummoned(c) && c.summonerCid && (
              <button
                className="es-token-menu-item"
                title="不再随召出者先攻/移除"
                onClick={() => {
                  onClose();
                  onUnbindSummoner(menu.cid);
                }}
              >
                解除绑定召出者
              </button>
            )}
            {isSummoned(c) && (
              <button
                className="es-token-menu-item es-token-menu-danger"
                title="手动移除该召唤兽"
                onClick={() => {
                  onClose();
                  onDismissSummon(menu.cid);
                }}
              >
                解除召唤
              </button>
            )}
            {/* 批 6f：守护者绑定主人（依赖外部主人才能自动结算） */}
            {needsMaster && !c.masterCid && (
              <button
                className="es-token-menu-item"
                title="该守护者的灵气/特性围绕「主人」结算，需先指定一个在场棋子为主人"
                onClick={() => {
                  onClose();
                  onSetMaster(menu.cid);
                }}
              >
                设定主人…
              </button>
            )}
            {needsMaster && c.masterCid && (
              <button
                className="es-token-menu-item"
                title="解除主从绑定，改由 DM 裁决"
                onClick={() => {
                  onClose();
                  onClearMaster(menu.cid);
                }}
              >
                清除主人绑定
              </button>
            )}
          </>
        )}
        {menu.sub === "status" && (
          <div className="es-token-status">
            <div className="es-token-status-head">
              状态调整
              <button className="es-token-status-back" onClick={() => onSetSub(null)}>←</button>
            </div>
            <div className="es-token-conds">
              {ALL_CONDITIONS.filter((k) => k !== "bloodied").map((k) => (
                <button
                  key={k}
                  className={"es-cond" + (c.conditions.includes(k) ? " on" : "")}
                  onClick={() => onToggleCondition(menu.cid, k)}
                >
                  {CONDITION_LABEL[k]}
                </button>
              ))}
            </div>
          </div>
        )}
        {menu.sub === "action" && (
          <div className="es-token-status">
            <div className="es-token-status-head">
              行动
              <button className="es-token-status-back" onClick={() => onSetSub(null)}>←</button>
            </div>
            {!isActor && <div className="es-token-menu-note">仅当前行动者（回合中）可执行基础动作。</div>}
            <div className="es-token-actions">
              {MENU_ACTIONS.filter((a) => a.show(c)).map((a) => (
                <button
                  key={a.kind}
                  className="es-token-menu-item es-token-menu-action"
                  disabled={!isActor}
                  title={a.title}
                  onClick={() => doAction(a.kind)}
                >
                  {a.label}
                  <span className="es-token-action-slot">{a.slot}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {menu.sub === "effect" && (
          <div className="es-token-status">
            <div className="es-token-status-head">
              当前效果
              <button className="es-token-status-back" onClick={() => onSetSub(null)}>←</button>
            </div>
            <div className="es-token-efflist">
              {conds.length === 0 && ongoing.length === 0 && effects.length === 0 && (
                <div className="es-token-menu-note">暂无状态/持续伤害/挂载效果。</div>
              )}
              {conds.length > 0 && (
                <div className="es-token-effgroup">
                  <div className="es-token-effgroup-label">状态（用「状态」菜单调整）</div>
                  <div className="es-token-conds es-token-conds-ro">
                    {conds.map((k) => (
                      <RuleTip
                        key={k}
                        kw={CONDITION_LABEL[k] ?? k}
                        onOpenRules={onOpenRules}
                        className="es-cond on"
                      >
                        {CONDITION_LABEL[k]}
                      </RuleTip>
                    ))}
                  </div>
                </div>
              )}
              {ongoing.length > 0 && (
                <div className="es-token-effgroup">
                  <div className="es-token-effgroup-label">持续伤害（豁免终止）</div>
                  {ongoing.map((od, i) => (
                    <div key={i} className="es-token-effrow" title={od.note ?? "点击 ✕ 移除"}>
                      <span className="es-token-efflabel">
                        {od.type ? DAMAGE_TYPE_LABEL[od.type as DamageType] ?? od.type : "无类型"} {od.value}
                        <em>{od.saveOn==="grabEnd" ? "随擒抱结束" : od.saveOn === "start" ? "回合开始豁免" : "回合结束豁免"}</em>
                      </span>
                      <button className="es-token-eff-del" title="移除该持续伤害" onClick={() => onRemoveOngoing(menu.cid, i)}>✕</button>
                    </div>
                  ))}
                </div>
              )}
              {effects.length > 0 && (
                <div className="es-token-effgroup">
                  <div className="es-token-effgroup-label">挂载效果</div>
                  {effects.map((ef, i) => (
                    <div key={i} className="es-token-effrow" title={ef.raw ?? ""}>
                      <span className="es-token-efflabel">{effectText(ef)}</span>
                      {!isRangeEffect(ef) && <button className="es-token-eff-del" title="移除该效果" onClick={() => onRemoveEffect(menu.cid, i)}>✕</button>}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <button
              className="es-token-menu-item es-token-menu-add"
              onClick={() => setAddingOd((v) => !v)}
            >
              {addingOd ? "收起添加表单" : "+ 添加持续伤害"}
            </button>
            {addingOd && (
              <div className="es-token-odadd">
                <select value={odType} onChange={(e) => setOdType(e.target.value)}>
                  {Object.entries(DAMAGE_TYPE_LABEL).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  value={odVal}
                  onChange={(e) => setOdVal(Math.max(1, parseInt(e.target.value || "0", 10) || 0))}
                  title="每回合伤害值"
                />
                <select value={odSaveOn} onChange={(e) => setOdSaveOn(e.target.value as "end" | "start")}>
                  <option value="end">回合结束豁免</option>
                  <option value="start">回合开始豁免</option>
                </select>
                <button
                  className="es-token-menu-item"
                  disabled={odVal <= 0}
                  onClick={() => {
                    if (odVal <= 0) return;
                    onAddOngoing(menu.cid, { type: odType, value: odVal, saveOn: odSaveOn });
                  }}
                >
                  添加
                </button>
              </div>
            )}
          </div>
        )}
        {menu.sub === "note" && (
          <div className="es-token-status">
            <div className="es-token-status-head">
              插入备注
              <button className="es-token-status-back" onClick={() => onSetSub(null)}>←</button>
            </div>
            <div className="es-token-noteadd">
              <textarea
                autoFocus
                rows={4}
                value={noteText}
                placeholder="输入备注文本，会像效果一样显示在悬浮卡、右栏和数据栏…"
                onChange={(e) => setNoteText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    const text = noteText.trim();
                    if (!text) return;
                    onAddNote(menu.cid, text);
                    onClose();
                  }
                }}
              />
              <button
                className="es-token-menu-item"
                disabled={!noteText.trim()}
                onClick={() => {
                  const text = noteText.trim();
                  if (!text) return;
                  onAddNote(menu.cid, text);
                  onClose();
                }}
              >
                添加备注
              </button>
              <div className="es-token-menu-note">备注会加入棋子的效果列表，可在「效果」里删除。</div>
            </div>
          </div>
        )}
        {menu.sub === "data" && (
          <div className="es-token-status">
            <div className="es-token-status-head">
              数据
              <button className="es-token-status-back" onClick={() => onSetSub(null)}>←</button>
            </div>
            {c.rosterHidden ? <p>战斗数据已隐藏</p> : <div className="es-token-data">
              <div className="es-token-data-row"><span>先攻</span><b>{c.initResult ?? (c.init >= 0 ? `+${c.init}` : c.init)}</b></div>
              <div className="es-token-data-row"><span>AC</span><b><StatValue stat={stats.ac}/></b><span>强韧</span><b><StatValue stat={stats.fort}/></b><span>反射</span><b><StatValue stat={stats.ref}/></b><span>意志</span><b><StatValue stat={stats.will}/></b></div>
              <div className="es-token-data-row"><span>HP</span><b>{c.hp}/{c.maxHp}</b><span>临时</span><b>{c.tempHp ?? 0}</b></div>
              <div className="es-token-data-row"><span>速度</span><b><StatValue stat={stats.speed}/></b><span>占地</span><b>{c.size ?? 1}</b></div>
              <button
                className="es-token-menu-item"
                onClick={() => {
                  onClose();
                  onSelectCombatant(menu.cid);
                }}
              >
                在右栏查看完整数据 →
              </button>
            </div>}
          </div>
        )}
      </div>
    </>
  );
}

function condShort(k: string): string {
  const map: Record<string, string> = {
    blinded: "盲",
    dazed: "眩",
    deafened: "聋",
    dominated: "支",
    dying: "濒",
    helpless: "助",
    grabbed: "擒",
    immobilized: "定",
    marked: "标",
    petrified: "石",
    prone: "倒",
    restrained: "缚",
    slowed: "缓",
    stunned: "慑",
    surprised: "袭",
    unconscious: "失",
    weakened: "弱",
  };
  return map[k] ?? k.slice(0, 1);
}
