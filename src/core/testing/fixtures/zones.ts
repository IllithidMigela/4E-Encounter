import type { CombatantSetup, Fixture, GridPosition, PermanentSetup } from "../types";

const PC_BASE: CombatantSetup = {
  id: "pc",
  name: "瓦伦",
  role: "pc",
  hp: 40,
  maxHp: 40,
  bloodied: 20,
  defenses: { ac: 18, fort: 16, ref: 15, will: 15 },
  speed: 6,
  position: { x: 2, y: 2 },
};

const OGRE_BASE: CombatantSetup = {
  id: "ogre",
  name: "食人魔",
  role: "monster",
  hp: 60,
  maxHp: 60,
  bloodied: 30,
  defenses: { ac: 18, fort: 18, ref: 15, will: 14 },
  speed: 6,
  position: { x: 5, y: 5 },
  size: 2,
};

const pc = (over: Partial<CombatantSetup> = {}): CombatantSetup => ({ ...PC_BASE, ...over });
const ogre = (over: Partial<CombatantSetup> = {}): CombatantSetup => ({ ...OGRE_BASE, ...over });

const burst1 = (cx: number, cy: number): GridPosition[] => {
  const cells: GridPosition[] = [];
  for (let x = cx - 1; x <= cx + 1; x += 1) {
    for (let y = cy - 1; y <= cy + 1; y += 1) cells.push({ x, y });
  }
  return cells;
};

const zone = (over: Partial<PermanentSetup> = {}): PermanentSetup => ({
  id: "zone-1",
  name: "火焰区域",
  kind: "zone",
  owner: "pc",
  origin: { x: 5, y: 5 },
  cells: burst1(5, 5),
  turnStartDamage: { amount: 5, type: "fire" },
  note: "区域内生物回合开始受 5 点火焰伤害",
  ...over,
});

