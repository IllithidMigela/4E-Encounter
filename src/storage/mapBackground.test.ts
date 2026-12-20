import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// 存档库与热存档都只记录 bgKey，界面卸载地图时不能销毁共享图片。
const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
it.each(["clearEncounter", "removeMapBg"])("%s 仅解除当前地图引用", name => {
  const start = app.indexOf("const " + name + " = useCallback(");
  expect(start).toBeGreaterThan(0);
  const body = app.slice(start, app.indexOf("}, [", start));
  expect(body).toContain("bgSeq.current++");
  expect(body).toContain("setMapBg(null)");
  expect(body).toContain("setMapBgKey(null)");
  expect(body).not.toMatch(/cacheDeleteImage|clearImageCache/);
});
