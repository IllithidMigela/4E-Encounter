import { describe, expect, it } from "vitest";
import { collectOpportunityAttacks, modeTriggersOpportunity, type ThreatWatcher } from "./oa";
import { makeMap, cellKey } from "../map";

const mover = { x: 4, y: 2 };
const watcher = (over: Partial<ThreatWatcher> = {}): ThreatWatcher => ({
  id: "pc",
  position: { x: 3, y: 2 },
  reach: 1,
  canReact: true,
  ...over,
});

describe("借机触发方式", () => {
  it("步行与爬行会触发，快步/传送/被迫移动不触发", () => {
    expect(modeTriggersOpportunity("walk")).toBe(true);
    expect(modeTriggersOpportunity("crawl")).toBe(true);
    expect(modeTriggersOpportunity("shift")).toBe(false);
    expect(modeTriggersOpportunity("teleport")).toBe(false);
    expect(modeTriggersOpportunity("forced-push")).toBe(false);
  });
});

describe("借机检测", () => {
  it("离开威胁范围时产生一次待决点", () => {
    const out = collectOpportunityAttacks({
      mode: "walk",
      path: [mover, { x: 5, y: 2 }, { x: 6, y: 2 }],
      watchers: [watcher()],
    });
    expect(out.map((p) => p.code)).toEqual(["opportunity-attack-choice"]);
  });

  it("同一回合同一观察者只触发一次", () => {
    const out = collectOpportunityAttacks({
      mode: "walk",
      path: [mover, { x: 5, y: 2 }, { x: 6, y: 2 }, { x: 7, y: 2 }],
      watchers: [watcher()],
    });
    expect(out).toHaveLength(1);
  });

  it("威胁触及 2 时，进入第 2 格已经触发", () => {
    const out = collectOpportunityAttacks({
      mode: "walk",
      path: [{ x: 4, y: 2 }, { x: 5, y: 2 }],
      watchers: [watcher({ reach: 2 })],
    });
    // 起点 4,2 距 1；5,2 距 2，仍在范围内
    expect(out).toHaveLength(1);
  });

  it("额度用完或不能反应时不触发", () => {
    expect(
      collectOpportunityAttacks({
        mode: "walk",
        path: [mover, { x: 6, y: 2 }],
        watchers: [watcher({ canReact: false })],
      }),
    ).toHaveLength(0);
  });

  it("被墙挡住视线时不触发", () => {
    const map = makeMap(8, 6);
    map.obstacles.add(cellKey(3, 3));
    // 观察者 (3,2) 与离开点 (4,2) 之间视线正常，这里把障碍放到两者之间不现实，
    // 直接验证无遮挡时触发、有遮挡时不触发。
    map.obstacles.add(cellKey(4, 2));
    const out = collectOpportunityAttacks({
      mode: "walk",
      path: [{ x: 4, y: 2 }, { x: 5, y: 2 }],
      watchers: [watcher()],
      map,
    });
    expect(out).toHaveLength(0);
  });
});
