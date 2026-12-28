// 遭遇战模拟器核心数据模型（D&D 4E）

export type Team = "pc" | "monster";

/** 左侧导航视图 */
export type AppView = "battle" | "flow" | "analyze" | "monsters" | "characters" | "carbuild" | "homebrew" | "rules" | "settings" | "export" | "builder";

/** 遮蔽级：一格一种遮蔽（天然互斥），dark 覆盖 heavy 覆盖 light；dim 为昏暗（弱光） */
export type FogLevel = "light" | "heavy" | "dark" | "dim";

/** 场景画笔工具 */
export type LineTool = "freeLine" | "sightLine" | "coverLine";
export function isLineTool(tool: TerrainTool): tool is LineTool {
  return tool === "freeLine" || tool === "sightLine" || tool === "coverLine";
}

export type TextCorner = "nw" | "ne" | "sw" | "se";
export interface TextPointer { corner: TextCorner; target: string; x: number; y: number }
export interface MapText {
  image?:string;
  id: string; x: number; y: number; text: string;
  width?: number; height?: number; pointers?: TextPointer[];
}

export type TerrainTool =
  | "text"
  | "wall"
  | "freeWall"
  | "edgeWall"
  | "transparentWall"
  | "lowWall"
  | LineTool
  | "difficult"
  | "lightFog"
  | "heavyFog"
  | "dark"
  | "dim"
  | "water"
  | "chasm"
  | "color"
  | "erase"
  | null;

/** 场景画笔工具（布置桌面·场景面板）的定义：key → 标签 / 图标 / 说明 */
export const TERRAIN_TOOLS: { key: Exclude<TerrainTool, null>; label: string; icon: string; desc: string }[] = [
  { key: "wall", label: "墙体", icon: "brick_wall", desc: "不可通行的墙/障碍，阻断移动与效果线。" },
  { key: "freeLine", label: "自由测线", icon: "straighten", desc: "点击两点测量。Shift 吸附格心，Alt 吸附格角，右键退出。" },
  { key: "text", label: "文本框", icon: "text_fields", desc: "点击地图添加文字。选中文本框后按住四角拖动调整大小（对角固定），点击角点连续指向棋子或地形，再点目标取消，右键结束。" },
  { key: "sightLine", label: "视线", icon: "visibility", desc: "点击观察者和目标，检查视线、效果线与隐蔽。" },
  { key: "coverLine", label: "掩护", icon: "shield", desc: "依次点击攻击者和目标，查看四角连线与掩护减值。右键退出。" },
  { key:"transparentWall",label:"透明墙",icon:"window",desc:"阻挡移动和效果线，但不遮挡视线。" },
  { key:"lowWall",label:"矮墙",icon:"fence",desc:"移到格子中央的横带或竖带预览，单击放置，再点同向移除。横穿时提供部分掩护，不截断效果线。移动成本按普通格处理，可另加困难地形。" },
  { key:"freeWall",label:"自由墙体",icon:"polyline",desc:"边框墙体的自由画法：点击起点和终点绘制折线，可画斜墙或半格墙。默认吸附半格，Shift 锁定方向，Alt 精确绘制，右键结束。" },
  { key:"edgeWall",label:"边框墙体",icon:"border_outer",desc:"靠近格边中段 1/3 预览，单击绘制、按住左键拖动连续绘制，再点一次移除。可切换实体墙/透明墙/矮墙材质。" },
  { key: "difficult", label: "困难地形", icon: "grass", desc: "进入每格额外消耗 1 点移动力。" },
  { key: "water", label: "水域", icon: "water", desc: "水域/浅水：通常按困难地形算，进入需额外移动力；深水可能不可通行。" },
  { key: "chasm", label: "坠落地形", icon: "landslide", desc: "坠落地形/深渊：坠落格不可通行，越过或被迫移动需规避，跌入另有坠落伤害。" },
  { key: "lightFog", label: "轻迷雾", icon: "cloud", desc: "轻度遮蔽：远程命中受到减值（可提供部分隐蔽）。" },
  { key: "heavyFog", label: "重迷雾", icon: "blur_on", desc: "重度遮蔽：大幅阻碍视线，命中承减值。" },
  { key: "dark", label: "黑暗区域", icon: "dark_mode", desc: "黑暗：缺乏光照，命中承减值，部分生物黑暗视觉。" },
  { key: "dim", label: "昏暗区域", icon: "nights_stay", desc: "昏暗/弱光：轻度光照不足，命中轻微承减，部分生物昏暗视觉。" },
  { key: "color", label: "涂色", icon: "format_paint", desc: "涂色工具：给地图格子涂上所选颜色（按住左键拖动连续涂色）。" },
  { key: "erase", label: "擦除", icon: "ink_eraser", desc: "格内拖动擦除地形和涂色。对准已有边框墙中段，红色高亮时点击或沿边拖动擦除；点击文本框发出的箭头可单独移除指向，点击文本框则删除整框。" },
];

/** 怪物/角色队伍（布置桌面·角色面板）成员 */
export interface PartyMember {
  id: string;
  name: string;
  /** NPC（来自怪物数据）或导入的角色 */
  source: "monster" | "pc";
  /** 可直接构建成 combatant 的战斗属性快照 */
  stats: CombatantStats;
  /** 棋子描边颜色；undefined = 默认无描边 */
  color?: string;
}

/** 一支角色/NPC 队伍 */
export interface Party {
  id: string;
  name: string;
  members: PartyMember[];
}

export type DefenseKey = "ac" | "fort" | "ref" | "will";

export const DEFENSE_LABEL: Record<DefenseKey, string> = {
  ac: "AC",
  fort: "强韧",
  ref: "反射",
  will: "意志",
};

/** 攻击类型（对应 wiki 怪物的动作分区） */
export type AttackKind = "standard" | "move" | "minor" | "free" | "immediate" | "opportunity" | "aura" | "trait" | "none";

export const KIND_LABEL: Record<AttackKind, string> = {
  standard: "标准",
  move: "移动",
  minor: "次要",
  free: "自由",
  immediate: "触发",
  opportunity: "借机",
  aura: "灵气",
  trait: "特性",
  none: "无动作",
};

/** 伤害类型（4e 主要能量类型 + 物理） */
export type DamageType =
  | "acid"
  | "cold"
  | "fire"
  | "force"
  | "lightning"
  | "thunder"
  | "radiant"
  | "necrotic"
  | "poison"
  | "psychic"
  | "physical";

export const DAMAGE_TYPE_LABEL: Record<DamageType, string> = {
  acid: "强酸",
  cold: "寒冰",
  fire: "火焰",
  force: "力场",
  lightning: "闪电",
  thunder: "雷鸣",
  radiant: "光耀",
  necrotic: "暗蚀",
  poison: "毒素",
  psychic: "心灵",
  physical: "物理",
};

/** 中文伤害类型词 → 标准键（解析用）；"none" 表示无类型 */
export const DAMAGE_TYPE_ZH: Record<string, DamageType> = {
  强酸: "acid",
  酸: "acid",
  寒冰: "cold",
  冰霜: "cold",
  寒冰伤害: "cold",
  火焰: "fire",
  火: "fire",
  闪电: "lightning",
  雷鸣: "thunder",
  光耀: "radiant",
  光明: "radiant",
  暗蚀: "necrotic",
  暗影: "necrotic",
  毒素: "poison",
  心灵: "psychic",
  神经: "psychic",
  精神: "psychic",
  力场: "force",
  物理: "physical",
  钝击: "physical",
  穿刺: "physical",
  挥砍: "physical",
};

