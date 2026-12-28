import {parseDiceExpr} from "./dice.ts";
import {DAMAGE_TYPE_ZH,type AttackOption,type EffectSpec,type HitState} from "./types.ts";

const baseHit=/^(\d+d\d+(?:[+-]\d+)?|\d+)(?:点|的)?(火焰|雷鸣|心灵|寒冷)?伤害/;
const swap=/^(.+?)(?:则为|则改为|则它改为受到|期间为)(\d+d\d+(?:[+-]\d+)?|\d+)(?:点?(火焰|雷鸣|心灵|寒冷)?伤害)?$/;
const after=/^或(\d+d\d+(?:[+-]\d+)?|\d+)(?:点?(火焰|雷鸣|心灵|寒冷)?伤害)?，?(.+)$/;

function stateOf(condition:string,owner:string):HitState|undefined {
  const states={倒地:"prone",重伤:"bloodied",被定身:"immobilized",被擒抱:"grabbed"} as const;
  const target=/^(?:(?:对抗?|若该.+?命中一个)(倒地|重伤|被擒抱)的?目标，?|如果目标(?:陷入)?(重伤|被定身))$/.exec(condition);
  if (target) return {subject:"target",condition:states[(target[1]??target[2]) as keyof typeof states]};
  const source=/^(?:在|若|而|如果)?(?:该)?(.*?)(?:处于|陷入)?重伤(?:时|期间)?(?:伤害)?$/.exec(condition);
  if (source && (!source[1] || owner.includes(source[1]))) return {subject:"source",condition:"bloodied"};
}

/** 整段匹配，先读攻击前的状态。作为前提的倒地、定身不写到目标。 */
export function readDamageChoice(p:AttackOption,owner:string) {
  if (!p.hit || p.attack===null || p.effect || p.multiHits || p.second || p.trigger || p.conditionalBasic ||
      p.critExpr || p.coverage!=="fully" || p.miss || /前提|冲锋|需求|触发|重伤/.test(p.effectText.split("命中")[0])) return;
  const raw=p.hit;
  const hit=raw.replace(/\s/g,"").replace(/。$/,"");
  const base=baseHit.exec(hit);
  if (!base || !parseDiceExpr(base[1]) || !p.damageExpr.startsWith(base[1])) return;
  const rest=hit.slice(base[0].length);
  const effects:EffectSpec[]=[];
  function ongoing(value:string,type:string,ifState?:HitState) {
    effects.push({kind:"ongoing",value:Number(value),type:DAMAGE_TYPE_ZH[type],saveOn:"end",raw,when:"hit",onResolve:true,ifState});
  }
  const persistent=/^[。，](?:目标还会受到|且目标受到|以及)(\d+)点持续(强酸|毒素)?伤害(?:（豁免终止）)?，(.+?)则为(\d+)点持续(强酸|毒素)?伤害（豁免终止）$/.exec(rest);
  if (persistent && persistent[2]===persistent[5]) {
    const test=stateOf(persistent[3],owner);
    if (!test) return;
    ongoing(persistent[1],persistent[2],{...test,negate:true});
    ongoing(persistent[4],persistent[5],test);
  } else {
    const initial=/^，且目标倒地。/.test(rest);
    const clause=rest.replace(/^，且目标倒地。|^[，（]/,"");
    const tail=clause.match(/(?:[。，](?:以及|目标受到)(\d+)点持续伤害（豁免终止）|，且目标被标记直到该(.+?)下回合结束)$/);
    const main=clause.slice(0,clause.length-(tail?.[0].length??0)).replace(/）$/,"");
    const front=swap.exec(main);
    const back=after.exec(main);
    if (!front && !back) return;
    const test=stateOf(front?.[1]??back![3],owner);
    const expr=front?.[2]??back![1];
    if (!test || !parseDiceExpr(expr) || (front ? front[3] : back![2])!==base[2]) return;
    if (test.subject==="target" && !/^(近战|射程|远程)/.test(p.range)) return;
    if (tail?.[2] && !owner.includes(tail[2])) return;
    const alternate=main.includes("改为受到");
    if (initial) effects.push({kind:"prone",condition:"prone",raw,when:"hit",onResolve:true,
      ifState:alternate ? {...test,negate:true} : undefined});
    if (tail?.[1]) ongoing(tail[1],"",alternate ? test : undefined);
    if (tail?.[2]) effects.push({kind:"condition",condition:"marked",raw,when:"hit",onResolve:true,
      duration:"直到来源下回合结束",untilSourceEnd:true});
    p.damageReplacement={ifState:test,expr};
  }
  p.damageExpr=base[1];
  p.damageType=base[2]==="寒冷"?"cold":DAMAGE_TYPE_ZH[base[2]];
  p.effectSpecs=effects.length ? effects : undefined;
  return hit;
}
