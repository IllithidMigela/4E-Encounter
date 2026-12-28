import {parseDiceExpr} from "./dice.ts";
import {DAMAGE_TYPE_ZH,type AttackOption,type ConditionKey,type DefenseKey} from "./types.ts";

const amount=/(\d+d\d+(?:[+-]\d+)?|\d+)(?![\d格])/;
const critical=new RegExp(/(?:重击|暴击)(?:时|上的)?，?则?(?:该伤害为|该攻击改为造成|为)?/.source+amount.source);
const suffix=new RegExp("或"+amount.source+"伤害，?如果[^，。；]{1,15}重击");

function readRiders(p:AttackOption,hit:string) {
  const specs=p.effectSpecs??[];
  const ongoing=specs.filter(s=>s.kind==="ongoing");
  if (ongoing.length===2 && ongoing.every(s=>s.when==="hit" && s.value && s.saveOn==="end") &&
      !/重击|暴击/.test(ongoing[0].raw) && /重击|暴击/.test(ongoing[1].raw) &&
      /^.+伤害，以及\d+点持续\S{0,3}伤害（豁免终止）。若[^。]+重击，则该伤害为[^。]+伤害，以及\d+点持续\S{0,3}伤害（豁免终止）。?$/.test(hit)) {
    ongoing.forEach((s,i)=>{
      s.onResolve=true;
      s.critical=i===1;
      if(s.type==="寒冷")s.type="cold";
    });
  }
  const mark=specs.find(s=>s.kind==="mark");
  const effect=p.effect?.replace(/\s/g,"");
  const timed=mark?.duration?.replace(/\s/g,"");
  if(mark && timed && /^直到(?!目标)[^，。]{1,15}下(?:一个)?回合结束$/.test(timed) &&
    (mark.when==="hit" ? /(?:且|以及)目标被标记，?直到/.test(hit) && hit.replace(/。$/,"").endsWith(timed)
      : effect && /^[^，。]+标记目标，直到/.test(effect) && effect.replace(/。$/,"").endsWith(timed))) {
    mark.onResolve=mark.untilSourceEnd=true;
    p.effectSpecs=specs.filter(s=>!(s.kind==="condition" && s.condition==="marked" && s.raw===mark.raw));
  }
  // 括号外共用的附伤在重击时取最大值。括号内另写的附伤须明确匹配。
  const shared=/^\d+d\d+(?:[+-]\d+)?伤害（(?:暴击|重击则为)\d+d\d+(?:[+-]\d+)?(?:伤害)?），?(?:加上|以及)(\d+(?:d\d+)?)点?([\u4e00-\u9fa5]{1,3})伤害(?:。?$|，以及)/.exec(hit);
  const split=/^\d+d\d+(?:[+-]\d+)?伤害以及(\d+d\d+)(..)伤害（若重击则为\d+d\d+(?:[+-]\d+)?伤害以及(\d+)点\2伤害）。?$/.exec(hit);
  const extra=shared??split;
  if(extra && DAMAGE_TYPE_ZH[extra[2]] && parseDiceExpr(extra[1])) {
    p.additionalDamage={expr:extra[1],type:DAMAGE_TYPE_ZH[extra[2]],critical:split ? Number(split[3]) : undefined};
    p.damageType=undefined;
    for(const s of ongoing)if(s.saveOn && s.when==="hit")s.onResolve=true;
  }
  return !!mark?.onResolve && !mark.when;
}

// parseSegments 合并同名命中栏，须从原文核对次段的检定、命中和目标。
function splitSecondary(p:AttackOption,defenses:Record<string,DefenseKey>) {
  const m=/命中：([^。；]+，以及[^，。；]+进行一次次要攻击。)\s*攻击：次要攻击\s*([+-]\d+)\s*vs\.?\s*(AC|强韧|反射|意志)\s*命中：(\d+\s*点持续.{1,3}伤害（豁免终止）。?)$/.exec(p.effectText);
  const [spec,...rest]=p.effectSpecs??[];
  if (!m || p.target!=="一个生物" || p.multiHits || rest.length || spec?.kind!=="ongoing" ||
      !spec.value || !spec.type || spec.saveOn!=="end" || spec.raw!==m[4].replace(/。$/,"")) return;
  p.hit=m[1];
  p.effectSpecs=[];
  p.primary={onHit:{sameTarget:true,radius:0,attack:{
    key:p.key+"#secondary",secondaryOf:p.key,name:p.name+" · 次要攻击",kind:"none",
    attack:Number(m[2]),defense:defenses[m[3]],target:"主目标",range:p.range,damageExpr:"",
    hit:m[4],effectText:m[0].slice(m[0].indexOf("攻击：次要攻击")),
    coverage:"fully",effectSpecs:[{...spec,when:"hit",onResolve:true}]
  }}};
}

/** 仅绑定同一命中句中明确共用豁免的持续伤害与状态，不从后文借用条件。 */
function readLinkedSave(p:AttackOption,hit:string,conditions:Record<string,ConditionKey>) {
  const pair=/^(?:重击上的)?\d+d\d+(?:[+-]\d+)?伤害(?:或\d+d\d+(?:[+-]\d+)?伤害)?，以及目标受到(\d+)点持续(.{1,3})伤害和被(.{1,5})（豁免终止两者）。?$/.exec(hit);
  const s=p.effectSpecs?.find(e=>e.kind==="ongoing" && e.when==="hit" && e.saveOn==="end");
  if (!pair || !s || s.value!==Number(pair[1]) || !s.type || s.type!==DAMAGE_TYPE_ZH[pair[2]]) return;
  const condition=pair[3]==="擒抱"?"grabbed":conditions[pair[3]];
  if (!condition) return;
  p.damageType=undefined;
  s.linkedCondition=condition;
  if (condition==="grabbed") s.grab={};
  s.onResolve=true;
  p.effectSpecs=p.effectSpecs?.filter(e=>e.kind!=="condition" || e.raw!==s.raw ||
    (e.condition!==condition && !(condition==="grabbed" && e.condition==="restrained")));
}

