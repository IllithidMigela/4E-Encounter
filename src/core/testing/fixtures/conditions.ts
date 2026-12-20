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

const conditionBasis = (title: string, quote: string): Fixture["basis"] => [
  { source: "万律书", ref: `ch6/${title}`, title, quote },
];

export const CONDITION_FIXTURES: Fixture[] = [
  {
    id: "cd-01",
    group: "conditions",
    title: "目盲者拿不到战斗优势",
    question: "目盲的角色还能靠夹击获得 +2 吗？",
    setup: {
      combatants: [pc({ conditions: ["blinded"] }), ogre(), { ...PC_BASE, id: "ally", name: "凯拉", position: { x: 6, y: 2 } }],
      situation: ["pc 目盲，与凯拉形成夹击位置"],
    },
    action: {
      kind: "attack",
      actor: "pc",
      target: "ogre",
      attackBonus: 5,
      defense: "ac",
      d20: 11,
      note: "不算战斗优势 +2，总数 16",
    },
    expected: [
      { kind: "attackOutcome", target: "ogre", outcome: "miss" },
      { kind: "note", text: "目盲者不能看见目标，因此对任何人都没有战斗优势，也不能夹击。" },
    ],
    basis: conditionBasis(
      "目盲",
      "此生物不能看见任何目标……此生物提供战斗优势；此生物无法夹击；目盲的生物对任何人都没有战斗优势。",
    ),
    covers: ["blinded"],
    status: "confirmed",
  },
  {
    id: "cd-02",
    group: "conditions",
    title: "晕眩只能做一个动作",
    question: "晕眩角色已经用了标准动作，还能再移动吗？",
    setup: {
      combatants: [pc({ conditions: ["dazed"], economy: { turn: { standard: 1 } } }), ogre()],
    },
    action: { kind: "use-action", actor: "pc", slot: "move", detail: "行走 3 格" },
    expected: [
      { kind: "rejected", code: "dazed-single-action", label: "晕眩时一个回合只能选一个标准/移动/次要" },
      { kind: "note", text: "晕眩时仍可进行自由动作，但不能进行即时动作与借机动作。" },
    ],
    basis: conditionBasis(
      "晕眩",
      "此生物在它的回合内不能获得全套动作。它能进行一个标准，或一个移动，或一个次要动作……不能进行即时动作和借机动作。",
    ),
    covers: ["dazed"],
    status: "confirmed",
  },
  {
    id: "cd-03",
    group: "conditions",
    title: "震慑无法进行动作",
    question: "震慑角色还能用标准动作攻击吗？",
    setup: { combatants: [pc({ conditions: ["stunned"] }), ogre()] },
    action: { kind: "use-action", actor: "pc", slot: "standard", detail: "攻击食人魔" },
    expected: [
      { kind: "rejected", code: "stunned-cannot-act", label: "震慑时无法进行动作" },
      { kind: "note", text: "震慑者提供战斗优势、无法夹击；若在飞行则坠落（除非能盘旋）。" },
    ],
    basis: conditionBasis("震慑", "此生物无法进行动作；此生物提供战斗优势；此生物无法夹击。"),
    covers: ["stunned"],
    status: "confirmed",
  },
  {
    id: "cd-04",
    group: "conditions",
    title: "定身不阻止攻击",
    question: "被定身的角色还能攻击吗？",
    setup: { combatants: [pc({ conditions: ["immobilized"] }), ogre()] },
    action: { kind: "move", actor: "pc", mode: "walk", path: [{ x: 3, y: 2 }, { x: 4, y: 2 }] },
    expected: [
      { kind: "rejected", code: "immobilized-blocks-move", label: "定身时不能自行移动" },
      { kind: "note", text: "定身仍可攻击、起身、取物；可以被拉近、推离、滑动。" },
    ],
    basis: conditionBasis("定身", "此生物无法移动，除非它传送或被拉近、推离、滑动。"),
    covers: ["immobilized"],
    status: "confirmed",
  },
  {
    id: "cd-05",
    group: "conditions",
    title: "束缚连被迫移动都挡住",
    question: "被束缚的角色能被推离吗？",
    setup: { combatants: [pc({ conditions: ["restrained"] }), ogre()] },
    action: { kind: "move", actor: "pc", mode: "forced-slide", to: { x: 5, y: 2 } },
    expected: [
      { kind: "rejected", code: "restrained-blocks-forced-move", label: "束缚时不能被拉近、推离、滑动" },
      { kind: "note", text: "束缚者的攻击骰 -2，并提供战斗优势。" },
    ],
    basis: conditionBasis(
      "束缚",
      "此生物无法移动，除非它传送。它不能被拉近，推离和滑动；此生物在攻击骰上受到 -2 减值；此生物提供战斗优势。",
    ),
    covers: ["restrained"],
    status: "confirmed",
  },
  {
    id: "cd-06",
    group: "conditions",
    title: "倒地攻击 -2",
    question: "倒地角色攻击时受多少减值？",
    setup: { combatants: [pc({ conditions: ["prone"] }), ogre()] },
    action: {
      kind: "attack",
      actor: "pc",
      target: "ogre",
      attackBonus: 7,
      defense: "ac",
      d20: 12,
      note: "含倒地 -2，总数 17",
    },
    expected: [
      { kind: "attackOutcome", target: "ogre", outcome: "miss" },
      { kind: "note", text: "近战攻击者对它获得战斗优势；远处攻击者的远程攻击对它所有防御 +2。" },
    ],
    basis: conditionBasis(
      "倒地",
      "此生物在攻击骰上受到 -2 减值；此生物给对它进行近战攻击的攻击者提供战斗优势，但在对抗不邻近它的攻击者的远程攻击的所有防御上获得 +2 加值。",
    ),
    covers: ["prone"],
    status: "confirmed",
  },
  {
    id: "cd-07",
    group: "conditions",
    title: "迟缓把速度压到 2",
    question: "速度 6 的角色被迟缓后还能走 3 格吗？",
    setup: { combatants: [pc({ conditions: ["slowed"], speed: 2 }), ogre()] },
    action: { kind: "move", actor: "pc", mode: "walk", path: [{ x: 3, y: 2 }, { x: 4, y: 2 }, { x: 5, y: 2 }] },
    expected: [
      { kind: "rejected", code: "slowed-speed-2", label: "迟缓后速度是 2，走 3 格超出" },
      { kind: "note", text: "迟缓不作用于被迫移动、传送或任何不使用自身速度的移动。" },
    ],
    basis: conditionBasis(
      "迟缓",
      "如果此生物的速度大于 2，则它的速度变为 2……但在对它的被迫移动，传送，或任何不使用此生物的速度的其他移动上不生效。",
    ),
    covers: ["slowed"],
    status: "confirmed",
  },
  {
    id: "cd-08",
    group: "conditions",
    title: "虚弱不会叠成四分之一",
    question: "一个已经虚弱的生物再次被施加虚弱，伤害变成四分之一吗？",
    setup: { combatants: [pc(), ogre({ conditions: ["weakened"] })], situation: ["食人魔已处于虚弱"] },
    action: { kind: "effect", target: "ogre", effect: "再次施加虚弱", duration: "豁免终止" },
    expected: [
      { kind: "condition", target: "ogre", condition: "weakened", present: true },
      { kind: "note", text: "仍然是造成一半伤害，不会变成四分之一。" },
    ],
    basis: conditionBasis("状态", "状态没有程度之分……如果一个虚弱的生物再次受到虚弱影响，该生物仍然造成一半伤害，而不是四分之一伤害。"),
    covers: ["weakened-condition", "no-stacking"],
    status: "confirmed",
  },
  {
    id: "cd-09",
    group: "conditions",
    title: "被标记者打别人 -2",
    question: "被标记的生物攻击标记者以外的目标，受什么惩罚？",
    setup: {
      combatants: [
        pc({ conditions: ["marked"], markedBy: "ogre2" }),
        ogre(),
        { ...OGRE_BASE, id: "ogre2", name: "食人魔乙", position: { x: 6, y: 4 } },
      ],
      situation: ["pc 被食人魔乙标记，现在攻击食人魔甲"],
    },
    action: {
      kind: "attack",
      actor: "pc",
      target: "ogre",
      attackBonus: 7,
      defense: "ac",
      d20: 12,
      note: "含被标记 -2，总数 17",
    },
    expected: [
      { kind: "attackOutcome", target: "ogre", outcome: "miss" },
      { kind: "note", text: "一个生物一次只能被一个标记影响，新标记取代旧标记；标记者死亡或失去意识时标记结束。" },
    ],
    basis: conditionBasis(
      "被标记",
      "此生物在进行任何目标不包括标记你的生物在内的攻击的攻击骰上受到 -2 减值……一个新的标记会取代旧标记。",
    ),
    covers: ["marked"],
    status: "confirmed",
  },
  {
    id: "cd-10",
    group: "conditions",
    title: "失去意识时全防御 -5",
    question: "失去意识的角色还能行动吗，防御怎么变？",
    setup: { combatants: [pc({ conditions: ["unconscious"] }), ogre()] },
    action: { kind: "use-action", actor: "pc", slot: "standard", detail: "尝试攻击" },
    expected: [
      { kind: "rejected", code: "unconscious-cannot-act", label: "失去意识时无法进行动作" },
      { kind: "note", text: "失去意识 = 无助 + 无法动作 + 所有防御 -5 + 无法夹击，可能的话倒地。" },
    ],
    basis: conditionBasis(
      "失去意识",
      "此生物处于无助状态；此生物无法进行动作；此生物在所有防御上受到 -5 减值……可能的话，此生物倒地。",
    ),
    covers: ["unconscious"],
    status: "confirmed",
  },
  {
    id: "cd-11",
    group: "conditions",
    title: "相同状态不叠加",
    question: "同一个状态被施加两次，会生效两次吗？",
    setup: { combatants: [pc(), ogre({ conditions: ["dazed"] })] },
    action: { kind: "effect", target: "ogre", effect: "再次施加晕眩", duration: "豁免终止" },
    expected: [
      { kind: "condition", target: "ogre", condition: "dazed", present: true },
      { kind: "note", text: "状态没有程度之分；第二次施加不改变任何数值。" },
    ],
    basis: conditionBasis("状态", "状态没有程度之分；一个生物要么有某状态，要么就没有。"),
    covers: ["no-stacking"],
    status: "confirmed",
  },
  {
    id: "cd-12",
    group: "conditions",
    title: "相同可豁免效果只豁免一次",
    question: "两次“晕眩（豁免终止）”需要做两次豁免吗？",
    setup: {
      combatants: [pc(), ogre({ conditions: ["dazed"] })],
      situation: ["食人魔身上有两个来源不同但完全相同的“晕眩（豁免终止）”效果"],
    },
    action: { kind: "save", target: "ogre", d20: 15, against: "晕眩（豁免终止）" },
    expected: [
      { kind: "condition", target: "ogre", condition: "dazed", present: false },
      { kind: "note", text: "相同的可豁免终止效果只生效一个，也只做一次豁免。" },
    ],
    basis: conditionBasis(
      "可豁免终止的相同效果",
      "如果角色可豁免终止的相同效果影响，则只有一个生效，无视其它的……相同的效果不需要多次豁免检定。",
    ),
    covers: ["same-effect-save"],
    status: "confirmed",
  },
  {
    id: "cd-13",
    group: "conditions",
    title: "持续方式二选一",
    question: "一个状态能不能同时“到下回合结束”和“豁免终止”？",
    setup: { combatants: [pc(), ogre()] },
    action: { kind: "effect", target: "ogre", effect: "晕眩", duration: "直到 ogre 下一回合结束" },
    expected: [
      { kind: "condition", target: "ogre", condition: "dazed", present: true },
      { kind: "note", text: "V1 的默认模型是单一持续条件：到期时点或豁免终止，通常不共存。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/有条件的持续时间",
        title: "有条件的持续时间",
        quote: "直到某人下一回合开始/结束……豁免终止。",
      },
      {
        source: "核心需求",
        ref: "核心需求V1.0 · 附录A · 状态节点",
        title: "状态的持续方式只有两种，通常不共存",
        quote: "持续到某个到期时点，或持续到豁免结束。",
      },
    ],
    covers: ["duration-model"],
    status: "confirmed",
  },
];
