import { parseDiceExpr } from "../dice";
import { readPowerEffects } from "./powerEffects";
// 车卡器角色威能 → 遭遇攻击选项（AttackOption）转换。
// 角色（速览面板里的威能 chip）仅有 usage/展示数据，不带攻击行为；
// 此模块把威能条目的 details 表格（目标/攻击/命中/效果…）解析成可进入地图瞄准→攻击结算条的 AttackOption，
// 攻加/伤害从速览推导层（GlanceData）取值，保证与角色卡数字一致。DM 仍可在结算条微调。
import type { Entry } from "../4ebuild/data/types";
import type { GlanceData } from "../4ebuild/overview/derive";
import type { AbilityKey } from "../4ebuild/sheet/character";
import type { AttackKind, AttackOption, DefenseKey } from "../types";
import { CONDITION_LABEL, DAMAGE_TYPE_ZH } from "../types";
import { stripTags, parseMissClause, timedEffects } from "../monsterParse";

/** 中文属性名 → AbilityKey（与 character.ts 同口径） */
const ABIL_ZH: Record<string, AbilityKey> = {
  力量: "str",
  体质: "con",
  敏捷: "dex",
  智力: "int",
  感知: "wis",
  魅力: "cha",
};

const DEF_ZH: Record<string, DefenseKey> = { AC: "ac", 强韧: "fort", 反射: "ref", 意志: "will" };

const ACTION_KIND: Record<string, AttackKind> = {
  标准: "standard",
  标准动作: "standard",
  移动动作: "move",
  次要动作: "minor",
  自由动作: "free",
  触发: "immediate",
  触发动作: "immediate",
  借机动作: "immediate",
  即时中断: "immediate",
  即时反应: "immediate",
  即使中断: "immediate",
  即使反应: "immediate",
  标准反应: "immediate",
  无动作: "none",
  特性: "trait",
  特质: "trait",
  灵气: "aura",
};

function actionKindOf(p: Entry): AttackKind {
  const action = stripTags(p.actionType ?? "").replace(/\s+/g, "");
  const direct = ACTION_KIND[action];
  if (direct) return direct;
  // 少数旧数据把「攻击招数」等版式文本拼进动作字段，抽出其中的标准动作段。
  const embedded = action.match(/标准动作|移动动作|次要动作|自由动作/)?.[0];
  if (embedded) return ACTION_KIND[embedded];
  return p.keywords && /灵气/.test(p.keywords) ? "aura" : "standard";
}

/** 把 details 的 `<th>标签</th><td>正文</td>` 表行解析成 label → 纯文本。PC 威能用此格式（sourceText 只是 <<power-format>>）。 */
function detailMap(html: string): Record<string, string> {
  const map: Record<string, string> = {};
  const re = /<th>([^<]+)<\/th>\s*<td>([\s\S]*?)<\/td>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const k = stripTags(m[1]).replace(/&nbsp;|&#160;/gi,"").replace(/[：:]/g, "").replace(/\s+/g, "").trim();
    const v = stripTags(m[2]).trim();
    if (k && v && !map[k]) map[k] = v;
  }
  return map;
}

