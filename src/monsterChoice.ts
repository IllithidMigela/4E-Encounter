import {parseDiceExpr} from "./dice.ts";
import {DAMAGE_TYPE_ZH,type AttackOption,type BattlefieldCondition,type EffectSpec,type HitState} from "./types.ts";

const damageType=(word:string)=>word==="寒冷"?"cold":word==="黯蚀"?"necrotic":DAMAGE_TYPE_ZH[word];
const baseHit=/^(\d+d\d+(?:[+-]\d+)?|\d+)(?:点|的)?([\u4e00-\u9fa5]{1,3})?伤害/;
const swap=/^(.+?)(?:则为|则改为|则它改为受到|期间为)(\d+d\d+(?:[+-]\d+)?|\d+)点?(?:(火焰|雷鸣|心灵|寒冷|黯蚀|暗蚀)?伤害)?$/;
const after=/^或(\d+d\d+(?:[+-]\d+)?|\d+)(?:点?(火焰|雷鸣|心灵|寒冷)?伤害)?，?(.+)$/;

function quantity(text:string) {
  return text==="两"?2:Number(text)||"一二三四五六七八九十".indexOf(text)+1;
}

function battlefieldTest(text:string,owner:string):BattlefieldCondition|undefined {
  const self=(name:string)=>owner.includes(name);
  const unseen=/^目标看不见该(.+)$/.exec(text);
  if (unseen && self(unseen[1])) return {kind:"perception",observer:"target",test:"unseen"};
  const hidden=/^该(.+?)攻击时对目标(隐形|具有隐蔽|具有全隐蔽)$/.exec(text);
  if (hidden && self(hidden[1])) return {kind:"perception",observer:"target",
    test:hidden[2]==="隐形"?"invisible":hidden[2]==="具有全隐蔽"?"totalConcealment":"concealed"};
  const ended=/^该攻击终止了该(.+?)的(.+形态)$/.exec(text);
  if (ended && self(ended[1])) return {kind:"endedForm",form:ended[2]};

  const count=/^(至少|至多|恰有)([一二两三四五六七八九十]|\d+)[个名]?(其他)?敌人邻接该(.+)$/.exec(text);
  if (count && self(count[4])) {
    const n=quantity(count[2]);
    if (n>0 && Number.isSafeInteger(n)) return {kind:"nearby",center:"source",relation:"enemy",
      distance:1,adjacent:true,excludeTarget:!!count[3],min:count[1]==="至多"?0:n,max:count[1]==="至少"?undefined:n};
  }
  const adjacent=/^该(.+?)邻接(?:有)?(任何|[\u4e00-\u9fa5]+?)?盟友(?:时|的情况下)?$/.exec(text);
  if (adjacent && self(adjacent[1])) {
    const species=adjacent[2]==="任何"?undefined:adjacent[2];
    if (species && /至少|至多|其他|任何|名|个|或|和|的|重伤|倒地|隐形|所有|任意/.test(species)) return;
    return {kind:"nearby",center:"source",relation:"ally",distance:1,adjacent:true,min:1,species};
  }
  const radius=/^该(.+?)位于盟友([一二两三四五六七八九十]|\d+)格内时$/.exec(text);
  if (radius && self(radius[1])) {
    const distance=quantity(radius[2]);
    if (distance>0 && Number.isSafeInteger(distance)) return {kind:"nearby",center:"source",relation:"ally",distance,min:1};
  }
  const none=/^没有(其他)?敌人邻接该(.+)$/.exec(text);
  if (none && self(none[2])) return {kind:"nearby",center:"source",relation:"enemy",distance:1,
    adjacent:true,excludeTarget:!!none[1],max:0};
  const target=/^(?:目标邻接该(.+?)|该(.+?)邻接目标)时?$/.exec(text);
  if (target && self(target[1]??target[2])) return {kind:"nearby",center:"source",relation:"target",distance:1,adjacent:true,min:1};
}

