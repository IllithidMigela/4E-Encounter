import { TERRAIN_KEYS, type TerrainKey } from "./terrainLegend";
// 场景面板（布置桌面·场景）：地图尺寸调整 + 画笔工具分组
// 分组：基础工具（选择/擦除）· 地形工具（墙体/困难/水域/坠落/迷雾等）· 涂色工具（涂色 + 颜色选择）
import { useEffect, useState } from "react";
import type { TerrainTool } from "../types";
import { TERRAIN_TOOLS } from "../types";

interface Props {
  sceneTool: TerrainTool;
  onSetSceneTool: (tool: TerrainTool) => void;
  mapCols: number;
  mapRows: number;
  onSetMapSize: (cols: number, rows: number) => void;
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
  wall: "无法穿过，阻挡视线和效果线。",
  edgeWall: "墙沿格边延伸，无法跨过这条边。",
  transparentWall: "可透过墙观察，但阻挡移动和效果线。",
  lowWall: "提供部分掩护，不阻挡效果线。移动按普通格计算。",
  difficult: "每进入一格，额外消耗 1 点移动力。",
  water: "浅水通常按困难地形计算，深水可能无法通行。",
  chasm: "无法直接走过，跌入时可能受到坠落伤害。",
  lightFog: "轻度遮蔽，远程攻击可能受到命中减值。",
  heavyFog: "重度遮蔽，难以看清目标，攻击可能受到命中减值。",
  dark: "没有光照，具备黑暗视觉的生物仍能看清。",
  dim: "光线微弱，具备昏暗视觉或黑暗视觉的生物仍能看清。",
};

export default function ScenePane({ currentTerrain, sceneTool, onSetSceneTool, mapCols, mapRows, onSetMapSize, mapColor, onSetMapColor, colorHistory, terrainOpacity, onSetTerrainOpacity }: Props) {
  // 取色器草稿色：拖动滑块时 onChange 高频触发，只更新本地状态（避免每次触发全局重渲染 + localStorage 写入导致卡顿）；
  // 松开/关闭取色器（blur）时才一次性提交到全局并记入历史
  const [showTerrain, setShowTerrain] = useState(false);
  const [draftColor, setDraftColor] = useState(mapColor);
  useEffect(() => setDraftColor(mapColor), [mapColor]);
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
        {["freeLine","effectLine","coverLine","transparentWall","lowWall"].includes(key) ? <span className="material-symbols-outlined" style={{fontSize: 22}}>{t.icon}</span> :
        <span className={"es-scene-swatch es-sw-" + key} style={swatchBg ? { background: swatchBg } : undefined} />}
        <span>{t.label}</span>
      </button>
    );
  };

  if (showTerrain) return (
    <div className="es-scene">
      <div className="es-scene-size">
        <strong>当前地形</strong>
        <button className="es-terrain-toggle" onClick={() => setShowTerrain(false)}>返回工具</button>
      </div>
      {!currentTerrain.length && <p>当前地图没有地形标记</p>}
      {currentTerrain.map(key => {
        const tool = TERRAIN_TOOLS.find(t => t.key === key)!;
        return (
          <div className="es-terrain-row" key={key}>
            {key === "transparentWall" || key === "lowWall"
              ? <span className="material-symbols-outlined">{tool.icon}</span>
              : <span className={"es-scene-swatch es-sw-" + key} />}
            <strong>{tool.label}</strong>
            <span>{descriptions[key]}</span>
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

      {/* 基础工具：选择（退出绘制）/ 擦除 */}
      <div className="es-scene-group">基础工具</div>
      <div className="es-scene-tools">
        <button
          key="select"
          className={"es-scene-tool" + (sceneTool === null ? " on active-none" : "")}
          onClick={() => onSetSceneTool(null)}
          title="退出绘制模式"
        >
          <span className="es-scene-swatch es-sw-plain" />
          <span>选择棋子</span>
        </button>
        {toolBtn("erase")}
      </div>
      <div className="es-scene-tools" style={{marginTop: 8}}>
        {toolBtn("freeLine")}
        {toolBtn("effectLine")}
        {toolBtn("coverLine")}
      </div>

      {/* 地形工具：8 类地形 */}
      <div className="es-scene-group">地形工具</div>
      <div className="es-scene-tools">{TERRAIN_KEYS.map((k) => toolBtn(k))}</div>

      {/* 涂色工具：涂色按钮 + 颜色选择器（样块/按钮实时显示当前颜色） */}
      <div className="es-scene-group">涂色工具</div>
      <div className="es-scene-tools">
        {toolBtn("color", mapColor)}
        <label
          className={"es-scene-tool es-scene-color" + (sceneTool === "color" ? " on" : "")}
          title="涂色颜色（点击色块选取，涂色模式下按住左键拖动连续涂色）"
        >
          <input
            type="color"
            value={draftColor}
            onChange={(e) => setDraftColor(e.target.value)}
            onBlur={() => onSetMapColor(draftColor)}
          />
          <span>{draftColor}</span>
        </label>
      </div>
      {/* 历史涂色：最近 16 个使用过的颜色，点击即设为当前画笔色 */}
      <div className="es-scene-history">
        {colorHistory.length === 0 ? (
          <span className="es-scene-history-empty">暂无历史颜色</span>
        ) : (
          colorHistory.map((c) => (
            <button
              key={c}
              className={"es-scene-history-swatch" + (c === mapColor ? " on" : "")}
              style={{ background: c }}
              title={"使用颜色 " + c}
              onClick={() => onSetMapColor(c)}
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
