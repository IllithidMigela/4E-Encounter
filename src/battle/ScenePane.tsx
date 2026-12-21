import { brushColor, brushOpacity } from "./colorLegend";
import { TERRAIN_TOOL_KEYS, type TerrainKey } from "./terrainLegend";
// 场景面板（布置桌面·场景）：地图尺寸调整 + 画笔工具分组
// 分组：基础工具（选择/擦除）· 地形工具（墙体/困难/水域/坠落/迷雾等）· 涂色工具（涂色 + 颜色选择）
import { useEffect, useRef, useState } from "react";
import type { TerrainTool } from "../types";
import { TERRAIN_TOOLS } from "../types";

interface Props {
  sceneTool: TerrainTool;
  onSetSceneTool: (tool: TerrainTool) => void;
  mapCols: number;
  mapRows: number;
  onSetMapSize: (cols: number, rows: number) => void;
  colors: string[];
  colorNotes: Record<string, string>;
  onColorNote: (color: string, text: string) => void;
  mapColor: string;
  onSetMapColor: (c: string) => void;
  /** 历史涂色（最近 16 个，最新在前） */
  colorHistory: string[];
  /** 地形工具在地图上的显示不透明度（0~1） */
  currentTerrain: TerrainKey[];
  terrainOpacity: number;
  onSetTerrainOpacity: (v: number) => void;
}

/** 棋盘尺寸钳制在 4–30（非法输入回退 20） */
function clampMap(n: number): number {
  if (Number.isNaN(n)) return 20;
  return Math.max(4, Math.min(30, n));
}

const descriptions: Record<TerrainKey, string> = {
  wall: "墙体所占的格子是障碍地形。生物不能进入该格。墙体阻挡视线和效果线。",
  edgeWall: "生物不能穿过墙体所在的格边。实体墙与透明墙阻挡移动和效果线（透明墙不阻挡视线）；矮墙只提供掩护。",
  transparentWall: "生物不能进入透明墙所占的格子。透明墙阻挡效果线，但不阻挡视线。",
  lowWall: "矮墙为其后的目标提供部分掩护，但不阻挡效果线。跨过矮墙无需花费额外移动。",
  difficult: "生物每进入一格困难地形，须额外花费1格移动。",
  water: "水深及腰或更浅的格子是困难地形。水深过腰时，没有游泳速度的生物须进行运动检定才能游过。",
  chasm: "生物被迫越过边缘时，可立即进行一次豁免检定。若成功，则在越过边缘前的最后一格倒地。若失败，则坠落。此次被迫移动随即结束。",
  lightFog: "薄雾使该格轻度障目。格内的目标具有部分隐蔽。",
  heavyFog: "浓雾使该格重度障目。格内的目标对邻近的攻击者具有部分隐蔽，对其他攻击者具有全隐蔽。",
  dark: "黑暗使该格完全障目。格内的目标具有全隐蔽。具有黑暗视觉的生物无视此隐蔽。",
  dim: "昏暗光照使该格轻度障目。格内的目标具有部分隐蔽。具有昏暗视觉或黑暗视觉的生物无视此隐蔽。",
};

