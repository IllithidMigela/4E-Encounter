import { isBloodied } from "./core/rules/hp";
import {evaluateDamage, evaluateNetDamage, applyTempHp} from "./core/rules/damage";
import { effectLine, coverLines } from "./battle/effectLine";
import { effectStatus } from "./battle/auraStatus";
import { readAura } from "./battle/auraSpec";
// 战斗引擎工具：移动路径、距离、射程解析、生命/状态处理、日志
import type { ActiveEffect, AttackOption, Combatant, CombatantStats, ConditionKey, DefenseKey, LogEntry, MovePreview, OngoingDamage, Zone } from "./types";
import { DAMAGE_TYPE_LABEL, DAMAGE_TYPE_ZH } from "./types";

export interface Point {
  x: number;
  y: number;
}

let logSeq = 0;
export function makeLog(
  text: string,
  tone: LogEntry["tone"] = "normal",
  meta?: Partial<Pick<LogEntry, "round" | "turnCid" | "turnName" | "actorId" | "targetIds" | "phase" | "hp" | "act" | "power" | "undo">>,
): LogEntry {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    id: ++logSeq,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
    text,
    tone,
    ...(meta ?? {}),
  };
}

export function fmtMod(v: number): string {
  return v >= 0 ? "+" + v : String(v);
}

/** 切比雪夫距离（含斜向，相邻格 = 1） */
export function gridDistance(a: Point, b: Point): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/** 两枚棋子（左上角 + 各自占地 size）之间的最小切比雪夫距离：对大型棋子取其最近占用格 */
export function tokenDistance(a: Point, sizeA: number, b: Point, sizeB: number): number {
  let best = Infinity;
  for (let ay = 0; ay < sizeA; ay++) {
    for (let ax = 0; ax < sizeA; ax++) {
      for (let by = 0; by < sizeB; by++) {
        for (let bx = 0; bx < sizeB; bx++) {
          const d = gridDistance({ x: a.x + ax, y: a.y + ay }, { x: b.x + bx, y: b.y + by });
          if (d < best) best = d;
        }
      }
    }
  }
  return best;
}

/** 每格移动消耗：困难地形/水域需额外 1 点移动力（进入耗 2），普通格耗 1 */
export function cellCostOf(difficult: Set<string>, water?: Set<string>): (x: number, y: number) => number {
  const diff = difficult ?? new Set<string>();
  const wet = water ?? new Set<string>();
  return (x, y) => (diff.has(x + "," + y) || wet.has(x + "," + y) ? 2 : 1);
}

/** 按棋子移动模式生成每格消耗（P1-1 最小建模）：
 * 飞行=无视困难地形与水域（并可越过深渊）；游泳=水域不额外消耗；普通=困难/水域均耗 2。 */
export function terrainCostFor(
  c: Pick<Combatant, "movementModes">,
  difficult: Set<string>,
  water: Set<string>,
): (x: number, y: number) => number {
  const fly = c.movementModes?.fly === true;
  const swim = c.movementModes?.swim === true;
  return cellCostOf(fly ? new Set<string>() : difficult, fly || swim ? new Set<string>() : water);
}

/** 一段路径的总移动消耗（大型棋子按其占地块内最困难的地形计） */
export function pathMoveCost(path: Point[], costOf: (x: number, y: number) => number, size = 1): number {
  let total = 0;
  for (const p of path) {
    let cell = costOf(p.x, p.y);
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        const c = costOf(p.x + dx, p.y + dy);
        if (c > cell) cell = c;
      }
    }
    total += cell;
  }
  return total;
}

/** 由状态推导实际可用移动力（点）。0 = 完全无法移动（定身/束缚/震慑等）。
 * 迟缓（4E）：速度变为 2（原本更低则不变），不是 -2。 */
export function effectiveMoveLimit(c: Pick<Combatant, "conditions" | "speed" | "effects">): number {
  // P0-6：不能行动的状态（震慑/无助/失去意识/石化/支配）同样无法移动
  if (c.conditions.some((k) => k === "stunned" || k === "helpless" || k === "unconscious" || k === "petrified" || k === "dominated")) {
    return 0;
  }
  // 基础速度先叠加修正（同类加值取高、同源罚值取低，分组相加），再算奔跑 +2、迟缓上限和倒地减半。
  let s = c.speed + effectModifier(c, "speed");
  if (isRunning(c)) s += RUN_SPEED_BONUS;
  if (s <= 0) return 0; // 罚值耗尽移动力时，倒地爬行不补回 1 格
  if (c.conditions.includes("slowed")) s = Math.min(s, 2); // 迟缓：速度变为 2（更低则不变）
  if (c.conditions.includes("prone")) s = Math.max(1, Math.floor(s / 2)); // 倒地：只能爬行，速度减半
  if (c.conditions.includes("grabbed") || c.conditions.includes("immobilized") || c.conditions.includes("restrained")) return 0; // 定身/束缚：无法移动
  return s;
}

export const RUN_SPEED_BONUS = 2;

/** 是否处于奔跑状态：速度 +2、攻击骰 -5、对敌提供战斗优势，至下回合开始 */
export function isRunning(c: Pick<Combatant, "effects">): boolean {
  return (c.effects ?? []).some((e) => e.runSpeed === true);
}

/** MOD-02～04。每项数值独立取高，同名无类型加值和罚值分开比较。
 * KEY-06：同一数值的灵气罚值只取最重一项。普通罚值按来源择重，无来源的逐项相加。 */
export function effectModifier(c: Pick<Combatant, "effects">, key: DefenseKey | "attack" | "damage" | "speed"): number {
  if (!c.effects?.length) return 0;
  let total=0;
  const best = new Map<string, number>();
  for (const e of c.effects) {
    const value = key==="attack" ? e.atkMods : key==="damage" ? e.dmgMods :
      key==="speed" ? e.speedMod : e.defMods?.[key];
    if (!value) continue;
    const type = e.bonusType;
    let group: string | undefined;
    if (value<0 && e.aura) group="auraPenalty";
    else if (value<0 && e.source) group="penalty:"+e.source;
    if (value>0 && (type==="power" || type==="item")) group=type;
    if (value>0 && type==="untyped" && e.source) group="bonus:"+e.source;
    if (!group) total+=value;
    else if (Math.abs(value)>Math.abs(best.get(group) ?? 0)) best.set(group,value);
  }
  for (const value of best.values()) total+=value;
  return total;
}

export function defModOf(c: Pick<Combatant, "effects">, key: DefenseKey): number {
  return effectModifier(c,key);
}

/** 持有者是否对外提供战斗优势（奔跑）：被攻击时攻击方自动获得 +2 */
export function grantsCA(c: Pick<Combatant, "effects">): boolean {
  return (c.effects ?? []).some((e) => e.grantCA === true);
}

/** 棋子所属队伍标识（批 8）：显式 team 优先；召唤兽跟随召出者（沿链上溯）；否则按 kind 兜底
 * （pc→"pc" 玩家队，monster→"monster" 怪物队）。byCid 缺省时召唤兽仅按自身 team 兜底。 */
export function teamOf(c: Pick<Combatant, "team" | "kind" | "summonerCid">, byCid?: Map<string, Combatant>): string {
  if (c.summonerCid && byCid) {
    const origin = c;
    const seen = new Set<string>();
    while (c.summonerCid) {
      // 旧档可能含环，不能按遍历顺序猜测谁是主人。
      if (seen.has(c.summonerCid)) { c = origin; break; }
      seen.add(c.summonerCid);
      const owner = byCid.get(c.summonerCid);
      if (!owner) break;
      c = owner;
    }
  }
  return c.team ?? (c.kind === "pc" ? "pc" : "monster");
}

/** 同队判定（批 8）：同队伍=盟友，不同队伍=敌人（4E 规则）。 */
export function sameTeam(
  a: Pick<Combatant, "team" | "kind" | "summonerCid">,
  b: Pick<Combatant, "team" | "kind" | "summonerCid">,
  byCid?: Map<string, Combatant>,
): boolean {
  return teamOf(a, byCid) === teamOf(b, byCid);
}