/** 以威能使用者为中心，先选效果承受者或受令者。 */
export interface RecipientRule {
  distance:number;
  max:number;
  alliesOnly:boolean;
  orCondition?:ConditionKey;
  enemiesOnly?:boolean;
  ongoingType?:DamageType;
}

/** 由受令者自己的基本攻击和速度实例化，目标关系也以受令者为准。 */
export interface GrantedAction {
  basic: ("melee"|"ranged")[];
  cost: "free"|"none";
  target: "chosen"|"nearestAlly"|"normal";
  shift?: "speed" | number;
  onHitSlide?: number;
  eligibility?: RecipientRule;
  onHitCondition?: {condition:ConditionKey; saveOn:"end"; raw:string};
}
export type SaveFailure = {grant:GrantedAction} | {linkedCondition:ConditionKey};

/** 持续伤害（结构化）：不同类型各自生效各自豁免，相同类型取最高 */
export interface OngoingDamage {
  failures?: SaveFailure[];
  failed?: number;
  sourceId?: string;
  linkedCondition?: ConditionKey;
  /** 伤害类型（标准键或原始中文；缺省/空 = 无类型） */
  type?: string;
  value: number;
  /** grabEnd 仅随擒抱解除，不独立豁免。 */
  saveOn: "end" | "start" | "grabEnd";
  grabDeadline?: ConditionDeadline;
  /** 附加说明（如「且不能起身」），保留原文供展示 */
  note?: string;
}

/**
 * 威能效果语义化（第 2 层）：短语模式 → 可执行效果。
 * 每个词映射到模拟器的表现与结算；解析不出的标 kind="manual"（DM 裁决），绝不静默丢失。
 */
export type HitState = { subject:"source"|"target"; condition:ConditionKey|"bloodied"; negate?:boolean;
  otherSource?:boolean; or?:HitState[] };
export type BattlefieldCondition =
  | { kind:"combatAdvantage" }
  | { kind:"attackMode"; mode:"charge"|"opportunity" }
  | { kind:"burstOrigin" } | { kind:"noCover" } | { kind:"hiddenFromTarget" }
  | { kind:"perception"; observer:"source"|"target"; test:"unseen"|"invisible"|"concealed"|"totalConcealment" }
  | { kind:"nearby"; center:"source"|"target"; relation:"ally"|"enemy"|"target"; distance:number;
      adjacent?:boolean; excludeTarget?:boolean; species?:string; min?:number; max?:number }
  | { kind:"endedForm"; form:string };
export type Prohibition = "concealment" | "shift" | "stand" | "teleport";

export type FormEnd = "reuse" | "zeroHp" | "attack" | "start" | "end" | "encounter" | "save";
export interface FormOption {
  name:string;
  size?:string;
  /** 卡面限定的外观，不据此改写原种族、装备或占格。 */
  restriction?:string;
  stats?:Partial<Record<DefenseKey | "attack",number>>;
  modifiers?:Partial<Record<DefenseKey | "attack",number>>;
}
export interface FormRule {
  physical:boolean;
  options:FormOption[];
  ends:FormEnd[];
  duration?:string;
  equipment?:"appearance"|"unchanged";
  keepStats?:true;
  requiresSeen?:true;
  insightDC?:number;
  review?:string[];
}

export type RemovalRule = {
  subject: "source" | "target";
  returnTo: "original" | "adjacent" | {x:number;y:number};
  /** 另一方的生命值或共同豁免决定返场。 */
  zeroHp?: boolean;
  death?: boolean;
  linkedSave?: {type:DamageType; condition:ConditionKey};
  freeRelease?: boolean;
  escapeDC?: number;
  saveOn?: "start" | "end";
  turns?: number;
  damage?: {at:"start"|"end"; value:number; type?:DamageType};
  /** 依赖人工核对的前提和例外。未确认时不得执行。 */
  review?: string;
};

export interface RemovalState {
  rule: RemovalRule;
  sourceId: string;
  targetId: string;
  powerKey: string;
  origin: {x:number;y:number};
  /** 效果已终止，等候选格。冻结结束时的锚点。 */
  ended?: {anchor?:{x:number;y:number;size:number}};
}