export const ZONE_FIXTURES: Fixture[] = [
  {
    id: "zn-01",
    group: "zones",
    title: "区域覆盖格落地即固化",
    question: "创造者走开以后，区域会跟着走吗？",
    setup: {
      combatants: [pc(), ogre()],
      permanents: [zone()],
      situation: ["火焰区域已在 (5,5) 落地，覆盖 3×3"],
    },
    action: { kind: "move", actor: "pc", mode: "walk", path: [{ x: 3, y: 2 }, { x: 4, y: 2 }] },
    expected: [
      { kind: "permanent", target: "zone-1", state: "present" },
      { kind: "position", target: "pc", at: { x: 4, y: 2 } },
      { kind: "note", text: "区域覆盖格保持 (4..6, 4..6)，不会跟随创造者。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/区域",
        title: "区域",
        quote: "区域会填满特定区域的每个格子，通常是冲击或爆发。",
      },
      {
        source: "核心需求",
        ref: "核心需求V1.0 · 地图 · 区域与灵气",
        title: "区域落地时算好覆盖格",
      },
    ],
    covers: ["snapshot-cells"],
    status: "confirmed",
  },
  {
    id: "zn-02",
    group: "zones",
    title: "障碍后不吃区域",
    question: "站在区域范围内但被墙挡住效果线，会受影响吗？",
    setup: {
      combatants: [pc(), ogre({ position: { x: 6, y: 5 } })],
      permanents: [zone({ origin: { x: 4, y: 5 } })],
      map: { width: 8, height: 8, obstacles: [{ x: 5, y: 5 }] },
      situation: ["食人魔在区域覆盖格内，但它与起始格之间有一堵障碍墙"],
    },
    action: { kind: "turn", actor: "ogre", phase: "start" },
    expected: [
      { kind: "hp", target: "ogre", value: 60 },
      { kind: "note", text: "区域只影响对起始格有效果线的目标。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/区域",
        title: "区域",
        quote: "这些格子必须对起始格有效果线。",
      },
    ],
    covers: ["effect-line"],
    status: "confirmed",
  },
  {
    id: "zn-03",
    group: "zones",
    title: "区域不能被攻击",
    question: "能对着火焰区域砍一刀把它打掉吗？",
    setup: { combatants: [pc(), ogre()], permanents: [zone()] },
    action: { kind: "attack", actor: "pc", target: "zone-1", power: "长剑", attackBonus: 7, defense: "ac", d20: 15 },
    expected: [
      { kind: "rejected", code: "zone-untargetable", label: "区域不是生物，不能被攻击" },
      { kind: "note", text: "区域也不受地形与环境现象影响；创造者死亡时它才结束。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/区域",
        title: "区域",
        quote: "区域不能被攻击，也不会受到物理影响，且地形和环境现象对它没有效果。",
      },
    ],
    covers: ["untargetable"],
    status: "confirmed",
  },
  {
    id: "zn-04",
    group: "zones",
    title: "同类区域减值不叠加",
    question: "站在两个都减防御的区域里，是 -4 还是 -2？",
    setup: {
      combatants: [pc(), ogre()],
      permanents: [
        zone({ id: "zone-1", name: "火焰区域", defensePenalty: 2, note: "区域内生物所有防御 -2" }),
        zone({ id: "zone-2", name: "寒冰区域", defensePenalty: 2, note: "区域内生物所有防御 -2" }),
      ],
      situation: ["食人魔同时处于两个区域覆盖格内"],
    },
    action: {
      kind: "attack",
      actor: "pc",
      target: "ogre",
      attackBonus: 7,
      defense: "ac",
      d20: 9,
      note: "食人魔 AC 18 被区域降到 16；总数 16 命中",
    },
    expected: [
      { kind: "attackOutcome", target: "ogre", outcome: "hit" },
      { kind: "note", text: "两个同类减值只取最严重的 -2，不是 -4。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/区域",
        title: "区域",
        quote: "被叠加区域影响的生物只会受到最严重的减值影响；减值并不叠加。",
      },
    ],
    covers: ["stacking-highest"],
    status: "confirmed",
  },
  {
    id: "zn-05",
    group: "zones",
    title: "可移动区域失去联系就结束",
    question: "可移动区域在创造者回合结束时看不到、够不着，会怎样？",
    setup: {
      combatants: [pc(), ogre()],
      permanents: [zone({ movable: true, note: "可移动区域；创造者回合结束时若没有效果线则结束" })],
      map: { width: 8, height: 8, obstacles: [{ x: 4, y: 4 }] },
      situation: ["pc 回合结束时，区域与 pc 之间被墙阻断效果线"],
    },
    action: { kind: "turn", actor: "pc", phase: "end" },
    expected: [
      { kind: "permanent", target: "zone-1", state: "ended" },
      { kind: "note", text: "创造者对区域至少 1 格没有效果线或不在射程内，区域结束。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/区域",
        title: "区域",
        quote: "在创造者的回合结束时，如果创造者对可移动区域的至少 1 格都没有效果线……则该区域结束。",
      },
    ],
    covers: ["movable-end"],
    status: "confirmed",
  },
  {
    id: "zn-06",
    group: "zones",
    title: "创造者死亡区域结束",
    question: "区域创造者死了，区域还在吗？",
    setup: {
      combatants: [pc({ hp: 4 }), ogre()],
      permanents: [zone()],
    },
    action: { kind: "damage", source: "ogre", target: "pc", damage: { amount: 30, origin: "attack" } },
    expected: [
      { kind: "lifeState", target: "pc", state: "dead" },
      { kind: "permanent", target: "zone-1", state: "ended" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/区域",
        title: "区域",
        quote: "死亡结束：当区域的创造者死亡时，该区域结束。",
      },
    ],
    covers: ["creator-death"],
    status: "confirmed",
  },
  {
    id: "zn-07",
    group: "zones",
    title: "区域爆发可以烧到创造者",
    question: "自己站在自己放的区域爆发里，会受伤吗？",
    setup: {
      combatants: [pc({ position: { x: 5, y: 5 } })],
      permanents: [zone()],
      situation: ["pc 站在自己创造的火焰区域中心"],
    },
    action: { kind: "turn", actor: "pc", phase: "start" },
    expected: [
      { kind: "damageTaken", target: "pc", value: 5 },
      { kind: "hp", target: "pc", value: 35 },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/爆发",
        title: "爆发",
        quote: "区域爆发可以影响它的创造者。",
      },
    ],
    covers: ["burst-includes-creator"],
    status: "confirmed",
  },
  {
    id: "zn-08",
    group: "zones",
    title: "近程爆发不烧自己",
    question: "近程爆发会不会把创造者自己包进去？",
    setup: { combatants: [pc({ position: { x: 5, y: 5 } })], situation: ["pc 使用近程爆发 1"] },
    action: { kind: "custom", description: "pc 使用近程爆发 1，起始格是自身空间" },
    expected: [
      { kind: "hp", target: "pc", value: 40 },
      { kind: "note", text: "近程爆发包括起始格，但除非另有说明，不影响创造者。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/爆发",
        title: "爆发",
        quote: "除非威能描述中另有说明，否则近程爆发不会影响它的创造者。",
      },
    ],
    covers: ["close-burst-excludes-creator"],
    status: "confirmed",
  },
  {
    id: "zn-09",
    group: "zones",
    title: "冲击的起始格不在范围内",
    question: "近程冲击会不会打到站在起始格的人？",
    setup: { combatants: [pc({ position: { x: 5, y: 5 } })], situation: ["pc 使用近程冲击 3"] },
    action: { kind: "custom", description: "pc 使用近程冲击 3，起始格为自身空间" },
    expected: [
      { kind: "hp", target: "pc", value: 40 },
      { kind: "note", text: "冲击填满邻近起始格的 3×3 区域；起始格不在冲击范围内。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/冲击",
        title: "冲击",
        quote: "冲击的起始格并不在冲击范围内。",
      },
    ],
    covers: ["blast-excludes-origin"],
    status: "confirmed",
  },
];
