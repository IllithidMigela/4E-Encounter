import { expect, it } from "vitest";
import { lowWallAt, placeLowWall } from "./lowWall";
import { panAxis } from "./mapPan";
import { terrainLegend } from "./terrainLegend";

it("横竖带按最近轴命中，交点只取横向，角落不命中", () => {
  expect(lowWallAt(1.1, 2.5)).toBe("L");
  expect(lowWallAt(1.5, 2.1)).toBe("LV");
  expect(lowWallAt(.52, .59)).toBe("LV");
  expect(lowWallAt(.59, .52)).toBe("L");
  expect(lowWallAt(.5, .5)).toBe("L");
  expect(lowWallAt(.2, .2)).toBeNull();
});

it("换向替换旧墙，连续涂抹不叠加，单击同向移除", () => {
  const empty = new Set<string>();
  const walls = placeLowWall(new Set(["L1,1"]), "1,1", "LV");
  expect([...walls]).toEqual(["LV1,1"]);
  expect(terrainLegend(4,4,walls,empty,empty,empty,{})).toEqual(["lowWall"]);
  expect(placeLowWall(walls,"1,1","LV",true)).toEqual(walls);
  expect(placeLowWall(walls,"1,1","LV")).toEqual(empty);
  expect([...placeLowWall(new Set(["1,1"]),"1,1","LV")]).toEqual(["1,1"]);
});

it("大小地图均可拖出视口两端，反向拖回无位移损失", () => {
  for (const size of [300, 800, 2400]) {
    for (const position of [1200, 0, -350, -3000, -150, 0]) {
      const { offset, scroll } = panAxis(position, size, 800);
      expect(offset - scroll).toBe(position);
      expect(scroll).toBeGreaterThanOrEqual(0);
      expect(scroll).toBeLessThanOrEqual(Math.max(0, size - 800));
    }
  }
});