/** 斜移时占地扫过的两个外角。只检查实体墙，不把生物当作填满格子的墙。 */
function clipsWallCorner(walls: ReadonlySet<string>, a: Point, b: Point, size: number) {
  if (a.x === b.x || a.y === b.y) return false;
  const frontX = b.x > a.x ? b.x + size - 1 : b.x;
  const frontY = b.y > a.y ? b.y + size - 1 : b.y;
  const backX = b.x > a.x ? a.x : a.x + size - 1;
  const backY = b.y > a.y ? a.y : a.y + size - 1;
  return walls.has(frontX + "," + backY) || walls.has(backX + "," + frontY);
}

/**
 * 按地形消耗寻找移动力预算内的最低消耗路径（8 向）。
 * - 斜向移动不得斜穿障碍（墙）拐角，但可穿过生物（它们不填满格子）；
 * - blocked 为不允许进入的格（障碍 + 他棋占地），walls 为斜穿拐角判定的障碍格。
 * - 返回 cost 为按 costOf 计算的该路径总移动消耗。
 * 无法在移动力预算内到达终点时返回空路径并 limited=true。
 */
export function buildPath(
  start: Point,
  end: Point,
  moveLimit: number,
  cols: number,
  rows: number,
  blockedSet: Set<string>,
  walls?: Set<string>,
  costOf?: (x: number, y: number) => number,
  size = 1,
): { path: Point[]; cost: number; dist: number; limited: boolean } {
  const blocked = blockedSet ?? new Set<string>();
  const wall = walls ?? new Set<string>();
  const edges=walls??blocked;
  const hasEdges=Array.from(edges).some(k=>/^[HVF]/.test(k));
  const empty=new Set<string>();
  const costFn = costOf ?? (() => 1);
  const key = (p: Point) => p.x + "," + p.y;
  const inBounds = (x: number, y: number, s: number) => x >= 0 && y >= 0 && x + s <= cols && y + s <= rows;
  // 把 mover 的 size×size 占地逐格展开，检查每一格是否都不在 blocked 里
  const occupiesBlocked = (ax: number, ay: number): boolean => {
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        if (blocked.has(ax + dx + "," + (ay + dy))) return true;
      }
    }
    return false;
  };

  if (moveLimit <= 0) return { path: [], cost: 0, dist: 0, limited: true };
  if (start.x === end.x && start.y === end.y) return { path: [], cost: 0, dist: 0, limited: false };
  if (!inBounds(end.x, end.y, size) || occupiesBlocked(end.x, end.y)) {
    return { path: [], cost: 0, dist: 0, limited: true };
  }

  const dirs: ReadonlyArray<readonly [number, number]> = [
    [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
  ];
  const parent = new Map<string, Point | null>();
  parent.set(key(start), null);
  // 地形消耗为正整数，按累计消耗分桶，同消耗保持方向顺序。
  const buckets = new Map<number, Point[]>([[0,[start]]]);
  const costs = new Map([[key(start),0]]);
  let found: Point | null = null;
  for (let spent = 0; spent <= Math.min(moveLimit, cols * rows * 2); spent++) {
    for (const cur of buckets.get(spent) ?? []) {
      if (costs.get(key(cur)) !== spent) continue;
      if (cur.x === end.x && cur.y === end.y) { found = cur; break; }
      for (const [dx,dy] of dirs) {
        const np = {x:cur.x + dx,y:cur.y + dy};
        if (!inBounds(np.x,np.y,size) || occupiesBlocked(np.x,np.y)) continue;
        const k = key(np);
        const cost = spent + pathMoveCost([np],costFn,size);
        if (cost > moveLimit || cost >= (costs.get(k) ?? Infinity)) continue;
        if (clipsWallCorner(wall,cur,np,size)) continue;
        if (hasEdges && !validatePath([cur,np],empty,cols,rows,size,edges).ok) continue;
        costs.set(k,cost);
        parent.set(k,cur);
        if (!buckets.has(cost)) buckets.set(cost,[]);
        buckets.get(cost)!.push(np);
      }
    }
    if (found) break;
  }
  if (!found) return { path: [], cost: 0, dist: 0, limited: true };

  const path: Point[] = [];
  let cur: Point | null = found;
  while (cur && (cur.x !== start.x || cur.y !== start.y)) {
    path.unshift(cur);
    cur = parent.get(key(cur)) ?? null;
  }
  return { path, cost: pathMoveCost(path, costFn, size), dist: path.length, limited: false };
}

/** 校验整条移动路径中每个位置的棋子是否合规。
 * 按棋子占地（size×size，左上角为 path[i]）逐格检查越界 / 遇障碍 / 占位；
 * 按棋子体型检查斜向穿角——只有障碍（墙）会围堵拐角，生物不填满格子，斜穿生物合法。
 * 返回第一个非法位置下标及原因；全合规则 ok=true。 */
export function validatePath(
  path: Point[],
  blockedSet: Set<string>,
  cols: number,
  rows: number,
  size = 1,
  walls?: Set<string>,
): { ok: boolean; index: number; reason?: string } {
  const wall = walls ?? blockedSet;
  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    // 整块占地逐格检查
    if(insideEdge(wall,p.x,p.y,size))return {ok:false,index:i,reason:"棋子不能跨墙占格"};
    if (i > 0 && stepCrossesEdge(wall, path[i - 1], p, size)) {
      return { ok: false, index: i, reason: "边框墙体阻挡移动" };
    }
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        const gx = p.x + dx;
        const gy = p.y + dy;
        if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) {
          return { ok: false, index: i, reason: `第 ${i + 1} 步越出地图边界` };
        }
        if (blockedSet.has(gx + "," + gy)) {
          return { ok: false, index: i, reason: `第 ${i + 1} 步经过障碍或被其它棋子占据` };
        }
      }
    }
    if (i > 0 && clipsWallCorner(wall, path[i - 1], p, size)) {
      return { ok: false, index: i, reason: "不可斜穿墙体拐角" };
    }
  }
  return { ok: true, index: -1 };
}

/** 解析射程描述 → 结构化信息。
 * melee/ranged：dist=射程；close（近程爆发/冲击）：dist=半径/尺寸，冲击附带 areaKind=blast；
 * area（区域N爆发M / 范围N）：dist=施法距离，areaSize=爆发半径/冲击尺寸。 */
export interface RangeInfo {
  type: "melee" | "ranged" | "close" | "area" | "none";
  dist: number;
  areaSize?: number;
  areaKind?: "burst" | "blast";
}

export function parseRange(range: string): RangeInfo {
  const r = range ?? "";
  let m: RegExpMatchArray | null;
  // 射程词与数字间可能带空格（新库「远程 10」/「近程爆发 5」），用 \s* 兼容
  m = r.match(/近战\s*(\d+)/);
  if (m) return { type: "melee", dist: parseInt(m[1], 10) };
  m = r.match(/远程\s*(\d+)/);
  if (m) return { type: "ranged", dist: parseInt(m[1], 10) };
  // 射程 N：部分怪物/威能正文用「射程」而非「远程」（如矮人守卫「飞锤 射程 10」）→ 视为远程
  m = r.match(/射程\s*(\d+)/);
  if (m) return { type: "ranged", dist: parseInt(m[1], 10) };
  m = r.match(/近程爆发\s*(\d+)/);
  if (m) return { type: "close", dist: parseInt(m[1], 10) };
  m = r.match(/近程冲击\s*(\d+)|近距喷吐\s*(\d+)/);
  if (m) {
    const d = parseInt(m[1] ?? m[2], 10);
    return { type: "close", dist: d, areaSize: d, areaKind: "blast" };
  }
  m = r.match(/区域\s*(\d+)(?:内)?\s*爆发\s*(\d+)/);
  if (m) return { type: "area", dist: parseInt(m[1], 10), areaSize: parseInt(m[2], 10), areaKind: "burst" };
  m = r.match(/区域\s*(\d+)(?:内)?\s*冲击\s*(\d+)/);
  if (m) return { type: "area", dist: parseInt(m[1], 10), areaSize: parseInt(m[2], 10), areaKind: "blast" };
  m = r.match(/范围\s*(\d+)/);
  if (m) {
    const d = parseInt(m[1], 10);
    return { type: "area", dist: d, areaSize: d, areaKind: "burst" };
  }
  // 纯「区域N」（效果型 zone 威能，monsterParse 射程回退产物）：施法距离 N、覆盖 N 半径爆发
  m = r.match(/区域\s*(\d+)/);
  if (m) {
    const d = parseInt(m[1], 10);
    return { type: "area", dist: d, areaSize: d, areaKind: "burst" };
  }
  return { type: "none", dist: 0 };
}

