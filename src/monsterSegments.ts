import {DAMAGE_TYPE_ZH,type AttackOption,type ConditionKey,type DefenseKey,type EffectSpec} from "./types.ts";
import type {SegStats} from "./attackPlan.ts";

const compact=(s:string)=>s.normalize("NFKC").replace(/\s/g,"");
const countOf=(s:string)=>Number(s) || "一二三四五六七八九十".indexOf(s.replace("两","二"))+1;
const damageType=(s:string)=>DAMAGE_TYPE_ZH[s.replace("黯蚀","暗蚀")];

// 只接收完整的命中句。立即伤害和持续伤害分别取类型，不能从标题或后半句推断前者。
function readHit(raw:string,conditions:Record<string,ConditionKey>) {
  let body=raw.replace(/。$/,"");
  const hit=body.match(/^(\d+d\d+(?:[+-]\d+)?)点?([\u4e00-\u9fa5]{0,2})伤害(?:,以及(.+))?$/);
  const type=hit?.[2] ? damageType(hit[2]) : undefined;
  if (hit?.[2] && !type) return;
  if (hit) body=hit[3]??"";
  const effectSpecs:EffectSpec[]=[];
  if (body) {
    const ongoing=body.match(/^(\d+)点?持续([\u4e00-\u9fa5]{0,2})伤害\(豁免终止\)$/);
    const status=body.match(/^目标(.+)\(豁免终止\)$/);
    const slide=body.match(/^该[\u4e00-\u9fa5]{1,12}滑移目标最多(\d+)格$/);
    if (ongoing && (!ongoing[2] || damageType(ongoing[2])))
      effectSpecs.push({kind:"ongoing",raw:body,when:"hit",saveOn:"end",value:+ongoing[1],type:damageType(ongoing[2])});
    else if (status && conditions[status[1]])
      effectSpecs.push({kind:"condition",raw:body,when:"hit",saveOn:"end",condition:conditions[status[1]]});
    else if (slide)
      effectSpecs.push({kind:"slide",raw:body,when:"hit",value:+slide[1]});
    else return;
  } else if (!hit) return;
  return {damageExpr:hit?.[1]??"",damageType:type,effectSpecs};
}

/** 先绑定独立编号表，再按卡内唯一的上文名称解析带前提的变体。 */
export function bindSegmentOptions(power:AttackOption,previous:AttackOption[],
  defenses:Record<string,DefenseKey>,conditions:Record<string,ConditionKey>) {
  if (power.kind!=="standard" || power.attack!==null || power.trigger || power.usageReview) return;
  const text=compact(power.effectText);
  const list=text.match(/^效果:该([\u4e00-\u9fa5]{1,15})使用下列的([两二三四五六七八九十]|\d+)种([^,。]+),每种\3各对不同的目标使用。(该攻击不会引发借机攻击。)?(1-.+)$/);
  const variant=text.match(/^前提:该([\u4e00-\u9fa5]{1,15})必须处于重伤。效果:如上述([^,。]+),只是该\1可以进行([两二三四五六七八九十]|\d+)种\2攻击。$/);
  if (!list && !variant) return;
  // 禁止把未核准的编号表整体当作一个效果施加。
  power.effectSpecs=undefined;
  power.damageType=undefined;
  power.coverage="manual";
  power.unparsed=[power.effectText];
  let options:NonNullable<AttackOption["segmentOptions"]>=[];
  let range="";
  if (list) {
    const rows=list[5].split(/(?<=。)(?=\d+-)/);
    for (const [i,raw] of rows.entries()) {
      const row=raw.match(/^(\d+)-([^:]+):射程(\d+);\+(\d+)vs\.?(AC|反射|意志|强韧);(.+)$/);
      if (!row || +row[1]!==i+1 || !+row[3]) return;
      const current="远程 "+row[3];
      if (range && current!==range) return;
      range=current;
      const label=row[2];
      const hit=readHit(row[6],conditions);
      const stats:SegStats|undefined=hit && {label,attackBonus:+row[4],defense:defenses[row[5]],...hit};
      options.push({label,raw,stats});
    }
    power.noOpportunity=!!list[4];
  } else if (variant) {
    const matches=previous.filter(a=>compact(a.name)===variant[2]);
    if (matches.length!==1 || !matches[0].segmentOptions || matches[0].requiresBloodied) return;
    const base=matches[0];
    options=base.segmentOptions!;
    range=base.range;
    power.requiresBloodied=true;
    power.noOpportunity=base.noOpportunity;
  }
  const n=countOf(list?.[2]??variant![3]);
  if (n<2 || n>options.filter(o=>o.stats).length) return;
  power.segmentOptions=options;
  power.range=range;
  power.multiHits=n;
  power.multiSplit=true;
  const missing=options.filter(o=>!o.stats).map(o=>o.raw);
  power.segmentCoverage=missing.length?"partial":"fully";
  power.unparsed=missing.length?missing:undefined;
}