export interface EffectSpec {
  removal?: RemovalRule;
  form?:FormRule;
  /** 未写时限的擒抱保留至解除。共同豁免由 linkedCondition 所在的持续伤害负责。 */
  grab?: {
    escapeDC?:number;
    expires?:{subject:"source"|"target";at:"start"|"end"};
    /** 仅约束本次新增擒抱。使用威能本身的前提另存 requirements。 */
    guard?:"noGrab"|"oneTarget";
  };
  /** 与本条持续伤害共掷一次豁免。 */
  linkedCondition?: ConditionKey;
  failures?: SaveFailure[];
  /** 随攻击结果提交，和伤害共用撤回记录。 */
  onResolve?: boolean;
  ifState?: HitState;
  requiresAdvantage?: boolean;
  untilNonAdjacentStart?: boolean;
  critical?: boolean;
  prohibit?: Prohibition;
  sourceOnly?: boolean;
  kind:
    | "removeFromPlay"
    | "condition" // 施加状态（可豁免终止）
    | "ongoing" // 持续伤害
    | "push"
    | "pull"
    | "slide" // 强制移动
    | "prone" // 击倒（倒地）
    | "tempHp" // 获得临时生命
    | "regeneration" // 再生
    | "mark" // 被标记
    | "teleport" // 传送
    | "heal" // 恢复生命（治疗）
    | "grantCA" // 提供战斗优势（目标被攻击时攻击方 +2）
    | "buff" // 防御加值/减值（defMods 生效）/ 攻击骰加减值（atkMods 生效）
    | "zone" // 区域/结界生成（墙/爆发区域，含时长；挂载为效果条目供 DM 放置）
    | "move" // 移动效果（快步/以速度移动；挂载为效果条目供 DM 指定落点）
    | "resist" // 临时抗力（对某伤害类型，含时长）
    | "prohibit"
    | "hidden" // 隐形/隐蔽/相位移动（批 4c-1：目标隐形=全隐蔽、获得隐蔽=部分隐蔽、相位移动=可穿越障碍；挂载为效果条目供 DM 沿用）
    | "transform" // 自身形态与外观，旧版无 form 的条目只能供 DM 记录
    | "removeCondition" // 行动恢复类：回合结束时移除自身指定状态（如「每当该龙回合结束时，其身上任何晕眩、震慑或受控效果终止」）
    | "auraDamage" // 灵气回合触发伤害（「任何在该灵气内开始/结束回合的敌人受到N点伤害」；由回合开始/结束结算自动扣血）
    | "auraHeal" // 灵气回合触发治疗（「任何在该灵气内开始/结束回合的…盟友恢复 N点生命值」；由回合开始/结束结算自动回血）
    | "auraOngoing" // 灵气回合触发持续伤害（「任何在该灵气内开始/结束回合的敌人受到 N点持续伤害（豁免终止）」；由回合开始/结束结算挂载持续伤害）
    | "auraCondition" // 灵气回合触发状态（「任何在该灵气内开始/结束回合的敌人迟缓直到其下回合开始」；由回合开始/结束结算施加状态并按 condUntil 到期）
    | "manual"; // 无法解析 → DM 裁决
  /** 原始短语（保留原文，兜底展示） */
  raw: string;
  /** 生效时机：hit=仅命中生效、miss=仅未命中生效、缺省=命中&未命中皆生效（4e：命中/失手段按命中与否，效果段恒生效） */
  when?: "hit" | "miss";
  /** 持续伤害 / 临时生命 / 再生 / 强制移动距离 的数值 */
  value?: number;
  /** 持续伤害类型（标准键） */
  type?: string;
  /** 豁免终止标记：豁免时机（end=回合结束；start=回合开始） */
  saveOn?: "end" | "start";
  /** 状态键（kind=condition 时） */
  condition?: ConditionKey;
  /** 附加说明（原文片段） */
  note?: string;
  /** 展示标签（kind=grantCA/buff 时） */
  label?: string;
  /** 时长文本（如「直到其下回合结束」「遭遇结束」） */
  duration?: string;
  /** 命中栏明确指定施加者的下一回合结束，确认效果时再绑定实例。 */
  untilSourceEnd?: boolean;
  untilTargetEnd?: boolean;
  /** 依赖施加者对目标的擒抱，本身不建立擒抱。 */
  untilGrabEnd?: boolean;
  /** 同一命中句明确要求共同豁免，结算时再绑定施加者实例。 */
  sharedSave?: string;
  /** 持续至下回合开始（轮到时清除） */
  untilNextTurn?: boolean;
  /** 增益受体判定（正面效果）：self=施法者自身、ally=一名盟友、selfAlly=施法者或范围内一名盟友。
   *  效果结算需据此判断受体，而非默认受击目标。 */
  beneficiary?: "self" | "ally" | "selfAlly";
  /** 提供战斗优势（kind=grantCA） */
  grantCA?: boolean;
  /** 防御修正（kind=buff：所有防御统一加/减值） */
  defMods?: Partial<Record<DefenseKey, number>>;
  /** 攻击骰修正（kind=buff：影响持有者攻击骰） */
  atkMods?: number;
  /** 豁免骰修正（kind=buff：目标在做豁免时受到减值，如「目标在此豁免骰上受到-4减值」；读 1 豁免目标侧修正） */
  saveMods?: number;
  /** 伤害骰修正（kind=buff：命中后伤害骰加/减值，如「在伤害骰上获得+5加值」；挂载为效果条目，结算时 DM 手动计） */
  dmgMods?: number;
  /** 传送目标相对位置（kind=teleport：传送到邻近目标的一格等；dx/dy 为相对目标格的偏移） */
  teleportRelative?: { dx: number; dy: number };
  /** 触发时点（kind=auraDamage）：start=目标回合开始 / end=目标回合结束 / enter=进入时 */
  trigger?: "start" | "end" | "enter";
  /** 持有者重伤时替代伤害（kind=auraDamage：「在该X重伤时则为 M伤害」） */
  bloodiedValue?: number;
  /** 仅持有者重伤时生效（kind=auraDamage：前置「在该X重伤期间」） */
  bloodiedOnly?: boolean;
  /** 目标阵营（kind=auraDamage：敌人→enemy；盟友→ally；生物→不设=任意） */
  faction?: "enemy" | "ally";
  /** 目标重伤时才触发（kind=auraHeal：「…的（重伤的）盟友恢复 N点生命值」；目标自身须重伤） */
  targetBloodied?: boolean;
  /** 状态到期边界（kind=auraCondition）：「直到其下回合开始」→start；「直到其下回合结束/终止」→end */
  expires?: "start" | "end";
  /** 状态到期锚定持有者（kind=auraCondition）：「直到该X下回合开始」（X=灵气持有者，如冰魔虚弱寒气）；
   * true=以持有者下回合边界为准（到期时清）；false/缺省=以目标自身下回合边界为准。 */
  expiryOwner?: boolean;
  /** 持有者回合触发（kind=auraCondition·批 6e）：「任何在该X回合开始时位于该灵气内的敌人被标记…」
   * true=由持有者回合开始时触发（对象为当时灵气内的所有目标，auraOwnerConditionTick 结算）；
   * false/缺省=由目标自身回合开始/结束触发。 */
  ownerTrigger?: boolean;
}

/** 战斗阶段（阶段检查的粒度）：回合开始 / 回合结束 / 被命中 */
export type BattlePhase = "turnStart" | "turnEnd" | "hit";

/** 阶段检查命中的一次效应触发（来源 + 触发条件已满足 + 载荷）。
 * 由 auraRunner.collectPhaseTriggers 在每个阶段对棋子统一检查收集；灵光回合触发与反应类威能共用。 */
export interface PhaseTriggerHit {
  /** 队列按实际执行时的双方生命复核条件和替代数值。 */
  auraRule?: import("./battle/auraSpec").AuraSpec;
  /** 已完整解析的灵气状态，与进入及持有者开始共用同一挂载路径。 */
  auraEffect?: EffectApplyTarget;
  kind: "auraDamage" | "auraHeal" | "auraOngoing" | "auraCondition" | "immediate";
  /** 效应持有者（灵气持有者 / 反应威能拥有者） */
  owner: Combatant;
  /** 来源威能 */
  power: AttackOption;
  /** 触发该效应的效果规格（aura 类；immediate 类为空） */
  spec?: EffectSpec;
  /** 受影响棋子 */
  target: Combatant;
  /** 载荷（auraDamage）：触发伤害值 */
  dmg?: number;
  /** 载荷（auraDamage/auraOngoing）：伤害类型标准键 */
  type?: string;
  /** 载荷（auraDamage/auraOngoing）：持有者重伤时取血伤值 */
  bloodied?: boolean;
  /** 载荷（auraHeal）：治疗量 */
  heal?: number;
  /** 载荷（auraHeal）：目标须重伤 */
  targetBloodied?: boolean;
  /** 载荷（auraOngoing）：持续伤害值 */
  value?: number;
  /** 载荷（auraOngoing）：豁免时机 */
  saveOn?: "end" | "start";
  /** 载荷（auraCondition）：施加的状态键 */
  condition?: ConditionKey;
  /** 载荷（auraCondition）：状态到期边界 */
  expires?: "start" | "end";
  /** 载荷（auraCondition）：到期锚定持有者 */
  expiryOwner?: boolean;
  /** 附加说明（如「且不能传送」） */
  note?: string;
}