/** 解析灵气半径「灵气N」：环绕该生物自身、填满 N 格区域；无匹配返回 null */
export function auraRadius(range: string): number | null {
  const m = (range ?? "").match(/灵气\s*(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

/** 按当前生命派生，不改写卡面半径。受伤、治疗、撤回及回合开始共用同一判据。 */
export function currentAuraRadius(holder: Combatant, power: AttackOption): number | null {
  const normal = auraRadius(power.range);
  const radius = power.bloodiedAuraRadius;
  return normal !== null && holder.kind === "monster" && power.kind === "aura" &&
    radius != null && Number.isSafeInteger(radius) && radius > 0 && isBloodied(holder) ? radius : normal;
}

/** 移动和阶段触发共用持有者占地、重伤半径及效果线。 */
export function auraCellsOf(holder:Combatant,power:AttackOption,cols:number,rows:number,blocked?:Set<string>):Set<string> {
  const r=currentAuraRadius(holder,power);
  if (r===null || !holder.pos) return new Set();
  const cells=closeBurstCells(holder.pos,holder.size,r,cols,rows);
  if (blocked?.size) for (const k of cells) {
    const [x,y]=k.split(",").map(Number);
    if (losBlocked(holder.pos,{x,y},blocked,holder.size)) cells.delete(k);
  }
  return cells;
}

/** 按移动者阵营临时合并覆盖格。多个来源重叠仍只计算一次困难地形。 */
export function difficultWithAuras(mover:Combatant,difficult:Set<string>,units:Combatant[],cols:number,rows:number,walls:Set<string>) {
  let result=difficult;
  let teams:Map<string,Combatant>|undefined;
  for (const owner of units) {
    if (owner.kind!=="monster" || !owner.pos || owner.hp<=0 || owner.cid===mover.cid) continue;
    for (const power of owner.attacks??[]) {
      if (power.kind!=="aura" || !power.range || (!power.auraDifficultFor && !power.effectText?.includes("困难地形"))) continue;
      const rule=readAura(power,owner.name);
      if (rule.mode!=="auto" || !rule.difficultFor) continue;
      teams??=new Map(units.map(c=>[c.cid,c]));
      if (sameTeam(owner,mover,teams)!==(rule.difficultFor==="ally")) continue;
      if (result===difficult) result=new Set(difficult);
      for (const cell of auraCellsOf(owner,power,cols,rows,walls)) result.add(cell);
    }
  }
  return result;
}

/** 传入占地左上角和边长，存在任一条畅通线即可。 */
export function losBlocked(a: Point, b: Point, walls: ReadonlySet<string>, sizeA=1, sizeB=1): boolean {
  return !effectLine(a,b,walls,sizeA,sizeB);
}

/** 双方（已放置）距离是否在攻击射程内；返回 null 表示无法判定（有一方未放置或射程无法解析） */
export function rangeStatus(
  rangeStr: string,
  a: Point | null,
  b: Point | null,
  blockedSet?: Set<string>,
  sizeA = 1,
  sizeB = 1,
): { ok: boolean; dist: number; rangeDist: number; label: string; losBlocked?: boolean } | null {
  if (!a || !b) return null;
  const pr = parseRange(rangeStr);
  if (pr.type === "none") return null;
  const gap = tokenDistance(a, sizeA, b, sizeB);
  const blocked = blockedSet ?? new Set<string>();
  // 效果线检查双方整个占地（与地图预览一致；大型棋子左上角≠中心）。
  // P0-11：近战同样要求效果线（墙后目标不能近战）。
  const los = losBlocked(a, b, blocked, sizeA, sizeB);
  const losNote = los ? "（效果线被障碍遮挡）" : "";
  if (pr.type === "melee" || pr.type === "ranged") {
    const ok = gap <= pr.dist;
    const kind = pr.type === "melee" ? "近战" : "远程";
    return { ok, dist: gap, rangeDist: pr.dist, label: `${kind}范围 ${pr.dist} 格，双方距离 ${gap} 格${losNote}`, losBlocked: los };
  }
  // 爆发/喷吐/范围：以目标为中心 N 格，攻击者须在射程内
  const ok = gap <= pr.dist;
  return { ok, dist: gap, rangeDist: pr.dist, label: `范围 ${pr.dist} 格，双方距离 ${gap} 格${losNote}`, losBlocked: los };
}

/** 伤害修正管线参数 */
export interface DamageOpts {
  halfAfterMods?:boolean;
  /** 伤害类型（标准键或中文原文；缺省 = 无类型） */
  type?: string;
  /** 是否可被抗力/易伤/免疫/减半修正（默认 true；关闭「伤害修正自动应用」时传 true） */
  noMod?: boolean;
  /** 攻击者侧虚弱（P0-1）：仅「该攻击者造成的攻击伤害」减半。
   * 持续伤害/灵气伤害/环境伤害不传此值，因此不会被目标或来源的虚弱误伤。 */
  weakened?: boolean;
}

/** 伤害结算明细（供日志/结算条展示修正过程） */
export interface DamageResult {
  halfAfterMods?:boolean;
  /** 原始伤害 */
  raw: number;
  /** 免疫短路（实际伤害 0） */
  immune: boolean;
  /** 被抗力削减的量 */
  resisted: number;
  /** 易伤额外伤害 */
  vulnBonus: number;
  /** 虚弱（weakened）减半 */
  weakenedHalf: boolean;
  /** 虚体（insubstantial）减半 */
  insubHalf: boolean;
  /** 实际扣除的生命值（临时生命吸收前） */
  actual: number;
  /** 临时生命吸收量 */
  absorbed: number;
}

/** 伤害类型归一化：中文/英文 → 标准键（DAMAGE_TYPE_ZH）；无法识别返回 undefined（无类型） */
export function normalizeDamageType(type?: string): string | undefined {
  if (!type) return undefined;
  const t = type.trim();
  if (!t) return undefined;
  if (DAMAGE_TYPE_ZH[t]) return DAMAGE_TYPE_ZH[t];
  return t; // 已是标准键或未知名词，原样返回
}

/** 同一伤害包用 + 连接类型。不同伤害包仍逐包结算，斜线等含义不明的名称原样保留。 */
export function damageTypesOf(value?: string): string[] {
  const parts = value?.split(/[+＋]/).map(normalizeDamageType) ?? [];
  return [...new Set(parts.filter((t): t is string => !!t))];
}

export function computeDamage(c: Pick<Combatant, "resistances" | "vulnerabilities" | "immunities" | "insubstantial">, amount: number, opts?: DamageOpts): DamageResult {
  const immunities = c.immunities?.map(k =>
    k === "全部" || k === "所有" ? "all" : normalizeDamageType(k) ?? k);
  const types=damageTypesOf(opts?.type);
  // DMG-06 单类型抗力与易伤先抵消。自定义类型和未决的复合修正沿用原裁决。
  const evaluate=types.length===0 || (types.length===1 && (types[0]==="untyped" ||
    Object.hasOwn(DAMAGE_TYPE_LABEL,types[0]))) ? evaluateNetDamage : evaluateDamage;
  const result = evaluate({
    resistances: c.resistances, vulnerabilities: c.vulnerabilities,
    immunities, insubstantial: c.insubstantial,
  }, {
    amount, types, noMod: opts?.noMod,
    attackerWeakened: opts?.weakened,
  });
  const half = opts?.halfAfterMods && !result.immune;
  return {
    raw: result.raw, immune: result.immune, resisted: result.resisted,
    vulnBonus: result.vulnBonus, weakenedHalf: result.halvedWeakened,
    insubHalf: result.halvedInsubstantial, absorbed: 0,
    actual: half ? Math.floor(result.afterMods / 2) : result.afterMods,
    ...(half ? {halfAfterMods: true} : {}),
  };
}

/** 造成伤害并返回完整结算明细（B1/B4：界面/日志与实扣共用同一结果）。 */
export function dealDamageDetailed(c: Combatant, amount: number, opts?: DamageOpts): { dealt: number; result: DamageResult } {
  const r = computeDamage(c, amount, opts);
  const next = applyTempHp(c, r.actual);
  const dmg = r.actual - next.absorbed;
  c.tempHp = next.tempHp;
  c.hp = next.hp;
  r.absorbed = next.absorbed;
  if (c.kind !== "pc") c.hp = Math.max(0, c.hp); // 怪物 HP=0 直接死亡
  syncBloodied(c);
  syncDying(c);
  return { dealt: dmg, result: r };
}

/** 造成伤害：先按伤害修正管线计算，再扣临时生命（临时生命只吸收一次、不累加），再扣生命。
 * PC 生命允许为负（到 -重伤值死亡）；怪物生命不进入负数（HP=0 即死）。
 * 《万律书》濒死与死亡：额外伤害继续降低生命，不等于死亡豁免失败。
 * 自动打上/移除「重伤」「濒死」。返回实际打到生命值的伤害（临时生命吸收的部分不计入，供日志显示吸收量）。 */
export function dealDamage(c: Combatant, amount: number, opts?: DamageOpts): number {
  return dealDamageDetailed(c, amount, opts).dealt;
}

export const ongoingGroup=(od:OngoingDamage)=>JSON.stringify(["ongoing",od.sourceId,od.type]);

/** 只移除与本条持续伤害绑定的期限，不影响其他来源的同名状态。 */
export function clearLinkedCondition(c:Combatant,od:OngoingDamage) {
  const key=od.linkedCondition;
  if (!key || !c.condUntil?.[key]) return;
  const entries=deadlineList(c.condUntil[key]!);
  const remaining=entries.filter(d=>d.saveGroup!==ongoingGroup(od));
  if (remaining.length===entries.length) return;
  c.condUntil={...c.condUntil};
  if (remaining.length) c.condUntil[key]=packDeadlines(remaining);
  else {
    delete c.condUntil[key];
    c.conditions=c.conditions.filter(k=>k!==key);
  }
  if (key==="grabbed") Object.assign(c,syncGrabDamage(c));
}

/** 追加持续伤害：同类型取最高（不同类型各自生效）；saveOn 缺省 end（豁免终止） */
export function addOngoingDamage(c: Combatant, od: OngoingDamage): void {
  const list = [...(c.ongoingDamage ?? [])];
  const typeKey = normalizeDamageType(od.type) ?? "none";
  const idx = list.findIndex((x) => (normalizeDamageType(x.type) ?? "none") === typeKey);
  if (idx >= 0) {
    if (od.value < list[idx].value || (od.value===list[idx].value && (!od.linkedCondition || list[idx].linkedCondition))) return;
    clearLinkedCondition(c,list[idx]);
    od = list[idx] = { ...od, type: list[idx].type };
  } else {
    list.push({ ...od, saveOn: od.saveOn ?? "end" });
  }
  c.ongoingDamage = list;
  const key=od.linkedCondition;
  if (key) {
    const old=c.conditions.includes(key)?c.condUntil?.[key]??{at:"end",manualRemoval:true} as const:undefined;
    if (!old) c.conditions=[...c.conditions,key];
    c.condUntil={...c.condUntil,[key]:mergeDeadline(old,{at:od.saveOn==="grabEnd"?"end":od.saveOn,manualRemoval:true,
      appliedBy:od.sourceId,dur:"与持续伤害共同豁免终止",...od.grabDeadline,saveGroup:ongoingGroup(od)})};
  }
}

// ---------- 批 6d：灵气状态（auraCondition）到期管理 ----------

/** 统一构造 condUntil 到期条目（单一事实来源）：把「时长文本」映射为边界（at 按是否含「开始」推导 + 可选来源）。
 * 无 dur / source / saveOn 时返回 undefined（不生成到期条目，供无时长、需手动清除的状态）。
 * saveOn：豁免终止（P0-5）——带此标记的条目只由豁免结果清除，不由时间边界清除。 */
export function condUntilOf(
  dur?: string,
  source?: string,
  saveOn?: "end" | "start",
): NonNullable<Combatant["condUntil"]>[ConditionKey] | undefined {
  if (!dur && !source && !saveOn) return undefined;
  return {
    at: dur && dur.includes("开始") ? ("start" as const) : ("end" as const),
    ...(dur ? { dur } : {}),
    ...(source ? { source } : {}),
    ...(saveOn ? { saveOn } : {}),
  } as NonNullable<Combatant["condUntil"]>[ConditionKey];
}

/** 施加灵气回合触发状态：加入 conditions 并记录到期边界 condUntil（不突变入参，返回新副本）。
 * opts.source=持有者 cid（「直到该X下回合…」持有者锚定；缺省=目标自身锚定）；
 * opts.phase=1 下一次边界到期 / 2 跳过下一次边界（「直到其下回合结束」施加于回合开始时，当前回合结束不算「下回合」）。 */
export function applyAuraCondition(
  c: Combatant,
  condition: ConditionKey,
  expires: "start" | "end",
  opts?: { source?: string; phase?: 1 | 2; note?: string },
): Combatant {
  const conditions = c.conditions.includes(condition) ? c.conditions : [...c.conditions, condition];
  const condUntil = { ...(c.condUntil ?? {}) } as NonNullable<Combatant["condUntil"]>;
  condUntil[condition] = mergeDeadline(condUntil[condition], {
    at: expires,
    ...(opts?.source ? { source: opts.source } : {}),
    ...(opts?.phase ? { phase: opts.phase } : {}),
  });
  return { ...c, conditions, condUntil };
}

type Deadline = NonNullable<NonNullable<Combatant["condUntil"]>[ConditionKey]>;

function deadlineList({parallel = [], ...first}: Deadline) {
  return [first, ...parallel];
}

function packDeadlines([first, ...parallel]: ReturnType<typeof deadlineList>): Deadline | undefined {
  return first && (parallel.length ? {...first, parallel} : first);
}

/** DUR-05：状态只显示一次。保留独立来源，豁免或手动条目放在首位供原操作读写。 */
export function mergeDeadline(old: Deadline | undefined, incoming: Deadline): Deadline {
  if (!old) return incoming;
  const previous = deadlineList(old);
  if (incoming.sharedSave && (!old.saveOn || old.sharedSave))
    return packDeadlines([incoming,...previous.filter(d=>d.saveGroup!==incoming.saveGroup)])!;
  if (incoming.saveGroup)
    return packDeadlines([...previous.filter(d=>d.saveGroup!==incoming.saveGroup),incoming])!;
  if (incoming.untilNonAdjacentStart) {
    return packDeadlines([...previous.filter(d=>!d.untilNonAdjacentStart || d.appliedBy!==incoming.appliedBy),incoming])!;
  }
  if (incoming.untilSourceEnd) {
    return packDeadlines([...previous.filter(d => !d.untilSourceEnd || d.source !== incoming.source), incoming])!;
  }
  if (incoming.untilTargetEnd || incoming.untilGrabEnd) {
    const kind=incoming.untilTargetEnd?"untilTargetEnd":"untilGrabEnd";
    return packDeadlines([...previous.filter(d=>!d[kind] || d.appliedBy!==incoming.appliedBy),incoming])!;
  }
  const fixed = previous.filter(d => d.untilSourceEnd || d.untilTargetEnd || d.untilGrabEnd || d.saveGroup || d.untilNonAdjacentStart);
  return fixed.length ? {...incoming, parallel:fixed} : incoming;
}

export function removeSavedCondition(until: NonNullable<Combatant["condUntil"]>, k: ConditionKey, group?:string) {
  const meta=until[k];
  if (!meta) return;
  const remaining = packDeadlines(group ? deadlineList(meta).filter(d=>d.saveGroup!==group) : meta.parallel ?? []);
  if (remaining) until[k] = remaining;
  else delete until[k];
}

export function grabbedBy(c:Combatant,sourceId?:string) {
  const meta=c.condUntil?.grabbed;
  return !!sourceId && c.conditions.includes("grabbed") && !!meta && deadlineList(meta).some(d=>d.appliedBy===sourceId);
}

/** 擒抱是期限的依据。共同豁免按组核对，依赖已有擒抱的状态和伤害只认同一擒抱者。 */
export function syncGrabDamage(c:Combatant):Combatant {
  let next=c;
  for (const k of Object.keys(c.condUntil??{}) as ConditionKey[]) {
    const meta=c.condUntil?.[k];
    if (!meta || !(meta.untilGrabEnd || meta.parallel?.some(d=>d.untilGrabEnd))) continue;
    const entries=deadlineList(meta);
    const kept=entries.filter(d=>!d.untilGrabEnd || grabbedBy(c,d.appliedBy));
    if (kept.length===entries.length) continue;
    const condUntil={...next.condUntil};
    if (kept.length) condUntil[k]=packDeadlines(kept);
    else delete condUntil[k];
    const active=kept.length || c.effects?.some(e=>effectStatus(e)===k);
    next={...next,condUntil,conditions:active?next.conditions:next.conditions.filter(v=>v!==k)};
  }
  const ongoingDamage=c.ongoingDamage?.filter(d=>{
    if (d.linkedCondition!=="grabbed") return d.saveOn!=="grabEnd" || grabbedBy(c,d.sourceId);
    const meta=c.condUntil?.grabbed;
    return c.conditions.includes("grabbed") && !!meta && deadlineList(meta).some(e=>e.saveGroup===ongoingGroup(d));
  });
  return ongoingDamage?.length===c.ongoingDamage?.length ? next : {...next,ongoingDamage};
}

/** 按擒抱者实例移除对应的期限。 */
export function releaseGrab(c:Combatant,sourceId:string):Combatant {
  const meta=c.condUntil?.grabbed;
  if (!meta || !c.conditions.includes("grabbed")) return c;
  const entries=deadlineList(meta);
  const remaining=entries.filter(d=>d.appliedBy!==sourceId);
  if (remaining.length===entries.length) return c;
  const condUntil={...c.condUntil};
  if (remaining.length) condUntil.grabbed=packDeadlines(remaining);
  else delete condUntil.grabbed;
  return syncGrabDamage({...c,condUntil,conditions:condUntil.grabbed?c.conditions:c.conditions.filter(k=>k!=="grabbed")});
}

/** 检定总值由 DM 提供。无明确 DC 不推算，沿用手动解除。 */
export function escapeGrab(c:Combatant,total:number):Combatant {
  const meta=c.condUntil?.grabbed;
  if (!meta?.escapeDC || !meta.appliedBy || !Number.isSafeInteger(total) || total<meta.escapeDC) return c;
  return releaseGrab(c,meta.appliedBy);
}

/** 回合边界清理 condUntil 状态：actor 为当前行动者（正在开始/结束回合的棋子），at=start 由 runTurnStart 调、at=end 由 runTurnEnd 调。
 * 锚定判定：持有者锚定（source）→ 当前行动者即持有者时到期；目标锚定 → 当前行动者即该棋子时到期。
 * phase=2 → 本次边界跳过（改为 1），下次边界再清；phase=1/缺省 → 移除状态与记录。返回新副本数组。 */
export function clearExpiredAuraConditions(combatants: Combatant[], actorCid: string, at: "start" | "end"): Combatant[] {
  return combatants.map((c) => {
    const until = c.condUntil;
    if (!until || Object.keys(until).length === 0) return c;
    let changed = false;
    const next = { ...until } as NonNullable<Combatant["condUntil"]>;
    for (const [key, meta] of Object.entries(until)) {
      const cond = key as ConditionKey;
      const entries = deadlineList(meta);
      const matches = (d: Deadline) => {
        if (d.saveOn || d.manualRemoval || d.at!==at || (d.source || c.cid)!==actorCid) return false;
        if (!d.untilNonAdjacentStart) return true;
        const source=combatants.find(unit=>unit.cid===d.appliedBy);
        return !!source?.pos && !!c.pos && tokenDistance(source.pos,source.size,c.pos,c.size)!==1;
      };
      if (!entries.some(matches)) continue;
      changed = true;
      const remaining = packDeadlines(entries.flatMap(d => !matches(d) ? [d] :
        d.phase === 2 ? [{...d, phase:1 as const}] : []));
      if (remaining) next[cond] = remaining;
      else delete next[cond];
    }
    if (!changed) return c;
    const conditions = c.conditions.filter((k) => !until[k] || next[k] !== undefined);
    return syncGrabDamage({ ...c, conditions, condUntil: next });
  });
}

/** 临时生命值取最高（不累加；休息清空随批 3） */
export function setTempHp(c: Combatant, amount: number): void {
  c.tempHp = Math.max(c.tempHp, Math.max(0, amount));
}

/** 回复生命：最多回到上限，自动移除重伤/濒死。
 * 濒死者先视为 0 再治疗（负数生命不计入治疗收益）；死亡豁免失败累计到短休息或长休息。 */
export function heal(c: Combatant, amount: number): void {
  c.hp = Math.min(c.maxHp, Math.max(0, c.hp) + Math.max(0, amount));
  syncBloodied(c);
  syncDying(c);
}

/** 使用回复力：扣 1 次回复力 + surgeValue 生命（仅 pc） */
export function useSurge(c: Combatant): boolean {
  if (c.surgesLeft === undefined || c.surgesLeft <= 0) return false;
  c.surgesLeft -= 1;
  heal(c, c.surgeValue);
  return true;
}

/** 角色卡属性同步时保留场上剩余回复力；旧棋子缺少该字段时才采用卡片记录或新上限。 */
export function remainingSurgesForStats(
  current: Pick<CombatantStats, "surgesLeft">,
  stats: Pick<CombatantStats, "surges" | "surgesLeft">,
): number | undefined {
  const remaining = current.surgesLeft ?? stats.surgesLeft ?? stats.surges;
  if (remaining === undefined) return undefined;
  return Math.max(0, Math.min(remaining, stats.surges ?? remaining));
}

// ---------- 批 3-3b：效果挂载与基础动作辅助 ----------

/**
 * DM 手动挂载效果（按 label 附加）：与流程结算的 resolve.applyEffectToCombatant 是两条独立写入路径，边界约定：
 * - 流程结算（攻击/灵气/zone 命中后）走 `applyEffectToCombatant`，按 EffectApplyTarget 合并、同 label 去重、随 condUntil/回合边界统一到期清理；
 * - 手动挂载（详情页「添加效果」/ DM 需求）走本函数，仅按 label 去重，不写 condUntil —— 到期清理由 DM 决定。
 * 两者对同 label 采用一致的「新值替换旧值」去重语义；手动挂载不参与流程内的自动到期清除时间点。
 */
export function addEffect(c: Combatant, effect: ActiveEffect): Combatant {
  const list = (c.effects ?? []).filter((e) => e.label !== effect.label);
  return { ...c, effects: [...list, effect] };
}

/** 按 label 移除效果（返回新副本） */
export function removeEffect(c: Combatant, label: string): Combatant {
  return { ...c, effects: (c.effects ?? []).filter((e) => e.label !== label) };
}

/** 回合开始清理：移除「直到下回合开始」的效果（奔跑/全防御/回气等，轮到自身时解除） */
export function clearTurnStartEffects(c: Combatant): Combatant {
  const effects = (c.effects ?? []).filter((e) => !e.untilNextTurn);
  return effects.length === (c.effects ?? []).length ? c : { ...c, effects };
}

// ---------- 批 3-3c：威能频率分类与休息 ----------

/** 威能频率分类：atwill=随意不限 / encounter=遭遇（每遭遇N次）/ daily=每日 / recharge=充能（条件重掷）/ aura=灵气（自动） */
export type PowerFreqKind = "atwill" | "encounter" | "daily" | "recharge" | "aura";

export function freqKindOf(freq: string | undefined): PowerFreqKind {
  if (!freq) return "atwill";
  if (/^灵气/.test(freq)) return "aura";
  if (/充能/.test(freq)) return "recharge";
  if (/每日/.test(freq)) return "daily";
  if (/遭遇/.test(freq)) return "encounter";
  return "atwill";
}

/** 遭遇威能次数上限：每遭遇N次 → N（缺省 1） */
export function freqLimitOf(freq: string | undefined): number {
  const m = /每遭遇(\d+)次/.exec(freq ?? "");
  return m ? parseInt(m[1], 10) : 1;
}

/** 频率中文展示（徽标短标签）：随意/遭遇/每日/充能/灵气 */
export function freqShortLabel(freq: string | undefined): string | null {
  const k = freqKindOf(freq);
  if (k === "atwill") return freq?.includes("每轮一次") ? "每轮一次" : null;
  if (k === "aura") return "灵气";
  if (k === "recharge") return "充能";
  return k === "encounter" ? "遭遇" : "每日";
}

/**
 * 短休息（批 3-3c）：保留剩余回复力、遭遇/充能威能重置、回气与行动点本回合标记重置、临时生命清空、死亡豁免失败清零。
 * 不自动回血（玩家用「治疗回复力」自行花回复力）。纯函数，不突变入参。
 */
export function shortRest(c: Combatant): Combatant {
  const next: Combatant = {
    ...c,
    secondWindUsed: false,
    apUsedThisRound: false,
    deathSaveFails: 0,
    tempHp: 0,
  };
  const uses = c.powerUses ? { ...c.powerUses } : undefined;
  if (uses) {
    for (const a of c.attacks ?? []) {
      const k = freqKindOf(a.freq);
      if (k === "encounter" || k === "recharge") delete uses[a.key];
    }
    next.powerUses = uses;
  }
  return next;
}

/** 长休息（批 3-3c）：短休息全部效果 + 生命回满 + 行动点恢复 1 + 每日威能/全部使用标记重置 */
export function longRest(c: Combatant): Combatant {
  const next = shortRest(c);
  next.hp = next.maxHp;
  next.surgesLeft=c.surges??c.surgesLeft;
  syncBloodied(next);
  syncDying(next);
  next.actionPoints = 1;
  next.powerUses = undefined;
  return next;
}

/**
 * 基本攻击威能：优先取攻击列表里名字含「基本攻击」的条目（近战优先），
 * 找不到则合成默认条目（攻加/伤害取攻击列表首个近战威能，否则 0 / 1d8，DM 可在结算条手调）。
 */
export function basicAttackOf(c: Pick<Combatant, "attacks">): AttackOption {
  const attacks = (c.attacks ?? []).filter(a=>!a.triggerAction && !a.usageReview && !a.charge && !a.shiftBefore && (!a.monsterSource || a.kind === "standard"));
  const named = attacks.filter((a) => a.name.includes("基本攻击") || a.name.includes("基本近战") || a.name.includes("基本远程"));
  const melee = attacks.find(a=>a.monsterSource && a.basicMode==="melee") ?? named.find((a) => a.range.startsWith("近战")) ?? named[0];
  if (melee) return melee;
  const ref = attacks.find((a) => a.range.startsWith("近战"));
  const rule=ref?.damageReplacement;
  if (ref?.requirements || ref?.otherDamage || ref?.criticalReview ||
      (rule && "ifBattle" in rule && rule.ifBattle.kind==="attackMode")) return ref;
  return {
    key: "es-act-basic",
    name: "基本攻击",
    kind: "standard",
    range: ref?.range ?? "近战1",
    target: "一个生物",
    attack: ref?.attack ?? 0,
    defense: "ac",
    damageExpr: ref?.damageExpr ?? "1d8",
    effectText: "基本攻击",
    coverage: "fully",
  };
}

/** 冲锋攻击条目（合成：近战基本攻击；冲锋移动后由 Charge 流程落子再结算） */
export function chargeAttackOf(c: Pick<Combatant, "attacks"|"char"|"level">,rush=false): AttackOption {
  if(rush){
    const str=c.char?.abilities?.["力量"];
    const bonus=str===undefined?0:Math.floor((str-10)/2)+Math.floor((c.level??0)/2);
    return {...rushAttackOf(c),chargeRush:true,key:"es-act-charge",name:"冲锋冲撞（+1）",attack:bonus+1,
      effectText:(str===undefined?"请手填力量攻击加值（含冲锋 +1）。":"")+"命中：推离目标 1 格，快步进入腾出的空间。"};
  }
  const melee=(c.attacks??[]).filter(a=>a.range.startsWith("近战"));
  const b=melee.find(x=>x.key==="basic-melee")??basicAttackOf({attacks:melee});
  return { ...b, key:"es-act-charge", name:"冲锋攻击（+1）", kind:"standard",
    range:parseRange(b.range).type==="melee"?b.range:"近战1", attack:(b.attack??0)+1, target:"一个生物",
    ...(b.bloodiedAttack!==undefined?{bloodiedAttack:b.bloodiedAttack+1}:{}),coverage:b.coverage??"fully" };
}

/** 冲撞攻击条目（合成：力量 vs 强韧，命中推离 1 格；攻加默认 0 由 DM 在结算条手调） */
export function rushAttackOf(c: Pick<Combatant, "attacks">): AttackOption {
  const ref = (c.attacks ?? []).find((a) => a.range.startsWith("近战") && a.attack !== null);
  return {
    key: "es-act-rush",
    name: "冲撞",
    kind: "standard",
    range: "近战1",
    target: "一个生物",
    attack: ref?.attack ?? 0,
    defense: "fort",
    damageExpr: "",
    effectText: "命中：将目标推离 1 格。",
    effectSpecs: [{ kind: "push", value: 1, raw: "命中：将目标推离 1 格。" }],
    coverage: "fully",
  };
}

/**
 * 冲锋路径：从 start 到目标近战触及范围的可通行最短路径。
 * 规则：移动至多速度格；每格都必须使该生物离目标更近；离起始位置至少 2 格。
 * 返回 null = 无法冲锋（无合法路径 / 目标已在邻接 / 超过速度 / 不满足每格更近）。
 */
export function chargePathOf(
  start: Point,
  target: Point,
  targetSize: number,
  speed: number,
  cols: number,
  rows: number,
  blockedSet: Set<string>,
  walls: Set<string>,
  costOf: (x: number, y: number) => number,
  moverSize = 1,
  reach = 1,
  occupied:ReadonlySet<string> = new Set(),
): { path: Point[]; cost: number } | null {
  // 每层向目标靠近一格。同一落点只保留耗费最少的路径。
  type Route={path:Point[];cost:number};
  const distance=(p:Point)=>tokenDistance(p,moverSize,target,targetSize);
  const dests=new Set(occupied);
  if(distance(start)>speed+reach || speed<2)return null;
  let layer:Route[]=[{path:[],cost:0}];
  while(layer.length){
    const next=new Map<string,Route>();
    let best:Route|undefined;
    for(const route of layer){
      const from=route.path.at(-1)??start;
      for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]){
        const to={x:from.x+dx,y:from.y+dy};
        const d=distance(to);
        if(d<1 || d>=distance(from) || !validatePath([from,to],blockedSet,cols,rows,moverSize,walls).ok)continue;
        const cost=route.cost+pathMoveCost([to],costOf,moverSize);
        const key=to.x+","+to.y;
        if(cost>speed || (next.get(key)?.cost??Infinity)<=cost)continue;
        const candidate={path:[...route.path,to],cost};
        next.set(key,candidate);
        if(d<=reach && Math.max(Math.abs(to.x-start.x),Math.abs(to.y-start.y))>=2 &&
          validatePath([to],dests,cols,rows,moverSize,walls).ok &&
          !losBlocked(to,target,walls,moverSize,targetSize) && (!best || cost<best.cost))best=candidate;
      }
    }
    if(best)return best;
    layer=[...next.values()];
  }
  return null;
}

export function planCharge(actor:Combatant,target:Combatant,all:Combatant[],cols:number,rows:number,
  walls:Set<string>,chasm:Set<string>,difficult:Set<string>,water:Set<string>,attack=chargeAttackOf(actor)){
  if(!actor.pos || !target.pos || actor.cid===target.cid)return null;
  const blocked=new Set(walls),occupied=new Set<string>();
  if(!actor.movementModes?.fly)for(const cell of chasm)blocked.add(cell);
  const byId=new Map(all.map(c=>[c.cid,c]));
  for(const c of all){
    if(!c.pos || isDead(c) || c.cid===actor.cid)continue;
    const enemy=!sameTeam(actor,c,byId);
    for(let x=c.pos.x;x<c.pos.x+c.size;x++)for(let y=c.pos.y;y<c.pos.y+c.size;y++){
      const key=x+","+y;
      occupied.add(key);
      if(enemy)blocked.add(key);
    }
  }
  const range=parseRange(attack.range);
  if(range.type!=="melee")return null;
  return chargePathOf(actor.pos,target.pos,target.size,effectiveMoveLimit(actor),cols,rows,blocked,walls,
    terrainCostFor(actor,difficultWithAuras(actor,difficult,all,cols,rows,walls),water),actor.size,range.dist,occupied);
}

/** 冲撞后，寻找一步可进入的被推者原占地。 */
export function rushShift(actor:Combatant,victim:Combatant,to:Point,all:Combatant[],cols:number,rows:number,walls:Set<string>,terrain:Set<string>){
  if(!actor.pos || !victim.pos || !effectiveMoveLimit(actor))return;
  terrain=difficultWithAuras(actor,terrain,all,cols,rows,walls);
  for(let y=actor.pos.y-1;y<=actor.pos.y+1;y++)for(let x=actor.pos.x-1;x<=actor.pos.x+1;x++){
    const p={x,y};
    if(tokenDistance(p,actor.size,victim.pos,victim.size)!==0 ||
      tokenDistance(p,actor.size,to,victim.size)===0 ||
      !validatePath([actor.pos,p],walls,cols,rows,actor.size,walls).ok ||
      !validatePath([p],terrain,cols,rows,actor.size,walls).ok)continue;
    if(!all.some(c=>!isDead(c) && c.cid!==actor.cid && c.cid!==victim.cid && c.pos && !tokenDistance(p,actor.size,c.pos,c.size)))return p;
  }
}

/** 根据当前 HP 与重伤线同步「重伤」状态 */
export function syncBloodied(c: Combatant): void {
  if (c.hp<=0 && c.effects?.some(e=>e.form?.ends.includes("zeroHp")))
    c.effects=c.effects.filter(e=>!e.form?.ends.includes("zeroHp"));
  if (c.hp > 0 && isBloodied(c)) {
    if (!c.conditions.includes("bloodied")) c.conditions = [...c.conditions,"bloodied"];
  } else {
    c.conditions = c.conditions.filter((x) => x !== "bloodied");
  }
}

/** 根据当前 HP 同步「濒死」状态（批 3-3c）：
 * - 怪物 HP=0 直接死亡（不进入濒死/死亡豁免流程，仅 HP 显示 0）；
 * - PC HP≤0 时自动打上 濒死+失去意识+无助+倒地，回复后移除（倒地保留，需起身）。 */
export function syncDying(c: Combatant): void {
  if (c.kind !== "pc") return;
  if (c.hp <= 0) {
    for (const k of ["dying", "unconscious", "helpless", "prone"] as const) {
      if (!c.conditions.includes(k)) c.conditions = [...c.conditions,k];
    }
  } else {
    c.conditions = c.conditions.filter((x) => x !== "dying" && x !== "unconscious" && x !== "helpless");
  }
}

/** 是否已死亡：PC 生命 ≤ -重伤值；怪物生命 ≤ 0（批 3-3c） */
export function isDead(c: Pick<Combatant, "kind" | "hp" | "bloodied">): boolean {
  return c.kind === "pc" ? c.hp <= -c.bloodied : c.hp <= 0;
}

/** 是否召唤兽（批 4-4a-2）：先攻行「和召出者一样」/ 标题含「召唤生物」标记的怪物；可绑定召出者、解除/死亡自动移除 */
export function isSummoned(c: Pick<Combatant, "summoned">): boolean {
  return c.summoned === true;
}

/** 已绑定召出者的召唤兽：返回召出者名字（未绑定返回 undefined） */
export function summonerNameOf(c: Pick<Combatant, "summonerCid">, all: Combatant[]): string | undefined {
  return c.summonerCid ? all.find((x) => x.cid === c.summonerCid)?.name : undefined;
}

export function toggleCondition(c: Combatant, key: ConditionKey): void {
  if (key === "bloodied") return; // 重伤为自动派生
  c.conditions = c.conditions.includes(key)
    ? c.conditions.filter((x) => x !== key)
    : [...c.conditions, key];
  if (key==="grabbed" && !c.conditions.includes(key)) {
    c.condUntil={...c.condUntil};
    delete c.condUntil.grabbed;
    Object.assign(c,syncGrabDamage(c));
  }
}

export function defenseOf(c: Combatant, key: DefenseKey): number {
  return c[key];
}

export const DEFENSE_LABEL_SHORT: Record<DefenseKey, string> = {
  ac: "AC",
  fort: "强韧",
  ref: "反射",
  will: "意志",
};

/** 生成一个稳定的本地 id */
let idSeq = 0;
export function nextCid(): string {
  return "c" + Date.now().toString(36) + (idSeq++).toString(36);
}

export function makeMovePreview(cid: string, path: Point[], dist: number, limited: boolean): MovePreview {
  return { cid, path, dist, limited };
}

/** 圆点序列（回合指示）复用 */
export function initials(name: string): string {
  const s = name.trim();
  return s ? s.slice(0, 2) : "?";
}

// ---------- 瞄准/范围可视化辅助 ----------

/** 矩形区域内的格子集合（含边界） */
export function cellsInRect(rect: { x: number; y: number; w: number; h: number }): Set<string> {
  const out = new Set<string>();
  for (let dy = 0; dy < rect.h; dy++) {
    for (let dx = 0; dx < rect.w; dx++) out.add(rect.x + dx + "," + (rect.y + dy));
  }
  return out;
}

/** 近战触及范围：攻击者占地外围 N 格（切比雪夫距离 1..dist，不含自身占地） */
export function reachCells(a: Point, size: number, dist: number, cols: number, rows: number): Set<string> {
  const out = new Set<string>();
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      let d = Infinity;
      for (let ay = 0; ay < size; ay++) {
        for (let ax = 0; ax < size; ax++) {
          d = Math.min(d, gridDistance({ x: a.x + ax, y: a.y + ay }, { x, y }));
        }
      }
      if (d >= 1 && d <= dist) out.add(x + "," + y);
    }
  }
  return out;
}

