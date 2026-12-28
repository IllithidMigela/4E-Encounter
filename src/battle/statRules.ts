import { DAMAGE_TYPE_ZH, type ConditionKey, type DefenseKey } from "../types.ts";

export type StatKey = DefenseKey | "attack" | "damage" | "speed";
type Status = { condition: ConditionKey; byOwner?: boolean };
export type CreatureFilter = {
  family?: string;
  exclude?: string;
  status?: Status;
};
export type Selector = CreatureFilter & {
  relation: "self" | "ally" | "enemy" | "other" | "any";
  sameName?: boolean;
  /** 相邻仅指距离 1，范围含边界。null 表示原文未给半径。 */
  distance?: "adjacent" | number | null;
  terrain?: string;
};
type CheckConditions = { opponent?: CreatureFilter; sourceType?: string; damageType?: string };
export type StatCheck = CheckConditions & { stats: StatKey[]; value: number; damageValue?:number; missing?: string };
export type StatRule = CheckConditions & {
  target: Selector;
  stats: StatKey[];
  value: number;
  environment?: string;
  count?: { select: Selector; min?: number; max?: number; perMatch?: boolean; cap?: number };
  aura?: boolean;
  evidence?: string;
};

const statNames: Record<string, StatKey[]> = {
  所有防御:["ac","fort","ref","will"], AC:["ac"], 强韧:["fort"], 反射:["ref"], 意志:["will"],
  攻击骰:["attack"], 伤害骰:["damage"], 速度:["speed"],
};

function subject(word:string, owner:string) {
  const noun = word.replace(/^该/, "").replace(/的$/, "");
  return !word || noun==="它" || noun==="自身" || (noun.length>=2 && owner.includes(noun));
}

function group(text:string):Selector | undefined {
  const noun = text.replace(/^其他的?/, "");
  if (noun==="盟友" || noun==="敌人") return {relation:noun==="盟友"?"ally":"enemy"};
  if (noun==="生物") return {relation:"other"};
  if (noun==="同名生物") return {relation:"other",sameName:true};
  const status = /^(被(?:它|其)?支配|重伤)的生物$/.exec(noun);
  if (status) return {relation:"other",status:{
    condition:status[1]==="重伤"?"bloodied":"dominated",byOwner:/它|其/.test(status[1]),
  }};
  // 不把尚未理解的关系或限定从名词中剥掉。
  if (/^[\u4e00-\u9fff]{2,12}$/.test(noun) && !/的|或|且|非|不|每|被|除|若|时|有|只|内|外|相邻|邻接|重伤|盟友|敌人/.test(noun))
    return {relation:"other",family:noun};
}

