import { gridDistance, hasLineOfSight, type GridMap, type Point } from "../map";
import { makePending, type PendingPoint } from "../pending";
import type { MovementKind } from "./move";

/**
 * 借机动作检测（P3a）：只看“是否发生了会引发借机的移动”，
 * 不替用户决定要不要打——触发时产出一个待决点，由被借机的一方选择。
 *
 * 普通移动离开受威胁的一格即触发。被迫移动、快步、传送不触发。
 */

export interface ThreatWatcher {
  id: string;
  position: Point;
  /** 威胁触及；默认 1。 */
  reach: number;
  /** 还有借机额度且能反应（未晕眩/震慑/被突袭等）。 */
  canReact: boolean;
}

const TRIGGERING_MODES: ReadonlySet<MovementKind> = new Set<MovementKind>(["walk", "crawl"]);

export function modeTriggersOpportunity(mode: MovementKind): boolean {
  return TRIGGERING_MODES.has(mode);
}

export interface OpportunityArgs {
  /** 路径含起点，按相邻两格逐段判断。 */
  path: readonly Point[];
  mode: MovementKind;
  watchers: readonly ThreatWatcher[];
  map?: GridMap;
}

export function collectOpportunityAttacks(args: OpportunityArgs): PendingPoint[] {
  if (!modeTriggersOpportunity(args.mode)) return [];
  const out: PendingPoint[] = [];
  const fired = new Set<string>();

  for (let i = 0; i + 1 < args.path.length; i += 1) {
    const from = args.path[i];
    const to = args.path[i + 1];
    for (const watcher of args.watchers) {
      if (!watcher.canReact || fired.has(watcher.id)) continue;
      const wasThreatened = gridDistance(watcher.position, from) <= watcher.reach;
      if (!wasThreatened || (from.x === to.x && from.y === to.y)) continue;
      if (args.map && !hasLineOfSight(args.map, watcher.position, from)) continue;
      fired.add(watcher.id);
      out.push(
        makePending("opportunity-attack-choice", {
          actor: watcher.id,
          target: undefined,
          label: `${watcher.id} 可进行借机攻击`,
        }),
      );
    }
  }

  return out;
}