/** 爆发/范围区域：以 center 为中心、半径 radius 的正方形格集（切比雪夫距离 ≤ radius） */
export function burstCells(center: Point, radius: number, cols: number, rows: number): Set<string> {
  const out = new Set<string>();
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = center.x + dx;
      const y = center.y + dy;
      if (x >= 0 && y >= 0 && x < cols && y < rows) out.add(x + "," + y);
    }
  }
  return out;
}

/** 近程冲击：把 N×N 正方形放在攻击者（取左上格）点击方向的相邻侧。
 * 万律书：冲击必须与起始格（使用者空间）相邻，即垂直于主轴的偏移须与使用者占地重叠。
 * 返回 null 表示超出地图或无相邻放置位置。 */
export function blastSquare(
  a: Point,
  size: number,
  n: number,
  click: Point,
  cols: number,
  rows: number,
): { x: number; y: number; w: number; h: number } | null {
  const ax = a.x;
  const ay = a.y;
  const bx = ax + size - 1;
  const by = ay + size - 1;
  const acx = ax + (size - 1) / 2;
  const acy = ay + (size - 1) / 2;
  const dx = click.x - acx;
  const dy = click.y - acy;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  if (Math.abs(dx) >= Math.abs(dy)) {
    // 左右放置：x 紧贴攻击者占地，y 限定在与占地重叠的条带内（保证相邻）
    const x0 = dx > 0 ? bx + 1 : ax - n;
    if (x0 < 0 || x0 + n > cols) return null;
    const yLo = Math.max(0, ay - n + 1);
    const yHi = Math.min(rows - n, by);
    if (yLo > yHi) return null;
    const y0 = clamp(click.y - Math.floor(n / 2), yLo, yHi);
    return { x: x0, y: y0, w: n, h: n };
  }
  // 上下放置：y 紧贴攻击者占地，x 限定在与占地重叠的条带内（保证相邻）
  const y0 = dy > 0 ? by + 1 : ay - n;
  if (y0 < 0 || y0 + n > rows) return null;
  const xLo = Math.max(0, ax - n + 1);
  const xHi = Math.min(cols - n, bx);
  if (xLo > xHi) return null;
  const x0 = clamp(click.x - Math.floor(n / 2), xLo, xHi);
  return { x: x0, y: y0, w: n, h: n };
}

