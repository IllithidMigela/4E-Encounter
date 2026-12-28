import type {AttackOption,ConditionKey,GrantedAction} from "./types.ts";

const both:GrantedAction["basic"]=["melee","ranged"];

/** 整段核对，避免把施令者名称中的状态词套到受令者上。 */
export function readGrant(p:AttackOption,owner:string,conditions:Record<string,ConditionKey>) {
  const source=owner.replace(/\s/g,"");
  const body=p.effectText.replace(/\s/g,"");
  // “被…的生物”限定出手者。后句的目标属于受令攻击，不能挂在施令威能上。
  const delegated=/^效果：该([^，。]+?)([1-9]\d*)格内的一个盟友或一个被([^，。]+?)的生物对一个由该\1选择的生物进行一次(近战|远程)基本攻击。(.*)$/.exec(body);
  if (delegated && p.effect && p.attack===null && !p.attackVar && !p.trigger && !p.triggerAction && !p.usageReview) {
    const [,issuer,range,status,mode,tail]=delegated;
    const follow=/^(?:若|如果)该攻击命中[，,]则该攻击的目标被?([^，。（）]+)（豁免终止）。?$/.exec(tail);
    p.effectSpecs=[];
    delete p.multiRefs;
    p.coverage="partial";
    p.unparsed=["【由 DM 选择受令者和攻击目标】"+p.effect];
    if (!source.includes(issuer) || !conditions[status] || !follow || !conditions[follow[1]]) return;
    p.recipients={distance:Number(range),alliesOnly:true,orCondition:conditions[status],max:1};
    p.grant={basic:[mode==="近战"?"melee":"ranged"],cost:"none",target:"chosen",eligibility:p.recipients,
      onHitCondition:{condition:conditions[follow[1]],saveOn:"end",raw:tail}};
    p.target="一个盟友或一个被"+status+"的生物";
    p.range=range+"格内";
    return;
  }
  if (p.usageReview || p.trigger || p.triggerAction || p.multiHits || p.miss || p.second ||
      p.sustain || p.coverage!=="fully") return;
  if (p.attack!==null && p.hit && !p.effect) {
    const hit=p.hit.replace(/\s/g,"");
    const saves=/^\d+d\d+(?:[+-]\d+)?心灵伤害，以及(\d+)点持续心灵伤害（豁免终止）。首次豁免失败时：目标以自由动作对其最近的一个盟友进行一次近战基本攻击或远程基本攻击。第二次豁免失败时：目标受到\1点持续心灵伤害且被支配（豁免终止两者）。?$/.exec(hit);
    if (saves) {
      p.damageType="psychic";
      p.effectSpecs=[{kind:"ongoing",when:"hit",raw:p.hit,value:Number(saves[1]),type:"psychic",
        saveOn:"end",onResolve:true,failures:[
          {grant:{basic:both,cost:"free",target:"nearestAlly"}},{linkedCondition:"dominated"}
        ]}];
      return;
    }
    const order=/^(?:(\d+d\d+(?:[+-]\d+)?)心灵伤害，且|该([^，。]+)滑移目标([1-9]\d*)格。然后)目标(以一个自由动作)?对一个由该([^，。]+)选择的生物进行一次近战或远程基本攻击。?$/.exec(hit);
    if (!order || !source.includes(order[5]) || (order[2] && !source.includes(order[2])) ||
        (order[1] && order[1]!==p.damageExpr)) return;
    if (order[1]) p.damageType="psychic";
    p.effectSpecs=order[3]?[{kind:"slide",when:"hit",raw:p.hit.split("。")[0],value:Number(order[3])}]:[];
    p.grant={basic:both,cost:order[4]?"free":"none",target:"chosen"};
  } else if (p.attack===null && p.effect && !p.hit) {
    const order=/^效果：该([^，。]+?)([1-9]\d*)格内的一个生物以一个自由动作对一个由该\1选择的目标进行一次近战或远程基本攻击。如果该攻击命中，则该\1滑移这个发动攻击的生物([1-9]\d*)格。?$/.exec(body);
    const choice=/^效果：该([^，。]+?)([1-9]\d*)格内的一个或两个盟友以一个自由动作进行一次近战基本攻击或是以一个自由动作快步其速度的格数。?$/.exec(body);
    const m=order??choice;
    if (!m || !source.includes(m[1])) return;
    p.recipients={distance:Number(m[2]),alliesOnly:!!choice,max:choice?2:1};
    p.grant=choice ? {basic:["melee"],cost:"free",target:"normal",shift:"speed"}
      : {basic:both,cost:"free",target:"chosen",onHitSlide:Number(m[3])};
    p.target=choice?"一个或两个盟友":"一个生物";
    p.range=m[2]+"格内";
    p.effectSpecs=[];
    delete p.multiRefs;
  }
}
