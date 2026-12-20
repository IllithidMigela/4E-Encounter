import { expect, it } from "vitest";
import { terrainLegend, TERRAIN_KEYS } from "./terrainLegend";

it("同类去重，透明墙的实体格不重复列为墙体，忽略越界数据", () => {
  const walls = new Set(["T1,1", "1,1", "4,1", "V5,0"]);
  const empty = new Set<string>();
  expect(terrainLegend(4, 4, walls, new Set(["0,0", "1,1"]), empty, empty, {}))
    .toEqual(["transparentWall", "difficult"]);
  walls.clear();
  expect(terrainLegend(4, 4, walls, empty, empty, empty, {})).toEqual([]);
});

it("叠加地形和地图边缘的墙按工具顺序列出", () => {
  const cell = new Set(["0,0"]);
  expect(terrainLegend(4, 4, new Set(["0,0", "H0,4", "L1,1", "T2,2", "2,2"]), cell, cell, cell,
    { "0,0": "light", "0,1": "heavy", "0,2": "dark", "0,3": "dim" })).toEqual(TERRAIN_KEYS);
});