/** 已挂载到棋子上的效果（当前效果列表：数据栏/右栏/hover 卡集中显示） */
export interface ActiveEffect {
  form?:{
    powerKey:string; physical:boolean; option:FormOption; ends:FormEnd[];
    individual?:string; equipment?:FormRule["equipment"]; insightDC?:number; revealedTo:string[];
  };
  prohibit?: Prohibition;
  advantageFor?: string;
  /** 只存在于战场投影，须到检定时才知道的目标、来源或缺失事实。 */
  statCheck?: import("./battle/statRules").StatCheck;
  /** 按持有者和特性实例刷新，独立于灵气离场清理。 */
  response?: { id:string; status?:ConditionKey; encounter:boolean };
  /** 灵气归属。仅范围内生效的条目由当前占格投影生成，不写回棋子。 */
  aura?: { ownerCid: string; powerKey: string; status?: ConditionKey | "grantCA" };
  bonusType?: "power" | "item" | "untyped";
  manualTimer?: { source:string; owner:string; at:"start"|"end"|"keep"; skip:boolean };
  kind: "condition" | "ongoing" | "mark" | "tempHp" | "regeneration" | "buff" | "stance" | "note" | "other";
  label: string;
  /** 来源威能名 */
  source?: string;
  /** 时长语义：豁免终止 / 直到X / 维持 / 遭遇 */
  duration?: string;
  /** 原始短语 */
  raw?: string;
  /** 防御修正（批 3-3b 基础动作：全防御/回气 +2、奔跑 -5、冲锋 -2 AC）；读取方 engine.defModOf 汇总 */
  defMods?: Partial<Record<DefenseKey, number>>;
  /** 攻击骰修正（批 4c-1：效果型攻击骰加减值，如「攻击骰 -2」；读取方 AttackDialog 汇总） */
  atkMods?: number;
  /** 伤害骰修正（批 5：命中后伤害骰加/减值，如鲜血之地灵气「伤害骰+5」；结算时自动计入） */
  dmgMods?: number;
  /** 豁免骰修正（持有者做豁免时受到的加减值，如「在此豁免骰上受到 -4 减值」） */
  saveMods?: number;
  /** 持有者对外提供战斗优势（奔跑）：被攻击时攻击方自动获得 +2 */
  grantCA?: boolean;
  /** 固定速度加减值，独立于奔跑及其攻击减值。 */
  speedMod?: number;
  /** 奔跑：持有者移动速度 +2（effectiveMoveLimit 读取） */
  runSpeed?: boolean;
  /** 回合结束标识：true=持续至下回合开始（轮到时清除） */
  untilNextTurn?: boolean;
}

export interface LegacyTurnResponse {
  event: "turnEnd";
  when: { actor: "holder" };
  target: "holder";
  effect: { op: "removeCondition"; conditions: ConditionKey[] };
}

export type ResponseRelation = "holder" | "ally" | "enemy";
export type AttackEffect = {
  op:"attack";
  /** 只按同一张卡上的唯一 key 解引用。event 为事件承受者，source 为致伤者。 */
  key:string;
  target:"event"|"source"|ResponseRelation;
  maxAttacks?:number;
};
export type TurnEffect =
    | AttackEffect
    | { op:"modifier"; stat:DefenseKey|"attack"|"damage"|"speed"; value:number }
    | { op:"condition"; condition:ConditionKey }
    | { op:"removeCondition"; conditions:ConditionKey[] }
    | { op:"heal"; amount:number };

export interface TurnResponse {
  event: "turnStart" | "turnEnd" | "targetStart" | "targetEnd" | "enterAura" | "takeDamage" | "hit" | "hpZero" | "bloodied" | "firstBloodied";
  when?: { bloodied?:boolean; creature?:"活体"|"不死"|"构装"|"植物"; range?:number;
    source?:ResponseRelation; attackType?:"melee"|"ranged" };
  /** 单一事件参与者相对于持有者的关系。盟友不含自己。 */
  target: ResponseRelation;
  limit?: "round"|"encounter"|"recharge";
  action?: "free"|"immediate"|"none";
  effects: TurnEffect[];
  /** 持续效果共用期限，即时操作不挂期限。 */
  duration: "turnEnd" | "targetTurnEnd" | "encounter" | "keep";
}

