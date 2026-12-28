import { parseDiceExpr } from "./dice.ts";
import type { AttackOption, ConditionKey } from "./types.ts";

// 一次检定的候选骰与多段攻击独立。
type RollChoice = { count: number; keep: "either" | "higher" | "lower" };
type Pattern = {
  name: string;
  match: RegExp;
  missing: (power: AttackOption, match: RegExpExecArray, roll?: RollChoice) => boolean;
};

function sameDamage(actual: string | undefined, expected: string, bonus = 0) {
  const a = actual && parseDiceExpr(actual);
  const b = parseDiceExpr(expected);
  return !!a && !!b && a.diceCount === b.diceCount && a.diceSides === b.diceSides && a.bonus + bonus === b.bonus;
}

function missingReplacement(p: AttackOption, m: RegExpExecArray) {
  // 目标重伤时的固定差额可以由 conditionalBasic 表达。持有者重伤、换骰及持续伤害不能借用。
  if (/重击|暴击/.test(m[0]) || !/伤害|\d+d\d+/.test(m.input.slice(0, m.index))) return false;
  const extra = p.conditionalBasic;
  if (!extra || /持续/.test(m[0])) return true;
  const condition = m[1].replace(/[，,]$/, "");
  if (/^(?:对重伤的?目标|(?:若|如果)目标(?:处于)?重伤)$/.test(condition))
    return !sameDamage(p.damageExpr, m[2], extra.bloodiedDamage);
  if (/^(?:若|如果)对目标(?:拥有|有)战斗优势$/.test(condition))
    return !sameDamage(p.damageExpr, m[2], extra.advDamage);
  return true;
}

const removals: Record<string, ConditionKey> = { 标记: "marked", 石化: "petrified", 擒抱: "grabbed" };
const dice = String.raw`\d+d\d+(?:[+-]\d+)?`;
const amount = String.raw`(${dice}|\d+)`;
const damage = String.raw`(?:点?[\u4e00-\u9fa5]{0,6}?伤害)`;
const condition = /(?:若|如果|对|在|冲锋|重伤)[^，,。；：()（）]{0,32}?[，,]?/;
const replacement = /(?:则为|则?(?:它|目标|该攻击)?改为(?:受到|造成)?|期间为)/;
const crit = /(?:(?:若|如果)[^，,。；（）]{0,20}?)?(?:重击|暴击)(?:时|上的)?[，,]?则?(?:该伤害为|该攻击改为造成|为)?/;

