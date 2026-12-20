import type { FogLevel } from "../types";
import { validEdge } from "./edgeWall";

export const TERRAIN_KEYS = ["wall", "edgeWall", "transparentWall", "lowWall", "difficult", "water", "chasm", "lightFog", "heavyFog", "dark", "dim"] as const;
export type TerrainKey = typeof TERRAIN_KEYS[number];

export function terrainLegend(cols: number, rows: number, obstacles: Set<string>, difficult: Set<string>,
  water: Set<string>, chasm: Set<string>, fog: Record<string, FogLevel>) {
  const found = new Set<TerrainKey>();
  if ([...obstacles].some(k => /^[VH]/.test(k) && validEdge(k, cols, rows))) found.add("edgeWall");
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