/** 一条攻击/特性选项 */
export interface AttackOption {
  basicMode?: "melee"|"ranged";
  grant?: GrantedAction;
  recipients?: RecipientRule;
  /** 仅在受令者的本次检定上携带。 */
  grantedBy?: {source:string;rule:GrantedAction};
  statRule?: import("./battle/statRules").StatRule;
  /** 由攻击来源明确提供，不能从攻击者脚下的地形推定。 */
  sourceType?: string;
  turnResponse?: TurnResponse | LegacyTurnResponse | (Omit<TurnResponse,"effects"> & {effect:TurnEffect});
  /** 时点已知，引用或执行条件不唯一。只开裁决，不能据此扣次。 */
  attackReview?: Pick<TurnResponse,"event"|"target"|"when"> & {reason:string};
  /** 原文标题序号在同一张卡内唯一。位置为 rawText 的 UTF-16 半开区间。 */
  monsterSource?: { ordinal: number; start: number; end: number; section: string; continuations?: number[] };
  roundLimit?: number;
  /** 动作或限制不能确认时保留原文，交 DM 判断。 */
  usageReview?: string;
  /** 怪物整项识别，保留原威能的动作、频率及来源。 */
  selfMove?: { kind:"shift"|"teleport"; distance:number; throughEnemies?:boolean };
  /** 自愿移动中的引用检定。进入空间按生物而非棋子占用的格数计。 */
  movingAttack?: {
    mode:"walk"|"shift"|"fly"|"teleport"; distance:number|"speed"|"halfSpeed";
    segmentCounts?: number[];
    otherCreatures?:boolean;
    timing:"during"|"after"|"firstEntry"|"eachEntry";
    attacks:(AttackEffect & {effectSpecs?:EffectSpec[]})[];
    review?:string;
    avoidOA?:"all"|"target"; safeRanged?:boolean; throughEnemies?:boolean;
    damage?:{per:"opportunity"|"square"|"flat"; value:number};
  };
  passiveRegen?: number;
  /** MOV-14 常驻借机权限。仍须有够得着目标的近战基本攻击。 */
  opportunityReach?: number;
  powerEffects?: import("./battle/powerEffects").PowerEffects;
  chargeRush?: boolean;
  /** 原威能支付费用，移动结束后用本段替代基本攻击。 */
  charge?: {powerKey:string; defMods:Partial<Record<DefenseKey,number>>};
  requirements?: {kind:"equipment"|"form"|"noGrab"|"hasGrab"; name:string; alternatives?:string[]}[];
  /** 攻击前后各自选格。盟友快步在命中推移完成后选人，失手仍可执行。 */
  shiftBefore?: number;
  prepaidShift?: boolean;
  shiftAfter?: {distance:number; allyWithin?:number; hitOnly?:boolean};
  /** 顺序选格。邻接以本步开始时的实际位置为准。 */
  teleports?: {when?:"hit"|"miss"; mover:"source"|"target"; destination:
    {distance:number} | {adjacentTo:"target"|"source"}}[];
  optionalDamage?: boolean;
  /** 与基础伤害合并后只做一次减免。 */
  bonusDamage?: {expr:string} & ({ifState:HitState} | {requiresAdvantage:true});
  targetZone?: {fog:"light"; radius:number};
  fixedMissDamage?: number;
  criticalReview?: string;
  /** 距离和阵营可分别指定参照者。旧卡默认按施放者阵营另选一个生物。 */
  otherDamage?: {origin:"actor"|"target"; relation:"enemy"|"ally"; relativeTo?:"actor"|"target";
    all?:boolean; distance:number; value:number; type?:DamageType};
  /** 爆发内按生物数增加同类型命中伤害，合并后只减免一次。 */
  damagePerCreature?: number;
  /** 无攻击骰的单目标直接伤害，使用 damageExpr 和 damageType。 */
  effectDamage?: "target"|"grabbedBySource";
  conditionalBasic?: {advAttack:number;advDamage:number;bloodiedDamage:number};
  key: string;
  name: string;
  kind: AttackKind;
  /** 原始射程描述，如 近战1 / 远程10 / 近程爆发2 */
  range: string;
  /** 目标描述，如 一个生物 / 爆发范围内的敌人 */
  target: string;
  /** 攻加值；null 表示无攻击（特性/灵气，仅展示效果） */
  attack: number | null;
  /** 攻加值依赖等级（如召唤兽「你的等级 + N」）：需在结算时手填实际加值；此时 attack 为 null */
  attackVar?: boolean;
  defense: DefenseKey;
  /** 伤害表达式 NdM+偏；"" 表示手填 */
  damageExpr: string;
  /** 怪物显式重击骰式替换普通伤害。旧存档未指定掷骰时沿用最大值。 */
  critExpr?: string;
  rollCritical?: boolean;
  additionalDamage?: {expr:string;type:DamageType;critical?:number;more?:{expr:string;type:DamageType}[]};
  flankingDamage?: string;
  bloodiedAttack?: number;
  criticalFrom?: number;
  attackRoll?: {count:2;keep:"either"};
  damageReplacement?: { ifState:HitState; expr:string } | { ifBattle:BattlefieldCondition; label:string; expr:string };
  /** 命中效果/特性说明（整段原文，用于展示与效果型威能） */
  effectText: string;
  /** 频率（随意/每回合一次/遭遇/灵气；来自威能名后的 ✦ 标注） */
  freq?: string;
  /** 命中效果（内容，不含「命中：」前缀） */
  hit?: string;
  /** 次命中（「如果…则」条件附加命中） */
  second?: string;
  /** SEQ-05。只在主段完成后读取，次段独立检定，共用主段费用。 */
  primary?: { fixedAbility?: boolean; levelDamage?: boolean; onHit?: { radius: number; sameTarget?:boolean; attack: AttackOption } };
  secondaryOf?: string;
  /** 未命中效果 */
  miss?: string;
  /** 效果（「效果：」内容） */
  effect?: string;
  /** 维持（「维持：」内容） */
  sustain?: string;
  /** 是否灵气（kind=aura 或威能名带 ✦灵气N） */
  aura?: boolean;
  /** 灵气伤害的导入结果，独立于主动攻击的 damageExpr。战斗仍按当前原文复核。 */
  auraDamage?: import("./battle/auraSpec").AuraDamage;
  /** 灵气覆盖格对指定阵营构成困难地形，不写入地图。 */
  auraDifficultFor?: "enemy" | "ally";
  auraRangeEvidence?: string;
  /** 怪物持有者重伤期间的替代半径。通常半径仍由 range 提供。 */
  bloodiedAuraRadius?: number;
  /** 触发条件（「触发：」段内容；借机/即时反应/中断威能） */
  trigger?: string;
  /** 攻击栏明示的动作。须由 DM 核对触发事件与时点后发起。 */
  triggerAction?: string;
  /** 同一份伤害的标准键，以 + 连接共同类型。独立附伤另存 additionalDamage。 */
  damageType?: string;
  /** 强制移动（推/拉/滑）距离汇总：供结算条/强制移动模式预知 */
  forcedDist?: number;
  /** 普通威能的语义化效果列表。灵气仅旧存档兼容，删除条件见 readAura */
  effectSpecs?: EffectSpec[];
  /** 解析覆盖率：fully=全部语义化 / partial=部分语义化 / manual=需 DM 裁决 */
  coverage?: "fully" | "partial" | "manual";
  /** 未解析短语（DM 裁决清单，绝不静默丢失） */
  unparsed?: string[];
  /** 多重攻击（批 4-4a）：本威能对同一目标连掷的攻击段数。
   * 攻击线型（爪击「…只以一个生物为目标，则它可以对该生物进行两次该攻击」）为条件多重；效果型引用（「使用两次冬爪」）见 multiRefs。 */
  multiHits?: number;
  /** 多重攻击条件：true = 仅当威能只以一个生物为目标时触发（如「一或两个生物」的爪击）；false/undefined = 恒对每个目标连掷。 */
  multiCond?: boolean;
  /** 效果型引用多重攻击（「使用两次冬爪」/「进行三次爪击攻击」）：引用攻击者攻击列表中同名威能 N 次。
   * 结算时按引用解析出实际攻击数据（攻加/防御/伤害），逐段独立掷骰；解析失败回退 DM 裁决。 */
  multiRefs?: { name: string; count: number; noOpportunity?: true }[];
  /** 引用攻击进入瞄准后，按原段序保存各自的射程和借机例外。 */
  referenceSegments?: { range: string; noOpportunity?: boolean }[];
  /** 引用解析、选段后可达到的覆盖率。无独立检定的父项仍按整项原文记录。 */
  segmentCoverage?: "fully" | "partial";
  /** 编号选项。缺少 stats 的条目仅提供原文，不能自动结算。 */
  segmentOptions?: {label:string;raw:string;stats?:import("./attackPlan").SegStats}[];
  requiresBloodied?: boolean;
  noOpportunity?: boolean;
  /** 分目标多重攻击（批 5）：「对一个目标做一次X攻击，且对另一个目标做一次Y攻击」。
   * 结算时每个引用段分配给不同目标（第 i 段打第 i 个目标），而非对同一目标连掷。 */
  multiSplit?: boolean;
  /** 逐段选目标的关系限制。缺省允许重复，不限制目标间距。 */
  segmentRule?: { distinct?: boolean; maxDistance?: number };
  /** 失手：一半伤害（未命中仍造成一半伤害；伤害掷骰后取半） */
  halfDamageOnMiss?: boolean;
}

/** 多重攻击单段结算结果（批 4-4a）：同一目标第 n 段独立掷攻击骰+伤害骰。 */
export interface AttackSegment {
  damageReason?: string;
  /** 段序号（1-based，展示用） */
  n: number;
  /** 该段引用的攻击名（效果型引用不同威能时显示；同威能多次为 undefined） */
  label?: string;
  damageType?: string;
  effectSpecs?: EffectSpec[];
  /** 该段 d20 */
  roll: number;
  attackBonus: number;
  modTotal: number;
  total: number;
  hit: boolean;
  crit: boolean;
  fumble: boolean;
  fullDamage?:number;
  additionalDamage?: TargetResolution["additionalDamage"];
  /** 该段实际伤害（未命中=0；重击=伤害骰取最大） */
  damage: number;
  damageParts: number[];
  defense: number;
  defenseLabel: string;
}

/**
 * 状态（互斥胶囊切换）
 * 依据《万律书》(4e Rules Compendium) 状态表对齐，采用该书的译名。
 * 注：持续伤害(Ongoing Damage)为数值型效果，此处不列入布尔切换；
 * 重伤(Bloodied)由生命值自动推导，保留但非手动条件。
 */
