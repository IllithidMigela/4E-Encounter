import type { CombatantSetup, Fixture, PermanentSetup } from "../types";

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
  position: { x: 3, y: 2 },
  size: 2,
};

const pc = (over: Partial<CombatantSetup> = {}): CombatantSetup => ({ ...PC_BASE, ...over });
const ogre = (over: Partial<CombatantSetup> = {}): CombatantSetup => ({ ...OGRE_BASE, ...over });

const aura = (over: Partial<PermanentSetup> = {}): PermanentSetup => ({
  id: "aura-1",
  name: "圣光灵气",
  kind: "aura",
  owner: "pc",
  follows: "pc",
  radius: 1,
  note: "区域内敌人攻击骰 -2",
  ...over,
});

export const AURA_FIXTURES: Fixture[] = [
  {
    id: "au-01",
    group: "auras",
    title: "灵气填满空间与邻格",
    question: "灵气 1 覆盖哪些格子？",
    setup: { combatants: [pc(), ogre()], permanents: [aura()] },
    action: { kind: "trigger", event: "食人魔在灵气范围内开始回合", actor: "pc", target: "ogre" },
    expected: [
      { kind: "note", text: "灵气 1 覆盖持有者自身空间以及距离 1 内、对它有有效果线的格子。" },
      { kind: "permanent", target: "aura-1", state: "present" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/灵气",
        title: "灵气",
        quote: "灵气会填满该生物的空间，以及离它特定距离内且对它有效果线的每个格子。",
      },
    ],
    covers: ["fills-space-and-line"],
    status: "confirmed",
  },
  {
    id: "au-02",
    group: "auras",
    title: "灵气跟随持有者",
    question: "持有者移动后，灵气还留在原地吗？",
    setup: { combatants: [pc(), ogre({ position: { x: 5, y: 5 } })], permanents: [aura()] },
    action: { kind: "move", actor: "pc", mode: "walk", path: [{ x: 3, y: 2 }, { x: 4, y: 2 }] },
    expected: [
      { kind: "position", target: "pc", at: { x: 4, y: 2 } },
      { kind: "note", text: "灵气覆盖格随持有者实时重算，不固化在旧位置。" },
    ],
    basis: [
      {
        source: "核心需求",
        ref: "核心需求V1.0 · 地图 · 区域与灵气",
        title: "灵气跟随持有者实时算",
      },
    ],
    covers: ["follows-owner"],
    status: "confirmed",
  },
  {
    id: "au-03",
    group: "auras",
    title: "障碍地形阻挡灵气",
    question: "墙后面的敌人会被灵气影响吗？",
    setup: {
      combatants: [pc(), ogre()],
      permanents: [aura()],
      situation: ["食人魔与瓦伦之间有一堵障碍墙"],
    },
    action: { kind: "trigger", event: "食人魔在灵气半径内但被墙挡住", actor: "pc", target: "ogre" },
    expected: [
      { kind: "note", text: "灵气不会穿过障碍地形，墙后的敌人不受影响。" },
      { kind: "permanent", target: "aura-1", state: "present" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/灵气",
        title: "灵气",
        quote: "灵气不会被环境现象和地形影响，不过障碍地形会阻挡灵气。",
      },
    ],
    covers: ["blocked-by-terrain"],
    status: "confirmed",
  },
  {
    id: "au-04",
    group: "auras",
    title: "灵气不受环境影响",
    question: "极寒环境会让火焰灵气失效吗？",
    setup: { combatants: [pc(), ogre()], permanents: [aura({ name: "火焰灵气" })] },
    action: { kind: "trigger", event: "火焰灵气处于极寒环境", actor: "pc", target: "ogre" },
    expected: [{ kind: "note", text: "环境现象和地形不会影响灵气本身的运作。" }],
    basis: [
      {
        source: "万律书",
        ref: "ch3/灵气",
        title: "灵气",
        quote: "例如，一个火焰灵气不会被极寒地区所影响。",
      },
    ],
    covers: ["ignores-environment"],
    status: "confirmed",
  },
  {
    id: "au-05",
    group: "auras",
    title: "同类灵气减值不叠加",
    question: "站在两个都 -2 攻击的灵气里，是 -4 吗？",
    setup: {
      combatants: [pc(), ogre()],
      permanents: [
        aura({ id: "aura-1", name: "圣光灵气", attackPenalty: 2, note: "区域内敌人攻击骰 -2" }),
        aura({ id: "aura-2", name: "恐惧灵气", attackPenalty: 2, note: "区域内敌人攻击骰 -2" }),
      ],
      situation: ["食人魔同时处于两个灵气内"],
    },
    action: {
      kind: "attack",
      actor: "ogre",
      target: "pc",
      attackBonus: 7,
      defense: "ac",
      d20: 12,
      note: "含灵气 -2，总数 17",
    },
    expected: [
      { kind: "attackOutcome", target: "pc", outcome: "miss" },
      { kind: "note", text: "只受最严重的 -2，不是 -4。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/灵气",
        title: "灵气",
        quote: "被叠加灵气影响的生物只会受到最严重的减值影响；减值并不叠加。",
      },
    ],
    covers: ["stacking-highest"],
    status: "confirmed",
  },
  {
    id: "au-06",
    group: "auras",
    title: "持有者失去意识灵气结束",
    question: "灵气持有者被打到濒死，灵气还在吗？",
    setup: { combatants: [pc({ hp: 4 }), ogre()], permanents: [aura()] },
    action: { kind: "damage", source: "ogre", target: "pc", damage: { amount: 10, origin: "attack" } },
    expected: [
      { kind: "lifeState", target: "pc", state: "dying" },
      { kind: "permanent", target: "aura-1", state: "ended" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/灵气",
        title: "灵气",
        quote: "死亡或失去意识结束：当生物失去意识或死亡时，它的灵气立刻结束。",
      },
    ],
    covers: ["ends-on-unconscious-death"],
    status: "confirmed",
  },
  {
    id: "au-07",
    group: "auras",
    title: "自己不吃自己的灵气",
    question: "灵气持有者会受到自己的灵气影响吗？",
    setup: { combatants: [pc(), ogre()], permanents: [aura()] },
    action: { kind: "trigger", event: "瓦伦在自己灵气中心开始回合", actor: "pc" },
    expected: [{ kind: "note", text: "一个生物通常不会被它自己的灵气影响。" }],
    basis: [
      {
        source: "万律书",
        ref: "ch3/灵气",
        title: "灵气",
        quote: "一个生物通常不会被它自己的灵气影响。",
      },
    ],
    covers: ["not-own-aura"],
    status: "confirmed",
  },
  {
    id: "au-08",
    group: "auras",
    title: "解除灵气要次要动作",
    question: "想临时关掉灵气，需要花什么动作？",
    setup: { combatants: [pc(), ogre()], permanents: [aura()] },
    action: { kind: "use-action", actor: "pc", slot: "minor", detail: "解除圣光灵气" },
    expected: [
      { kind: "permanent", target: "aura-1", state: "ended" },
      { kind: "note", text: "重新激活也是次要动作；有固定持续时间的灵气结束后不能再激活。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch3/灵气",
        title: "灵气",
        quote: "生物能以一个次要动作来解除或重新激活一个灵气。",
      },
    ],
    covers: ["dismiss-minor"],
    status: "confirmed",
  },
];
