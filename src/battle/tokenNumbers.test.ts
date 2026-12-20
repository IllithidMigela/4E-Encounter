import { expect, it } from "vitest";
import type { Combatant } from "../types";
import { tokenNumbers } from "./tokenNumbers";

it("按地图顺序编号，先攻排序不改变对应关系", () => {
  const base = { name: "骑士", kind: "monster", size: 1, pos: { x: 0, y: 0 } };
  const tokens = [
    { ...base, cid: "a", initResult: 5 },
    { ...base, cid: "b", pos: null },
    { ...base, cid: "c", kind: "pc" },
    { ...base, cid: "d", size: 2 },
    { ...base, cid: "e", initResult: 20 },
  ] as Combatant[];
  const numbers = tokenNumbers(tokens);
  expect([...numbers]).toEqual([["a", 1], ["e", 2]]);
  expect(["e", "a"].map(id => numbers.get(id))).toEqual([2, 1]);
});