export type ConditionKey =
  | "bloodied"
  | "blinded"
  | "dazed"
  | "deafened"
  | "dominated"
  | "dying"
  | "helpless"
  | "grabbed"
  | "immobilized"
  | "marked"
  | "petrified"
  | "prone"
  | "restrained"
  | "slowed"
  | "stunned"
  | "surprised"
  | "unconscious"
  | "weakened";

export const CONDITION_LABEL: Record<ConditionKey, string> = {
  bloodied: "重伤",
  blinded: "目盲",
  dazed: "晕眩",
  deafened: "耳聋",
  dominated: "支配",
  dying: "濒死",
  helpless: "无助",
  grabbed: "擒抱",
  immobilized: "定身",
  marked: "被标记",
  petrified: "石化",
  prone: "倒地",
  restrained: "束缚",
  slowed: "迟缓",
  stunned: "震慑",
  surprised: "被突袭",
  unconscious: "失去意识",
  weakened: "虚弱",
};

export const ALL_CONDITIONS = Object.keys(CONDITION_LABEL) as ConditionKey[];

/** 基础动作（批 3-3b：移动动作/标准动作快捷入口）：基本攻击/奔跑/起身/卧倒/全防御/回气/冲锋/冲撞 */
export type BattleActionKind = "basic" | "run" | "stand" | "prone" | "defend" | "wind" | "charge" | "chargeRush" | "rush";

/** 与战斗相关的静态属性（怪物/角色通用） */
export interface CombatantStats {
  /** 怪物当前装备与形态。缺省表示未知，空列表表示未装备。 */
  equippedItems?: string[];
  currentForm?: string;
  /** 卡片固定再生作为初值，入场后允许 DM 修改（负数表示扣血）。 */
  regeneration?: number;
  kind: Team;
  name: string;
  /** 英文原名（DDI 导入怪物：name 为中文译名，nameEn 保留英文原名，供检索/查证） */
  nameEn?: string;
  /** 数据唯一标识（来自源条目的 id，用作列表 key，避免同名怪物重复 key） */
  id?: string;
  /** DDI 怪物编号（如 monster3215），用于按需取该条目的英文原文 */
  ddiId?: string;
  /** 所属书目（展示用）：DDI 导入条目为全部书目标识；现有条目为 source（杂志附期号，如 Dragon #393） */
  source?: string;
  /** 所属全部书目标识（DDI 导入条目：同名不同书是不同单位；展示与按书目筛选） */
  books?: string[];
  level?: number;
  /** 怪物类型（杂兵/精英/强者/头目；普通标准怪物无此标记） */
  tier?: string;
  /** 标题行的括号副标签（如 「精英 护卫（头目）」 的 headtag=头目）；用于职能筛选一并命中 */
  tierTags?: string[];
  /** 怪物职能（护卫/游击/蛮战/远程/控制/伏兵…） */
  role?: string;
  /** 经验值（XP N） */
  xp?: number;
  /** 界域（精界/自然界/元素界/星界/异界/暗影界） */
  origin?: string;
  /** 生物类别（类人生物/魔法兽/野兽/活化生物…） */
  category?: string;
  /** 生物种群（括号细分/逗号后，如 鳞爪类/不死生物/人类/巨人…） */
  species?: string;
  /** 保留种群分类覆盖前的卡面关键词，空数组表示有完整的类型行。 */
  creatureKeywords?: string[];
  /** 占格数 */
  size: number;
  /** 体型类别（微型/小型/中型/大型/巨型/超巨型…），与 size 互补用于体型筛选 */
  sizeClass?: string;
  sizeOverride?:boolean;
  maxHp: number;
  bloodied: number;
  hp: number;
  tempHp: number;
  /** 回复力次数（仅 pc） */
  surges?: number;
  surgesLeft?: number;
  surgeValue: number;
  ac: number;
  fort: number;
  ref: number;
  will: number;
  /** 先攻加值 */
  init: number;
  speed: number;
  /** 移动模式（可选最小建模，P1-1）：飞行=无视困难地形/水域/深渊；游泳=水域不额外消耗；攀爬=展示用。
   * 缺省表示普通地面移动。旧存档无此字段。 */
  movementModes?: { fly?: boolean; swim?: boolean; climb?: boolean };
  attacks: AttackOption[];
  /** 伤害抗力：类型标准键 → 削减值（如 { fire: 10 }） */
  resistances?: Record<string, number>;
  /** 伤害易伤：类型标准键 → 额外伤害（如 { fire: 5 }） */
  vulnerabilities?: Record<string, number>;
  /** 免疫：类型/效果列表（含非伤害词，如 疾病/毒素/魅惑/睡眠/震慑） */
  immunities?: string[];
  /** 虚体：受到伤害减半（怪物「抗力」行常附带） */
  insubstantial?: boolean;
  /** 怪物数据原文（展示用） */
  vision?: string;
  rawText?: string;
  /** 导入角色的信息（展示用） */
  char?: CharacterSummary;
  /** 导入时的原始 .d4e.json 角色快照（用于「打开角色卡」带回车卡器） */
  rawChar?: Record<string, unknown>;
  /** 车卡归属的玩家本人名字（角色池卡片右下角可编辑，仅界面展示用） */
  playerName?: string;
  /** 角色卡最后保存时间；角色池与车卡存档共用 */
  updatedAt?: number;
  /** 召唤兽标记（批 4-4a-2）：先攻行「和召出者一样」或标题含「召唤生物」；可绑定召出者，解除/死亡自动移除 */
  summoned?: boolean;
}

/** 从 .d4e.json 导入的角色摘要（用于右侧面板展示车卡信息） */
export interface CharacterSummary {
  race?: string;
  className?: string;
  abilities: Record<string, number>;
  trainedSkills: string[];
  powerNames: string[];
  featNames: string[];
  equipmentNames: string[];
  paragon?: string;
  epic?: string;
}

/** 裁剪框：以原图像素为单位，记录手动选定的显示范围。 */
export interface TokenArtCrop {
  x: number;
  y: number;
  width: number;
  height: number;
  mediaWidth: number;
  mediaHeight: number;
}

/** 棋子贴图：按角色/怪物身份全局保存，所有遭遇地图共用；自定义图片字节存 IndexedDB，这里只保存缓存键。
 *  source=portrait 使用角色卡立绘，none 强制纯色，缺省同 portrait。 */
export interface TokenArt {
  source: "portrait" | "custom" | "none";
  imageKey?: string;
  /** 手动裁剪框；缺省表示整图居中铺满 */
  crop?: TokenArtCrop;
}

export type DamageAmount = number | {
  source: "hpLoss";
  numerator: number;
  denominator: number;
  cap: number;
};

export interface DamageTrigger {
  id: string;
  event: "takeDamage";
  when: { recipient: "holder"; hpLossAtLeast?: number };
  effect: { op: "setTempHp"; amount: DamageAmount }
    | { op: "gainResource"; resourceId: string; amount: DamageAmount };
}

export type Burst = { op:"resetBurst"; radius:number; sides:number; type:DamageType|"untyped" };
export type CustomResource = { current: number; max: number; onFull?: "reset" | Burst };

