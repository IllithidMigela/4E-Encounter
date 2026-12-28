import { DAMAGE_TYPE_ZH, type AttackOption, type ConditionKey, type EffectSpec, type RemovalRule } from "./types.ts";

/** 只认独立命中段。先确定谁离场、谁留在场上，再逐句核对期限、返场和例外。 */
export function readRemoval(p:AttackOption,name:string,conditions:Record<string,ConditionKey>) {
  const hit=p.hit?.replace(/\s/g,"");
  if (!hit || !/除出游戏|被生吞/.test(hit) || p.coverage==="fully" || p.aura) return;
  const unresolved=(reason:string)=>{
    p.coverage="partial";
    (p.unparsed??=[]).push("【离场需 DM 核对】"+reason);
  };
  if (p.second || p.multiHits || p.multiRefs || p.segmentOptions || p.sustain || p.attack==null)
    return unresolved("多段或维持效果的离场时点");
  const lines=hit.replace(/。$/,"").split("。");
  const first=lines.shift()!;
  const last=lines.pop()??"";
  const source="该"+name.replace(/\s/g,"");
  const extras:EffectSpec[]=[];
  const reviews:string[]=[];
  const rule:RemovalRule={subject:"target",returnTo:"original"};
  const direct=/^目标被?除出游戏(?:（(豁免终止|挣脱DC[1-9]\d*|[1-9]\d*回合)）)?$/.exec(first);
  const swallowed=/^(?:\d+d\d+(?:[+-]\d+)?伤害，且)?目标被生吞（挣脱DC([1-9]\d*)）$/.exec(first);
  const shared=/^目标受到([1-9]\d*)点持续(.+?)伤害并(.+?)（豁免终止两者）$/.exec(first);
  if (direct) {
    const duration=direct[1];
    if (duration==="豁免终止") rule.saveOn="end";
    else if (duration?.startsWith("挣脱")) rule.escapeDC=Number(duration.slice(4));
    else if (duration) rule.turns=parseInt(duration,10);
  } else if (swallowed) {
    rule.escapeDC=Number(swallowed[1]);
  } else if (shared && lines[0]==="直到目标豁免该效果或是生命值降到0或更低，"+source+"除出游戏") {
    const type=DAMAGE_TYPE_ZH[shared[2]],condition=conditions[shared[3]];
    if (!type || !condition) return unresolved("共同豁免的伤害类型或状态");
    lines.shift();
    rule.subject="source";
    rule.zeroHp=true;
    rule.linkedSave={type,condition};
    extras.push({kind:"ongoing",when:"hit",onResolve:true,raw:first,type,value:Number(shared[1]),linkedCondition:condition,saveOn:"end"});
  } else return unresolved(/瞬移/.test(hit)?"前置瞬移、指定物的位置与邻接返场格":"离场主语、条件或同句附带效果");

  const who=rule.subject==="source"?source:"目标";
  const back=/^当该(?:效果|威能)终止(?:或(该[^，。]+?|目标)(的?生命值降到0|死亡))?时，(.+?)出现在(.+)$/.exec(last);
  if (!back || back[3]!==who) return unresolved("返场主语、时点或落点");
  const [,ending,trigger,,destination]=back;
  const adjacent=/^(?:一个由它选择的|由其选择的一个|一个)?邻接(.+?)的不被占据的(?:格子|空间)$/.exec(destination);
  let anchor=rule.subject==="source"?"目标":source;
  if (adjacent) {
    // 缩称须同时出现在死亡和落点两处，并由 DM 确认指代。
    if (swallowed && ending===adjacent[1] && adjacent[1].startsWith("该") &&
        adjacent[1].length>=3 && source.includes(adjacent[1].slice(1))) anchor=adjacent[1];
    if (adjacent[1]!==anchor) return unresolved("邻接锚点与留场者不一致");
    rule.returnTo="adjacent";
  } else if (!/^(?:原格|原来的格子|原本占据的格子)$/.test(destination)) return unresolved("指定返场格");
  if (ending) {
    if (ending!==anchor) return unresolved("死亡或生命值归零的对象");
    if (trigger==="死亡") rule.death=true;
    else rule.zeroHp=true;
  }

  for (const line of lines) {
    const tick=/^(直到该效果终止，目标受到|在被吞期间，目标在其回合结束时受到)([1-9]\d*)点(持续)?(.*?)伤害$/.exec(line);
    if (tick && rule.subject==="target" && !rule.damage && (!tick[4] || DAMAGE_TYPE_ZH[tick[4]]) &&
        (tick[1].startsWith("直到") ? !!tick[3] : swallowed && !tick[3])) {
      rule.damage={at:tick[3]?"start":"end",value:Number(tick[2]),type:DAMAGE_TYPE_ZH[tick[4]]};
    } else if (rule.subject==="target" && line==="当"+source+"的生命值降到0或当"+source+"以一个自由动作终止该效果时该效果终止") {
      rule.zeroHp=rule.freeRelease=true;
    } else if (rule.subject==="target" && line==="目标可以如常进行动作且可以对"+source+"进行近战和近程攻击") {
      reviews.push("离场后如常行动、对来源的近战和近程攻击");
    } else if (swallowed && line==="在被吞期间，目标不占据方格，且不对除了"+anchor+"和其他被"+anchor+"生吞的生物以外的生物拥有视线或效果线；此外，除了其他被"+anchor+"生吞的生物以外没人对目标拥有视线或效果线") {
      reviews.push("来源指代、被吞者之间的视线和效果线例外");
    } else if (swallowed && line==="如果该目标使用近程或区域攻击攻击"+anchor+"，则其他被"+anchor+"生吞的生物也成为该攻击的目标") {
      reviews.push("被吞者的近程或区域攻击追加目标");
    } else return unresolved("未支持的限制或附带效果「"+line+"」");
  }
  if (p.target && p.target!=="一个生物") reviews.push("目标限制「"+p.target+"」");
  if (p.trigger || p.effect) reviews.push("触发与附带效果的执行顺序");
  if (!rule.zeroHp && !rule.death && !rule.turns && !rule.saveOn && !rule.escapeDC)
    reviews.push("效果终止时点");
  if (reviews.length) rule.review=reviews.join("、");
  // 生吞首句只接受无类型的直接伤害。全段扫描到的期间伤害类型不能参与命中减免。
  if (swallowed && p.damageExpr) delete p.damageType;
  // 期间伤害由离场实例持有，不能再挂一份默认可豁免的持续伤害。
  p.effectSpecs=[...extras,{kind:"removeFromPlay",when:"hit",onResolve:true,raw:p.hit!,removal:rule},
    ...p.effectSpecs?.filter(e=>e.when!=="hit")??[]];
  p.unparsed=p.unparsed?.filter(raw=>!hit.includes(raw.replace(/\s/g,"")));
  if (rule.review) unresolved(rule.review);
  else if (!p.unparsed?.length && !p.effect && !p.miss) {
    p.coverage="fully";
    p.unparsed=undefined;
  } else p.coverage="partial";
}