/** 找出其任一占用格落在 cells 中的参战者（可排除某 cid） */
export function affectedIn(combatants: Combatant[], cells: Set<string>, excludeCid?: string): Combatant[] {
  return combatants.filter((c) => {
    if (!c.pos || isDead(c) || c.cid === excludeCid) return false;
    for (let dy = 0; dy < c.size; dy++) {
      for (let dx = 0; dx < c.size; dx++) {
        if (cells.has(c.pos.x + dx + "," + (c.pos.y + dy))) return true;
      }
    }
    return false;
  });
}

/** 占地中心（效果线起终点用） */
export function centerOf(p: Point, size: number): Point {
  return { x: p.x + (size - 1) / 2, y: p.y + (size - 1) / 2 };
}

/** 目标词条解析（敌/友过滤 + forced + 条件/体型目标）：定义见 ./monsterParse.ts */
export { parseTargetSpec } from "./monsterParse";
export type { TargetSpec } from "./monsterParse";

/** 近程爆发：以使用者整个空间（size×size）为起始格，从每个占用格向所有方向延伸 radius。
 * 万律书：近程威能起始格 = 使用者空间；体型越大起始格越大，爆发也越大。
 * P0-11：近程爆发不包含创造者自身空间（自家格从覆盖集合中剔除）。 */