function stateOf(condition:string,owner:string):HitState|undefined {
  const alternatives=/^(?:对|若目标)(.+?)(?:的?目标)?$/.exec(condition);
  if (alternatives && /或|、/.test(alternatives[1])) {
    const keys={倒地:"prone",定身:"immobilized",受缚:"restrained",震慑:"stunned",昏迷:"unconscious",
      被擒抱:"grabbed",被另一个生物擒抱:"grabbed"} as const;
    const tests:HitState[]=[];
    for (const word of alternatives[1].split(/[、或]/)) {
      const key=word.replace(/的?目标$/,"") as keyof typeof keys;
      if (!keys[key]) return;
      tests.push({subject:"target",condition:keys[key],otherSource:key.includes("另一个")});
    }
    return {...tests[0],or:tests.slice(1)};
  }
  const states={倒地:"prone",重伤:"bloodied",被定身:"immobilized",被擒抱:"grabbed"} as const;
  const target=/^(?:(?:对抗?|若该.+?命中一个)(倒地|重伤|被擒抱)的?目标，?|如果目标(?:陷入)?(重伤|被定身))$/.exec(condition);
  if (target) return {subject:"target",condition:states[(target[1]??target[2]) as keyof typeof states]};
  const source=/^(?:在|若|而|如果)?(?:该)?(.*?)(?:处于|陷入)?重伤(?:时|期间)?(?:伤害)?$/.exec(condition);
  if (source && (!source[1] || owner.includes(source[1]))) return {subject:"source",condition:"bloodied"};
}

/** 只读同一骰式紧跟的两个伤害类型，不从标题或后续持续伤害借用关键词。 */
export function readCombinedDamage(p:AttackOption) {
  if (!p.hit || p.attack===null) return;
  const m=/^(\d+d\d+(?:[+-]\d+)?|\d+)(?:点|的)?(.{1,3}?)(?:和|及|与|、|以及|[+＋])(.{1,3}?)伤害/.exec(p.hit.replace(/\s/g,""));
  if (!m || !parseDiceExpr(m[1])) return;
  const types=[damageType(m[2]),damageType(m[3])];
  if (types.every(Boolean)) {
    p.damageExpr=m[1];
    p.damageType=[...new Set(types)].join("+");
  }
}

function readGrab(text:string,owner:string,raw:string):EffectSpec[]|undefined {
  const m=/^[。，](?:且)?目标被擒抱(.*?)(?:（挣脱DC(\d+)）)?$/.exec(text);
  if (!m) return;
  const grab:NonNullable<EffectSpec["grab"]>=m[2]?{escapeDC:Number(m[2])}:{};
  const common={raw,when:"hit",onResolve:true,grab} as const;
  const deadline=/^，?直到(.+?)的?下(?:一个)?回合(开始|结束)$/.exec(m[1]);
  if (deadline) {
    const target=deadline[1]==="目标";
    if (!target && (deadline[1]==="该" || !owner.includes(deadline[1].replace(/^该/,"")))) return;
    grab.expires={subject:target?"target":"source",at:deadline[2]==="开始"?"start":"end"};
  }
  if (!m[1] || deadline || m[1]==="（豁免终止）")
    return [{...common,kind:"condition",condition:"grabbed",duration:m[1]||undefined,
      saveOn:m[1]==="（豁免终止）"?"end":undefined}];
  const pair=/^，?(?:且|以及|并)(?:受到)?(\d+)点持续(.{1,3})伤害(?:（(.+?)则为(\d+)点持续\2伤害）)?(直到该擒抱(?:结束|终止)|（豁免终止两者）)$/.exec(m[1]);
  if (!pair || !damageType(pair[2])) return;
  const test=pair[3] && stateOf(pair[3],owner);
  if (pair[3] && !test) return;
  const ongoing=(n:string,ifState?:HitState):EffectSpec=>({...common,kind:"ongoing",type:damageType(pair[2]),
    value:Number(n),linkedCondition:"grabbed",ifState,saveOn:pair[5].includes("豁免")?"end":undefined});
  return test ? [ongoing(pair[1],{...test,negate:true}),ongoing(pair[4],test)] : [ongoing(pair[1])];
}

