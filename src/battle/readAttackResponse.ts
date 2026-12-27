import type {AttackEffect,AttackOption,TurnResponse} from "../types.ts";

type Trigger = Pick<TurnResponse,"event"|"target"|"when">;
const compact=(s:string)=>s.replace(/\s/g,"");
const base=(s:string)=>compact(s).split(/[（(]/,1)[0];

function triggerOf(raw:string,owner:string):Trigger|undefined {
  const text=raw.replace(/^当/,"").replace(/[。，,]$/,"").replace(/[时后]$/,"");
  const ally=/^(?:(\d+)格内的)?(?:一个)?盟友(首次重伤|的?生命值降[至到]0)$/.exec(text);
  if (ally) return {event:ally[2]==="首次重伤"?"firstBloodied":"hpZero",target:"ally",
    when:ally[1]?{range:Number(ally[1])}:{}};
  const self=text.replace(/^该/,"");
  const clause=self.startsWith(owner)?self.slice(owner.length):self;
  if (/^(?:的)?生命值降[至到]0$/.test(clause)) return {event:"hpZero",target:"holder"};
  if (/^首次(?:陷入)?重伤$/.test(clause)) return {event:"firstBloodied",target:"holder"};
  if (/^(?:的攻击)?使(?:一个)?敌人重伤$/.test(clause))
    return {event:"bloodied",target:"enemy",when:{source:"holder"}};
  if (/^(?:的攻击)?(?:使(?:一个)?敌人的?生命值降[到至]0(?:或以下)?|击杀(?:一个)?敌人)$/.test(clause))
    return {event:"hpZero",target:"enemy",when:{source:"holder"}};
  if (/^(?:的攻击)?命中(?:一个)?敌人$/.test(clause))
    return {event:"hit",target:"enemy",when:{source:"holder"}};
  const hit=/^被(近战|远程)?攻击命中$/.exec(clause);
  if (hit) return {event:"hit",target:"holder",when:hit[1]?{attackType:hit[1]==="近战"?"melee":"ranged"}:{}};
}

/** 全卡标题和 key 固定以后再绑定。借用同卡的攻击检定，绝不以相似名称、数组顺序或默认基本攻击兜底。 */
export function bindAttackResponses(powers:AttackOption[],name:string,raw:string) {
  const owner=compact(name);
  if (!owner) return;
  for (const p of powers) {
    if (!p.trigger || p.attack!=null || p.attackVar || p.turnResponse) continue;
    const parts=/^触发[:：](.+?)效果(?:[（(]([^）)]+)[）)])?[:：](.+?)。?$/.exec(compact(p.effectText));
    if (!parts) continue;
    const [,condition,timing,body]=parts;
    const trigger=triggerOf(condition,owner);
    const review=(reason:string,at=trigger)=>{ if (at) p.attackReview={...at,reason}; };
    if (/充能.*(?:使用|发动)/.test(body) && /首次重伤/.test(condition)) {
      review("须核对充能、目标与攻击范围",trigger??{event:"firstBloodied",target:"holder"});
      continue;
    }
    if (!trigger || !/(?:进行|使用|发动).*攻击/.test(body)) continue;
    const action=timing==="自由动作"?"free":/^(即时|直觉)反应$/.test(timing)?"immediate":
      timing==="无动作" || (!timing && p.kind==="trait")?"none":undefined;
    if (!action || p.usageReview || (p.freq && !/^(随意|遭遇|每轮一次)$/.test(compact(p.freq)))) {
      review("须核对动作时点、充能或次数");
      continue;
    }
    const match=/^(.*?)(?:进行|使用|发动)(?:一次)?([^，。；、]+?)攻击$/.exec(body);
    if (!match || /[或和]|以及|选择/.test(match[2])) {
      review("须核对选招、目标数或附加条件");
      continue;
    }
    const prefix=match[1].replace(/^该/,"");
    const [subject,object,...more]=prefix.split("对");
    // 卡面可用种族简称作主语，不能把另一名生物的攻击转给持有者。
    if ((subject && !owner.includes(subject)) || more.length) {
      review("须核对实际攻击者");
      continue;
    }
    let target:AttackEffect["target"]="enemy";
    if (object==="该敌人" || object==="该目标") target="event";
    else if (object==="攻击者" || object==="触发的生物" || object==="触发的敌人") target="source";
    else if (object && object!=="一个敌人" && object!=="其触及范围内的目标") {
      review("须核对攻击对象");
      continue;
    }
    const ref=match[2];
    const candidates=powers.filter(a=>{
      if (a===p || a.attack==null) return false;
      if (ref!=="近战基本") return base(a.name)===ref;
      const start=a.monsterSource?.start;
      return start!=null && raw.slice(start).split("</div>",1)[0].includes("/images/meleebasic}}");
    });
    if (candidates.length!==1) {
      review("同卡攻击缺失或重名，请核对选招");
      continue;
    }
    const limit=p.freq==="遭遇"?"encounter":p.roundLimit===1 || compact(p.freq??"")==="每轮一次"?"round":undefined;
    p.turnResponse={...trigger,action,...(limit?{limit}:{}),duration:"keep",
      effects:[{op:"attack",key:candidates[0].key,target}]};
  }
}