/** 战斗中一个参战者 */
export interface Combatant extends CombatantStats {
  cid: string;
  removal?: RemovalState;
  /** 当前棋子按数组顺序执行，id 在本棋子内唯一。缺省时兼容旧单条绑定。 */
  damageTriggers?: DamageTrigger[];
  damageTrigger?: DamageTrigger;
  /** 受伤事后响应，按持有者和每一伤害包独立绑定。 */
  damageResponses?: import("./battle/damageResponse").DamageResponse[];
  /** DM 自定义资源，键为本棋子内的资源标识。 */
  customResources?: Record<string, CustomResource>;
  pos: { x: number; y: number } | null;
  conditions: ConditionKey[];
  initResult: number | null;
  /** 棋子描边颜色；undefined = 默认无描边 */
  color?: string;
  /** 持续伤害列表（结构化：类型+数值+豁免时机；不同类型各自豁免，相同类型取最高） */
  ongoingDamage?: OngoingDamage[];
  /** 行动点（数据模型预留；批 3 接入使用/重置） */
  actionPoints?: number;
  /** 动作预算（批 3-3a 回合节拍）：本回合是否还可用；回合开始时重置。自由动作不限次数（仅攻击限一次）。
   * 替代规则：移动可由标准替、次要可由移动/标准替（spendAction 实现）。undefined = 按满预算处理。
   * opportunity/immediate/freeAttack 为可选字段：旧存档缺省视为可用。 */
  actionBudget?: {
    standard: boolean;
    move: boolean;
    minor: boolean;
    /** 借机动作：每次自己回合开始恢复 1 次 */
    opportunity?: boolean;
    /** 即时动作（中断/反应共用）：每次自己回合开始恢复 1 次 */
    immediate?: boolean;
    /** 本回合「以自由动作使用攻击威能」的额度 */
    freeAttack?: boolean;
  };
  /** 回气是否已在本遭遇使用（每遭遇一次；短/长休息重置） */
  secondWindUsed?: boolean;
  /** 死亡豁免失败计数（濒死时回合结束检定 9 或更低累计；3 次死亡；短休或长休归零） */
  deathSaveFails?: number;
  /** 威能使用计数：key=attack.key → 已使用次数（遭遇=本遭遇、每日=本长休；短休清遭遇/充能、长休清全部） */
  powerUses?: Record<string, number>;
  /** 每个特性保留本轮已响应的事件、最后一次身份和本场实际生效次数，随棋子一起撤回。 */
  turnResponseHistory?: Record<string, { last: string; count: number; round?:number; seen?:string[]; participants?:string[]; hidden?:boolean }>;
  /** 事件事实独立于是否有人接受反击，随整笔撤回和遭遇重置。 */
  bloodiedThisEncounter?: boolean;
  manualTurn?: { round:number; done:string[]; opening?:string[] };
  /** 行动点是否已在本回合使用（每回合最多 1 次；回合开始重置） */
  apUsedThisRound?: boolean;
  /** 已挂载效果（当前效果列表：状态/持续伤害/标记/再生…，集中展示） */
  effects?: ActiveEffect[];
  /** 状态到期标记（批 6c）：condition → 到期边界。
   * phase=2 跳过一次匹配边界，phase=1 或缺省时在匹配边界清除。
   * source=undefined 以自身回合边界为准；source=cid 以该灵气持有者的下回合边界为准（「直到该X下回合开始」）。
   * saveOn：豁免终止（end=回合结束掷豁免，start=回合开始掷豁免）；带 saveOn 的条目不由时间边界自动清除。 */
  condUntil?: Partial<Record<ConditionKey, ConditionDeadline & { parallel?: ConditionDeadline[] }>>;
  /** 绑定的召出者 cid（召唤兽专属，批 4-4a-2）：先攻随召出者；召出者死亡/解除召唤时自动移除，自身死亡保留死亡棋子 */
  summonerCid?: string;
  /** 绑定的主人 cid（依赖外部单位的能力锚点，批 6f：恐怖守护者等）：
   * 由导入的用户指定一个在场棋子为主人；其灵气/威能可引用主人位置或状态自动结算。
   * 与 summonerCid 并存但不共用（主人是"被保护/服务对象"，不是召出者）。 */
  masterCid?: string;
  /** 队伍标识（批 8）：同队=盟友、异队=敌人（4E 规则）。undefined=未指定，按 kind 兜底
   * （pc→"pc" 玩家队，monster→"monster" 怪物队）；召唤兽跟随召出者。
   * 布置分组传入：角色队伍成员 `pt:${partyId}`、怪物编队 `mt:${teamId}`。 */
  team?: string;
  /** 战斗数据表（底部「战斗数据」浮窗）的显隐：仅该表遮蔽数值，地图、悬浮卡、棋子栏和详情页始终显示 */
  rosterHidden?: boolean;
}

/** 单份状态的到期依据。 */
export interface ConditionDeadline {
  untilNonAdjacentStart?: boolean;
  at: "start" | "end";
  escapeDC?: number;
  source?: string;
  markerId?: string;
  appliedBy?: string;
  saveGroup?: string;
  /** 手动录入的同来源分组仍可分别豁免。 */
  sharedSave?: boolean;
  untilGrabEnd?: boolean;
  untilTargetEnd?: boolean;
  manualRemoval?: boolean;
  phase?: 1 | 2;
  dur?: string;
  saveOn?: "end" | "start";
  untilSourceEnd?: boolean;
}

/** 效果施加目标。血量推导状态（重伤/濒死）由 HP 自动推导。 */
export interface EffectApplyTarget {
  cid: string;
  conditions: ConditionKey[];
  /** 持续伤害（结构化：类型+数值+豁免时机） */
  ongoingDamage?: OngoingDamage;
  /** 再生：回合开始时回复的 HP（可为负表示强制扣血） */
  regeneration?: number;
  /** 临时生命（取最高，不累加） */
  tempHp?: number;
  /** 恢复生命（治疗） */
  heal?: number;
  /** 已挂载效果（批 4c-1：提供战斗优势 / 防御加值等 buff 型效果挂载到当前效果列表） */
  effects?: ActiveEffect[];
  /** 直接伤害（auraDamage：灵气回合触发即时扣血） */
  damage?: number;
  /** 直接伤害类型 */
  damageType?: string;
  /** 持有者重伤时替代伤害（auraDamage：持有者重伤时用此值扣血） */
  damageBloodied?: number;
  /** 状态到期标记（auraCondition：灵气回合触发挂状态时一并设置，到期由回合边界自动清除） */
  condUntil?: Combatant["condUntil"];
}

/**
 * 区域效果 zone / 墙（批 2-2b：持久区域效果生命周期状态机 draft → active → 到期移除）。
 * kind=wall 时 cells 为塑形顺序（"x,y"），落地后同步写 obstacles（引用计数归 wallCellsOwnedBy 管理）。
 */
export interface Zone {
  fog?: "light";
  manualArea?: {radius:number;mode:"burst"|"close"|"aura";timing:"start"|"end"|"none";size:number};
  id: string;
  kind: "zone" | "wall";
  /** 有序 "x,y"（墙=塑形顺序，zone=覆盖格集合） */
  cells: string[];
  source: { name: string; powerKey: string };
  effect:
    | { kind: "auto"; target: EffectApplyTarget }
    | { kind: "manual"; raw: string };
  /** 触发时机：enter=进入触发 / start=轮开始 / end=轮结束 / none=仅手动结算 */
  trigger: "enter" | "start" | "end" | "none";
  ownerCid: string;
  createdRound: number;
  createdTurnIndex: number;
  duration: "untilOwnerTurnEnd" | "untilOwnerTurnStart" | "encounter" | "manual";
}

