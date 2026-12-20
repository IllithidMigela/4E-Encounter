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
  surges: 2,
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
  position: { x: 5, y: 2 },
};

const pc = (over: Partial<CombatantSetup> = {}): CombatantSetup => ({ ...PC_BASE, ...over });
const goblin = (over: Partial<CombatantSetup> = {}): CombatantSetup => ({ ...GOBLIN_BASE, ...over });

const ACTION_TYPE_BASIS = {
  source: "万律书" as const,
  ref: "ch6/主要动作类型",
  title: "主要动作类型",
  quote: "战斗中的一个典型回合包括这三个动作中的至少一个：一个标准动作，一个移动动作和一个次要动作。",
};

export const ACTION_ECONOMY_FIXTURES: Fixture[] = [
  {
    id: "ae-01",
    group: "action-economy",
    title: "标准动作用完后不能再动",
    question: "同一回合内可以使用两次标准动作吗？",
    setup: {
      combatants: [pc({ economy: { turn: { standard: 1 } } }), goblin()],
      situation: ["pc 已在本回合用掉标准动作"],
    },
    action: { kind: "use-action", actor: "pc", slot: "standard", detail: "再次进行近战攻击" },
    expected: [
      { kind: "rejected", code: "standard-already-spent", label: "本回合标准动作已用完，拒绝第二次" },
      { kind: "economy", target: "pc", slot: "standard", remaining: 0, window: "turn" },
    ],
    basis: [ACTION_TYPE_BASIS],
    covers: ["turn-slots"],
    status: "confirmed",
  },
  {
    id: "ae-02",
    group: "action-economy",
    title: "三种主要动作彼此独立",
    question: "用掉标准动作后，移动和次要动作还在吗？",
    setup: { combatants: [pc(), goblin()] },
    action: { kind: "use-action", actor: "pc", slot: "standard", detail: "近战攻击哥布林" },
    expected: [
      { kind: "economy", target: "pc", slot: "standard", remaining: 0, window: "turn" },
      { kind: "economy", target: "pc", slot: "move", remaining: 1, window: "turn" },
      { kind: "economy", target: "pc", slot: "minor", remaining: 1, window: "turn" },
    ],
    basis: [ACTION_TYPE_BASIS],
    covers: ["turn-slots"],
    status: "confirmed",
  },
  {
    id: "ae-03",
    group: "action-economy",
    title: "未使用的动作不累积",
    question: "上一回合没用的标准动作，会留到下一回合变成两个吗？",
    setup: {
      combatants: [pc({ economy: { turn: { standard: 0, move: 1, minor: 1 } } }), goblin()],
      situation: ["pc 本回合直接结束，未使用标准动作"],
    },
    action: { kind: "turn", actor: "pc", phase: "end" },
    expected: [
      { kind: "economy", target: "pc", slot: "standard", remaining: 1, window: "turn" },
      { kind: "note", text: "新回合重置为各一次，不累积上一回合的剩余动作。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/回合中的动作",
        title: "回合中的动作",
        quote: "生物可以按任意顺序进行它的动作，也可以跳过任意动作。",
      },
    ],
    covers: ["no-carryover"],
    status: "confirmed",
  },
  {
    id: "ae-04",
    group: "action-economy",
    title: "即时动作每轮只有一次",
    question: "这一轮已经用即时中断打断过一次，还能再用即时反应吗？",
    setup: {
      combatants: [pc({ economy: { round: { immediate: 1 } } }), goblin()],
      currentTurn: "goblin",
      situation: ["pc 本轮已用即时中断，仍在哥布林回合内"],
    },
    action: { kind: "use-action", actor: "pc", slot: "immediate", detail: "对哥布林的攻击再次使用即时反应" },
    expected: [
      { kind: "rejected", code: "immediate-already-used", label: "中断与反应共用每轮一次的额度，拒绝" },
      { kind: "note", text: "额度直到 pc 下一回合开始才重置。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/即时动作",
        title: "即时动作",
        quote: "生物每轮只能进行一个即时动作，不论是即时中断还是即时反应。",
      },
    ],
    covers: ["immediate-per-round"],
    status: "confirmed",
  },
  {
    id: "ae-05",
    group: "action-economy",
    title: "自己回合不能使用即时动作",
    question: "轮到自己回合时，可以用即时反应吗？",
    setup: { combatants: [pc(), goblin()], currentTurn: "pc", situation: ["当前是 pc 自己的回合"] },
    action: { kind: "use-action", actor: "pc", slot: "immediate", detail: "使用即时反应" },
    expected: [{ kind: "rejected", code: "immediate-in-own-turn", label: "即时动作只能响应他人回合中的事件" }],
    basis: [
      {
        source: "万律书",
        ref: "ch6/即时动作",
        title: "即时动作",
        quote: "生物不能在它自己的回合进行即时动作。",
      },
    ],
    covers: ["immediate-not-own-turn"],
    status: "confirmed",
  },
  {
    id: "ae-06",
    group: "action-economy",
    title: "同一回合只能一次借机动作",
    question: "同一个敌方回合里，两个敌人先后离开邻格，能各砍一次吗？",
    setup: {
      combatants: [pc(), goblin({ economy: { turn: { opportunity: 1 } } }), goblin({ id: "goblin2", name: "哥布林乙", position: { x: 5, y: 3 } })],
      currentTurn: "pc",
      situation: ["当前是 pc 的回合，哥布林甲已用掉本回合的借机动作"],
    },
    action: { kind: "use-action", actor: "goblin", slot: "opportunity", detail: "对第二个离开邻格的敌人进行借机攻击" },
    expected: [{ kind: "rejected", code: "opportunity-already-spent", label: "该回合借机动作已用完" }],
    basis: [
      {
        source: "万律书",
        ref: "ch6/借机动作",
        title: "借机动作",
        quote: "生物每回合只能进行一个借机动作（可以在每个其他生物的回合内）。",
      },
    ],
    covers: ["oa-per-turn"],
    status: "confirmed",
  },
  {
    id: "ae-07",
    group: "action-economy",
    title: "借机动作只在他人回合",
    question: "自己回合里能进行借机攻击吗？",
    setup: { combatants: [pc(), goblin()], currentTurn: "pc", situation: ["当前是 pc 自己的回合"] },
    action: { kind: "use-action", actor: "pc", slot: "opportunity", detail: "进行借机攻击" },
    expected: [{ kind: "rejected", code: "opportunity-in-own-turn", label: "借机动作只能中断他人回合中的事件" }],
    basis: [
      {
        source: "万律书",
        ref: "ch6/借机动作",
        title: "借机动作",
        quote: "生物不能在它自己的回合进行借机动作。",
      },
    ],
    covers: ["oa-not-own-turn"],
    status: "confirmed",
  },
  {
    id: "ae-08",
    group: "action-economy",
    title: "自由动作不限次数",
    question: "一回合能说几次话、放开几次手？",
    setup: { combatants: [pc(), goblin()] },
    action: { kind: "use-action", actor: "pc", slot: "free", detail: "说话并放开手持物品" },
    expected: [
      { kind: "note", text: "自由动作不限次数；只有“以自由动作使用攻击威能”受每回合一次的额外限制。" },
      { kind: "economy", target: "pc", slot: "free", remaining: -1, window: "turn" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/自由动作",
        title: "自由动作",
        quote: "生物在任意回合内通常可以按它希望地进行任意数量的自由动作。",
      },
    ],
    covers: ["free-unlimited"],
    status: "confirmed",
  },
  {
    id: "ae-09",
    group: "action-economy",
    title: "自由动作攻击每回合一次",
    question: "两个不同能力都在同一回合给一次自由动作攻击，能打两次吗？",
    setup: { combatants: [pc({ economy: { turn: { freeAttack: 1 } } }), goblin()] },
    action: {
      kind: "use-action",
      actor: "pc",
      slot: "free",
      attack: true,
      detail: "以自由动作再进行一次近战基本攻击",
    },
    expected: [
      { kind: "rejected", code: "free-attack-limit", label: "每回合只能以自由动作使用攻击威能一次" },
      { kind: "note", text: "敌人迫使的自由动作不受这条限制。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/自由动作",
        title: "自由动作",
        quote: "一个生物每回合只能以自由动作使用攻击威能一次。",
      },
    ],
    covers: ["free-attack-limit"],
    status: "confirmed",
  },
  {
    id: "ae-10",
    group: "action-economy",
    title: "行动点换一个额外动作",
    question: "花 1 点行动点会得到什么，代价是什么动作？",
    setup: { combatants: [pc({ economy: { encounter: { "action-point": 1 } } }), goblin()] },
    action: { kind: "use-action", actor: "pc", slot: "action-point", detail: "花费行动点" },
    expected: [
      { kind: "economy", target: "pc", slot: "standard", remaining: 2, window: "turn" },
      { kind: "economy", target: "pc", slot: "action-point", remaining: 0, window: "encounter" },
      { kind: "note", text: "花行动点本身是自由动作；冒险者每遭遇只能花一次，怪物每轮一次。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/花费行动点",
        title: "花费行动点",
        quote: "动作：自由动作……生物在它当前的回合内获得一个额外动作。",
      },
    ],
    covers: ["action-point"],
    status: "confirmed",
  },
  {
    id: "ae-11",
    group: "action-economy",
    title: "自由动作攻击超限交给 DM 确认",
    question: "第二次自由动作攻击，引擎默认怎么做？",
    setup: {
      combatants: [pc({ economy: { turn: { freeAttack: 1 } } }), goblin()],
      situation: ["pc 本回合已用自由动作攻击过一次，再次尝试"],
    },
    action: { kind: "use-action", actor: "pc", slot: "free", attack: true, detail: "第二次以自由动作进行近战基本攻击" },
    expected: [
      { kind: "pending", code: "free-attack-over-limit", label: "默认拒绝；DM 可选择放行，放行后节点标红" },
      { kind: "note", text: "放行时节点写明“DM 特例放行”，复盘能看到这一步越过了规则额度。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/自由动作",
        title: "自由动作",
        quote: "一个生物每回合只能以自由动作使用攻击威能一次。",
      },
      {
        source: "执行方案",
        ref: "执行方案V1.0 · 已确认的范围决定 · 自由动作攻击",
        title: "超限进待决点，默认拒绝；DM 可放行并留痕",
      },
    ],
    covers: ["free-attack-limit"],
    status: "confirmed",
  },
];