/** 明示重击数值是替换骰式。先确认普通伤害在前，避免猜测两组数值的顺序。 */
export function readCritical(p:AttackOption,defenses:Record<string,DefenseKey>,owner="",conditions:Record<string,ConditionKey>={}) {
  if (p.attack===null) return;
  const text=p.effectText.replace(/\s/g,"");
  const self=(name:string)=>!!name && owner.replace(/\s/g,"").includes(name);
  const gear=/^需求[：:]([\u4e00-\u9fa5]{1,12})[。；]?攻击[：:]/.exec(text);
  const form=/^前提[：:]该([^，。；]+?)必须处于([\u4e00-\u9fa5]{1,10})形态。攻击[：:]/.exec(text);
  if (gear && !/或|且|以及|必须/.test(gear[1])) p.requirements=[{kind:"equipment",name:gear[1]}];
  if (form && self(form[1]) && !/且|以及|并|和|非|以外/.test(form[2])) {
    const forms=form[2].split("或");
    if (forms.every(Boolean)) p.requirements=[{kind:"form",name:form[2],
      ...(forms.length>1?{alternatives:forms}:{})}];
  }

  if (!p.hit || !p.damageExpr) return;
  const hit=p.hit.replace(/\s/g,"").replace(/＋/g,"+").replace(/[−－]/g,"-");
  readLinkedSave(p,hit,conditions);
  // 「重击上的 A 或 B」未说明哪一式替换。保留首式及人工核对项。
  const ambiguous=/^重击上的(\d+d\d+(?:[+-]\d+)?)伤害或(\d+d\d+(?:[+-]\d+)?)伤害/.exec(hit);
  if (ambiguous && ambiguous[1]===p.damageExpr) {
    p.criticalReview=ambiguous[0];
    p.damageType=undefined;
    return;
  }
  const m=critical.exec(hit)??suffix.exec(hit);
  if (!m || !hit.slice(0,m.index).includes(p.damageExpr) || !parseDiceExpr(m[1])) return;
  p.critExpr=m[1];
  p.rollCritical=true;
  const threshold=p.effectText.replace(/\s/g,"").match(/(?:投出|重击范围)(1\d)-20/);
  if (threshold) p.criticalFrom=Number(threshold[1]);
  // 直接伤害的类型不从后面的持续伤害借用。
  const type=hit.replace(/（(?:若)?(?:重击|暴击)[^）]*）/g,"").match(/^\d+d\d+(?:[+-]\d+)?点?([\u4e00-\u9fa5]{0,3})伤害/);
  if (type) p.damageType=type[1]==="寒冷"?"cold":DAMAGE_TYPE_ZH[type[1]];
  if (p.coverage!=="fully") return;
  const independentMark=readRiders(p,hit);
  const charge=/^该([^，。]+)冲锋，且在该冲锋中AC获得\+([1-9]\d*)加值，并进行以下攻击代替近战基本攻击。攻击：近战\d+（一个生物）/.exec(text);
  if (charge && self(charge[1]) && p.kind==="standard" && !p.multiHits && !p.multiRefs && !p.trigger && !p.usageReview)
    p.charge={powerKey:p.key,defMods:{ac:Number(charge[2])}};
  const other=/^\d+d\d+(?:[+-]\d+)?伤害（重击则为\d+d\d+(?:[+-]\d+)?），且对邻接该([^，。]+)的另一个敌人造成([1-9]\d*)点伤害。?$/.exec(hit);
  if (other && self(other[1]) && p.target==="一个生物" && !p.multiHits && !p.multiRefs)
    p.otherDamage={origin:"actor",relation:"enemy",distance:1,value:Number(other[2])};
  p.effectSpecs=p.effectSpecs?.filter(s=>!(s.kind==="buff" && s.label==="条件规则" &&
    /^如果[^，。]+造成了重击，则该攻击改为造成\d+d\d+(?:[+-]\d+)?伤害$/.test(s.raw.replace(/\s/g,""))));
  const flank=/；若[^，。；]+夹击目标，则额外造成(\d+d\d+)伤害。?$/.exec(hit);
  if (flank && parseDiceExpr(flank[1])) p.flankingDamage=flank[1];
  const wounded=/^（\+(\d+)重伤期间）\d+d\d+/.exec(hit);
  if (wounded) p.bloodiedAttack=Number(wounded[1]);
  if (text.includes("次要攻击")) splitSecondary(p,defenses);
  const unresolved=(/前提|需求/.test(text) && !p.requirements) || (text.includes("冲锋") && !p.charge) ||
    (text.includes("另一个敌人") && !p.otherDamage) ||
    (text.includes("夹击") && !p.flankingDamage) ||
    (text.includes("重伤期间") && !wounded) || (text.includes("次要攻击") && !p.primary?.onHit) ||
    (!p.additionalDamage && /加上|以及\d+d|和\d+d|伤害以及\d+点(?!持续)/.test(text));
  if (unresolved || (p.effect && !independentMark) || p.effectSpecs?.some(s=>s.kind==="mark" && !s.onResolve) ||
      (p.effectSpecs?.filter(s=>s.kind==="ongoing" && s.critical===undefined).length??0)>1) {
    p.coverage="partial";
    (p.unparsed??=[]).push("【重击以外的附加条件或效果】"+p.effectText);
  }
}
