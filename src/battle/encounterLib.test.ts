import { describe, it, expect } from "vitest";
import { rotateBgAlignCW, rotateBgAlignCCW, type MapBgAlign } from "./encounterLib";

describe("rotateBgAlignCW", () => {
  it("未旋转的图片随板旋转 90°：按可视高度换算出新偏移", () => {
    // 板 20x20，格 40 → 板高 800；图片 800x1200
    const next = rotateBgAlignCW({ offsetX: 0, offsetY: 0, scale: 1, baseW: 800, aspect: 1.5 }, 20, 20, 40);
    expect(next.offsetX).toBe(-400);
    expect(next.offsetY).toBe(0);
    expect(next.rotation).toBe(90);
    expect(next.aspect).toBe(1.5);
  });

  it("宽高不等的板：换用旧行数得到的新板宽", () => {
    // 旧板 30 列 x 20 行，格 40 → 旋转后板宽 = 旧行数*40 = 800
    const next = rotateBgAlignCW({ offsetX: 100, offsetY: 50, scale: 1, baseW: 1200, aspect: 0.5 }, 30, 20, 40);
    // 旋转前可视高度 600 → offsetX = 800 - 50 - 600
    expect(next.offsetX).toBe(150);
    expect(next.offsetY).toBe(100);
    expect(next.rotation).toBe(90);
  });

  it("已旋转 90° 的图片再转 90°：先按互换后的可视宽度换算", () => {
    const next = rotateBgAlignCW({ offsetX: 0, offsetY: 0, scale: 1, baseW: 800, aspect: 1.5, rotation: 90 }, 20, 20, 40);
    // 当前可视高度 = 旧图宽度 800 → offsetX = 800 - 0 - 800
    expect(next.offsetX).toBe(0);
    expect(next.offsetY).toBe(0);
    expect(next.rotation).toBe(180);
  });

  it("连续旋转 4 次回到原始偏移与 0°", () => {
    const start: MapBgAlign = { offsetX: 37, offsetY: -12, scale: 1.2, baseW: 640, aspect: 0.75 };
    let cur: MapBgAlign = start;
    for (let i = 0; i < 4; i++) cur = rotateBgAlignCW(cur, 20, 20, 40);
    expect(cur.rotation).toBe(0);
    expect(cur.offsetX).toBeCloseTo(start.offsetX);
    expect(cur.offsetY).toBeCloseTo(start.offsetY);
  });

  it("缺省 baseW 时回退为旧网格宽度", () => {
    const next = rotateBgAlignCW({ offsetX: 0, offsetY: 0, scale: 1, aspect: 1 }, 20, 20, 40);
    expect(next.baseW).toBe(800);
  });

  it("高宽比未知时不编造 aspect：只转旋转角，等图片加载后再补正", () => {
    // 图片还没从缓存读出来（aspect 缺失）就点旋转：仍要跟着板转，不能把 aspect 写成 1
    const next = rotateBgAlignCW({ offsetX: 0, offsetY: 0, scale: 1, baseW: 800 }, 20, 20, 40);
    expect(next.rotation).toBe(90);
    expect(next.aspect).toBeUndefined();
    expect(next.baseW).toBe(800);
    // 按正方形估算的可视高度参与换算：offsetX = 800 - 0 - 800
    expect(next.offsetX).toBe(0);
  });

  it("旋转地图时保留地图透明度与虚线透明度", () => {
    const next = rotateBgAlignCW({ offsetX: 0, offsetY: 0, scale: 1, baseW: 800, aspect: 1, gridOpacity: 0.6, bgOpacity: 0.45 }, 20, 20, 40);
    expect(next.bgOpacity).toBe(0.45);
    expect(next.gridOpacity).toBe(0.6);
  });
});

describe("rotateBgAlignCCW", () => {
  it("逆时针 90° 后再顺时针 90° 回到原始偏移与角度（含宽高不等的板）", () => {
    const start: MapBgAlign = { offsetX: 37, offsetY: -12, scale: 1.2, baseW: 640, aspect: 0.75 };
    // 旧板 30 列 x 20 行：逆时针后 20 列 x 30 行，顺时针时参数为（新列 20，新行 30）
    const ccw = rotateBgAlignCCW(start, 30, 20, 40);
    expect(ccw.rotation).toBe(270);
    const back = rotateBgAlignCW(ccw, 20, 30, 40);
    expect(back.rotation).toBe(0);
    expect(back.offsetX).toBeCloseTo(start.offsetX);
    expect(back.offsetY).toBeCloseTo(start.offsetY);
    expect(back.baseW).toBe(start.baseW);
    expect(back.scale).toBe(start.scale);
  });

  it("连续逆时针转 4 次回到原始偏移与 0°", () => {
    const start: MapBgAlign = { offsetX: 10, offsetY: 20, scale: 1, baseW: 800, aspect: 1.5 };
    let cur: MapBgAlign = start;
    let cols = 20, rows = 20;
    for (let i = 0; i < 4; i++) {
      cur = rotateBgAlignCCW(cur, cols, rows, 40);
      [cols, rows] = [rows, cols];
    }
    expect(cur.rotation).toBe(0);
    expect(cur.offsetX).toBeCloseTo(start.offsetX);
    expect(cur.offsetY).toBeCloseTo(start.offsetY);
  });

  it("高宽比未知时保持未知", () => {
    const next = rotateBgAlignCCW({ offsetX: 0, offsetY: 0, scale: 1, baseW: 800 }, 20, 20, 40);
    expect(next.rotation).toBe(270);
    expect(next.aspect).toBeUndefined();
    expect(next.baseW).toBe(800);
  });
});