/** 区域效果放置中状态（批 2-2b）：zone=点击中心格即落地；wall=连续点选塑形格，≥2 格可完成 */
export interface ZoneBuild {
  manualArea?:Zone["manualArea"];
  movingId?:string;
  alreadyDeclared?: boolean;
  kind: "zone" | "wall";
  attackerId: string;
  attack: AttackOption;
  /** wall 已点选的塑形格序列（"x,y"）；zone 恒为空 */
  seq: string[];
}

/**
 * 物体目标（批 4-4a-3）：地图障碍（墙/陷阱）可选为攻击目标。
 * 万律：物体有 AC/强韧/反射（无意志）、有生命值；免疫暗蚀/毒素/心灵伤害及对抗意志的攻击；
 * 防御与 HP 由 DM 按物体属性表定值或手填。此处存 DM 设定的值，命中扣血，HP≤0 破坏移除。
 */
export interface ObjectTarget {
  /** 唯一 id：`obj:wall:x,y` / `obj:trap:x,y` */
  id: string;
  kind: "wall" | "trap";
  x: number;
  y: number;
  /** 显示名（墙/陷阱） */
  name: string;
  ac: number;
  fort: number;
  ref: number;
  hp: number;
  maxHp: number;
}

/** 物体目标默认属性（批 4-4a-3）：按「物体属性表」精神给保守定值，DM 可在右键菜单/数据栏调整。
 * 墙=更坚固防御稍高；陷阱=防御低。均无意志（攻击对抗意志自动无效）。 */
export const OBJECT_DEFAULTS: Record<ObjectTarget["kind"], Pick<ObjectTarget, "ac" | "fort" | "ref" | "hp" | "maxHp">> = {
  wall: { ac: 5, fort: 5, ref: 3, hp: 40, maxHp: 40 },
  trap: { ac: 3, fort: 3, ref: 3, hp: 20, maxHp: 20 },
};

/** 物体目标 cid 前缀 → 前缀判定（批 4-4a-3）：AttackDialog / 结算按前缀识别物体目标 */
export function isObjectCid(cid: string): boolean {
  return cid.startsWith("obj:");
}

/** 由格子与种类构造物体目标 id（批 4-4a-3） */
export function objectIdOf(kind: ObjectTarget["kind"], x: number, y: number): string {
  return `obj:${kind}:${x},${y}`;
}

/** 一个可撤回的操作单元（快照式）：记录受影响棋子的「操作前」数据，供撤回/整回合回滚还原 */
export interface UndoUnit {
  powerRecord?: import("./battle/declaration").PowerRecord;
  turnEnd?: string;
  damage?: import("./battle/quickDamage").DamageReceipt;
  /** 一次普通攻击的各目标。快速及手动单笔沿用 damage。 */
  damages?: import("./battle/quickDamage").DamageReceipt[];
  /** 实际回合持有者可能不同于发动反应的角色。 */
  activeCid?:string;
  surpriseBefore?:{attackers:string[];active:boolean}|null;
  id: number;
  round: number;
  turnCid?: string;
  label: string;
  /** cid → 操作前快照（仅记录本单元实际改动的棋子） */
  before: Record<string, Combatant>;
  /** 操作前 zone 全量快照（批 2：zone 放置/到期并入同一 undo 单元） */
  zonesBefore?: Zone[];
  /** 操作前 obstacles 全量快照（批 2：墙落地/引用计数清除并入 undo；障碍 ≤400 格可接受全量） */
  obstaclesBefore?: string[];
  /** 场景图层全量快照（D-059：场景绘制/擦除可撤回；一次绘制手势为一个单元） */
  fogBefore?: Record<string, FogLevel>;
  mapTextsBefore?: MapText[];
  cellColorsBefore?: Record<string, string>;
  waterBefore?: string[];
  chasmBefore?: string[];
  trapsBefore?: string[];
  objectsBefore?: Record<string, ObjectTarget>;
  difficultBefore?: string[];
  /** 建立该操作单元时所在的回合阶段（用于撤回时还原到正确阶段） */
  phase?: "start" | "action" | "end";
}

/** 移动预览：先预览、后确认 */
export interface MovePreview {
  cid: string;
  path: { x: number; y: number }[];
  dist: number;
  limited: boolean;
  /** 快步（批 2-3）：path.length===1 时确认条显示「快步」toggle；快步移动不引发借机 */
  shift?: boolean;
}

/** 战斗日志条目 */
export interface LogEntry {
  dice?: import("./rollHistory").RollEvent[];
  id: number;
  time: string;
  text: string;
  tone: "hit" | "miss" | "warn" | "normal" | "crit";
  /** 第几轮（供回合栏分组；旧条目不填则平铺） */
  round?: number;
  /** 当前行动者 cid */
  turnCid?: string;
  turnName?: string;
  /** 实际执行者可能在他人的回合行动。 */
  actorId?: string;
  targetIds?: string[];
  /** 回合阶段：开始 / 回合中 / 回合结束 / 插入动作(借机/触发) / 系统 */
  phase?: "start" | "action" | "end" | "interrupt" | "system";
  /** 动作类型（回合中分层展示：标准/移动/次要/…） */
  act?: AttackKind;
  /** 所用威能名 */
  power?: string;
  /** 记录时刻的血量快照 "cur/max"（回合头展示「此时血量」） */
  hp?: string;
  /** 所属可撤回操作单元的 id（供「撤回动作」按单元清除日志） */
  undo?: number;
}

/** 骰子结果 */
export interface DiceResult {
  total: number;
  parts: number[];
  expr: string;
  nat20?: boolean;
  nat1?: boolean;
}

/** 攻击结算中单个目标的命中判定结果（每个目标独立掷攻击骰） */
export interface TargetResolution {
  combatAdvantage?: boolean;
  fixedMiss?: boolean;
  damageReason?: string;
  /** value 是附伤合计。多份附伤保留各自的实掷值，单份兼容旧记录。 */
  additionalDamage?: {value:number;type:DamageType;parts?:{value:number;type:DamageType}[]};
  damageType?: string;
  cid: string;
  name: string;
  hit: boolean;
  crit: boolean;
  fumble: boolean;
  /** 该目标的 d20 掷骰（独立） */
  roll: number;
  attackBonus: number;
  modTotal: number;
  total: number;
  /** 该目标实际受到的伤害（重击=伤害骰取最大，未命中=0；失手半伤时=半数） */
  damageTotal: number;
  /** 「失手：一半伤害」：未命中但仍造成半数伤害（命中时为 false/缺省） */
  half?: boolean;
  /** 新输入的 damageTotal 仍为完整伤害，旧输入已折半。 */
  halfAfterMods?:boolean;
  defense: number;
  defenseLabel: string;
  /** 多重攻击逐段结果（批 4-4a）：多段时按段独立掷骰；
   * 汇总字段（roll/hit/crit/damageTotal）取首段 / 任一段命中 / 各段伤害合计，供结算条展示与伤害应用。 */
  segments?: AttackSegment[];
}
