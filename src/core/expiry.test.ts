import { describe, it, expect } from "vitest";
import {
  expireAt,
  expireOnSave,
  expireAnyOf,
  neverExpire,
  expiredByTime,
  saveTriggersExpiry,
  isPermanent,
} from "./expiry";

const t = (round: number, step = 0) => ({ round, step });

describe("expiry — time", () => {
  it("未到点不结束，到点及之后结束", () => {
    const e = expireAt(t(2, 0));
    expect(expiredByTime(e, t(1, 5))).toBe(false);
    expect(expiredByTime(e, t(2, 0))).toBe(true);
    expect(expiredByTime(e, t(3, 0))).toBe(true);
  });
  it("同一轮内 step 有序", () => {
    const e = expireAt(t(1, 3));
    expect(expiredByTime(e, t(1, 2))).toBe(false);
    expect(expiredByTime(e, t(1, 3))).toBe(true);
  });
});

describe("expiry — save", () => {
  it("phase / dc / against 都要匹配", () => {
    const e = expireOnSave("end", 10, "麻痹");
    expect(saveTriggersExpiry(e, "end", 10, "麻痹")).not.toBeNull();
    expect(saveTriggersExpiry(e, "start", 10, "麻痹")).toBeNull(); // phase 错
    expect(saveTriggersExpiry(e, "end", 9, "麻痹")).toBeNull(); // 低于 dc
    expect(saveTriggersExpiry(e, "end", 12, "减速")).toBeNull(); // against 不匹配
  });
  it("未指定 against 时任意关键词都可", () => {
    const e = expireOnSave("end", 10);
    expect(saveTriggersExpiry(e, "end", 15)).not.toBeNull();
  });
});

describe("expiry — anyOf", () => {
  it("任一条件满足即结束", () => {
    const e = expireAnyOf([expireAt(t(2, 0)), expireOnSave("end", 10)]);
    expect(expiredByTime(e, t(1, 0))).toBe(false);
    expect(expiredByTime(e, t(2, 0))).toBe(true);
    expect(saveTriggersExpiry(e, "end", 12)).not.toBeNull();
  });
  it("少于两个条件抛错", () => {
    expect(() => expireAnyOf([expireAt(t(1, 0))])).toThrow();
  });
  // 注：anyOf 不允许嵌套 anyOf / permanent，由类型系统保证，无需运行时测试。
});

describe("expiry — permanent", () => {
  it("永不因时间到期", () => {
    const e = neverExpire();
    expect(expiredByTime(e, t(99, 99))).toBe(false);
    expect(saveTriggersExpiry(e, "end", 20)).toBeNull();
    expect(isPermanent(e)).toBe(true);
  });
});
