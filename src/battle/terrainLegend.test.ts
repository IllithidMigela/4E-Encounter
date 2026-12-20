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

it("叠加地形和地图边缘的墙按工具顺序列出，自由墙体不单独成项", () => {
  const cell = new Set(["0,0"]);
  expect(TERRAIN_KEYS).not.toContain("freeWall" as never);
  expect(terrainLegend(4, 4, new Set(["0,0", "H0,4", "FS0,0:1,0", "L1,1", "T2,2", "2,2"]), cell, cell, cell,
    { "0,0": "light", "0,1": "heavy", "0,2": "dark", "0,3": "dim" })).toEqual(TERRAIN_KEYS);
});

it("边框墙体形态的自由墙体（整格边，含透明/矮墙材质）归为边框墙体；非整格自由墙不进入图例", () => {
  const empty = new Set<string>();
  // 仅整格边自由墙（透明材质）→ 显示边框墙体，不显示透明墙
  expect(terrainLegend(4, 4, new Set(["FT1,1:2,1"]), empty, empty, empty, {})).toEqual(["edgeWall"]);
  // 整格矮墙自由墙 → 同样归为边框墙体
  expect(terrainLegend(4, 4, new Set(["FL0,2:0,3"]), empty, empty, empty, {})).toEqual(["edgeWall"]);
  // 半格 / 斜向自由墙不列入图例
  expect(terrainLegend(4, 4, new Set(["FS0,1:0.5,1", "FS0,0:1,1"]), empty, empty, empty, {})).toEqual([]);
  // 越界的整格自由墙不计（地图底边上的合法整格边仍算边框墙体）
  expect(terrainLegend(4, 4, new Set(["FS0,4:1,4", "FS3,5:4,5"]), empty, empty, empty, {})).toEqual(["edgeWall"]);
});
