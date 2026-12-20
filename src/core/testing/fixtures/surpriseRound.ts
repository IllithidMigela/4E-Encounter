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

const GOBLIN_BASE: CombatantSetup = {
  id: "goblin",
  name: "哥布林",
  role: "monster",
  hp: 25,
  maxHp: 25,
  bloodied: 12,
  defenses: { ac: 15, fort: 13, ref: 14, will: 12 },
  speed: 6,
  position: { x: 4, y: 2 },
};

const pc = (over: Partial<CombatantSetup> = {}): CombatantSetup => ({ ...PC_BASE, ...over });
const goblin = (over: Partial<CombatantSetup> = {}): CombatantSetup => ({ ...GOBLIN_BASE, ...over });

const SURPRISE_BASIS: Fixture["basis"] = [
  {
    source: "万律书",
    ref: "ch6/突袭轮",
    title: "突袭轮",
    quote: "即使只有一个生物被突袭，突袭轮也会发生，所有未被突袭的生物在突袭轮中按照先攻顺序行动。",
  },
];

export const SURPRISE_ROUND_FIXTURES: Fixture[] = [
  {
    id: "sr-01",
    group: "surprise-round",
    title: "一个被突袭也进入突袭轮",
    question: "只有哥布林被突袭，还要走突袭轮吗？",
    setup: {
      combatants: [pc(), goblin({ conditions: ["surprised"] })],
      situation: ["瓦伦先发现哥布林，哥布林被突袭"],
    },
    action: { kind: "custom", description: "开始遭遇，进入突袭轮" },
    expected: [
      { kind: "nodeOrder", nodes: ["第 0 轮开始", "瓦伦按先攻进行单个动作", "突袭轮结束"] },
      { kind: "note", text: "被突袭的哥布林在突袭轮完全不能行动。" },
    ],
    basis: SURPRISE_BASIS,
    covers: ["exists"],
    status: "confirmed",
  },
  {
    id: "sr-02",
    group: "surprise-round",
    title: "被突袭者连自由动作都不能做",
    question: "被突袭的哥布林能在突袭轮说话或攻击吗？",
    setup: {
      combatants: [pc(), goblin({ conditions: ["surprised"] })],
      inSurpriseRound: true,
      currentTurn: "goblin",
      situation: ["当前是突袭轮，哥布林被突袭"],
    },
    action: { kind: "use-action", actor: "goblin", slot: "free", detail: "喊叫并尝试攻击" },
    expected: [
      { kind: "rejected", code: "surprised-cannot-act", label: "被突袭时不能进行任何动作，包括自由动作" },
      { kind: "condition", target: "goblin", condition: "surprised", present: true },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/特殊规则",
        title: "特殊规则",
        quote: "如果一个生物被突袭，则它在突袭轮中不能进行任何动作，甚至是自由动作。",
      },
    ],
    covers: ["surprised-cannot-act"],
    status: "confirmed",
  },
  {
    id: "sr-03",
    group: "surprise-round",
    title: "被突袭者提供战斗优势",
    question: "攻击被突袭的哥布林，有 +2 吗？",
    setup: { combatants: [pc(), goblin({ conditions: ["surprised"] })] },
    action: {
      kind: "attack",
      actor: "pc",
      target: "goblin",
      attackBonus: 5,
      defense: "ac",
      d20: 9,
      note: "含战斗优势 +2，总数 16",
    },
    expected: [
      { kind: "attackOutcome", target: "goblin", outcome: "hit" },
      { kind: "note", text: "被突袭者提供战斗优势，也无法夹击别人。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/被突袭",
        title: "被突袭",
        quote: "此生物无法进行动作；此生物提供战斗优势；此生物无法夹击。",
      },
    ],
    covers: ["provides-advantage"],
    status: "confirmed",
  },
  {
    id: "sr-04",
    group: "surprise-round",
    title: "突袭轮只能一个动作",
    question: "未突袭者在突袭轮能既移动又攻击吗？",
    setup: {
      combatants: [pc({ economy: { turn: { standard: 1 } } }), goblin({ conditions: ["surprised"] })],
      inSurpriseRound: true,
      currentTurn: "pc",
      situation: ["这是突袭轮，瓦伦已用掉唯一一个动作（标准）"],
    },
    action: { kind: "use-action", actor: "pc", slot: "move", detail: "再移动 3 格" },
    expected: [
      { kind: "rejected", code: "surprise-single-action", label: "突袭轮只能选择一个标准/移动/次要动作" },
      { kind: "note", text: "自由动作仍可进行，但不能花行动点。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/特殊规则",
        title: "特殊规则",
        quote: "如果一个生物未被突袭，则它在突袭轮中自己的回合内只能进行一个下列动作：一个标准动作，一个移动动作或一个次要动作。",
      },
    ],
    covers: ["limited-action"],
    status: "confirmed",
  },
  {
    id: "sr-05",
    group: "surprise-round",
    title: "突袭轮不能花行动点",
    question: "突袭轮里能花行动点换额外动作吗？",
    setup: {
      combatants: [pc({ economy: { encounter: { "action-point": 1 } } }), goblin({ conditions: ["surprised"] })],
      inSurpriseRound: true,
      currentTurn: "pc",
      situation: ["当前是突袭轮"],
    },
    action: { kind: "use-action", actor: "pc", slot: "action-point", detail: "花费行动点" },
    expected: [{ kind: "rejected", code: "no-action-point-in-surprise", label: "突袭轮不能花费行动点" }],
    basis: [
      {
        source: "万律书",
        ref: "ch6/花费行动点",
        title: "花费行动点",
        quote: "生物只能在它的回合内使用这个动作，且不能在突袭轮中使用。",
      },
    ],
    covers: ["no-action-point"],
    status: "confirmed",
  },
  {
    id: "sr-06",
    group: "surprise-round",
    title: "突袭轮仍可用即时与借机",
    question: "突袭轮里，别人回合中还能用即时动作和借机动作吗？",
    setup: {
      combatants: [pc(), goblin({ conditions: ["surprised"] })],
      inSurpriseRound: true,
      currentTurn: "goblin",
      situation: ["突袭轮中，瓦伦在自己的回合外被触发"],
    },
    action: { kind: "use-action", actor: "pc", slot: "immediate", detail: "对敌人的动作使用即时反应" },
    expected: [
      { kind: "economy", target: "pc", slot: "immediate", remaining: 0, window: "round" },
      { kind: "note", text: "突袭轮中在别人的回合内仍可进行即时动作与借机动作。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/特殊规则",
        title: "特殊规则",
        quote: "在突袭轮中（但不在它自己的回合内），该生物可以进行即时动作以及借机动作。",
      },
    ],
    covers: ["immediate-and-oa"],
    status: "confirmed",
  },
  {
    id: "sr-07",
    group: "surprise-round",
    title: "突袭轮结束状态消失",
    question: "突袭轮结束后，哥布林还“被突袭”吗？",
    setup: { combatants: [pc(), goblin({ conditions: ["surprised"] })], situation: ["突袭轮刚结束"] },
    action: { kind: "surprise", phase: "end" },
    expected: [
      { kind: "condition", target: "goblin", condition: "surprised", present: false },
      { kind: "note", text: "一旦突袭轮结束，被突袭状态就结束，后续轮正常行动。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/特殊规则",
        title: "特殊规则",
        quote: "一旦突袭轮结束，该生物就不再被突袭。",
      },
    ],
    covers: ["ends"],
    status: "confirmed",
  },
  {
    id: "sr-08",
    group: "surprise-round",
    title: "突袭轮记为第 0 轮",
    question: "引擎里的突袭轮应该怎么编号？",
    setup: { combatants: [pc(), goblin({ conditions: ["surprised"] })] },
    action: { kind: "custom", description: "开始遭遇" },
    expected: [
      { kind: "nodeOrder", nodes: ["第 0 轮（突袭轮）", "第 1 轮"] },
      { kind: "note", text: "万律书只称“突袭轮”；引擎按需求把它固定记为第 0 轮，常规轮从第 1 轮开始。" },
    ],
    basis: [
      ...SURPRISE_BASIS,
      {
        source: "核心需求",
        ref: "核心需求V1.0 · 附录A · 战斗顺序",
        title: "突袭轮结束后第一个常规轮开始",
      },
    ],
    covers: ["round-zero"],
    status: "confirmed",
  },
];