export function closeBurstCells(space: Point, size: number, radius: number, cols: number, rows: number): Set<string> {
  const out = new Set<string>();
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      for (const k of burstCells({ x: space.x + dx, y: space.y + dy }, radius, cols, rows)) out.add(k);
    }
  }
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) out.delete(space.x + dx + "," + (space.y + dy));
  }
  return out;
}

/**
 * 强制移动方向可达距离（8 方向箭头实时校验）：
 * 沿 (dx,dy) 方向逐格推进，每格须满足——界内、isBlocked 判定为空（障碍/其它棋子）、
 * 且目标体型的整个 size×size 占地都能容纳（批 1 体型缺口 ③）。返回可移动的格数（≤maxDist）。
 * isBlocked(x,y) 由调用方给出（含障碍与占用），传入时不含目标自身起点。
 */
export function forcedMoveReach(
  from: Point,
  size: number,
  dir: { dx: number; dy: number },
  maxDist: number,
  cols: number,
  rows: number,
  isBlocked: (x: number, y: number) => boolean,
  walls?: ReadonlySet<string>,
  source?: Pick<Combatant, "pos" | "size">,
): number {
  if (dir.dx === 0 && dir.dy === 0 || maxDist <= 0) return 0;
  let n = 0;
  for (let i = 1; i <= maxDist; i++) {
    const x = from.x + dir.dx * i;
    const y = from.y + dir.dy * i;
    let ok = true;
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        const gx = x + dx;
        const gy = y + dy;
        if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) { ok = false; break; }
        if (isBlocked(gx, gy)) { ok = false; break; }
      }
      if (!ok) break;
    }
    if (ok && walls?.size) {
      if (source?.pos && losBlocked(source.pos, {x,y}, walls, source.size, size)) break;
      // 边框墙体（格边键 V/H）：一步跨越格边墙 或 落点占地内部夹墙 → 该步不可达
      const prev = { x: from.x + dir.dx * (i - 1), y: from.y + dir.dy * (i - 1) };
      if (clipsWallCorner(walls, prev, { x, y }, size) || stepCrossesEdge(walls, prev, { x, y }, size) || insideEdge(walls, x, y, size)) ok = false;
    }
    if (!ok) break;
    n = i;
  }
  return n;
}

