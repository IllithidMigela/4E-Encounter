import type { FogLevel, TerrainTool } from "../types";
import { validEdge } from "./edgeWall";
import { edgeKeyOfSegment } from "./freeWall";

// 自由墙体是边框墙体的自由画法变体，不作为独立地形类别列出：
// 沿整格边的墙段（含透明/矮墙材质）视为边框墙体；非整格形态的自由墙不进入图例。
export const TERRAIN_KEYS = ["wall", "edgeWall", "transparentWall", "lowWall", "difficult", "water", "chasm", "lightFog", "heavyFog", "dark", "dim"] as const;
export type TerrainKey = typeof TERRAIN_KEYS[number];
/** 场景面板「地形工具」按钮顺序：包含自由墙体这一绘制工具（图例不单列） */
export const TERRAIN_TOOL_KEYS: Exclude<TerrainTool, null>[] = ["wall", "edgeWall", "freeWall", "transparentWall", "lowWall", "difficult", "water", "chasm", "lightFog", "heavyFog", "dark", "dim"];

export function terrainLegend(cols: number, rows: number, obstacles: Set<string>, difficult: Set<string>,
  water: Set<string>, chasm: Set<string>, fog: Record<string, FogLevel>) {
  const found = new Set<TerrainKey>();
  for (const k of obstacles) {
    if (k[0] === "F") {
      if (edgeKeyOfSegment(k) && validEdge(k, cols, rows)) found.add("edgeWall");
    } else if (/^[VH]/.test(k) && validEdge(k, cols, rows)) found.add("edgeWall");
  }
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const k = x + "," + y;
      if (obstacles.has("T" + k)) found.add("transparentWall");
      else if (obstacles.has(k)) found.add("wall");
      if (obstacles.has("L" + k) || obstacles.has("LV" + k)) found.add("lowWall");
      if (difficult.has(k)) found.add("difficult");
      if (water.has(k)) found.add("water");
      if (chasm.has(k)) found.add("chasm");
      const level = fog[k];
      if (level) found.add(level === "light" ? "lightFog" : level === "heavy" ? "heavyFog" : level);
    }
  }
  return TERRAIN_KEYS.filter(key => found.has(key));
}
