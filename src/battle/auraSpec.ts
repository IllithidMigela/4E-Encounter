import { DAMAGE_TYPE_ZH, type AttackOption, type Combatant, type ConditionKey, type DamageType, type DefenseKey, type EffectSpec } from "../types.ts";

type AuraEvent = "ownerStart" | "enter" | "targetStart" | "targetEnd" | "bloodied" | "attack"
  | "ongoingDamage" | "standardAction" | "moveAction";
export type AuraAmount = {
  kind:"damage" | "ongoing" | "heal";
  amount:number;
  type?:DamageType;
  ownerBloodiedValue?:number;
  targetBloodiedValue?:number;
  stackCap?:number;
};
type AuraCondition = {
  inside:true; without?:ConditionKey; creature?:"活体"|"不死"|"构装"|"植物";
  hitOwner?:"melee";
  ongoingType?:DamageType;
  minLevel?:number; maxLevel?:number;
  ownerBloodied?:boolean; targetBloodied?:boolean; families?:string[];
};
export type AuraStatus = {
  kind: "condition";
  status: ConditionKey | "grantCA";
  duration: "inside" | "ownerStart" | "ownerEnd" | "targetStart" | "targetEnd" | "save";
};
type AuraEffect =
  | AuraStatus
  | AuraAmount
  | { kind: "modifier"; checks: ("attack" | DefenseKey)[]; value: number; power: boolean;
      opponentBloodied?:boolean; damageValue?:number;
      duration: "inside" | "ownerEnd" | "targetEnd" };

/** 从原文即时编译，旧存档也走同一入口。范围修正只在检定时投影，两个钩子都提示来源。 */
type AuraRule = {
  mode: "auto";
  events: AuraEvent[];
  condition: AuraCondition;
  includeOwner?:boolean;
  target: "enemy" | "ally" | "any";
  effect: AuraEffect;
  raw: string;
};
export type AuraSpec = AuraRule & {
  additional?: AuraRule[];
  manualClauses?: string[];
  difficultFor?: "enemy" | "ally";
};
export type AuraDamage = Pick<AuraRule,"events"|"condition"|"target"> & Omit<AuraAmount,"kind">;
type AuraReview = {mode:"manual";event:AuraEvent;raw:string;reason?:string;condition?:AuraCondition;
  target?:AuraRule["target"];targetAttack?:boolean};
type AuraReading = AuraSpec | AuraReview | {mode:"phase";specs:EffectSpec[]};

const defenses: Record<string, DefenseKey> = { AC:"ac", 强韧:"fort", 反射:"ref", 意志:"will" };

const statuses = new Map<string, AuraStatus["status"]>([
  ["迟缓","slowed"], ["减速","slowed"], ["缓慢","slowed"], ["定身","immobilized"],
  ["虚弱","weakened"], ["目盲","blinded"], ["耳聋","deafened"], ["晕眩","dazed"],
  ["眩晕","dazed"], ["震慑","stunned"], ["束缚","restrained"], ["倒地","prone"],
  ["被标记","marked"], ["提供战斗优势","grantCA"],
]);

