import { describe, expect, it } from "vitest";
import type { Combatant, TokenArt } from "../types";
import { centerCrop, clampCrop, portraitOf, resolveTokenArt, tokenArtImageStyle } from "./TokenArt";
import { tokenArtKeyOf } from "./tokenArtStore";

function combatant(patch: Partial<Combatant> = {}): Combatant {
  return {
    cid: "pc-1",
    kind: "pc",
    name: "测试角色",
    size: 1,
    maxHp: 20,
    bloodied: 10,
    hp: 20,
    tempHp: 0,
    surgeValue: 5,
    ac: 15,
    fort: 13,
    ref: 12,
    will: 14,
    init: 2,
    speed: 6,
    attacks: [],
    pos: { x: 0, y: 0 },
    conditions: [],
    initResult: null,
    ...patch,
  };
}

describe("棋子贴图", () => {
  it("PC 缺省优先使用角色卡裁切立绘", () => {
    const c = combatant({ rawChar: { portraitOriginal: "data:original", portraitCropped: "data:cropped" } });
    expect(portraitOf(c)).toBe("data:cropped");
    expect(resolveTokenArt(c, undefined)).toEqual({ src: "data:cropped", crop: undefined });
  });

  it("没有裁切立绘时回退角色卡原图", () => {
    const c = combatant({ rawChar: { portraitOriginal: "data:original", portraitCropped: null } });
    expect(resolveTokenArt(c, undefined)?.src).toBe("data:original");
  });

  it("自定义图片覆盖角色立绘，缓存缺失时安全回退", () => {
    const c = combatant({ rawChar: { portraitCropped: "data:portrait" } });
    const art: TokenArt = { source: "custom", imageKey: "token-art-key" };
    expect(resolveTokenArt(c, art, "data:custom")?.src).toBe("data:custom");
    expect(resolveTokenArt(c, art, null)?.src).toBe("data:portrait");
  });

  it("无贴图模式强制保留纯色，怪物不读取角色卡字段", () => {
    const c = combatant({ rawChar: { portraitCropped: "data:portrait" } });
    expect(resolveTokenArt(c, { source: "none" }, "data:custom")).toBeNull();
    expect(portraitOf(combatant({ kind: "monster", rawChar: c.rawChar }))).toBeNull();
  });

  it("棋盘渲染按裁剪框还原，百分比与裁剪范围一致", () => {
    const crop = { x: 100, y: 50, width: 200, height: 200, mediaWidth: 800, mediaHeight: 600 };
    expect(tokenArtImageStyle(crop)).toMatchObject({
      position: "absolute",
      width: "400%",
      height: "300%",
      left: "-50%",
      top: "-25%",
    });
    expect(tokenArtImageStyle(undefined)).toMatchObject({ width: "100%", height: "100%", objectFit: "cover" });
  });

  it("初始裁剪框取原图居中最大正方形，拖出边界会被收回", () => {
    expect(centerCrop(800, 600, 1)).toMatchObject({ x: 100, y: 0, width: 600, height: 600 });
    expect(centerCrop(800, 600, 2)).toMatchObject({ x: 250, y: 150, width: 300, height: 300 });
    expect(clampCrop({ x: -80, y: 950, width: 300, height: 300, mediaWidth: 800, mediaHeight: 600 })).toMatchObject({ x: 0, y: 300 });
  });

  it("贴图按身份全局识别：玩家用角色名，怪物优先用条目 id", () => {
    expect(tokenArtKeyOf(combatant({ name: "阿尔文" }))).toBe("pc:阿尔文");
    expect(tokenArtKeyOf(combatant({ kind: "monster", name: "地精", id: "creature-42" }))).toBe("monster:creature-42");
    expect(tokenArtKeyOf(combatant({ kind: "monster", name: "地精" }))).toBe("monster:地精");
  });
});