/** 先拆数值，再独立绑定受益者、集合条件和对抗条件。只接收完整的常驻句。 */
export function readStatRule(raw:string, owner:string, range:string):StatRule | undefined {
  let text = raw.replace(/\s/g,"").replace(/^效果[:：]/,"").replace(/。$/,"");
  const breath = /^([^。]+?)(?:可以|能)在[\u4e00-\u9fff]{1,5}呼吸。/.exec(text);
  if (breath && subject(breath[1],owner)) text=text.slice(breath[0].length);
  const change = /((?:所有防御|AC|强韧|反射|意志|攻击骰|伤害骰|速度)(?:[和与、](?:AC|强韧|反射|意志|攻击骰|伤害骰|速度))*)(?:获得?|受到)([+-][1-9]\d*)(加值|减值)/.exec(text);
  if (!change || !Number.isSafeInteger(+change[2]) || (+change[2]>0)!==(change[3]==="加值")) return;
  const rule:StatRule = {target:{relation:"self"},value:+change[2],
    stats:change[1].split(/[和与、]/).flatMap(word=>statNames[word])};
  let before=text.slice(0,change.index);
  let after=text.slice(change.index+change[0].length);
  const aura=/^(?:(?:灵气|光环)(\d+)[；;])?在?该?(?:灵气|光环)内的?所有(.+?)的$/.exec(before);
  if (aura) {
    const target=group(aura[2]);
    if (!target || after) return;
    const header=/^(?:灵气|光环)\s*(\d+)$/.exec(range)?.[1];
    if (header && aura[1] && header!==aura[1]) return;
    const radius=aura[1] ?? header;
    return {...rule,aura:true,target:{...target,distance:radius ? +radius : null}};
  }
  if (range) return;
  const environment=/^在([\u4e00-\u9fff]{1,8}战斗)中[，,]/.exec(before);
  if (environment) {
    rule.environment=environment[1];
    before=before.slice(environment[0].length);
  }
  const adjacent=/^(.+?)在(?:邻接|相邻)(至少|至多)?有?(一|两|二|[1-9]\d*)个(.+?)时[，,]?$/.exec(before);
  const tail=/^[，,]而(?:相邻|邻接)(至少|至多)有?(一|两|二|[1-9]\d*)个(.+)$/.exec(after);
  const each=/^每有(?:一|1)个(?:邻接|相邻)的?(.+?)[，,](.*)$/.exec(before);
  if (each) {
    const select=group(each[1]);
    if (!select || tail) return;
    const cap=/^[，,]最多计算([1-9]\d*)个$/.exec(after);
    rule.count={select:{...select,distance:"adjacent"},perMatch:true,cap:cap ? +cap[1] : undefined};
    before=each[2];
    if (cap) after="";
  } else if (adjacent || tail) {
    if (adjacent && tail) return;
    const [bound,num,noun]=adjacent ? adjacent.slice(2) : tail!.slice(1);
    const select=group(noun);
    const n=num==="一" ? 1 : /^(两|二)$/.test(num) ? 2 : +num;
    if (!select || (!bound && n!==1)) return;
    rule.count={select:{...select,distance:"adjacent"},...(bound==="至多" ? {max:n} : {min:n})};
    if (adjacent) before=adjacent[1];
    if (tail) after="";
  }
  if (!subject(before,owner)) return;
  if (after) {
    const exclusion=/^对抗非([\u4e00-\u9fff]{1,8}?)(?:生物){1,2}$/.exec(after);
    const damage=/^对抗(.+?)伤害$/.exec(after);
    if (exclusion && !/的|且|或|不|非|被/.test(exclusion[1])) rule.opponent={exclude:exclusion[1]};
    else if (/^对抗(?:陷阱|危害|环境)$/.test(after)) rule.sourceType=after.slice(2);
    else if (damage && DAMAGE_TYPE_ZH[damage[1]]) rule.damageType=DAMAGE_TYPE_ZH[damage[1]];
    else return;
  }
  if (rule.count || rule.environment || after) return rule;
}

/** 分册有时缺少灵气标题。只有同书、同 ID、同威能、正文一致且唯一才采纳合订本的半径。 */
export type AuraReference = {book:string; bookMatched:boolean; id:string; powers?:{name:string;text:string}[]};
export function completeAuraRange(rule:StatRule, name:string, raw:string, references:AuraReference[]) {
  if (!rule.aura || rule.target.distance!==null) return;
  const match=uniqueAuraRange(name,raw,references);
  if (match) {
    rule.target.distance=match.radius;
    rule.evidence=match.text;
  }
}
export function uniqueAuraRange(name:string, raw:string, references:AuraReference[]) {
  const compact=(s:string)=>s.replace(/\s/g,"");
  const matches=references.flatMap(ref=>ref.powers ?? []).filter(p=>p.name===name).flatMap(p=>{
    const text=compact(p.text);
    if (!text.startsWith(compact(name))) return [];
    const m=/^(?:灵气|光环)([1-9]\d*)[；;](.+)$/.exec(text.slice(compact(name).length));
    return m && m[2]===compact(raw) ? [{radius:+m[1],text:p.text}] : [];
  });
  if (matches.length===1) return matches[0];
}
