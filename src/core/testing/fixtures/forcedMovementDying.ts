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

const FORCED_BASIS: Fixture["basis"] = [
  {
    source: "万律书",
    ref: "ch6/被迫移动",
    title: "被迫移动",
    quote: "拉近：每一格都必须使目标离拉近它的生物或效果更近；推离：每一格都必须更远；滑动：可以向任何方向移动。",
  },
];

export const FORCED_MOVEMENT_DYING_FIXTURES: Fixture[] = [
  {
    id: "fm-01",
    group: "forced-movement-dying",
    title: "拉近每格都必须更近",
    question: "拉近 3 格能把目标拉到施法者身后吗？",
    setup: { combatants: [pc(), ogre()] },
    action: { kind: "move", actor: "ogre", mode: "forced-pull", path: [{ x: 3, y: 2 }], note: "被瓦伦拉近 3 格" },
    expected: [
      { kind: "position", target: "ogre", at: { x: 3, y: 2 } },
      { kind: "note", text: "大型食人魔不能进入 pc 的空间，拉近在最近的可占据格停止。" },
    ],
    basis: FORCED_BASIS,
    covers: ["pull-approach"],
    status: "confirmed",
  },
  {
    id: "fm-02",
    group: "forced-movement-dying",
    title: "推离每格都必须更远",
    question: "推离 3 格能把目标推向侧面吗？",
    setup: { combatants: [pc(), ogre()] },
    action: {
      kind: "move",
      actor: "ogre",
      mode: "forced-push",
      path: [{ x: 5, y: 2 }, { x: 6, y: 2 }, { x: 7, y: 2 }],
      note: "被瓦伦推离 3 格",
    },
    expected: [
      { kind: "position", target: "ogre", at: { x: 7, y: 2 } },
      { kind: "note", text: "每一格都必须让目标离推离来源更远。" },
    ],
    basis: FORCED_BASIS,
    covers: ["push-recede"],
    status: "confirmed",
  },
  {
    id: "fm-03",
    group: "forced-movement-dying",
    title: "滑动可以任意方向",
    question: "滑动 3 格能往侧面拉吗？",
    setup: { combatants: [pc(), ogre()] },
    action: {
      kind: "move",
      actor: "ogre",
      mode: "forced-slide",
      path: [{ x: 4, y: 3 }, { x: 4, y: 4 }, { x: 4, y: 5 }],
    },
    expected: [
      { kind: "position", target: "ogre", at: { x: 4, y: 5 } },
      { kind: "note", text: "滑动不受“更近/更远”限制。" },
    ],
    basis: FORCED_BASIS,
    covers: ["slide-any"],
    status: "confirmed",
  },
  {
    id: "fm-04",
    group: "forced-movement-dying",
    title: "被迫移动距离是上限",
    question: "“滑动最多 4 格”可以只滑 2 格吗？",
    setup: { combatants: [pc(), ogre()] },
    action: {
      kind: "move",
      actor: "ogre",
      mode: "forced-slide",
      path: [{ x: 5, y: 2 }, { x: 6, y: 2 }],
      note: "威能写的是滑动最多 4 格",
    },
    expected: [
      { kind: "position", target: "ogre", at: { x: 6, y: 2 } },
      { kind: "note", text: "距离是最大值，可以少移，也可以完全不动。" },
    ],
    basis: FORCED_BASIS,
    covers: ["max-distance"],
    status: "confirmed",
  },
  {
    id: "fm-05",
    group: "forced-movement-dying",
    title: "被迫移动无视困难地形",
    question: "被推过困难地形，会少推几格吗？",
    setup: {
      combatants: [pc(), ogre()],
      permanents: [{ id: "rubble", name: "碎石", kind: "terrain", cells: [{ x: 5, y: 2 }, { x: 6, y: 2 }], difficult: true }],
      situation: ["食人魔被推离的路径经过困难地形"],
    },
    action: {
      kind: "move",
      actor: "ogre",
      mode: "forced-push",
      path: [{ x: 5, y: 2 }, { x: 6, y: 2 }, { x: 7, y: 2 }],
    },
    expected: [
      { kind: "position", target: "ogre", at: { x: 7, y: 2 } },
      { kind: "note", text: "被迫移动不花目标的速度，也不因困难地形加价。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/被迫移动",
        title: "被迫移动",
        quote: "无视困难地形：被迫移动不受困难地形影响。无视速度：目标的速度与它被迫移动的距离是无关的。",
      },
    ],
    covers: ["ignores-difficult"],
    status: "confirmed",
  },
  {
    id: "fm-06",
    group: "forced-movement-dying",
    title: "被迫移动不触发借机",
    question: "被推着穿过敌人身边，会挨借机攻击吗？",
    setup: { combatants: [pc(), ogre()] },
    action: {
      kind: "move",
      actor: "ogre",
      mode: "forced-slide",
      path: [{ x: 4, y: 3 }, { x: 4, y: 4 }],
    },
    expected: [
      { kind: "economy", target: "pc", slot: "opportunity", remaining: 1, window: "turn" },
      { kind: "note", text: "被迫移动不触发由移动引发的借机攻击。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/被迫移动",
        title: "被迫移动",
        quote: "不触发借机动作：当一个目标被拉近，推离或滑动时，它不会引发由于移动触发的借机动作。",
      },
    ],
    covers: ["no-oa"],
    status: "confirmed",
  },
  {
    id: "fm-07",
    group: "forced-movement-dying",
    title: "障碍挡住被迫移动",
    question: "把目标推向墙，它会穿墙吗？",
    setup: {
      combatants: [pc(), ogre()],
      permanents: [{ id: "wall", name: "石墙", kind: "terrain", cells: [{ x: 6, y: 2 }], blocksMovement: true }],
      situation: ["食人魔被推离，路径第二格是墙"],
    },
    action: {
      kind: "move",
      actor: "ogre",
      mode: "forced-push",
      path: [{ x: 5, y: 2 }, { x: 6, y: 2 }, { x: 7, y: 2 }],
    },
    expected: [
      { kind: "position", target: "ogre", at: { x: 5, y: 2 } },
      { kind: "note", text: "目标不能被迫穿过障碍地形；目的地还必须是容得下它的未占据空间。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/被迫移动",
        title: "被迫移动",
        quote: "目标不能被迫穿过障碍地形……目的地必须是与目标至少一样大的未被占据的空间。",
      },
    ],
    covers: ["blocked-destination"],
    status: "confirmed",
  },
  {
    id: "fm-08",
    group: "forced-movement-dying",
    title: "被推入妨害地形可豁免",
    question: "被推下悬崖时，能靠豁免站住吗？",
    setup: {
      combatants: [pc(), ogre()],
      permanents: [{ id: "lava", name: "熔岩", kind: "terrain", cells: [{ x: 7, y: 2 }] }],
      situation: ["食人魔被推离，终点是熔岩；立即豁免掷出 15"],
    },
    action: { kind: "save", target: "ogre", d20: 15, against: "避免进入妨害地形" },
    expected: [
      { kind: "position", target: "ogre", at: { x: 6, y: 2 } },
      { kind: "condition", target: "ogre", condition: "prone", present: true },
      { kind: "note", text: "豁免成功则在进入妨害地形前的最后一格倒地，然后被迫移动结束。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/被迫移动",
        title: "被迫移动",
        quote: "如果豁免成功，则在它将要坠落或进入那地形之前，它在它占据的最后一格上倒地。",
      },
    ],
    covers: ["hazard-save"],
    status: "confirmed",
  },
  {
    id: "fm-09",
    group: "forced-movement-dying",
    title: "束缚挡住被迫移动，定身挡不住",
    question: "被束缚和被定身的目标，谁能被推走？",
    setup: { combatants: [pc(), ogre({ conditions: ["restrained"] })] },
    action: { kind: "move", actor: "ogre", mode: "forced-push", path: [{ x: 5, y: 2 }] },
    expected: [
      { kind: "rejected", code: "restrained-blocks-forced-move", label: "束缚阻止拉近、推离、滑动" },
      { kind: "note", text: "定身不阻止被迫移动；束缚才阻止。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/被迫移动",
        title: "被迫移动",
        quote: "定身不会阻止目标被拉近，推离或滑动，但束缚会阻止。",
      },
    ],
    covers: ["restrained-vs-immobilized"],
    status: "confirmed",
  },
  {
    id: "fm-10",
    group: "forced-movement-dying",
    title: "冒险者到 0 就濒死",
    question: "冒险者生命值降到 0，是死还是濒死？",
    setup: { combatants: [pc({ hp: 5 }), ogre()] },
    action: { kind: "damage", source: "ogre", target: "pc", damage: { amount: 8, origin: "attack" } },
    expected: [
      { kind: "hp", target: "pc", value: -3 },
      { kind: "lifeState", target: "pc", state: "dying" },
      { kind: "condition", target: "pc", condition: "unconscious", present: true },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/濒死与死亡",
        title: "濒死与死亡",
        quote: "当冒险者的生命值降到 0 或更低时，他失去意识且濒死。任何他受到的额外的伤害会继续减少当前生命值，直到他死亡。",
      },
    ],
    covers: ["pc-dying"],
    status: "confirmed",
  },
  {
    id: "fm-11",
    group: "forced-movement-dying",
    title: "怪物到 0 默认死亡",
    question: "怪物生命值降到 0，会像冒险者一样濒死吗？",
    setup: { combatants: [pc(), ogre({ hp: 3 })] },
    action: { kind: "damage", source: "pc", target: "ogre", damage: { amount: 8, origin: "attack" } },
    expected: [
      { kind: "lifeState", target: "ogre", state: "dead" },
      { kind: "note", text: "冒险者可以选择让怪物失去意识而不是杀死它；不选则默认死亡。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/怪物和死亡",
        title: "怪物和死亡",
        quote: "怪物和 DM 控制的角色在生命值降到 0 时通常会死亡，除非冒险者选择使它们失去意识。",
      },
    ],
    covers: ["monster-death"],
    status: "confirmed",
  },
  {
    id: "fm-12",
    group: "forced-movement-dying",
    title: "治疗立刻结束濒死",
    question: "濒死角色受到治疗，会先救回意识吗？",
    setup: { combatants: [pc({ hp: 0, conditions: ["dying", "unconscious"] }), ogre()] },
    action: { kind: "heal", source: "ally", target: "pc", amount: 10, spendSurge: true },
    expected: [
      { kind: "hp", target: "pc", value: 10 },
      { kind: "lifeState", target: "pc", state: "alive" },
      { kind: "condition", target: "pc", condition: "dying", present: false },
      { kind: "note", text: "当前生命值大于 0 即恢复意识，但仍倒地直到起身。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/濒死",
        title: "濒死",
        quote: "当此生物恢复生命值时，该状态在此生物上立刻结束。",
      },
    ],
    covers: ["dying-condition", "healing-dying"],
    status: "confirmed",
  },
  {
    id: "fm-13",
    group: "forced-movement-dying",
    title: "死亡豁免三种结果",
    question: "濒死角色回合结束的死亡豁免，掷出 9 意味着什么？",
    setup: { combatants: [pc({ hp: 0, conditions: ["dying"] }), ogre()], situation: ["这是 pc 第一次死亡豁免"] },
    action: { kind: "save", target: "pc", d20: 9, against: "死亡豁免" },
    expected: [
      { kind: "lifeState", target: "pc", state: "dying" },
      { kind: "note", text: "9 或更低记一次失败；累计三次失败死亡；10-19 无变化；20+ 可花费回复力并恢复意识。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/濒死与死亡",
        title: "濒死与死亡",
        quote: "9 或更低：冒险者离死亡又近了一步。如果……这一结果出现了 3 次，则他死亡。10-19：无变化。20 或更高：能够花费一个回复力。",
      },
    ],
    covers: ["death-save"],
    status: "confirmed",
  },
  {
    id: "fm-14",
    group: "forced-movement-dying",
    title: "降到负的重伤值即死亡",
    question: "濒死角色再受到多少伤害会直接死亡？",
    setup: {
      combatants: [pc({ hp: 5, maxHp: 40, bloodied: 20 }), ogre()],
      situation: ["pc 生命值 5，重伤值 20；这次受到 30 点伤害"],
    },
    action: { kind: "damage", source: "ogre", target: "pc", damage: { amount: 30, origin: "attack" } },
    expected: [
      { kind: "hp", target: "pc", value: -25 },
      { kind: "lifeState", target: "pc", state: "dead" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/濒死与死亡",
        title: "濒死与死亡",
        quote: "当冒险者受到伤害，而此伤害会将他的当前生命值降到负的重伤值时，该冒险者死亡。",
      },
    ],
    covers: ["negative-bloodied"],
    status: "confirmed",
  },
  {
    id: "fm-15",
    group: "forced-movement-dying",
    title: "濒死且没有回复力",
    question: "濒死角色被要求花回复力治疗，但没有回复力，结果如何？",
    setup: { combatants: [pc({ hp: -5, maxHp: 40, bloodied: 20, surges: 0 }), ogre()] },
    action: { kind: "heal", source: "ally", target: "pc", amount: 12, spendSurge: true },
    expected: [
      { kind: "hp", target: "pc", value: 1 },
      { kind: "lifeState", target: "pc", state: "alive" },
      { kind: "note", text: "没有回复力时治疗仍有最低效果：生命值回到 1。" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/治疗和濒死",
        title: "治疗和濒死",
        quote: "如果该恢复效果要求冒险者花费一个回复力，而他并没有回复力剩余，则该治疗还是会有点作用：他生命值恢复到 1 点。",
      },
    ],
    covers: ["healing-dying"],
    status: "confirmed",
  },
  {
    id: "fm-16",
    group: "forced-movement-dying",
    title: "濒死状态下的累计伤害也会致死",
    question: "PC 已经 −3 血濒死，再受到 12 点伤害，会怎样？",
    setup: {
      combatants: [pc({ hp: -3, maxHp: 30, bloodied: 15, conditions: ["dying", "unconscious"] }), ogre()],
      situation: ["pc 当前 −3 血（重伤值 15），这次再受到 12 点伤害"],
    },
    action: { kind: "damage", source: "ogre", target: "pc", damage: { amount: 12, origin: "attack" } },
    expected: [
      { kind: "hp", target: "pc", value: -15 },
      { kind: "lifeState", target: "pc", state: "dead" },
    ],
    basis: [
      {
        source: "万律书",
        ref: "ch6/濒死与死亡",
        title: "濒死与死亡",
        quote:
          "任何他受到的额外的伤害会继续减少当前生命值，直到他死亡。当冒险者受到伤害，而此伤害会将他的当前生命值降到负的重伤值时，该冒险者死亡。",
      },
    ],
    covers: ["negative-bloodied"],
    status: "confirmed",
  },
];