// ---------- 批 2-1：威胁触及 / 掩护 / 墙几何 / zone 生命周期（纯函数） ----------

/** MOV-12/14：默认只威胁邻格。体型改变占地，普通近战距离不扩大借机范围。 */
export function threatReachOf(c: Pick<Combatant, "attacks">): number {
  return (c.attacks ?? []).reduce((reach,a)=>{
    const n=a.opportunityReach;
    return a.kind==="trait" && a.attack===null && !a.attackVar && !a.trigger && !a.triggerAction &&
      !a.freq && !a.roundLimit && !a.usageReview && n && Number.isSafeInteger(n) ? Math.max(reach,n) : reach;
  },1);
}

/** 威胁格集（不含自身占地）：攻击者占地外围 reach 格 */
export function threatCells(pos: Point, size: number, reach: number, cols: number, rows: number): Set<string> {
  return reachCells(pos, size, reach, cols, rows);
}

/** 掩护等级（障碍版） */
export type CoverLevel = "none" | "partial" | "superior" | "total";

/** 掩护按起点角到目标格四角判定；完全阻断单独检查。 */
export function coverOf(a: Point, aSize: number, b: Point, bSize: number, obstacles: Set<string>, enemies?: Set<string>) {
  const {cover, blocked} = coverLines(a,aSize,b,bSize,obstacles,enemies);
  return {cover, blocked};
}