function isOwner(word: string, ownerName: string) {
  const name = ownerName.replace(/\s/g,"");
  // 导入名可能含括注和英文名，正文用括注前的完整简称。
  const subject = word.replace(/的$/,"");
  return ["持有者","灵气持有者","该灵气持有者"].includes(subject) ||
    [name, name.split(/[（(【\[]/)[0]].some(n => n && (subject === "该"+n || subject === n));
}

/** 只接收标题括注或独立的持有者重伤规则。保留原文，剩余效果仍须整句判读。 */
export function readAuraSize(range:string, raw:string, ownerName:string) {
  if (!range.includes("重伤") && !raw.includes("重伤")) return;
  const header = /^(灵气\s*([1-9]\d*))(?:\s*[（(]\s*(?:(?:在|当)([^（）()，,]+?)(?:处于)?\s*)?重伤时\s*(则?为|缩小为|缩小至|减至|减为)?\s*(?:灵气)?\s*([1-9]\d*)\s*格?\s*[）)])?$/.exec(range);
  if (!header) return;
  if (header[3] && !auraOwner(header[3].replace(/\s/g,""),ownerName)) return;
  const clauses = raw.replace(/\s/g,"").replace(/^效果[:：]/,"").replace(/[。.]$/,"").split(/[。；;]/);
  let bloodied = header[5] ? +header[5] : undefined;
  const effects:string[] = [];
  for (const clause of clauses) {
    const m = /^(?:当|在)?(.*?)(?:处于)?重伤(?:时|期间)[，,]?(?:(?:该|此)?灵气(?:的?(?:范围|半径|大小))?(?:缩小为|缩小至|减至|减为|变为|降至|为)(?:灵气)?|(?:则?为|缩小为|缩小至)?灵气)([1-9]\d*)格?$/.exec(clause);
    if (!m) {
      effects.push(clause);
      continue;
    }
    if (bloodied!==undefined || (m[1] && !["它","自身","其"].includes(m[1]) && !isOwner(m[1],ownerName))) return;
    bloodied = +m[2];
  }
  // “则为”可以扩大范围。“缩小/减至”和旧的正文缩小句仍须严格变小。
  if (bloodied===undefined || !Number.isSafeInteger(+header[2]) || !Number.isSafeInteger(bloodied) ||
      (bloodied>=+header[2] && !/^则?为$/.test(header[4])) || !effects.length) return;
  return {range:header[1],bloodied,text:effects.join("。")};
}

function readStatus(text:string, passive:boolean, who:string, ownerName:string): AuraStatus | undefined {
  const timed = /^(.+?)[，,]?(?:直到|至)(.+?)(?:的)?下一?回合(开始|结束|终止)$/.exec(text);
  if (passive === !!timed) return;
  const state = (timed?.[1] ?? text).replace(/^(?:将)?(?:陷入|处于)?/,"").replace(/状态$/,"");
  const mark = /^被(.+)标记$/.exec(state);
  const status = mark && isOwner(mark[1],ownerName) ? "marked" : statuses.get(state);
  if (!status) return;
  if (!timed) return {kind:"condition",status,duration:"inside"};
  const anchor = timed[2];
  const start = timed[3] === "开始";
  if (["其","它","目标","该目标","该"+who].includes(anchor))
    return {kind:"condition",status,duration:start ? "targetStart" : "targetEnd"};
  if (isOwner(anchor,ownerName))
    return {kind:"condition",status,duration:start ? "ownerStart" : "ownerEnd"};
}

// 只对明确的“该…”接受怪物卡简称（该龙、该魔像等）。目标词优先，不能把敌人错认成来源。
function auraOwner(word:string, name:string) {
  const noun=word.replace(/^该/,"");
  const base=name.replace(/\s/g,"").split(/[（(【\[]/)[0];
  return !/^(?:目标|敌人|盟友|生物)$/.test(noun) &&
    (isOwner(word,name) || (word.startsWith("该") && !!noun &&
      (noun.length===1 ? base.endsWith(noun) : base.includes(noun))));
}

function damageType(word:string) {
  return word==="寒冷" ? "cold" : word==="黯蚀" ? "necrotic" : DAMAGE_TYPE_ZH[word];
}

function readAmount(text:string):AuraAmount|undefined {
  const heal=/^恢复([1-9]\d*)点?生命值$/.exec(text);
  if (heal && Number.isSafeInteger(+heal[1])) return {kind:"heal",amount:+heal[1]};
  const m=/^(?:将)?受到([1-9]\d*)点?(持续)?([\u4e00-\u9fff]{0,3})伤害(（豁免终止）)?$/.exec(text);
  if (!m || !!m[2]!==!!m[4] || !Number.isSafeInteger(+m[1])) return;
  const type=damageType(m[3]);
  if (m[3] && !type) return;
  return {kind:m[2]?"ongoing":"damage",amount:+m[1],type};
}

function readEffect(text: string, passive: boolean): AuraEffect | undefined {
  const amount=!passive && readAmount(text);
  if (amount && amount.kind==="damage") return amount;
  const mod = /^(?:的)?(攻击骰|攻击检定|攻击掷骰|所有防御|(?:AC|强韧|反射|意志)(?:和(?:AC|强韧|反射|意志))?)(?:上)?(?:受到|获得|承受)([+-]?)([1-9]\d*)点?(威能)?(加值|减值)(?:直到(持有者|目标)(?:的)?回合结束)?$/.exec(text);
  if (!mod || !Number.isSafeInteger(+mod[3]) || passive === !!mod[6]) return;
  const positive = mod[5] === "加值";
  if (mod[2] && mod[2] !== (positive ? "+" : "-")) return;
  const attack = mod[1].startsWith("攻击");
  // 现有攻击修正没有威能加值取高的语义。
  if (attack && mod[4] && positive) return;
  return {
    kind:"modifier", value:positive ? +mod[3] : -Number(mod[3]), power:!!mod[4],
    checks:attack ? ["attack"] : mod[1] === "所有防御" ? Object.values(defenses) : mod[1].split("和").map(k=>defenses[k]),
    duration:passive ? "inside" : mod[6] === "持有者" ? "ownerEnd" : "targetEnd",
  };
}

// 各种时点只捕获一个完整主语。限定词不能从攻击对象、效果或时限中提取。
const who = /((?:等级[1-9]\d*或更[低高]的)?(?:(?:(?:活体|不死(?:生物)?|构[装造](?:生物|体)?|植物)的?)?(?:敌人|盟友)|(?:活体|不死|构[装造]|植物)?生物|构[装造]体))/.source;
function readSubject(word: string, withoutDeaf: boolean): Pick<AuraRule,"target"|"condition"> | undefined {
  const condition: AuraRule["condition"] = {inside:true};
  if (withoutDeaf) condition.without = "deafened";
  const level = /^等级(\d+)或更(低|高)的/.exec(word);
  if (level) {
    const n = Number(level[1]);
    if (!Number.isSafeInteger(n)) return;
    if (level[2] === "低") condition.maxLevel = n;
    else condition.minLevel = n;
    word = word.slice(level[0].length);
  }
  const target = word.endsWith("敌人") ? "enemy" : word.endsWith("盟友") ? "ally" : "any";
  if (word.startsWith("活体")) condition.creature = "活体";
  if (word.startsWith("不死")) condition.creature = "不死";
  if (word.startsWith("构")) condition.creature = "构装";
  if (word.startsWith("植物")) condition.creature = "植物";
  return {target,condition};
}

// species 可能只剩次级关键词。仅凭元素、移动方式或不明种群不能排除构装与不死。
const livingSpecies = new Set([
  "活体","活体生物","人类","精灵","半精灵","雅灵","卓尔","矮人","半身人","龙裔","提夫林",
  "地精","兽人","豺狼人","蜥蜴人","战蜥人","蛇人","牛头人","巨人","龙","蜘蛛","鳞爪类",
]);

/** undefined 表示目标资料不足，交给 DM。界域或类别不能单独证明活体。 */
export function matchesAuraCondition({condition}: Pick<AuraRule,"condition">, target: Combatant): boolean | undefined {
  if (condition.families) {
    const tags=[...target.creatureKeywords??[],target.species,target.category,target.origin].join(" ").split(/[，,、（）()\s]+/);
    if (!condition.families.some(f=>tags.includes(f))) return target.creatureKeywords?.length ? false : undefined;
  }
  return matchesCreature(condition,target);
}

export function matchesCreature({without, creature, minLevel, maxLevel}: Omit<AuraRule["condition"],"inside">,
  target: Combatant): boolean | undefined {
  if (without && target.conditions.includes(without)) return false;
  const {level, species, category, origin} = target;
  let missingLevel = false;
  if (minLevel != null || maxLevel != null) {
    if (level == null || !Number.isSafeInteger(level) || level < 1) missingLevel = true;
    else if ((minLevel != null && level < minLevel) || (maxLevel != null && level > maxLevel)) return false;
  }
  if (creature) {
    const tags = [species,category,origin].join(" ").split(/[，,、（）()\s]+/);
    const undead = tags.some(t=>/^(?:不死生物|不死)$/.test(t));
    const construct = tags.some(t=>/^构[装造](?:生物|体)?$/.test(t));
    const plant = tags.some(t=>/^植物(?:生物)?$/.test(t));
    if (creature === "活体" && (undead || construct)) return false;
    // 自定义棋子可直接把“类人生物”填作种群。仅有同名 category 时仍可能缺失不死等关键词。
    const living = species?.trim() === "类人生物" || tags.some(t=>livingSpecies.has(t));
    if (!undead && !construct && !plant &&
        (category === "活化生物" || !living)) return;
    // “植物，不死生物”导入后也可能只剩“不死生物”。
    if (creature === "植物" && !plant && undead) return;
    if ((creature === "不死" && !undead) || (creature === "构装" && !construct) ||
        (creature === "植物" && !plant)) return false;
  }
  return missingLevel ? undefined : true;
}

const afterTurn = new RegExp(`^(?:任何|所有)?((?:进入或在?|在)(?:该|此)?灵气内|进入(?:该|此)灵气或在其内)(开始和结束|开始|结束)(?:其)?回合的${who}(.+)$`);
const beforeTurn = new RegExp(`^(?:任何|所有)?${who}在(?:该|此)?灵气内(开始和结束|开始|结束)(?:其)?回合时[，,]?(?:该目标|它|其)?(.+)$`);
const insideTurn = new RegExp(`^(?:任何|所有)?(?:在)?(?:该|此)?灵气内的${who}在其(?:每个?)?回合(开始和结束|开始|结束)时[，,]?(.+)$`);

/** 目标自己的回合不能借用持有者开始钩子。双时点共用同一目标和效果。 */
function targetTiming(text: string) {
  const after = afterTurn.exec(text);
  const parts = after ? [after[3], after[2], after[4]] : (beforeTurn.exec(text) ?? insideTurn.exec(text))?.slice(1);
  if (!parts) return;
  const [who, when, body] = parts;
  const events: AuraEvent[] = [];
  if (after?.[1].startsWith("进入")) events.push("enter");
  if (when.includes("开始")) events.push("targetStart");
  if (when.includes("结束")) events.push("targetEnd");
  return {who,body,events};
}

const ownerAt = new RegExp(`^(?:任何|所有)?在(.+?)回合开始时位于(?:该|此)?灵气内的${who}(.+)$`);
const ownerThen = new RegExp(`^(?:在|当)?(.+?)回合开始时[，,](?:所有|任何)?(?:在)?(?:该|此)?灵气内的${who}(.+)$`);
const entering = new RegExp(`^(?:任何|所有)?进入(?:该|此)?灵气内?的${who}(.+)$`);
const whenEntering = new RegExp(`^(?:当|每当)?${who}进入(?:该|此)?灵气内?时[，,]?(?:该目标|目标|它|其)?(.+)$`);
const inAura = new RegExp(`^(?:所有|任何)?(?:在)?(?:该|此)?灵气内(?:的|没有耳聋的)${who}(.+)$`);
const whileInside = new RegExp(`^${who}在(?:该|此)?灵气内时?(.+)$`);

function readClause(text: string, ownerName: string, raw: string): AuraRule[] | "manual" | undefined {
  const timing = targetTiming(text);
  const owner = ownerAt.exec(text) ?? ownerThen.exec(text);
  if (owner) {
    const subject = owner[1].replace(/的$/,"");
    if (subject !== "该生物" && !isOwner(subject,ownerName)) return "manual";
  }
  const enter = entering.exec(text) ?? whenEntering.exec(text);
  const inside = inAura.exec(text) ?? whileInside.exec(text);
  const match = timing ? [timing.who,timing.body] : owner ? owner.slice(2) : (enter ?? inside)?.slice(1);
  if (!match) return;
  const subject = readSubject(match[0],text.includes("没有耳聋的"));
  if (!subject) return "manual";
  const passive = !timing && !!inside;
  const events: AuraEvent[] = timing?.events ?? (owner ? ["ownerStart"] : enter ? ["enter"] : ["ownerStart","enter"]);
  const rules: AuraRule[] = [];
  // 共用主语和时点的并列谓语仍须逐个完整匹配。不能借用后一项的时限。
  const parts = match[1].split(/[，,]?(?:并且|并|且|以及|同时)/);
  for (const part of parts) {
    const effect = readEffect(part,passive) ?? readStatus(part,passive,match[0],ownerName);
    if (!effect) return parts.length > 1 ? "manual" : undefined;
    if (timing && (effect.kind === "modifier" || (effect.kind === "condition" && events.includes("targetEnd")))) return "manual";
    rules.push({
      mode:"auto", raw, effect, events,
      ...subject,
    });
  }
  return rules;
}

// 对抗目标与受益者不是同一棋子。直到实际检定才读取对手的生命。
function opponentBonus(text:string,owner:string,raw:string):AuraRule|undefined {
  const bonus=/^(?:(该[^，。；]+?)和)?该灵气内的(?:所有)?盟友(?:对重伤目标的攻击骰|的攻击骰对重伤的生物)获得\+([1-9]\d*)加值(?:和伤害骰获得\+([1-9]\d*)加值)?$/.exec(text);
  if (!bonus || (bonus[1] && !auraOwner(bonus[1],owner)) || !Number.isSafeInteger(+bonus[2]) ||
      (bonus[3] && !Number.isSafeInteger(+bonus[3]))) return;
  return {mode:"auto",raw,events:["ownerStart","enter"],condition:{inside:true},target:"ally",
    includeOwner:!!bonus[1],effect:{kind:"modifier",duration:"inside",power:false,checks:["attack"],
      opponentBloodied:true,value:+bonus[2],damageValue:bonus[3] ? +bonus[3] : undefined}};
}

const attackInAura=/^(?:任何|所有)?在(?:该|此)?灵气内(?:进行攻击|以近战攻击命中(该[^，,。；]+?))的(敌人|盟友|生物)(.+)$/;

function amountClause(text:string,owner:string,raw:string):AuraRule[]|AuraReview|undefined {
  const condition:AuraCondition={inside:true};
  const gate=/^在([^，,。；]+?)(?:处于)?(非)?重伤(?:期间|时|的时候)[，,]/.exec(text);
  if (gate) {
    if (!auraOwner(gate[1],owner)) return;
    condition.ownerBloodied=!gate[2];
    text=text.slice(gate[0].length);
  }
  const review=(event:AuraEvent,target:AuraRule["target"],reason:string):AuraReview=>
    ({mode:"manual",event,raw,reason,condition,target});
  const terrain=/^在(.+?)非重伤且在其守护对象([1-9]\d*)格内的情况下[，,]灵气内的格子对敌人来说是困难地形$/.exec(text);
  if (terrain && auraOwner(terrain[1],owner)) {
    condition.ownerBloodied=false;
    return review("ownerStart","enemy","缺守护对象绑定、"+terrain[2]+" 格距离复核及敌方困难地形判定");
  }
  if (/^任何在该灵气内死亡豁免失败的生物受到等值于其重伤值一半的伤害$/.test(text))
    return review("ownerStart","any","缺死亡豁免失败时点与目标重伤值一半的伤害结算");
  const sight=/^任何在该灵气内结束回合且可以看见(.+?)的敌人受到[1-9]\d*点?心灵伤害$/.exec(text);
  if (sight && auraOwner(sight[1],owner))
    return review("targetEnd","enemy","需核实目标能看见来源，再裁决心灵伤害");

  // 只把紧随同一伤害句的替代值绑定到该句，不把来源开关传给下一条。
  const alt=/[，,。](?:在|若|如果)([^，,。]+?)(?:处于)?重伤(?:时|期间)?则(?:该伤害)?为(.+)$/.exec(text);
  if (alt) text=text.slice(0,alt.index);
  const qualified=/^((?:任何|所有)?在该灵气内(?:开始|结束)回合的)(?:(该.+?)的)?(重伤的)?((?:恶魔|卓尔|蜘蛛)(?:[、或](?:恶魔|卓尔|蜘蛛))*)?(盟友|敌人|生物)?(恢复.+)$/.exec(text);
  if (qualified) {
    const [,lead,holder,hurt,families,relation,body]=qualified;
    if ((holder && !auraOwner(holder,owner)) || (!relation && !families)) return;
    if (hurt) condition.targetBloodied=true;
    if (families) condition.families=families.split(/[、或]/);
    text=lead+(relation??"生物")+body;
  }
  const attack=attackInAura.exec(text);
  const crossing=/^(?:任何|所有)?(该.+?)的灵气内的进入重伤的(敌人|盟友|生物)(.+)$/.exec(text);
  if (crossing && !auraOwner(crossing[1],owner)) return;
  const timing=attack ? {events:["attack" as const],who:attack[2],body:attack[3]} :
    crossing ? {events:["bloodied" as const],who:crossing[2],body:crossing[3]} : targetTiming(text);
  if (!timing) return;
  const subject=readSubject(timing.who,false);
  // 原文未写“持续”，只施加一次伤害。迟缓独立按豁免终止，保留“两者”供 DM 核对。
  const slow=!attack && !crossing && !alt && timing.events.length===1 && timing.events[0]==="targetStart"
    ? /^(.+伤害)且迟缓（豁免终止两者）$/.exec(timing.body) : null;
  const effect=readAmount(slow?.[1] ?? timing.body);
  if (!subject || !effect || (attack && effect.kind!=="damage") || (crossing && effect.kind!=="ongoing")) return;
  if (attack?.[1]) {
    if (!auraOwner(attack[1],owner))
      return review("attack",subject.target,"缺近战命中对象与灵气持有者的对应关系");
    condition.hitOwner="melee";
  }
  if (alt) {
    if (effect.kind==="heal") return;
    const short=/^([1-9]\d*)点$/.exec(alt[2]);
    const replacement=short ? {...effect,amount:+short[1]} : readAmount("受到"+alt[2]);
    if (!replacement || replacement.kind!==effect.kind || replacement.type!==effect.type ||
        !Number.isSafeInteger(replacement.amount)) return;
    if (["该"+timing.who,"目标","该目标"].includes(alt[1])) effect.targetBloodiedValue=replacement.amount;
    else if (condition.ownerBloodied===undefined && auraOwner(alt[1],owner)) effect.ownerBloodiedValue=replacement.amount;
    else return;
  }
  const rule:AuraRule={mode:"auto",raw,events:timing.events,target:subject.target,condition:{...subject.condition,...condition},effect};
  if (slow && effect.kind==="damage")
    return [rule,{...rule,effect:{kind:"condition",status:"slowed",duration:"save"}}];
  return [rule];
}

function parseAuraClause(text:string,owner:string,raw:string) {
  if (text.includes("重伤") || attackInAura.test(text) || text.endsWith("且迟缓（豁免终止两者）"))
    return amountClause(text,owner,raw);
  return readClause(text,owner,raw);
}

/** 仅拆分能完整界定的独立分句。未知条件、例外或替代值不能截断后自动扣血。 */
function compoundDamage(text:string,owner:string,raw:string):AuraSpec|undefined {
  const rules:AuraRule[]=[];
  const manualClauses:string[]=[];
  let difficultFor:AuraSpec["difficultFor"];
  for (const clause of text.split(/[。；;]/)) {
    const terrain=/^(?:该|此)?灵气内的格子对(敌人|盟友)来说是困难地形$/.exec(clause);
    if (terrain && !difficultFor) {
      difficultFor=terrain[1]==="敌人" ? "enemy" : "ally";
      continue;
    }
    if (/^每当该[^，,。]+受到[\u4e00-\u9fff]{1,3}伤害时[，,]其灵气解除直到该[^，,。]+下回合结束$/.test(clause)) {
      manualClauses.push(clause);
      continue;
    }
    const slide=/[，,]?(?:并且|且|并)(该[^，,。]+?滑移(?:它|该目标)(?:最多)?(?:[1-9]\d*|[一二两三四五六七八九十]+)格)$/.exec(clause);
    const body=(slide ? clause.slice(0,slide.index) : clause).replace(/^(?:此外|另外)[，,]/,"");
    const parsed=amountClause(body,owner,raw);
    if (!Array.isArray(parsed) || parsed.length!==1) return;
    const [rule]=parsed;
    if (!rule.events.some(e=>e==="targetStart" || e==="targetEnd")) return;
    if (rule.effect.kind!=="damage" && (slide || rule.effect.kind!=="heal")) return;
    rules.push(rule);
    if (slide) manualClauses.push(slide[1]);
  }
  const damage=rules.filter(r=>r.effect.kind==="damage");
  if (damage.length!==1 || (!difficultFor && !manualClauses.length && rules.length===1)) return;
  const additional=rules.filter(r=>r!==damage[0]);
  return {...damage[0],additional,manualClauses,difficultFor};
}

/** 额外伤害并入同类型的持续伤害。动作叠加必须明确指向本灵气。 */
function eventDamage(text:string,raw:string,name:string):AuraSpec|undefined {
  const ongoing=/^(?:任何|所有)?在(?:该|此)?灵气内受到持续([\u4e00-\u9fff]{1,3})伤害的(敌人|盟友|生物)受到([1-9]\d*)点?额外([\u4e00-\u9fff]{1,3})伤害$/.exec(text);
  if (ongoing) {
    const ongoingType=damageType(ongoing[1]);
    const subject=readSubject(ongoing[2],false);
    const effect=readAmount("受到"+ongoing[3]+"点"+ongoing[4]+"伤害");
    if (!ongoingType || !subject || effect?.kind!=="damage" || effect.type!==ongoingType) return;
    return {mode:"auto",raw,events:["ongoingDamage"],target:subject.target,
      condition:{...subject.condition,ongoingType},effect};
  }
  const action=/^(?:每当|当)(敌人|盟友|生物)在(?:该|此)?灵气内进行((?:标准|移动)动作(?:或(?:移动|标准)动作)?)时[，,]?(?:它|该目标)?(受到[^。；;]+)(?:[。；;]多个([^，,。；;]+?)灵气叠加[，,]最多能造成([1-9]\d*)点?伤害)?$/.exec(text);
  if (!action) return;
  const subject=readSubject(action[1],false);
  const effect=readAmount(action[3]);
  if (!subject || effect?.kind!=="damage") return;
  if (action[4]) {
    if (action[4]!==name.replace(/\s/g,"").split(/[（(]/)[0] ||
        !Number.isSafeInteger(+action[5]) || +action[5]<effect.amount) return;
    effect.stackCap=+action[5];
  }
  const events:AuraEvent[]=[];
  if (action[2].includes("标准动作")) events.push("standardAction");
  if (action[2].includes("移动动作")) events.push("moveAction");
  return {mode:"auto",raw,events,...subject,effect};
}

/** 缺标题的分册也保留时点和数值。这里不推断范围。 */
export function readDamageAura(raw:string,owner:string,name=""):AuraSpec|AuraReview|undefined {
  const text=raw.trim().replace(/^效果[:：]/,"").replace(/\s/g,"").replace(/[。.]$/,"");
  if (!text.includes("灵气")) return;
  const event=eventDamage(text,raw,name);
  if (event) return event;
  if (/[。；;]|滑移/.test(text)) return compoundDamage(text,owner,raw);
  const rules=parseAuraClause(text,owner,raw);
  if (!Array.isArray(rules))
    return rules && rules!=="manual" && rules.event==="attack" ? rules : undefined;
  if (rules[0]?.effect.kind!=="damage" || rules[0].events.includes("ownerStart") ||
      !rules.slice(1).every(r=>r.effect.kind==="condition" && r.effect.duration==="save")) return;
  return rules.length===1 ? rules[0] : {...rules[0],additional:rules.slice(1)};
}

/** 整项匹配。不得从一个可识别的数字或旧的描述性 buff 推测余下的限制。 */
export function readAura(power: AttackOption, ownerName: string): AuraReading {
  const raw = power.effectText?.trim() ?? "";
  const size = power.bloodiedAuraRadius!=null && readAuraSize(power.range,raw,ownerName);
  const text = size && size.bloodied===power.bloodiedAuraRadius ? size.text :
    raw.replace(/^效果[:：]/,"").replace(/\s/g,"").replace(/[。.]$/,"");
  const manual = {mode:"manual", event:/进入/.test(text + (power.trigger ?? "")) ? "enter" : "ownerStart", raw} as const;
  if ((power.freq && power.freq !== power.range) ||
      power.usageReview || power.roundLimit || power.triggerAction || power.trigger || power.attack != null ||
      /每轮|首次|可以(?!看见|以一个自由动作滑移(?:它|该目标))|可选择/.test(text)) return manual;
  // 缺半径时保留已读懂的规则，战场仍须有有效覆盖格才可触发。
  if (!power.range && power.auraDamage) return readDamageAura(raw,ownerName,power.name) ?? manual;
  if (!/^灵气\s*[1-9]\d*$/.test(power.range)) return manual;
  const event=eventDamage(text,raw,power.name);
  if (event) return event;
  if (/[。；;]|滑移/.test(text)) {
    const compound=compoundDamage(text,ownerName,raw);
    if (compound) return compound;
  }

  const clauses = text.split(/[。；;](?!(?:若|如果)该(?:敌人|盟友|生物|目标)(?:处于)?重伤则)/);
  if (text.includes("重伤")) {
    const bonus=opponentBonus(text,ownerName,raw);
    if (bonus) return bonus;
    const sight=clauses.length===2 && /^如果该敌人处于晕眩[，,]则它必须以一个自由动作对它最近的盟友进行一次基本攻击$/.test(clauses[1]);
    if (sight) {
      const first=amountClause(clauses[0],ownerName,raw);
      if (first && !Array.isArray(first) && first.event==="targetEnd")
        return {...first,targetAttack:true,reason:first.reason+"，晕眩时另需裁决最近盟友与自由动作基本攻击"};
    }
  }
  const rules: AuraRule[] = [];
  for (const clause of clauses) {
    const rule=parseAuraClause(clause,ownerName,raw);
    if (rule && rule!=="manual" && !Array.isArray(rule)) return clauses.length===1 ? rule : manual;
    if (rule === "manual") return manual;
    if (!rule) {
      if (clauses.length > 1 || text.includes("重伤")) return manual;
      break;
    }
    rules.push(...rule);
  }
  if (rules.length) {
    // 同一来源同一威能共享一个修正归属，不能让两个修正互相覆盖。
    if (rules.filter(r => r.effect.kind === "modifier").length > 1) return manual;
    return rules.length === 1 ? rules[0] : {...rules[0], additional:rules.slice(1)};
  }
  // 旧档的局部阶段标注不能跳过正文中的附带效果。
  if (clauses.length > 1 || /活体|不死|构[装造]|植物|等级|每回合|伤害[，,]?(?:且|并|以及|同时)|豁免|恐惧|战斗优势/.test(text) ||
      [...statuses.keys()].some(word=>text.includes(word))) return manual;
  // 仅旧存档兼容。所有支持的遭遇、热恢复和导入快照都已迁移或停止接收
  // 仅靠阶段标注才能执行的灵气后，可连同 runner 的 phase 分支一起删除。
  // 整句自动规则和上方明确要求人工裁决的限制始终优先。
  const specs = power.effectSpecs?.filter(s =>
    s.kind === "auraDamage" || s.kind === "auraHeal" || s.kind === "auraOngoing" || s.kind === "auraCondition");
  if (manual.event !== "enter" && specs?.length) return {mode:"phase", specs};
  return manual;
}

export function auraRules(spec: AuraSpec) {
  return [spec, ...(spec.additional ?? [])];
}
