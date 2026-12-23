import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { type HotSession, clearHotSession, loadHotSession, saveHotSession } from "./hotSession";

// 热重载热存档：刷新前写入、刷新后读回、恢复后删除。
// 只要这条链路断了，改代码触发的自动刷新就会让正在打的遭遇归零。
describe("热重载热存档（IndexedDB）", () => {
  it("待裁决存档不可被其他窗口覆盖，同一版本只能成功取走一次",async()=>{
    const session:HotSession={stage:"run",savedAt:1,snapshot:{version:1},log:[],currentEnc:null,
      pause:{version:1} as HotSession["pause"]}
    expect(await saveHotSession(session)).toBe(true)
    const current=await loadHotSession()
    expect(await saveHotSession({...session,pause:undefined})).toBe(false)
    expect(await loadHotSession()).toEqual(current)
    const claims=await Promise.all([clearHotSession(current!),clearHotSession(current!)])
    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(await loadHotSession()).toBeNull()
  })
  it("写入后可原样读回（含快照/条目/阶段/日志）", async () => {
    const session = {
      savedAt: Date.now(),
      snapshot: { version: 1, combatants: [{ cid: "c1", name: "甲" }], turnOrder: ["c1"], round: 2 },
      currentEnc: { id: "e1", name: "遭遇-测试" },
      stage: "run" as const,
      log: [{ id: 1, text: "甲 命中", tone: "hit" }],
    };
    expect(await saveHotSession(session)).toBe(true);

    const loaded = await loadHotSession();
    expect(loaded).toBeTruthy();
    expect(loaded!.snapshot).toEqual(session.snapshot);
    expect(loaded!.currentEnc).toEqual(session.currentEnc);
    expect(loaded!.stage).toBe("run");
    expect(loaded!.log).toEqual(session.log);
  });

  it("删除后读不到（恢复成功就不会在下次正常启动时被旧状态覆盖）", async () => {
    await saveHotSession({
      savedAt: Date.now(),
      snapshot: { version: 1, combatants: [] },
      currentEnc: null,
      stage: "manage",
      log: [],
    });
    expect(await loadHotSession()).toBeTruthy();

    await clearHotSession();
    expect(await loadHotSession()).toBeNull();
  });
});

it("恢复清理不会删掉同毫秒写入的下一份热档", async () => {
  const data = {savedAt: 10, snapshot: {version:1}, currentEnc:null, stage:"run" as const, log:[]};
  await saveHotSession(data);
  const old = await loadHotSession();
  await saveHotSession({...data, snapshot:{version:1, round:2}});
  await clearHotSession(old!);
  const next = await loadHotSession();
  expect(next?.snapshot).toEqual({version:1, round:2});
  await clearHotSession(next!);
  expect(await loadHotSession()).toBeNull();
});