export default function ScenePane({ colors, colorNotes, onColorNote, currentTerrain, sceneTool, onSetSceneTool, mapCols, mapRows, onSetMapSize, mapColor, onSetMapColor, colorHistory, terrainOpacity, onSetTerrainOpacity }: Props) {
  // 取色器草稿色：拖动滑块时 onChange 高频触发，只更新本地状态（避免每次触发全局重渲染 + localStorage 写入导致卡顿）；
  // 松开/关闭取色器（blur）时才一次性提交到全局并记入历史
  const [showTerrain, setShowTerrain] = useState(false);
  const rgb = mapColor.slice(0, 7);
  // 拖动期间只刷新本面板，避免每一步都重绘地图或等待独立窗口回传。
  const [opacity, setOpacity] = useState(() => brushOpacity(mapColor));
  const draggingOpacity = useRef(false);
  useEffect(() => {
    if (!draggingOpacity.current) setOpacity(brushOpacity(mapColor));
  }, [mapColor]);
  function finishOpacity(input: HTMLInputElement) {
    if (!draggingOpacity.current) return;
    draggingOpacity.current = false;
    const next = brushColor(draftColor, input.valueAsNumber);
    if (next !== mapColor) onSetMapColor(next);
  }
  const [draftColor, setDraftColor] = useState(rgb);
  useEffect(() => setDraftColor(rgb), [rgb]);
  /** 单个工具按钮（swatchBg 可覆盖样块底色，涂色工具显示当前颜色） */
  const toolBtn = (key: Exclude<TerrainTool, null>, swatchBg?: string) => {
    const t = TERRAIN_TOOLS.find((x) => x.key === key);
    if (!t) return null;
    return (
      <button
        key={key}
        className={"es-scene-tool" + (sceneTool === key ? " on" : "")}
        onClick={() => onSetSceneTool(sceneTool === key ? null : key)}
        title={t.desc}
      >
        {["freeLine","text","sightLine","coverLine"].includes(key) ? <span className="material-symbols-outlined" style={{fontSize: 22}}>{t.icon}</span> :
        <span className={"es-scene-swatch es-sw-" + key} style={swatchBg ? { background: swatchBg } : undefined} />}
        <span>{t.label}</span>
      </button>
    );
  };

  const [editing, setEditing] = useState<string | null>(null);
  if (showTerrain) return (
    <div className="es-scene">
      <div className="es-scene-size">
        <strong>当前地形</strong>
        <button className="es-terrain-toggle" onClick={() => setShowTerrain(false)}>返回工具</button>
      </div>
      {!currentTerrain.length && !colors.length && <p>当前地图没有地形标记</p>}
      {currentTerrain.map(key => {
        const tool = TERRAIN_TOOLS.find(t => t.key === key)!;
        return (
          <div className="es-terrain-row" key={key}>
            <span className={"es-scene-swatch es-sw-" + key} />
            <strong>{tool.label}</strong>
            <span>{descriptions[key]}</span>
          </div>
        );
      })}
      {colors.map(sample => {
        const color = sample.slice(0, 7);
        return (
          <div className="es-terrain-row es-painted-row" key={color}>
            <span className="es-scene-swatch" style={{ backgroundColor: sample }} title={color + " · " + brushOpacity(sample) + "%"} />
            {editing === color ? (
              <textarea autoFocus aria-label={color + " 地形描述"} defaultValue={colorNotes[color] ?? ""}
                placeholder="输入地形描述" rows={2}
                onChange={e => onColorNote(color, e.currentTarget.value)}
                onBlur={() => setEditing(null)}
                onKeyDown={e => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }} />
            ) : (
              <button type="button" title="点击编辑地形描述" onClick={() => setEditing(color)}>
                {colorNotes[color] || "点击添加地形描述"}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="es-scene">
      {/* 地图尺寸（自顶部操作栏迁入场景栏） */}
      <div className="es-scene-size">
        <span>地图尺寸</span>
        <input type="number" min={4} max={30} value={mapCols} onChange={(e) => onSetMapSize(clampMap(Number(e.target.value)), mapRows)} />
        <span>×</span>
        <input type="number" min={4} max={30} value={mapRows} onChange={(e) => onSetMapSize(mapCols, clampMap(Number(e.target.value)))} />
        <button className="es-terrain-toggle" onClick={() => setShowTerrain(true)}>当前地形</button>
      </div>

      {/* 地形工具显示不透明度：只影响地图上的地形覆盖层显示，不改动地形数据与规则 */}
      <label className="es-scene-opacity" title="调整墙体、边框墙体、困难地形、水域、坠落地形、迷雾等地形在地图上的显示不透明度（不改变地形数据与规则）">
        <span>地形不透明度</span>
        <input
          type="range"
          aria-label="地形不透明度"
          min={0}
          max={1}
          step={0.05}
          value={terrainOpacity}
          onChange={(e) => onSetTerrainOpacity(Number(e.target.value))}
        />
        <b>{Math.round(terrainOpacity * 100)}%</b>
      </label>

      {/* 基础工具：选择、擦除和测线 */}
      <div className="es-scene-group">基础工具</div>
      <div className="es-scene-tools">
        <button
          key="select"
          className={"es-scene-tool" + (sceneTool === null ? " on active-none" : "")}
          onClick={() => onSetSceneTool(null)}
          title="选择棋子或文本框，拖动文本框边缘调整大小"
        >
          <span className="es-scene-swatch es-sw-plain" />
          <span>选择工具</span>
        </button>
        {toolBtn("erase")}
        {toolBtn("text")}
        {toolBtn("freeLine")}
        {toolBtn("sightLine")}
        {toolBtn("coverLine")}
      </div>

      {/* 地形工具：8 类地形 */}
      <div className="es-scene-group">地形工具</div>
      <div className="es-scene-tools">{TERRAIN_TOOL_KEYS.map((k) => toolBtn(k))}</div>

      {/* 涂色工具：涂色按钮 + 颜色选择器（样块/按钮实时显示当前颜色） */}
      <div className="es-scene-group">涂色工具</div>
      <div className="es-scene-tools">
        {toolBtn("color", brushColor(draftColor, opacity))}
        <label
          className={"es-scene-tool es-scene-color" + (sceneTool === "color" ? " on" : "")}
          title="涂色颜色（点击色块选取，涂色模式下按住左键拖动连续涂色）"
        >
          <input
            type="color"
            value={draftColor}
            onChange={(e) => setDraftColor(e.target.value)}
            onBlur={() => onSetMapColor(brushColor(draftColor, opacity))}
          />
          <span>{draftColor}</span>
        </label>
      </div>
      <label className="es-scene-opacity" style={{ marginTop: 8 }} title="仅影响新涂的格子，100% 为实色">
        <span>涂色不透明度</span>
        <input type="range" min={0} max={100} step={1} value={opacity}
          aria-label="涂色不透明度"
          onPointerDown={e => {
            if (e.button !== 0) return;
            draggingOpacity.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onChange={e => {
            const value = e.currentTarget.valueAsNumber;
            setOpacity(value);
            if (!draggingOpacity.current) onSetMapColor(brushColor(draftColor, value));
          }}
          onLostPointerCapture={e => finishOpacity(e.currentTarget)}
          onPointerUp={e => finishOpacity(e.currentTarget)}
          onBlur={e => finishOpacity(e.currentTarget)}
        />
        <b>{opacity}%</b>
      </label>
      {/* 历史涂色：最近 16 个使用过的颜色，点击即设为当前画笔色 */}
      <div className="es-scene-history">
        {colorHistory.length === 0 ? (
          <span className="es-scene-history-empty">暂无历史颜色</span>
        ) : (
          colorHistory.map((c) => (
            <button
              key={c}
              className={"es-scene-history-swatch" + (c === rgb ? " on" : "")}
              style={{ background: c }}
              title={"使用颜色 " + c}
              onClick={() => onSetMapColor(brushColor(c, opacity))}
            />
          ))
        )}
      </div>

      {sceneTool && (
        <div className="es-scene-desc">{TERRAIN_TOOLS.find((t) => t.key === sceneTool)?.desc}</div>
      )}
    </div>
  );
}