export function interveningEnemies(actor: Combatant, target: Combatant, all: Combatant[]) {
  const out = new Set<string>();
  const byId = new Map(all.map(c => [c.cid,c]));
  for (const c of all) {
    if (!c.pos || c.cid === target.cid || c.cid === actor.cid || sameTeam(actor,c,byId)) continue;
    for (let i=0;i<c.size;i++) for (let j=0;j<c.size;j++) out.add((c.pos.x+i)+","+(c.pos.y+j));
  }
  return out;
}

/** 墙辅助：两点是否正交相邻（曼哈顿距离 = 1） */
export function wallAdjacent(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
}

/** 墙辅助：序列中每格的正交邻居数（供分叉/连通判定） */
export function wallNeighborsIn(seq: Point[]): Map<string, number> {
  const out = new Map<string, number>();
  const key = (p: Point) => p.x + "," + p.y;
  for (const a of seq) {
    let n = 0;
    for (const b of seq) {
      if (a !== b && wallAdjacent(a, b)) n++;
    }
    out.set(key(a), n);
  }
  return out;
}

/** 墙几何三定律校验（批 2-2b）：
 * ① 连续含起始格：相邻格曼哈顿距离 = 1（只能沿边线直连，不允许斜连/跳格）；
 * ② 每格共享一边（由①递推：正交相邻即共享边）；
 * ③ 每格最多两条边（无分叉）。
 * 不能建在生物格由调用方校验。返回 {ok, reason}。 */
export function wallValidate(seq: Point[]): { ok: boolean; reason?: string } {
  if (seq.length < 2) return { ok: false, reason: "墙至少需要 2 格。" };
  for (let i = 1; i < seq.length; i++) {
    if (!wallAdjacent(seq[i - 1], seq[i])) {
      return { ok: false, reason: `第 ${i + 1} 格与上一格不相邻（墙必须沿边线连续直连）。` };
    }
  }
  const counts = wallNeighborsIn(seq);
  const key = (p: Point) => p.x + "," + p.y;
  for (let i = 0; i < seq.length; i++) {
    const n = counts.get(key(seq[i])) ?? 0;
    if (n > 2) return { ok: false, reason: `第 ${i + 1} 格出现分叉（墙不能分支）。` };
  }
  return { ok: true };
}

/** zone 覆盖格集合（wall 亦返回其塑形格集，供渲染/结算共用） */
export function zoneCellsOf(z: Zone): Set<string> {
  return new Set(z.cells);
}

/** zone 到期判定（纯函数）：untilOwnerTurnEnd/untilOwnerTurnStart 在「当前回合已越过创建回合」时到期；
 * untilOwnerTurnStart 由调用方在轮到持有者前检查，untilOwnerTurnEnd 由调用方在持有者回合结束时检查；
 * encounter/manual 永不过期（仅 DM 删除）。 */
export function zoneExpired(z: Zone, ctx: { round: number; turnIndex: number }): boolean {
  if (z.duration === "encounter" || z.duration === "manual") return false;
  return ctx.round > z.createdRound || (ctx.round === z.createdRound && ctx.turnIndex > z.createdTurnIndex);
}

/** 覆盖给定格子集合的 zone（进入检测差集用：新占格与旧占格各查一次取差） */
export function zonesAt(zones: Zone[], cells: Set<string>): Zone[] {
  return zones.filter((z) => z.cells.some((k) => cells.has(k)));
}

/** 被墙 zone 占用的格 → 引用计数（obstacles 全量由 zones 推导：
 * 某格被 N 道墙覆盖，移除 1 道墙时仅当计数归 0 才从 obstacles 清除） */
export function wallCellsOwnedBy(zones: Zone[]): Map<string, number> {
  const count = new Map<string, number>();
  for (const z of zones) {
    if (z.kind !== "wall") continue;
    for (const k of z.cells) count.set(k, (count.get(k) ?? 0) + 1);
  }
  return count;
}
import {insideEdge,stepCrossesEdge} from "./battle/edgeWall";