const patterns: Pattern[] = [
  {
    name: "否定与反向语义",
    match: /(?:直到它?)?(?:不再被?(?:该[^，。；]{1,10}?|触发敌人)?|解除|移除)(标记|石化|擒抱)(?:或诅咒)?/g,
    missing: (p, m) => m[0].startsWith("直到")
      ? !p.effectSpecs?.some(s => s.duration?.replace(/\s/g, "") === m[0])
      : !p.effectSpecs?.some(s => s.kind === "removeCondition" && s.condition === removals[m[1]]),
  },
  {
    name: "否定与反向语义",
    match: /(?:不能|无法|不得|禁止)(?:从(?:隐形|隐蔽)(?:或隐蔽|或隐形)?中?(?:受益|获益|获得增益)|(?:冲锋或)?快步(?:或站起)?|站起|起身|瞬移|标记|恢复生命值|被拉动、推动或滑移|进行直觉动作(?:或借机动作)?)(?:（豁免终止[^）]*）|直到[^，。；]{1,20}回合(?:结束|开始))?/g,
    missing: (p, m) => !p.effectSpecs?.some(s => s.kind==="prohibit" && s.onResolve &&
      s.raw.replace(/\s/g,"").includes(m[0]) && s.prohibit===(
        /隐形|隐蔽/.test(m[0]) ? "concealment" : /站起|起身/.test(m[0]) ? "stand" :
        /瞬移/.test(m[0]) ? "teleport" : /快步/.test(m[0]) ? "shift" : null)) &&
      !p.effectSpecs?.some(s => s.kind === "buff" && s.label === "恢复/抗力禁令" &&
      m[0].startsWith("不能恢复生命值") && s.raw.includes("不能恢复生命值")),
  },
  {
    name: "否定与反向语义",
    match: /(?:若|如果)[^，。；]{0,24}重击[，,]?则[^，。；]{1,15}?(?:而不是|而非)[^，。；（]{1,8}/g,
    missing: p => !!p.effectSpecs?.some(s => s.kind === "condition" && s.when === "hit" && s.critical===undefined),
  },
  {
    name: "条件替换伤害",
    match: new RegExp(`(${condition.source})${replacement.source}${amount}(?:${damage}|点|(?=[，,。；）)]|$))` +
      /(?:[，,]以及\d+点持续[^，。；]{0,4}伤害（豁免终止）)?/.source, "g"),
    missing: missingReplacement,
  },
  {
    name: "条件替换伤害",
    // 条件后置，包括「或 4d6+6，如果目标被定身」。
    match: new RegExp(`或${amount}${damage}?[，,]?` +
      /(?:（如果[^）]+）|如果[^。；）]{1,25}|而[^。；]{1,16}重伤|重伤期间|对抗[^。；]{1,12}目标|水下)/.source, "g"),
    missing: (_, m) => !/重击|暴击/.test(m[0]) && /伤害/.test(m.input.slice(0, m.index)),
  },
  {
    name: "条件替换伤害",
    match: new RegExp(`或[^，。；]{1,12}攻击上的${dice}`, "g"),
    missing: (_, m) => /伤害/.test(m.input.slice(0, m.index)),
  },
  {
    name: "重击替换表达式",
    match: new RegExp(`${crit.source}${amount}${damage}?(?:或${amount}${damage})?(?![\\d格])`, "g"),
    missing: (p, m) => !sameDamage(p.critExpr, m[2] ?? m[1]),
  },
  {
    name: "重击替换表达式",
    match: /或(\d+d\d+(?:[+-]\d+)?)伤害[，,]?如果[^，。；]{1,15}重击/g,
    missing: (p, m) => !sameDamage(p.critExpr, m[1]),
  },
  {
    name: "双骰择一",
    match: /(?:(?:进行|投掷|掷|投)?[两二2]次攻击(?:掷)?骰|攻击(?:掷)?骰(?:投掷|掷|投)[两二2]次)[，,]?(?:并|且)?(?:使用|选择|选取|取)(?:其中)?(任一|任意一个|较高|较低|最高|最低)(?:的)?(?:一个)?(?:结果|值)?/g,
    missing: (_, m, roll) => roll?.count !== 2 || roll.keep !==
      (m[1].includes("高") ? "higher" : m[1].includes("低") ? "lower" : "either"),
  },
  {
    name: "复合引用",
    match: /(?:使用|进行)([一二两三四\d]+次)?([^，,。；或]{1,16}?)[，,]?或(?:使用|进行)?([^，,。；]{1,24})(?:[，,]分别对不同的生物使用)?/g,
    missing: (p, m) => {
      if (p.grant || p.effectSpecs?.some(s=>s.failures?.some(f=>"grant" in f))) return false;
      if (!p.multiRefs?.length && !p.segmentOptions && !(m[1] && /^(?:[一二两三四\d]+次)|攻击$/.test(m[3]))) return false;
      const move=p.movingAttack;
      if (move?.timing==="after" && move.attacks.length===2 && move.mode==="shift" &&
          m.input.endsWith("快步"+move.distance+"格并"+m[0]+(m.input.endsWith("。")?"。":"")) &&
          m[1]==="一次" && m[2].endsWith("攻击") && m[3].endsWith("攻击")) return false;
      if (move?.segmentCounts?.join(",")==="1,2" && p.segmentRule?.distinct && move.attacks.length===1 &&
          m[1]==="一次" && m[3]==="两次" && m[0].endsWith("分别对不同的生物使用")) return false;
      // 固定的引用列表不能表达任选。编号表也不能证明段数可变。
      if (/[一二两三四\d]+次/.test(m[3]) || p.multiRefs?.length) return true;
      const options = p.segmentOptions;
      return p.segmentCoverage !== "fully" || !p.multiSplit || !options ||
        !p.multiHits || p.multiHits < 2 || p.multiHits > options.length ||
        ![m[2], ...m[3].split("或")].every(name =>
          options.some(o => o.stats && o.label === name.replace(/攻击$/, "")));
    },
  },
];

/** 只复核已经声明完整的资源，保留原来的执行字段、原文间距和裁决记录。 */
export function reviewMonsterCoverage(power: AttackOption, roll?: RollChoice, matched?:string) {
  if (power.coverage !== "fully") return;
  const raw = power.effectText;
  const text = raw.replace(/\s/g, "");
  let offsets: number[] | undefined;
  for (const rule of patterns) {
    for (const m of text.matchAll(rule.match)) {
      if (!rule.missing(power, m, roll)) continue;
      if (rule.name==="条件替换伤害" && matched && matched.includes(m[0])) continue;
      offsets ??= Array.from(raw.matchAll(/\S/g), char => char.index);
      const fragment = raw.slice(offsets[m.index], offsets[m.index + m[0].length - 1] + 1);
      power.coverage = "partial";
      (power.unparsed ??= []).push("【" + rule.name + "】" + fragment);
    }
  }
  // 引用句可能被通用规则跳过。没有伤害或专用执行字段时，空列表不能证明命中栏已处理。
  if (power.hit && !power.damageExpr && !power.effectSpecs?.length && !power.grant &&
      !power.primary?.onHit && !power.teleports?.length && !power.multiRefs?.length && !power.movingAttack) {
    (power.unparsed ??= []).push("【命中效果未解析】" + power.hit);
  }
  if (power.unparsed?.length) power.coverage = "partial";
}
