import type { CombatantSetup, Fixture } from "../types";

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
  position: { x: 4, y: 2 },
  size: 2,
};

const pc = (over: Partial<CombatantSetup> = {}): CombatantSetup => ({ ...PC_BASE, ...over });
const ogre = (over: Partial<CombatantSetup> = {}): CombatantSetup => ({ ...OGRE_BASE, ...over });

const ongoingBasis = (quote: string): Fixture["basis"] => [
  { source: "万律书", ref: "ch6/持续伤害", title: "持续伤害", quote },
];

export const ONGOING_DAMAGE_FIXTURES: Fixture[] = [
  {
    id: "od-01",
    group: "ongoing-damage",
    title: "持续伤害在回合开始才结算",
    question: "给目标挂上持续 5 点火焰伤害时，会立刻扣血吗？",
    setup: {
      combatants: [pc(), ogre({ conditions: ["持续火焰伤害 5"] })],
      situation: ["食人魔已带有持续火焰伤害 5，现在轮到它的回合开始"],
    },
    action: { kind: "turn", actor: "ogre", phase: "start" },
    expected: [
      { kind: "damageTaken", target: "ogre", value: 5 },
      { kind: "hp", target: "ogre", value: 55 },
      { kind: "note", text: "施加持续伤害的瞬间不结算，只在受影响者每个回合开始时结算。" },
    ],
    basis: ongoingBasis("当一个生物受到持续伤害影响时，它不会立刻受到该伤害。相反，该生物在每个它的回合开始时受到指定的伤害。"),
    covers: ["tick-turn-start"],
    status: "confirmed",
  },
  {
    id: "od-02",
    group: "ongoing-damage",
    title: "持续伤害要豁免才结束（失败）",
    question: "回合结束豁免掷出 9，持续伤害还在吗？",
    setup: { combatants: [pc(), ogre({ conditions: ["持续火焰伤害 5"] })] },
    action: { kind: "save", target: "ogre", d20: 9, against: "持续火焰伤害 5" },
    expected: [
      { kind: "condition", target: "ogre", condition: "持续火焰伤害 5", present: true },
      { kind: "note", text: "9 或更低为豁免失败，效果保留。" },
    ],
    basis: ongoingBasis("除非另有说明，否则持续伤害会一直持续，直到该生物对它做一次成功的豁免检定。"),
    covers: ["save-ends"],
    status: "confirmed",
  },
  {
    id: "od-03",
    group: "ongoing-damage",
    title: "持续伤害豁免成功即结束",
    question: "回合结束豁免掷出 10，持续伤害会怎样？",
    setup: { combatants: [pc(), ogre({ conditions: ["持续火焰伤害 5"] })] },
    action: { kind: "save", target: "ogre", d20: 10, against: "持续火焰伤害 5" },
    expected: [
      { kind: "condition", target: "ogre", condition: "持续火焰伤害 5", present: false },
      { kind: "note", text: "10 或更高为豁免成功，效果结束。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/如何进行豁免检定",
        title: "如何进行豁免检定",
        quote: "掷出 9 或更低时，此豁免检定失败。掷出 10 或更高时，此豁免检定成功。",
      },
      ...ongoingBasis("除非另有说明，否则持续伤害会一直持续，直到该生物对它做一次成功的豁免检定。"),
    ],
    covers: ["save-ends"],
    status: "confirmed",
  },
  {
    id: "od-04",
    group: "ongoing-damage",
    title: "不同持续伤害分别结算",
    question: "同时有持续 5 点无类型和持续 5 点闪电伤害，回合开始扣多少？",
    setup: {
      combatants: [pc(), ogre({ conditions: ["持续伤害 5（无类型）", "持续闪电伤害 5"] })],
    },
    action: { kind: "turn", actor: "ogre", phase: "start" },
    expected: [
      { kind: "damageTaken", target: "ogre", value: 10 },
      { kind: "note", text: "两种类型都要结算，且各自单独做豁免检定。" },
    ],
    basis: ongoingBasis("如果一个生物同时受到不同类型（包括无类型）的持续伤害，则它每一轮都会受到每个这些类型的伤害。"),
    covers: ["typed-separate"],
    status: "confirmed",
  },
  {
    id: "od-05",
    group: "ongoing-damage",
    title: "同类型持续伤害取最高",
    question: "已有持续 5 点无类型，再中 10 点无类型，会变成 15 吗？",
    setup: {
      combatants: [pc(), ogre({ conditions: ["持续伤害 10（无类型）", "持续伤害 5（无类型）"] })],
    },
    action: { kind: "turn", actor: "ogre", phase: "start" },
    expected: [
      { kind: "damageTaken", target: "ogre", value: 10 },
      { kind: "note", text: "同类型只取最高，不是 5 + 10。" },
    ],
    basis: ongoingBasis("如果一个生物同时受到多个相同类型的持续伤害，则只有最高的那个适用。"),
    covers: ["same-type-highest"],
    status: "confirmed",
  },
  {
    id: "od-06",
    group: "ongoing-damage",
    title: "持续伤害也吃抗力",
    question: "持续 5 点火焰伤害遇到火焰抗力 2，扣多少？",
    setup: { combatants: [pc(), ogre({ conditions: ["持续火焰伤害 5"], resistances: { fire: 2 } })] },
    action: { kind: "turn", actor: "ogre", phase: "start" },
    expected: [{ kind: "damageTaken", target: "ogre", value: 3 }],
    basis: [
      { source: "万律书", ref: "ch6/抗力", title: "抗力", quote: "伤害不能被减少到 0 以下。" },
      { source: "万律书", ref: "ch6/持续伤害", title: "持续伤害", quote: "受到持续火焰伤害的生物……受到 5 点火焰伤害。" },
    ],
    covers: ["resist-vulnerable"],
    status: "confirmed",
  },
  {
    id: "od-07",
    group: "ongoing-damage",
    title: "虚弱不削持续伤害",
    question: "虚弱角色身上的持续伤害会减半吗？",
    setup: { combatants: [pc(), ogre({ conditions: ["weakened", "持续伤害 10（无类型）"] })] },
    action: { kind: "turn", actor: "ogre", phase: "start" },
    expected: [
      { kind: "damageTaken", target: "ogre", value: 10 },
      { kind: "note", text: "虚弱只影响该生物造成的攻击伤害，不影响它受到的伤害。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/虚弱",
        title: "虚弱",
        quote: "然而，它造成的 2 种伤害不受此影响：持续伤害和不由攻击骰产生的伤害。",
      },
    ],
    covers: ["weakness-not-applied"],
    status: "confirmed",
  },
  {
    id: "od-08",
    group: "ongoing-damage",
    title: "再生在回合开始恢复",
    question: "有再生 5 的生物回合开始会恢复多少，生命值为 0 时呢？",
    setup: { combatants: [pc(), ogre({ regeneration: 5, hp: 30 })] },
    action: { kind: "turn", actor: "ogre", phase: "start" },
    expected: [
      { kind: "hp", target: "ogre", value: 35 },
      { kind: "note", text: "生命值为 0 或更低时再生不生效；再生不花费回复力。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/再生",
        title: "再生",
        quote: "如果一个生物有再生且该生物有至少 1 点生命值，则它在它的回合开始时恢复特定数量的生命值。",
      },
    ],
    covers: ["regen"],
    status: "confirmed",
  },
  {
    id: "od-09",
    group: "ongoing-damage",
    title: "再生不累加",
    question: "已有再生 5，再获得再生 2，会变成 7 吗？",
    setup: {
      combatants: [pc(), ogre({ regeneration: 5, hp: 30 })],
      situation: ["食人魔已有再生 5"],
    },
    action: { kind: "effect", target: "ogre", effect: "获得再生 2", duration: "遭遇结束" },
    expected: [
      { kind: "note", text: "只取最高的再生 5，不是 7。" },
      { kind: "hp", target: "ogre", value: 30 },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/再生",
        title: "再生",
        quote: "如果一个生物获得多次再生，则只有数值最大的那个再生起效。",
      },
    ],
    covers: ["regen-no-stacking"],
    status: "confirmed",
  },
  {
    id: "od-10",
    group: "ongoing-damage",
    title: "回合开始顺序由该生物选",
    question: "同时有再生 5 和持续伤害 5，先结算哪个？",
    setup: {
      combatants: [pc({ hp: 3, regeneration: 5, conditions: ["持续伤害 5（无类型）"] })],
      situation: ["pc 生命值 3，回合开始同时有再生与持续伤害"],
    },
    action: { kind: "custom", description: "pc 选择先结算再生，再结算持续伤害" },
    expected: [
      { kind: "hp", target: "pc", value: 3 },
      { kind: "note", text: "若先结算持续伤害，生命值降到 0 或更低后再生不再生效（再生要求至少 1 点生命），结果会不同。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/回合开始",
        title: "回合开始",
        quote: "生物可以在回合开始阶段选择事情发生的顺序。",
      },
    ],
    covers: ["turn-start-order"],
    status: "confirmed",
  },
  {
    id: "od-11",
    group: "ongoing-damage",
    title: "持续伤害可打到濒死",
    question: "生命值 4 的角色回合开始受到持续伤害 6，会发生什么？",
    setup: { combatants: [pc({ hp: 4, conditions: ["持续伤害 6（无类型）"] }), ogre()] },
    action: { kind: "turn", actor: "pc", phase: "start" },
    expected: [
      { kind: "hp", target: "pc", value: -2 },
      { kind: "lifeState", target: "pc", state: "dying" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/生命值",
        title: "生命值",
        quote: "当角色的生命值降到 0 或更低时，该角色濒死。",
      },
      ...ongoingBasis("该生物在每个它的回合开始时受到指定的伤害。"),
    ],
    covers: ["ongoing-can-drop"],
    status: "confirmed",
  },
];
