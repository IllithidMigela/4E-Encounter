import type { CombatantSetup, Fixture } from "../types";

const monster = (id: string, name: string, x: number, y: number): CombatantSetup => ({
  id,
  name,
  role: "monster",
  hp: 10,
  maxHp: 10,
  bloodied: 5,
  position: { x, y },
});

const SIGHT_VS_EFFECT_BASIS: Fixture["basis"] = [
  {
    source: "万律书",
    ref: "ch3/效果线",
    title: "效果线",
    quote:
      "浓雾，黑暗和类似的障目格子会阻挡视线，但不会阻挡效果线。……相反地，一个角色可以看透魔法力量构成的透明墙，但效果线并不能穿过它。",
  },
];

const CONCEALMENT_BASIS: Fixture["basis"] = [
  {
    source: "万律书",
    ref: "ch6/掩护和隐蔽/隐蔽/隐蔽程度",
    title: "隐蔽程度",
    quote:
      "部分隐蔽（在攻击骰上受到-2减值）：……目标在轻度障目的格子，或在重度障目的格子且邻近攻击者。全隐蔽（在攻击骰上受到-5减值）：攻击者看不见目标：目标隐形，在完全障目的格子，或在重度障目的格子且不邻近攻击者。",
  },
  {
    source: "万律书",
    ref: "ch6/掩护和隐蔽/隐蔽",
    title: "隐蔽",
    quote: "除非另有说明，否则区域威能和近程威能不受隐蔽影响。",
  },
];

export const VISIBILITY_FIXTURES: Fixture[] = [
  {
    id: "vi-01",
    group: "visibility",
    title: "浓雾挡视线不挡效果线",
    question: "攻击者与目标之间隔着两格浓雾，还看得见目标吗？火球能打过去吗？",
    setup: {
      combatants: [monster("atk", "法师", 0, 0), monster("target", "食人魔", 4, 0)],
      map: {
        width: 7,
        height: 3,
        obscured: [
          { at: { x: 1, y: 0 }, degree: "heavy" },
          { at: { x: 2, y: 0 }, degree: "heavy" },
        ],
      },
      situation: ["中间是浓雾（重度障目）"],
    },
    action: { kind: "visibility" },
    expected: [
      { kind: "lineOfSight", from: "atk", to: "target", visible: false },
      { kind: "lineOfEffect", from: "atk", to: "target", effect: true },
    ],
    basis: SIGHT_VS_EFFECT_BASIS,
    covers: ["fog-blocks-sight-not-effect"],
    status: "confirmed",
  },
  {
    id: "vi-02",
    group: "visibility",
    title: "透明墙挡效果线不挡视线",
    question: "攻击者能看透中间的透明力场墙，但攻击能穿过去吗？",
    setup: {
      combatants: [monster("atk", "法师", 0, 0), monster("target", "食人魔", 4, 0)],
      map: {
        width: 7,
        height: 3,
        transparentWalls: [{ x: 2, y: 0 }],
      },
      situation: ["中间是一道透明墙"],
    },
    action: { kind: "visibility" },
    expected: [
      { kind: "lineOfSight", from: "atk", to: "target", visible: true },
      { kind: "lineOfEffect", from: "atk", to: "target", effect: false },
    ],
    basis: SIGHT_VS_EFFECT_BASIS,
    covers: ["transparent-blocks-effect-not-sight"],
    status: "confirmed",
  },
  {
    id: "vi-03",
    group: "visibility",
    title: "隐蔽程度对应的攻击减值",
    question: "轻度障目、重度障目（邻近/不邻近）、完全障目、隐形，各自给攻击骰多少减值？区域/近程威能呢？",
    setup: {
      combatants: [
        monster("atk", "游侠", 0, 0),
        monster("light", "轻雾中的目标", 2, 0),
        monster("heavyNear", "浓雾邻近目标", 0, 1),
        monster("heavyFar", "浓雾远处目标", 0, 4),
        monster("total", "黑暗中的目标", 4, 0),
        { ...monster("invis", "隐形目标", 2, 2), conditions: ["invisible"] },
      ],
      map: {
        width: 8,
        height: 8,
        obscured: [
          { at: { x: 2, y: 0 }, degree: "light" },
          { at: { x: 0, y: 1 }, degree: "heavy" },
          { at: { x: 0, y: 4 }, degree: "heavy" },
          { at: { x: 4, y: 0 }, degree: "total" },
        ],
      },
      situation: ["不同目标分别处在轻度/重度/完全障目格，另有一个隐形目标"],
    },
    action: { kind: "visibility" },
    expected: [
      { kind: "concealment", attacker: "atk", target: "light", penalty: -2 },
      { kind: "concealment", attacker: "atk", target: "heavyNear", penalty: -2 },
      { kind: "concealment", attacker: "atk", target: "heavyFar", penalty: -5 },
      { kind: "concealment", attacker: "atk", target: "total", penalty: -5 },
      { kind: "concealment", attacker: "atk", target: "invis", penalty: -5 },
      { kind: "concealment", attacker: "atk", target: "light", powerKind: "area", penalty: 0 },
      { kind: "concealment", attacker: "atk", target: "light", powerKind: "close", penalty: 0 },
    ],
    basis: CONCEALMENT_BASIS,
    covers: ["partial-concealment", "total-concealment", "area-close-exempt"],
    status: "confirmed",
  },
];
