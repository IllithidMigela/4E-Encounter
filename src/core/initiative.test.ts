import { describe, it, expect } from "vitest";
import { initiativeOrder } from "./initiative";

describe("initiative — 先攻顺序", () => {
  it("先攻高到低", () => {
    const order = initiativeOrder([
      { id: "a", initiative: 8 },
      { id: "b", initiative: 22 },
      { id: "c", initiative: 15 },
    ]);
    expect(order).toEqual(["b", "c", "a"]);
  });
  it("平局比先攻调整值", () => {
    const order = initiativeOrder([
      { id: "pc", initiative: 15, modifier: 3 },
      { id: "ogre", initiative: 15, modifier: 1 },
    ]);
    expect(order).toEqual(["pc", "ogre"]);
  });
  it("调整值也相同 → id 字典序兜底（确定性）", () => {
    const order = initiativeOrder([
      { id: "z", initiative: 10, modifier: 2 },
      { id: "a", initiative: 10, modifier: 2 },
    ]);
    expect(order).toEqual(["a", "z"]);
  });
  it("空列表返回空", () => {
    expect(initiativeOrder([])).toEqual([]);
  });
});
