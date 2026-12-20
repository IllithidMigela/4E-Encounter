import { RollHistory } from "../rollHistory";
import type { FlowNodeStep } from "./nodes";

interface Entry {
  cid: string;
  kind: string;
  name: string;
  init: number;
  summonerCid?: string;
}

export function rollInitiativeGroup(entries: Entry[], book = new RollHistory()) {
  const byId = new Map(entries.map(c => [c.cid, c]));
  const first = new Map<string, Entry>();
  return entries.map(c => {
    let source = c;
    const seen = new Set<string>();
    while (source.summonerCid && byId.has(source.summonerCid)) {
      // Corrupt cyclic references must not lock encounter creation.
      if (seen.has(source.cid)) { source = c; break; }
      seen.add(source.cid);
      source = byId.get(source.summonerCid)!;
    }
    const key = JSON.stringify(["initiative", source.kind, source.kind === "pc" ? source.cid : source.name]);
    const owner = first.get(key) ?? source;
    first.set(key, owner);
    const roll = book.read(key, "1d20")!;
    const total = roll.total + source.init;
    const basis = source !== c ? "沿用召出者 " + source.name + " 的先攻，" :
      owner !== source ? "同组共用骰面，" : "";
    const label = c.name + "：先攻 " + basis + roll.total +
      (source.init < 0 ? " − " : " + ") + Math.abs(source.init) + " = " + total;
    const step: FlowNodeStep = {label, dice:[roll], initiative:{
      cid:c.cid, sourceCid:source.cid, modifier:source.init, total
    }};
    return {c, total, step};
  });
}

export function manualInitiativeStep(cid:string, name:string, total:number):FlowNodeStep {
  if (!Number.isSafeInteger(total)) throw Error("先攻总值须为安全整数");
  return {
    label:name+"：先攻 "+total+"（手动录入总值）", status:"manual",
    initiative:{cid, sourceCid:cid, total}
  };
}

/** 仅从仍在场的原骰来源恢复。整组换人、同名替补及手填总值均不提供骰面。 */
export function retryInitiative(entries: Entry[], steps: FlowNodeStep[], branch: string,
  choice: "correct" | "new", rng = Math.random) {
  const active = new Map(entries.map(c => [c.cid, c]));
  const pool = new Map<string, NonNullable<FlowNodeStep["dice"]>[number]>();
  if (choice === "correct") {
    for (const step of steps) {
      const basis = step.initiative;
      if (!basis || basis.sourceCid !== basis.cid) continue;
      const source = active.get(basis.cid);
      if (!source || source.summonerCid || !step.dice?.length) continue;
      const event = step.dice[0];
      const key = JSON.stringify(["initiative",source.kind,source.kind === "pc" ? source.cid : source.name]);
      if (event?.key !== key) continue;
      if (step.dice.length !== 1 || event.operation !== "roll" || event.expr !== "1d20" ||
          !Number.isSafeInteger(basis.modifier) || event.total + basis.modifier! !== basis.total)
        throw Error("先攻原记录无效，无法纠正");
      RollHistory.restore([event]);
      const prior = pool.get(key);
      if (prior && (prior.id !== event.id || prior.total !== event.total)) throw Error("同组先攻记录冲突");
      pool.set(key,event);
    }
  }
  const book = RollHistory.restore([...pool.values()],rng);
  return rollInitiativeGroup(entries,book).map(row => {
    const event = row.step.dice![0];
    const note = choice === "new" ? "新尝试" : pool.has(event.key) ? "纠正·沿用" : "纠正·补掷";
    return {...row,step:{...row.step,label:"[" + note + "] " + row.step.label,dice:[{...event,branch,choice}]}};
  });
}