/** 整段匹配，先读攻击前的状态。作为前提的倒地、定身不写到目标。 */
export function readDamageChoice(p:AttackOption,owner:string) {
  if (!p.hit || p.attack===null || p.effect || p.multiHits || p.second || p.trigger || p.conditionalBasic ||
      p.critExpr || p.coverage!=="fully" || p.miss) return;
  const prefix=p.effectText.split("命中")[0].replace(/\s/g,"");
  const free=/^前提：该(.+?)没有擒抱生物。攻击：/.exec(prefix);
  if ((prefix.includes("前提") && (!free || !owner.includes(free[1]))) || /冲锋|需求|触发|重伤/.test(prefix)) return;
  const raw=p.hit;
  const hit=raw.replace(/\s/g,"").replace(/。$/,"");
  const base=baseHit.exec(hit);
  if (!base || (base[2] && !damageType(base[2])) || !parseDiceExpr(base[1]) ||
      (p.damageExpr && !p.damageExpr.startsWith(base[1]))) return;
  let rest=hit.slice(base[0].length);
  const grabStart=rest.search(/[。，](?:且)?目标被擒抱/);
  const effects=grabStart<0 ? [] : readGrab(rest.slice(grabStart),owner,raw);
  if (!effects || (free && !effects.length)) return;
  if (grabStart>=0) rest=rest.slice(0,grabStart);
  // 条件替换前后附伤相同才可共用一次独立掷骰。
  const rider=/^，?(?:以及|加上|并加上|和|加)(\d+d\d+(?:[+-]\d+)?|\d+)点?([\u4e00-\u9fa5]{1,3})伤害/.exec(rest);
  if (rider) {
    if (!damageType(rider[2]) || !parseDiceExpr(rider[1])) return;
    rest=rest.slice(rider[0].length);
    if (rest) {
      if (!rest.endsWith(rider[0])) return;
      rest=rest.slice(0,-rider[0].length);
      if (!swap.test(rest.replace(/^，/,""))) return;
    }
  } else if (!rest && !effects.length) return;
  const ongoing=(value:string,type:string,ifState?:HitState)=>{
    effects.push({kind:"ongoing",value:Number(value),type:DAMAGE_TYPE_ZH[type],saveOn:"end",raw,when:"hit",onResolve:true,ifState});
  };
  const persistent=/^[。，](?:目标还会受到|且目标受到|以及)(\d+)点持续(强酸|毒素)?伤害(?:（豁免终止）)?，(.+?)则为(\d+)点持续(强酸|毒素)?伤害（豁免终止）$/.exec(rest);
  if (persistent && persistent[2]===persistent[5]) {
    const test=stateOf(persistent[3],owner);
    if (!test) return;
    ongoing(persistent[1],persistent[2],{...test,negate:true});
    ongoing(persistent[4],persistent[5],test);
  } else if (rest) {
    const initial=/^，且目标倒地。/.test(rest);
    const clause=rest.replace(/^，且目标倒地。|^[，（]/,"");
    const tail=clause.match(/(?:[。，](?:以及|目标受到)(\d+)点持续伤害（豁免终止）|，且目标被标记直到该(.+?)下回合结束)$/);
    const main=clause.slice(0,clause.length-(tail?.[0].length??0)).replace(/）$/,"");
    const front=swap.exec(main);
    const back=after.exec(main);
    if (!front && !back) return;
    const condition=front?.[1]??back![3];
    const test=stateOf(condition,owner);
    const expr=front?.[2]??back![1];
    if (!parseDiceExpr(expr) || (front ? front[3] : back![2])!==base[2]) return;
    if ((!test || test.subject==="target") && !/^(近战|射程|远程)/.test(p.range)) return;
    if (tail?.[2] && !owner.includes(tail[2])) return;
    const alternate=main.includes("改为受到");
    if (test) {
      p.damageReplacement={ifState:test,expr};
    } else {
      const label=condition.replace(/^(?:如果|若|在)/,"").replace(/，$/,"");
      const ifBattle=battlefieldTest(label,owner);
      if (!ifBattle || alternate) return;
      p.damageReplacement={ifBattle,label,expr};
      if (ifBattle.kind==="endedForm") {
        p.coverage="partial";
        (p.unparsed??=[]).push("【条件替换伤害】需 DM 确认"+label+"，成立时改用 "+expr);
      }
    }
    if (initial) effects.push({kind:"prone",condition:"prone",raw,when:"hit",onResolve:true,
      ifState:alternate && test ? {...test,negate:true} : undefined});
    if (tail?.[1]) ongoing(tail[1],"",alternate ? test : undefined);
    if (tail?.[2]) effects.push({kind:"condition",condition:"marked",raw,when:"hit",onResolve:true,
      duration:"直到来源下回合结束",untilSourceEnd:true});
  }
  p.damageExpr=base[1];
  if (free) p.requirements=[{kind:"noGrab",name:"没有擒抱生物"}];
  p.damageType=damageType(base[2]);
  if (rider) p.additionalDamage={expr:rider[1],type:damageType(rider[2])};
  p.effectSpecs=effects.length ? effects : undefined;
  return hit;
}
