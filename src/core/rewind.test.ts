import { describe, expect, it } from "vitest";
import { makeMap } from "./map";
import { makeCharacter, type CharacterData } from "./permanent";
import { addPermanent, createWorld } from "./world";
import { cloneWorld, pruneSnapshots, rewindTo, snapshotWorld } from "./rewind";

function world() {
  const w = createWorld(makeMap(4, 4));
  addPermanent(w, makeCharacter("pc", { x: 1, y: 1 }, {
    role: "pc",
    hp: 20,
    maxHp: 30,
    bloodied: 15,
    tempHp: 0,
    effects: [],
    defenses: { ac: 17, fort: 14, ref: 15, will: 13 },
    speed: 6,
  }, "瓦伦"));
  return w;
}

describe("rewind", () => {
  it("快照独立于之后的世界变化", () => {
    const w = world();
    const snap = snapshotWorld("n1", w);
    (w.permanents.get("pc")!.data as CharacterData).hp = 5;

    expect((snap.world.permanents.get("pc")!.data as CharacterData).hp).toBe(20);
    const restored = rewindTo([snap], "n1")!;
    expect((restored.permanents.get("pc")!.data as CharacterData).hp).toBe(20);
  });

  it("回退返回克隆，改动回退结果不会污染快照", () => {
    const snap = snapshotWorld("n1", world());
    const a = rewindTo([snap], "n1")!;
    (a.permanents.get("pc")!.data as CharacterData).hp = 1;
    expect((snap.world.permanents.get("pc")!.data as CharacterData).hp).toBe(20);
    expect((rewindTo([snap], "n1")!.permanents.get("pc")!.data as CharacterData).hp).toBe(20);
  });

  it("找不到节点时返回 undefined，不静默回退", () => {
    expect(rewindTo([], "nope")).toBeUndefined();
  });

  it("手动清理只保留指定节点", () => {
    const w = world();
    const list = [snapshotWorld("a", w), snapshotWorld("b", w), snapshotWorld("c", w)];
    expect(pruneSnapshots(list, ["a", "c"]).map((s) => s.nodeId)).toEqual(["a", "c"]);
  });

  it("cloneWorld 深拷贝地图与永久物", () => {
    const w = world();
    w.map.obstacles.add("0,0");
    const copy = cloneWorld(w);
    copy.map.obstacles.add("1,1");
    copy.permanents.delete("pc");
    expect(w.map.obstacles.has("1,1")).toBe(false);
    expect(w.permanents.has("pc")).toBe(true);
  });
});
