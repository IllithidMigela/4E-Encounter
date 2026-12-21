import { afterEach, expect, it } from "vitest";
import { formatEncounterLog, logEvt, resetDiagLog } from "./diagLog";

afterEach(resetDiagLog);
it.each(["combat", "program"] as const)("exports %s from restored history and live diagnostics", kind => {
  expect(formatEncounterLog(kind, [])).toBeNull();
  const history = [{ round: 3, turnCid: "a", text: "命中" }];
  expect(formatEncounterLog(kind, history)).toContain("命中");
  logEvt("battle", "伤害");
  expect(formatEncounterLog(kind, history)).toContain("伤害");
});
