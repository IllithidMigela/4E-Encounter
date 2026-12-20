import type { CombatantSetup, Fixture } from "../types";

const ROGUE: CombatantSetup = {
  id: "rogue",
  name: "游荡者",
  role: "pc",
  hp: 30,
  maxHp: 30,
  bloodied: 15,
  defenses: { ac: 17, fort: 13, ref: 16, will: 13 },
  speed: 6,
  position: { x: 0, y: 0 },
};
const FIGHTER: CombatantSetup = {
  id: "fighter",
  name: "战士",
  role: "pc",
  hp: 50,
  maxHp: 50,
  bloodied: 25,
  defenses: { ac: 19, fort: 17, ref: 14, will: 14 },
  speed: 5,
  position: { x: 1, y: 0 },
};
const OGRE: CombatantSetup = {
  id: "ogre",
  name: "食人魔",
  role: "monster",
  hp: 60,
  maxHp: 60,
  bloodied: 30,
  defenses: { ac: 16, fort: 16, ref: 11, will: 11 },
  speed: 6,
  position: { x: 3, y: 0 },
};

const INITIATIVE_BASIS: Fixture["basis"] = [
  {
    source: "万律书",
    ref: "ch6/先攻顺序",
    title: "先攻顺序",
    quote: "在一场战斗中，生物按顺序行动，由先攻最高的到最低的。……平局：当两个生物具有同样的先攻时，具有更高先攻调整值的那一个优先行动。",
  },
];

export const INITIATIVE_FIXTURES: Fixture[] = [
  {
    id: "in-01",
    group: "initiative",
    title: "先攻高的先行动",
    question: "游荡者 22、战士 15、食人魔 8，行动顺序是？",
    setup: {
      combatants: [
        { ...ROGUE, initiative: 22, initiativeMod: 5 },
        { ...FIGHTER, initiative: 15, initiativeMod: 2 },
        { ...OGRE, initiative: 8, initiativeMod: 1 },
      ],
    },
    action: { kind: "initiative" },
    expected: [{ kind: "initiativeOrder", order: ["rogue", "fighter", "ogre"] }],
    basis: INITIATIVE_BASIS,
    covers: ["highest-goes-first"],
    status: "confirmed",
  },
  {
    id: "in-02",
    group: "initiative",
    title: "先攻平局比调整值",
    question: "冒险者与食人魔先攻都是 15，冒险者调整值 +3、食人魔 +1，谁先行动？",
    setup: {
      combatants: [
        { ...ROGUE, id: "pc", name: "瓦伦", initiative: 15, initiativeMod: 3 },
        { ...OGRE, initiative: 15, initiativeMod: 1 },
      ],
    },
    action: { kind: "initiative" },
    expected: [{ kind: "initiativeOrder", order: ["pc", "ogre"] }],
    basis: INITIATIVE_BASIS,
    covers: ["ties-by-modifier"],
    status: "confirmed",
  },
];
