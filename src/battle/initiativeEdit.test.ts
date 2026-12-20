import { describe, expect, it } from "vitest";
import { followActive, reorderInitiative } from "./initiativeEdit";

describe("右键修改先攻：重排轮序", () => {
  const totals: Record<string, number> = { a: 33, b: 29, c: 25, d: 10 };
  const mods: Record<string, number> = { a: 5, b: 2, c: 7, d: 0 };
  const totalOf = (id: string) => totals[id] ?? 0;
  const modOf = (id: string) => mods[id] ?? 0;

  it("提高先攻后按总值降序上移，当前行动者位置跟随不变", () => {
    const next = reorderInitiative(["a", "b", "c", "d"], totalOf, modOf, "d", 30);
    expect(next).toEqual(["a", "d", "b", "c"]);
    // 当前行动者是 b（原下标 1）→ 新下标 2
    expect(followActive(next, "b", 1)).toBe(2);
  });

  it("降低先攻后下移；当前行动者自身被改时仍保持其行动权", () => {
    const next = reorderInitiative(["a", "b", "c", "d"], totalOf, modOf, "a", 5);
    expect(next).toEqual(["b", "c", "d", "a"]);
    expect(followActive(next, "a", 0)).toBe(3);
  });

  it("同总值时先攻修正高者在前；修正也相同则保持原有相对顺序", () => {
    // b(29,+2) 改为 29 与 c(29,+7) 平局 → c 修正更高排前
    const t1: Record<string, number> = { a: 33, b: 30, c: 29, d: 10 };
    expect(reorderInitiative(["a", "b", "c", "d"], (id) => t1[id] ?? 0, modOf, "b", 29))
      .toEqual(["a", "c", "b", "d"]);
    // 修正也相同（d 改为 10 与假设 e 同为 +0）→ 保持原序
    const t2: Record<string, number> = { a: 33, d: 10, e: 10 };
    const m2: Record<string, number> = { a: 5, d: 0, e: 0 };
    expect(reorderInitiative(["a", "d", "e"], (id) => t2[id] ?? 0, (id) => m2[id] ?? 0, "e", 10))
      .toEqual(["a", "d", "e"]);
  });

  it("未掷先攻（cid 不在轮序中）或空轮序时不重排", () => {
    expect(reorderInitiative(["a", "b"], totalOf, modOf, "x", 99)).toEqual(["a", "b"]);
    expect(reorderInitiative([], totalOf, modOf, "a", 99)).toEqual([]);
  });

  it("followActive：无当前行动者或找不到时回退原下标", () => {
    expect(followActive(["a", "b"], undefined, 1)).toBe(1);
    expect(followActive(["a", "b"], "zz", 0)).toBe(0);
    expect(followActive(["a", "b"], "b", 0)).toBe(1);
  });
});
