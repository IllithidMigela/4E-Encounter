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
  position: { x: 3, y: 2 },
  reach: 1,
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

const OA_BASIS: Fixture["basis"] = [
  {
    source: "万律书",
    ref: "ch6/借机攻击",
    title: "借机攻击",
    quote: "触发：一个你可见的敌人，要么离开邻近你的一格，要么在邻近你时使用远程或区域威能。",
  },
];

export const OPPORTUNITY_ATTACK_FIXTURES: Fixture[] = [
  {
    id: "oa-01",
    group: "opportunity-attack-reaction",
    title: "离开邻近格触发借机",
    question: "敌人从邻接格走开时，会发生什么？",
    setup: { combatants: [pc(), goblin()], situation: ["哥布林与瓦伦相邻，哥布林开始移动离开"] },
    action: { kind: "move", actor: "goblin", mode: "walk", path: [{ x: 5, y: 2 }, { x: 6, y: 2 }] },
    expected: [
      { kind: "pending", code: "opportunity-attack-choice", label: "引擎暂停，询问瓦伦是否对哥布林进行借机攻击" },
      { kind: "note", text: "借机攻击是一次近战基本攻击，由触发者决定是否使用。" },
    ],
    basis: OA_BASIS,
    covers: ["leaves-square"],
    status: "confirmed",
  },
  {
    id: "oa-02",
    group: "opportunity-attack-reaction",
    title: "被迫移动、快步、传送不触发",
    question: "把敌人推离、自己快步或传送，会引发借机攻击吗？",
    setup: { combatants: [pc(), goblin()], situation: ["哥布林被推离 2 格"] },
    action: { kind: "move", actor: "goblin", mode: "forced-push", path: [{ x: 5, y: 2 }, { x: 6, y: 2 }] },
    expected: [
      { kind: "note", text: "被迫移动、快步、传送都不触发借机攻击，不产生待决点。" },
      { kind: "economy", target: "pc", slot: "opportunity", remaining: 1, window: "turn" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/借机攻击",
        title: "借机攻击",
        quote: "除非效果另有说明，否则特定类型的移动不会引发借机攻击：被迫移动，快步和传送。",
      },
    ],
    covers: ["no-oa-forced-shift-teleport"],
    status: "confirmed",
  },
  {
    id: "oa-03",
    group: "opportunity-attack-reaction",
    title: "贴脸射箭会触发借机",
    question: "在敌人邻接时使用远程威能，会引发借机攻击吗？",
    setup: { combatants: [pc(), goblin()], situation: ["哥布林与瓦伦相邻，哥布林使用短弓攻击"] },
    action: {
      kind: "attack",
      actor: "goblin",
      target: "pc",
      power: "短弓",
      powerKind: "ranged",
      attackBonus: 6,
      defense: "ac",
      d20: 12,
      note: "远程威能",
    },
    expected: [
      { kind: "pending", code: "opportunity-attack-choice", label: "瓦伦可对哥布林进行借机攻击" },
      { kind: "note", text: "区域威能在邻近时使用同样触发。" },
    ],
    basis: OA_BASIS,
    covers: ["ranged-in-melee"],
    status: "confirmed",
  },
  {
    id: "oa-04",
    group: "opportunity-attack-reaction",
    title: "同一回合只借机一次",
    question: "已经借机打过一次，同一回合第二个敌人走开还能再打吗？",
    setup: {
      combatants: [pc({ economy: { turn: { opportunity: 1 } } }), goblin(), goblin({ id: "goblin2", name: "哥布林乙", position: { x: 2, y: 2 } })],
      situation: ["瓦伦本回合已用掉借机动作"],
    },
    action: { kind: "move", actor: "goblin2", mode: "walk", path: [{ x: 2, y: 3 }, { x: 2, y: 4 }] },
    expected: [
      { kind: "economy", target: "pc", slot: "opportunity", remaining: 0, window: "turn" },
      { kind: "note", text: "额度用完，引擎不再生成借机待决点。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/借机动作",
        title: "借机动作",
        quote: "每回合一次：生物每回合只能进行一个借机动作。",
      },
    ],
    covers: ["one-per-turn"],
    status: "confirmed",
  },
  {
    id: "oa-05",
    group: "opportunity-attack-reaction",
    title: "中断发生在触发之前",
    question: "即时中断把目标移出触及范围，原来的攻击还算数吗？",
    setup: {
      combatants: [pc(), goblin()],
      situation: ["哥布林攻击瓦伦，瓦伦使用即时中断快步离开触及范围"],
    },
    action: { kind: "trigger", event: "被近战攻击命中前使用即时中断", actor: "pc", target: "goblin" },
    expected: [
      {
        kind: "nodeOrder",
        nodes: ["哥布林发动攻击", "瓦伦即时中断：快步离开触及", "哥布林攻击失去目标"],
      },
      { kind: "note", text: "中断插入触发发生的时刻，发生在触发结束之前。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/中断",
        title: "中断",
        quote: "即时中断会插入触发发生的时刻，发生在触发结束之前。如果中断会让触发动作无效，则失去那触发动作。",
      },
    ],
    covers: ["interrupt-before-trigger"],
    status: "confirmed",
  },
  {
    id: "oa-06",
    group: "opportunity-attack-reaction",
    title: "反应发生在触发之后",
    question: "被命中后使用的反应，是等这次命中结算完再发生吗？",
    setup: {
      combatants: [pc(), goblin()],
      situation: ["哥布林的爪抓威能对同一目标作两次攻击；第一次命中后瓦伦使用即时反应"],
    },
    action: { kind: "trigger", event: "被爪抓的第一次攻击命中", actor: "pc", target: "goblin" },
    expected: [
      {
        kind: "nodeOrder",
        nodes: ["爪抓第一次攻击结算", "瓦伦即时反应生效", "爪抓第二次攻击结算"],
      },
      { kind: "note", text: "反应等触发结算完，但不必等整个威能结算完。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/反应",
        title: "反应",
        quote: "即时反应会等待它的触发结束，这并不意味着等待包含这个触发的动作结束。",
      },
    ],
    covers: ["reaction-after-trigger"],
    status: "confirmed",
  },
  {
    id: "oa-07",
    group: "opportunity-attack-reaction",
    title: "准备动作引发两次借机",
    question: "在敌人旁边准备一次远程攻击，会引发几次借机攻击？",
    setup: {
      combatants: [pc(), goblin(), goblin({ id: "goblin2", name: "哥布林乙", position: { x: 2, y: 2 } })],
      situation: ["瓦伦在哥布林乙旁边准备一次远程攻击"],
    },
    action: { kind: "custom", description: "瓦伦准备远程攻击；准备时与执行时都在哥布林乙邻接范围内" },
    expected: [
      {
        kind: "nodeOrder",
        nodes: ["准备动作：哥布林乙借机攻击", "执行准备动作：哥布林乙再次借机攻击"],
      },
      { kind: "note", text: "准备一个通常会引发借机攻击的动作，会引发两次。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/触发借机动作",
        title: "触发借机动作",
        quote: "它会引发两次借机攻击：当它准备该动作时，以及当它进行该动作时。",
      },
    ],
    covers: ["ready-double-oa"],
    status: "confirmed",
  },
  {
    id: "oa-08",
    group: "opportunity-attack-reaction",
    title: "威胁触及扩大借机范围",
    question: "有威胁触及 2 的生物，能在 2 格外借机吗？",
    setup: {
      combatants: [pc({ reach: 2 }), goblin({ position: { x: 4, y: 2 } })],
      situation: ["瓦伦具有威胁触及 2，哥布林在 2 格距离"],
    },
    action: { kind: "move", actor: "goblin", mode: "walk", path: [{ x: 5, y: 2 }, { x: 6, y: 2 }] },
    expected: [
      { kind: "pending", code: "opportunity-attack-choice", label: "哥布林离开瓦伦的威胁触及范围，触发借机" },
      { kind: "note", text: "默认触及是 1；威胁触及特征会扩大这个范围。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/威胁触及",
        title: "威胁触及",
        quote: "这特征让这种生物能够对并不邻近它的敌人进行借机攻击。",
      },
    ],
    covers: ["threat-reach"],
    status: "confirmed",
  },
  {
    id: "oa-09",
    group: "opportunity-attack-reaction",
    title: "多个触发由用户排序",
    question: "同一时刻有两个触发都想结算，谁先？",
    setup: {
      combatants: [pc(), goblin(), goblin({ id: "goblin2", name: "哥布林乙", position: { x: 2, y: 2 } })],
      situation: ["瓦伦同时触发两个反应来源"],
    },
    action: { kind: "trigger", event: "同一时点出现两个待决触发", actor: "pc" },
    expected: [
      { kind: "pending", code: "trigger-order", label: "由用户决定两个触发的结算顺序" },
      { kind: "note", text: "多个触发同时发生时，顺序由用户决定，不自动排序。" },
    ],
    basis: [
      {
        source: "核心需求",
        ref: "核心需求V1.0 · 回合、行动与触发",
        title: "多个触发同时发生",
        quote: "由用户决定顺序。",
      },
    ],
    covers: ["simultaneous-order"],
    status: "confirmed",
  },
  {
    id: "oa-10",
    group: "opportunity-attack-reaction",
    title: "借机计数按每个生物的回合重置",
    question: "同一轮内，两个敌人分别在自己的回合走开，瓦伦能各借机一次吗？",
    setup: {
      combatants: [pc(), goblin(), goblin({ id: "goblin2", name: "哥布林乙", position: { x: 2, y: 2 } })],
      situation: ["同一轮内，哥布林甲和哥布林乙分别在各自的回合离开瓦伦邻格"],
    },
    action: { kind: "trigger", event: "哥布林乙在自己的回合离开瓦伦邻格", actor: "pc", target: "goblin2" },
    expected: [
      { kind: "economy", target: "pc", slot: "opportunity", remaining: 0, window: "turn" },
      {
        kind: "note",
        text: "借机额度在哥布林乙的回合开始时重置为 1；所以同一轮内可在每个其他生物的回合各借机一次。",
      },
      {
        kind: "note",
        text: "借机动作虽“像即时动作”，但特殊条款优先，不占用即时动作每轮一次的额度，两者分开计数。",
      },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch1/动作类型",
        title: "动作类型",
        quote: "一个生物在除它自己回合外每个回合都能进行一个借机动作。",
      },
      {
        source: "万律书",
        ref: "ch6/借机动作",
        title: "借机动作",
        quote: "每回合一次：生物每回合只能进行一个借机动作（可以在每个其他生物的回合内）。",
      },
      {
        source: "万律书",
        ref: "ch6/即时动作",
        title: "即时动作",
        quote: "每轮一次：生物每轮只能进行一个即时动作。",
      },
    ],
    covers: ["oa-counting", "one-per-turn"],
    status: "confirmed",
  },
];