/** 缩进表格中的「攻击」「命中」「失手」可以属于次段，不能合并取首个非空值。 */
function primaryFields(html: string) {
  const primary = /<th>(?:&nbsp;|&#160;|\s)*主攻击[：:]?<\/th>/i.exec(html);
  if (!primary) return;
  const start = primary.index + primary[0].length;
  const tail = html.slice(start);
  const boundary = tail.search(/<\/table>|<th>(?:&nbsp;|&#160;|\s)*(?:次目标|次攻击|第二攻击|攻击|目标|次命中|次失手|次效果|触发)[：:]?<\/th>/i);
  const end = boundary < 0 ? html.length : start + boundary;
  const map = detailMap(html.slice(0,end));
  const rest = html.slice(end);
  return {map,rest};
}

/** 多选属性和野兽的攻击值不能由角色的单行数值确定，保留给手动入口。 */
function attackFields(html: string) {
  const fields = primaryFields(html);
  const map = fields?.map ?? detailMap(html);
  const attackLine = (fields ? map["主攻击"] : map["攻击"]) ?? "";
  if (!/vs/i.test(attackLine)) return;
  if (fields && !/^(力量|敏捷|体质|智力|感知|魅力)(?:（投掷武器）)?(?:[+-]\d+)?vs\.?(?:AC|强韧|反射|意志)/i.test(attackLine.replace(/\s/g,""))) return;
  return {fields,map,attackLine};
}

// 只在攻击与命中各自明确标出两个完整分支时配对。原卡和后段保留给 DM。
const abilityPair=/^(力量|敏捷|体质|智力|感知|魅力)或(力量|敏捷|体质|智力|感知|魅力)vs\.?(AC|强韧|反射|意志)$/i;

function fixedAbility(map:Record<string,string>) {
  const pair=(map["主攻击"]??map["攻击"]??"").replace(/\s/g,"").match(abilityPair);
  const special=(map["特殊"]??"").replace(/\s/g,"");
  return !!pair && special.includes(pair[1]) && special.includes(pair[2]) &&
    /选择.*(?:不能|不得|无法|不可)(?:再|随意)?(?:改变|更改|变更|重选)/.test(special);
}

function needsMode(line:string) {
  return /^(力量|敏捷|体质|智力|感知|魅力)或(力量|敏捷|体质|智力|感知|魅力)(?:[+-]\d+)?vs/i.test(line.replace(/\s/g,"")) ||
    (/（近战[^）]*）[，,]?\s*或.*（远程）/.test(line) && (line.match(/vs/gi)?.length ?? 0) === 2);
}

/** 只替换当前攻击与命中里的同一对属性。后段不参与检定，保留原卡供裁决。 */
export function abilityChoices(p:Entry,d:GlanceData,basics:AttackOption[],equipment:string[]=[]):AttackOption[] {
  const html=p.details??"";
  const primary=primaryFields(html);
  const map=primary?.map??detailMap(html);
  const attack=map[primary?"主攻击":"攻击"]?.replace(/\s/g,"").match(abilityPair);
  if (!attack || attack[1]===attack[2] || fixedAbility(detailMap(html)) || (map["主目标"]||map["目标"])!=="一个生物") return [];
  if (actionKindOf(p)!=="standard" || map["触发"] || map["要求"]) return [];
  const hit=map["命中"]?.replace(/\s/g,"").match(/^([1-9]\d*d[1-9]\d*\+)(..或..)调整值的?([^，。；]*伤害)。?$/i);
  if (!hit || hit[2]!==attack[1]+"或"+attack[2]) return [];
  const type=hit[3].slice(0,-2);
  if (type && !Object.hasOwn(DAMAGE_TYPE_ZH,type)) return [];
  const miss=map["失手"]||map["未命中"];
  if (miss && !/^一半伤害。?$/.test(miss)) return [];
  return attack.slice(1,3).map(ability=>{
    // 接触使用角色自身触及，不能借用长柄武器的基本攻击射程。
    const branch={...p,name:p.name+" · "+ability,range:p.range==="近战触及"?"近战1":p.range};
    const selected={目标:"一个生物",命中:hit[1]+ability+"调整值的"+hit[3],失手:miss};
    const base=mapAttack(branch,d,selected,ability+" vs. "+attack[3],{map:selected,rest:""});
    return finishPower(branch,basics,equipment,base);
  });
}

export function weaponChoices(p:Entry,d:GlanceData,basics:AttackOption[],equipment?:string[]):AttackOption[] {
  if (!/^近战(?:武器)?或远程武器$/.test((p.range??"").replace(/\s/g,""))) return [];
  const data=attackFields(p.details??"");
  if (!data || hasLevelClause(data.map["命中"] ?? "")) return [];
  const attack=data.attackLine.replace(/\s/g,"").match(/^((力量|敏捷|智力|体质|感知|魅力)vs\.?(?:AC|强韧|反射|意志))（近战）[，,]?或((力量|敏捷|智力|体质|感知|魅力)vs\.?(?:AC|强韧|反射|意志))（远程）[。]?$/i);
  const hit=data.map["命中"]?.replace(/\s/g,"").match(/^(\d+\[W\]\+(力量|敏捷|智力|体质|感知|魅力)调整值的?伤害)（近战）[，,]?或?(\d+\[W\]\+(力量|敏捷|智力|体质|感知|魅力)调整值的?伤害)（远程）(.*)$/);
  if (!attack || !hit || attack[2]!==hit[2] || attack[4]!==hit[4]) return [];
  return ["近战","远程"].map((mode,i)=>{
    const index=1+2*i;
    const branch={...p,range:mode+"武器",name:p.name+" · "+mode+"（"+attack[index+1]+"）"};
    const base=mapAttack(branch,d,{...data.map,命中:hit[index]+hit[5]},attack[index],data.fields);
    return finishPower(branch,basics,equipment??[],base);
  });
}

/** 是否能生成有明确攻加的攻击。 */
export function pcPowerHasAttack(p: Entry, characterLevel?: number): boolean {
  return !!resolvedAttack(p, characterLevel);
}

/** 射程归一化：把「近战武器/远程武器」等 4e 简记补成 parseRange 可解析的数字形式；已含数字的保持原样。 */
function normalRange(range: string | undefined): string {
  const r = (range ?? "").trim();
  if (/近程爆发|近程冲击|近距喷吐|区域|范围|近战\d|远程\d|灵气\d/.test(r)) return r;
  if (!r || r === "近战武器" || r === "近战") return "近战1";
  if (r === "远程武器" || r === "远程") return "远程10";
  return r;
}

/** 把「N[W]」（武器伤害）展开为实际骰数；无 [W] 时从命中句提取显式骰式（如 2d8）。 */
function weaponDamage(hit: string, baseDice: string): { dice: string; isWeapon: boolean } {
  const mW = hit.match(/(\d*)\[W\]/);
  if (mW) {
    const n = parseInt(mW[1] || "1", 10);
    const bd = baseDice.match(/(\d+)d(\d+)/);
    if (bd) return { dice: `${parseInt(bd[1], 10) * n}d${bd[2]}`, isWeapon: true };
    return { dice: baseDice || "1d8", isWeapon: true };
  }
  const mExplicit = hit.match(/\b(\d+d\d+)\b/);
  if (mExplicit) return { dice: mExplicit[1], isWeapon: false };
  return { dice: baseDice || "", isWeapon: false };
}

function statMod(k: AbilityKey, d: GlanceData): number {
  return d.mods?.[k] ?? 0;
}

/** 从命中句构造伤害表达式：取到「伤害」为止的从句，展开 [W]→武器骰、置换「能力调整值」为实际加值。
 *  加值取角色卡该属性伤害行「完整伤害修正」（能力调整+增强+专长+其他），与速览面板 2d6+12 一致；
 *  无对应伤害行时退化为裸属性调整。 */
function damageExprOf(hit: string, d: GlanceData, weapon: string, preferred?: AbilityKey): string {
  const idx = hit.indexOf("伤害");
  const clause = idx >= 0 ? hit.slice(0, idx) : hit;
  let expr = clause.replace(/[后时及之的]/g, "").replace(/\s+/g, " ").trim();
  expr = expr.replace(/(\d*)\[W\]/g, () => weapon || "1d8");
  const damageMod = (k: AbilityKey) => d.damages.find((dm) => dm.ability === k)?.total ?? statMod(k, d);

  // 「魅力、力量或感知调整值」「体质调整值，智力调整值或魅力调整值」都是择一属性，默认取攻击线选中的属性。
  const abilities = "力量|敏捷|体质|智力|感知|魅力";
  const term = `(?:${abilities})(?:（[^）]*）)?(?:调整值|调整)?`;
  const choiceRe = new RegExp(`${term}(?:\\s*(?:、|，|,|或)\\s*${term})+`, "g");
  expr = expr.replace(choiceRe, (choice) => {
    const names = choice.match(new RegExp(abilities, "g")) ?? [];
    const selected = preferred ? names.find((name) => ABIL_ZH[name] === preferred) : names[0];
    return selected ? String(damageMod(ABIL_ZH[selected])) : choice;
  });
  for (const [zh, k] of Object.entries(ABIL_ZH)) {
    expr = expr.split(zh + "调整值").join(String(damageMod(k)));
  }
  // 裸属性名（未带「调整值」）也置换其伤害加值，避免「4d6 + 力量」漏算而残留悬空 +
  for (const [zh, k] of Object.entries(ABIL_ZH)) {
    if (expr.includes(zh)) expr = expr.split(zh).join(String(damageMod(k)));
  }
  // 负数调整值：把「+ -2」归并为「- 2」；去掉首尾多余算符与残余中文
  expr = expr.replace(/\+\s*(-)/g, "$1").replace(/[+ ]+$/, "").replace(/^[+ ]+/, "");
  expr = expr.replace(/[\u4e00-\u9fa5，、或]+$/, "");
  return expr.replace(/\s+/g, " ").trim();
}

/** 从攻击线解析首个可选属性、防御和固定加值；多属性由玩家选定的攻击面板行决定，默认取第一属性。 */
function parseAttackLine(line: string): { ability?: AbilityKey; defense: DefenseKey; bonus: number } {
  const beforeVs = line.split(/vs\.?/i)[0] ?? "";
  const ability = ABIL_ZH[beforeVs.match(/力量|敏捷|体质|智力|感知|魅力/)?.[0] ?? ""];
  const defenseText = line.match(/vs\.?\s*(AC|强韧|反射|意志)/i)?.[1] ?? "";
  const defense = DEF_ZH[defenseText.toUpperCase() === "AC" ? "AC" : defenseText] ?? "ac";
  const bonus = Number(beforeVs.match(/\+\s*(\d+)/)?.[1] ?? 0);
  return { ability, defense, bonus };
}

/** 从命中/效果句识别伤害类型（中文词 → 标准键）。 */
function typeOf(txt: string): string | undefined {
  for (const zh of Object.keys(DAMAGE_TYPE_ZH)) {
    if (txt.includes(zh) && /伤害|攻击/.test(txt)) return DAMAGE_TYPE_ZH[zh];
  }
  return undefined;
}

/** 把 PC 威能条目转成可瞄准的攻击选项；威能无敌的目标（纯支持/效果型）返回 null。 */
export function pcPowerToAttack(p: Entry, d: PowerStats): AttackOption | null {
  const data = resolvedAttack(p, d.characterLevel);
  return data ? mapAttack(p,d,data.map,data.attackLine,data.fields) : null;
}

function resolvedAttack(p: Entry, level?: number) {
  const data=attackFields(p.details ?? "");
  if (!data || needsMode(data.attackLine)) return null;
  const hit = data.map["命中"] ?? "";
  if (hasLevelClause(hit)) {
    const selected = selectLevelDamage(hit, level);
    if (!selected || data.fields || data.map["次命中"]) return null;
    data.map["命中"] = selected;
  }
  return data;
}

type PowerStats = GlanceData & { characterLevel?: number };
const hasLevelClause = (hit: string) => /\d+\s*级\s*[：:]/.test(hit);

// 只接受一条独立的等级伤害行。两档共享属性、类型和原命中附效。
function selectLevelDamage(hit: string, level?: number) {
  if (!level || !Number.isInteger(level) || level < 1 || level > 30) return;
  const parts = hit.match(/^(.+?)(?:\s+|。)([1-9]\d?)级\s*[：:]\s*(.+?)。?$/);
  if (!parts || Number(parts[2]) > 30) return;
  const base = parts[1].replace(/\s/g, "").match(/^([^，。]+伤害)(，且目标(.+?)直到你下一回合结束)?。?$/);
  if (!base || (base[3] && !Object.values(CONDITION_LABEL).includes(base[3]))) return;
  const damage = /^([1-9]\d*d[1-9]\d*)(?:\+(力量|敏捷|智力|体质|感知|魅力)调整值的?)?(.{0,3})伤害$/i;
  const low = base[1].match(damage);
  const high = parts[3].replace(/\s/g, "").match(damage);
  if (!low || !high || low[2] !== high[2] || low[3] !== high[3]) return;
  if (low[3] && !Object.hasOwn(DAMAGE_TYPE_ZH,low[3])) return;
  return (level >= Number(parts[2]) ? high[0] : low[0]) + (base[2] ?? "");
}

function mapAttack(p:Entry,d:GlanceData,map:Record<string,string>,attackLine:string,
  fields?: ReturnType<typeof primaryFields>): AttackOption {

  const { ability, defense, bonus } = parseAttackLine(attackLine);
  const hit = map["命中"] ?? "";
  const kind = actionKindOf(p);

  // 攻加：优先取角色攻击面板里同属性那一行（含 ½ 等级+属性+熟练+增强+专长+其他），保证与卡上数字一致
  const row = ability ? d.attacks.find((a) => a.ability === ability) : undefined;
  const baseAttack = ability ? (row ? row.total : d.halfLevel + statMod(ability, d) + d.enhanceOf(0)) : d.halfLevel + d.enhanceOf(0);
  const penalty = fields ? Number(attackLine.split(/vs/i)[0].match(/-\s*(\d+)/)?.[1] ?? 0) : 0;
  const attack = baseAttack + bonus - penalty;

  // 伤害骰：取角色攻击面板同属性伤害行的基础武器骰
  const baseDice = ability
    ? d.damages.find((dm) => dm.ability === ability)?.dice ?? d.damages[0]?.dice ?? ""
    : d.damages[0]?.dice ?? "";
  const w = weaponDamage(hit, baseDice);
  const damageLine = fields ? hit.replace(/^每次攻击\s*/, "") : hit;
  const expr = damageExprOf(damageLine, d, w.dice, ability);
  const damageExpr = fields && (!hit.includes("伤害") || !/^(?:\d+d\d+(?:[+-]\d+)?|[+-]?\d+)$/i.test(expr.replace(/\s/g,""))) ? "" : expr;

  const rulesText = [hit, map["次命中"], map["未命中"], map["失手"], map["效果"], map["维持"], map["特殊"]]
    .filter((s): s is string => !!s)
    .join(" ");
  const effectText = [
    rulesText,
    map["触发"] ? `触发：${map["触发"]}` : "",
    map["要求"] ? `要求：${map["要求"]}` : "",
  ].filter(Boolean).join(" ");

  const freq = (p.usageZh ?? "").trim() || undefined;

  // 解析前把「等同于{属性}调整值的(加值|减值)」代成字面数值（原始 effectText 仍作展示）。
  // 例：魅力mod=+4 → 「在伤害骰上受到等同于你魅力调整值的减值」→「在伤害骰上受到-4减值」，由 monsterParse 正则 12c 解析。
  const substitute = (text: string) => text
    // 加值/减值：带上符号（减值取负），交 parsePowerEffects 按「加值/减值」再判号
    .replace(/等同于(?:你|其)?(力量|敏捷|体质|智力|感知|魅力)调整值的(加值|减值)/g, (_m, zh: string, modType: string) => {
      const mod = statMod(ABIL_ZH[zh], d);
      return modType === "加值" ? `+${mod}加值` : `-${Math.abs(mod)}减值`;
    })
    // 抗力：无语义化同学（例如「获得等同于你体质调整值的全伤害抗力」）→ 代成「N点全伤害抗力」
    .replace(/等同于(?:你|其)?(力量|敏捷|体质|智力|感知|魅力)调整值的(全伤害抗力|全[^，。；]{0,3}抗力|抗力)/g, (_m, zh: string) => {
      return `${Math.abs(statMod(ABIL_ZH[zh], d))}点全伤害抗力`;
    });

  const miss = map["未命中"] || map["失手"];
  const { half, rest } = parseMissClause(miss);
  let specs: AttackOption["effectSpecs"] = [];
  try {
    specs = [
      ...timedEffects(substitute(fields ? hit : [hit, map["次命中"]].filter(Boolean).join("；")), "hit"),
      ...timedEffects(substitute(rest), "miss"),
      ...timedEffects(substitute(fields ? "" : [map["效果"], map["维持"], map["特殊"]].filter(Boolean).join("；"))),
    ];
  } catch {
    /* 解析异常不阻断攻击 */
  }

  const option: AttackOption = {
    key: "pcp-" + p.id,
    name: p.name,
    kind,
    range: normalRange(p.range),
    target: (fields && map["主目标"]) || map["目标"] || "一个生物",
    attack,
    attackVar: false,
    defense,
    damageExpr,
    effectText,
    freq,
    hit,
    second: fields ? undefined : map["次命中"],
    miss,
    halfDamageOnMiss: half || undefined,
    effect: map["效果"],
    sustain: map["维持"],
    trigger: map["触发"],
    aura: kind === "aura",
    damageType: typeOf(fields ? hit.split(/[，。；]/)[0] : hit + (map["效果"] ?? "")),
    ...(kind === "aura" ? {} : {effectSpecs: specs}),
    coverage: p.powerKind === "attack" ? "partial" : "manual",
  };
  if (fields) {
    option.primary = {};
    option.coverage = "partial";
    option.effectText=stripTags((p.details??"").replace(/<\/tr>|<br\s*\/?>/gi," ")).replace(/&nbsp;/gi," ");
    option.unparsed=[option.effectText];
    const next = secondaryBurst(fields, option, p, d);
    if (next) option.primary.onHit = next;
  }
  return option;
}

/** 先限定为单体纯伤害命中后，以主目标所在格为起点的敌方爆发。其他分支留给 DM。 */
function secondaryBurst({map,rest}: NonNullable<ReturnType<typeof primaryFields>>, first: AttackOption, p:Entry, d:GlanceData) {
  const second = detailMap(rest);
  const compact = (s:string) => s.replace(/&nbsp;|&#160;|\s/g,"");
  const hit = compact(first.hit ?? "");
  const label = compact(stripTags(rest.split("<th>")[0]));
  const instruction = hit.match(/^([^。，；]+伤害)[。，](?:且你|你)?进行(?:以主目标为(?:起始格|中心)的区域爆发(\d+)的)?次攻击。?$/);
  const heading = label.match(/^(?:次攻击)?(?:以主目标为(?:起始格|中心)的区域爆发(\d+))?$/);
  if (!instruction || !heading || (instruction[2] && heading[1])) return;
  const radius = Number(instruction[2] ?? heading[1]);
  if (!Number.isSafeInteger(radius) || radius<1 || !/^远程\d+$/.test(first.range) ||
      first.kind!=="standard" || first.target!=="一个生物" || !first.damageExpr ||
      Object.keys(map).some(k=>!["主目标","主攻击","命中"].includes(k)) ||
      !/^爆发范围内除主目标外的每个敌人。?$/.test(compact(second["次目标"]??"")) ||
      (rest.match(/<th>/g)??[]).length!==3 || !second["命中"]) return;
  const line=second["次攻击"] || second["攻击"];
  const plain=(line:string,damage:string)=>{
    const attr=compact(line).match(/^(力量|敏捷|体质|智力|感知|魅力)vs\.?(AC|强韧|反射|意志)$/i);
    return attr && compact(damage).match(/^\d+d\d+\+(.{2})调整值的.{0,3}伤害。?$/)?.[1]===attr[1];
  };
  if(!line || !plain(map["主攻击"],instruction[1]) || !plain(line,second["命中"]))return;
  const attack=mapAttack(p,d,second,line);
  if(!attack?.damageExpr || attack.attack===null)return;
  return {radius,attack:{...attack,key:first.key+"#secondary",secondaryOf:first.key,
    name:first.name+" · 次攻击",kind:"none" as const,freq:undefined,
    target:second["次目标"],range:"区域"+first.range.slice(2)+"爆发"+radius}};
}
// 只在遭遇界面生成可执行项，人物页仍保留资源标记操作。
export function itemPowers(item:Entry,library?:Map<string,Entry>):Entry[]{
  const html=item.details || item.fields?.details || "";
  const headings=[...html.matchAll(/<div[^>]*>\s*威能([^<]*)<\/div>/gi)];
  return headings.flatMap((m,i)=>{
    const freq=m[1].match(/随意|遭遇|每日/)?.[0];
    if(!freq)return [];
    const actionType=m[1].match(/标准动作|次要动作|自由动作|移动动作|即时反应|即时中断|无动作/)?.[0]??"无动作";
    const details=html.slice(m.index!+m[0].length,headings[i+1]?.index);
    const text=stripTags(details);
    const ref=text.match(/\[\[([^\]]+)\]\]/)?.[1];
    const linked=ref?library?.get(ref):undefined;
    const label=linked?.name??text.match(/昏暗光照|明亮光照|不发光/)?.[0]??freq;
    const target=/对触发的敌人|目标虚弱/.test(text)?"近战武器":/离你5格内的每个盟友/.test(text)?"近程爆发5":"自身";
    return [{...item,id:"item:"+item.id+":"+i,name:item.name+" · "+label,usageZh:freq,actionType,details:linked?.details??details,range:linked?.range??target}];
  });
}

export function encounterPower(p:Entry,d:PowerStats,basics:AttackOption[],equipment:string[]=[]):AttackOption{
  // 效果与攻击是并列入口。无需构造假攻击或给治疗、传送补一条 vs。
  const html=p.details??p.fields?.details??"";
  const range=(p.range??p.fields?.range??"").replace(/\s/g,"");
  const keywords=[p.keywords,p.fields?.keywords].filter(Boolean).join("，");
  const stance=keywords.split(/[，,、\s]+/).includes("架势");
  const effects=(!p.fields?.details || p.fields.details===html) && !p.id.startsWith("item:") &&
    /^(随意|遭遇|每日)$/.test(p.usageZh??"") && (stance || !keywords.includes("架势")) &&
    readPowerEffects(html,range,p.actionType??"",name=>d.mods[ABIL_ZH[name]],stance);
  if(effects) {
    const option=finishPower(p,basics,equipment,null);
    return {...option, powerEffects:effects};
  }
  return finishPower(p,basics,equipment,pcPowerToAttack(p,d));
}

function finishPower(p:Entry,basics:AttackOption[],equipment:string[],base:AttackOption|null):AttackOption{
  const melee=basics.find(a=>a.key==="basic-melee");
  const ranged=basics.find(a=>a.key==="basic-ranged");
  const raw=(p.range||p.fields?.range||"").replace(/\s/g,"");
  const map=detailMap(p.details??"");
  const text=stripTags((p.details||p.fields?.details||p.sourceText||"").replace(/<\/(?:tr|div)>|<br\s*\/?>/gi," ")).replace(/&nbsp;/gi," ").trim();
  const range=/^近战(武器)?$/.test(raw)||(/特殊/.test(raw)&&/近战基本攻击命中/.test(text)) ? melee?.range??"近战1"
    : /^远程(武器)?$/.test(raw)?ranged?.range??"远程10":raw||"自身";
  if(base) {
    const off=basics.find(a=>a.key==="basic-offhand");
    if (off && p.id==="双武器攻击 Dual Weapon Attack") {
      return {...base,range:off.range,attack:off.attack,damageExpr:off.damageExpr,effectText:text||base.effectText};
    }
    const gloves=base.defense==="will" && equipment.some(id=>/^辉煌手套/.test(id));
    const dice=gloves ? parseDiceExpr(base.damageExpr) : null;
    const bonus=(dice?.bonus??0)+2;
    const damageExpr=dice ? (dice.diceCount ? dice.diceCount+"d"+dice.diceSides+(bonus>=0?"+":"") : "")+bonus : base.damageExpr;
    return {...base,range,effectText:text||base.effectText,damageExpr};
  }
  // 未能配对的双分支同样需要人工检定，不能降为无攻击骰的纯效果。
  const primary=primaryFields(p.details??"") ?? (needsMode(map["攻击"]??"") || hasLevelClause(map["命中"]??"") ? {map} : undefined);
  if(primary)return {key:"pcp-"+p.id,name:p.name,kind:actionKindOf(p),range,
    target:primary.map["主目标"]||primary.map["目标"]||"一个生物",attack:null,defense:"ac",damageExpr:"",
    effectText:text,trigger:primary.map["触发"],freq:p.usageZh,coverage:"manual",
    primary:fixedAbility(map)?{fixedAbility:true}:hasLevelClause(map["命中"]??"")?{levelDamage:true}:{}};
  if(melee && /对触发的敌人以此武器做一次近战基本攻击/.test(text))
    return {...melee,key:"pcp-"+p.id,name:p.name,kind:actionKindOf(p),effectText:text,freq:p.usageZh};
  return {key:"pcp-"+p.id,name:p.name,kind:actionKindOf(p),range,target:map["目标"]|| (/你和离你5格内的每个盟友/.test(text)?"你和每个盟友":range==="自身"?"自身":"一个生物"),
    attack:null,defense:"ac",damageExpr:"",effectText:text||p.name,trigger:map["触发"],freq:p.usageZh};
}
