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
  const charge=/^该(.+?)冲锋目标$/.exec(text);
  if (text==="冲锋攻击" || (charge && self(charge[1])))
    return {kind:"attackMode",mode:"charge"};
  if (text==="借机攻击") return {kind:"attackMode",mode:"opportunity"};
  if (text==="对处于爆发起始格的目标") return {kind:"burstOrigin"};
  if (text==="对没有掩蔽的目标") return {kind:"noCover"};
  const hiding=/^该(.+?)攻击时对目标躲藏$/.exec(text);
  if (hiding && self(hiding[1])) return {kind:"hiddenFromTarget"};
  const unseen=/^目标看不见该(.+)$/.exec(text)??/^对看不见该(.+?)的目标$/.exec(text);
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

/** 主动擒抱只接受来源明确的整段命中。拉动仍由强制移动流程单独选格。 */
function readActiveGrab(p:AttackOption,owner:string) {
  if (!p.hit || !/擒抱(?:目标|它)/.test(p.hit) || p.attack===null || p.usageReview ||
      p.multiRefs || p.multiHits || p.second || p.effect || p.miss || p.critExpr) return;
  const raw=p.hit, hit=raw.replace(/\s/g,"").replace(/。$/,"");
  const base=baseHit.exec(hit);
  if (!base || (base[2] && !damageType(base[2])) || !parseDiceExpr(base[1])) return;
  const [clause,limit,...other]=hit.slice(base[0].length).split("。");
  const action=/^，且(?:若该([^，。；]+?)没有擒抱生物则它|该([^，。；]+?))(?:擒抱目标|拉动目标([1-9]\d*)格并擒抱它)(?:（挣脱DC([1-9]\d*)）)?$/.exec(clause);
  const self=(name:string)=>!!name && owner.replace(/\s/g,"").includes(name);
  if (!action || !self(action[1]??action[2]) || other.length) return;
  const cap=limit && /^该(.+?)在?同一时间内只能擒抱(?:一|1)个生物$/.exec(limit);
  if (limit && (!cap || !self(cap[1]))) return;
  const grab:NonNullable<EffectSpec["grab"]>={};
  if (action[1]) grab.guard="noGrab";
  else if (cap) grab.guard="oneTarget";
  if (action[4]) grab.escapeDC=Number(action[4]);
  const specs:EffectSpec[]=[];
  if (action[3]) {
    p.forcedDist=Number(action[3]);
    specs.push({kind:"pull",value:p.forcedDist,when:"hit",raw});
  }
  specs.push({kind:"condition",condition:"grabbed",when:"hit",onResolve:true,grab,raw});
  p.effectSpecs=specs;

  // 宣告前提与命中判断可能同时出现。额外的自动命中、形态或触发条件保留原文。
  let header=p.effectText.split(/命中\s*[：:]/,1)[0].replace(/\s/g,"");
  const free=/^前提：该(.+?)(?:必须)?没有擒抱生物。/.exec(header);
  if (free && self(free[1])) {
    (p.requirements??=[]).push({kind:"noGrab",name:"没有擒抱生物"});
    header=header.slice(free[0].length);
  }
  const parsed=raw.split(/[。；]/).map(part=>part.trim());
  const pending=(p.unparsed??[]).filter(s=>!parsed.includes(s));
  if (!/^攻击：近战\d+（一个生物）\+\d+vs\.?(AC|强韧|反射|意志)$/.test(header))
    pending.push("【需 DM 核对攻击前提、触发或命中条件】"+header);
  p.unparsed=pending.length?pending:undefined;
  p.coverage=pending.length || p.triggerAction || p.trigger || p.sustain?"partial":"fully";
  return hit;
}

/** 前提、攻击栏、失手栏和独立效果必须各自读完。命中句也成功后才一起提交。 */
function choiceContext(p:AttackOption,owner:string) {
  const prefix=p.effectText.split("命中")[0].replace(/\s/g,"");
  const free=/^前提：该(.+?)没有擒抱生物。攻击：/.exec(prefix);
  const self=(name:string)=>!!name && owner.includes(name);
  const fields:Partial<AttackOption>={};
  const effects:EffectSpec[]=[];
  if (prefix.includes("前提") && !(free && self(free[1])) && !p.requirements?.some(r=>r.kind==="form")) return;
  if (/需求|触发/.test(prefix) || p.sustain || p.triggerAction) return;
  const wounded=/\+(\d+)vs\.?(AC|强韧|反射|意志)（在该([^，。]+?)重伤期间则为\+(\d+)vs\.?\2）$/.exec(prefix);
  if (prefix.includes("重伤")) {
    if (!wounded || !self(wounded[3]) || p.attack!==Number(wounded[1])) return;
    fields.bloodiedAttack=Number(wounded[4]);
  }
  const before=/^该([^，。]+?)在该攻击前快步([1-9]\d*)格。攻击：/.exec(prefix);
  if (before && self(before[1])) fields.shiftBefore=Number(before[2]);
  const effect=p.effect?.replace(/\s/g,"").replace(/。$/,"");
  if (effect) {
    const charge=/^该(.+?)冲锋并对它的冲锋目标进行([一二两三四五六七八九十]|\d+)次以下攻击代替近战基本攻击$/.exec(effect);
    const after=/^(?:在该攻击之后，)?该(.+?)快步最多([一二两三四五六七八九十]|\d+)格$/.exec(effect);
    const around=/^该(.+?)快步([1-9]\d*)格，进行下述攻击，然后再快步([1-9]\d*)格$/.exec(effect);
    const grant=/^该(.+?)([1-9]\d*)格内的一个盟友以一个自由动作快步([1-9]\d*)格$/.exec(effect);
    const mark=/^该(.+?)标记目标直到该\1下回合结束$/.exec(effect);
    const zone=/^该(.+?)在目标的空间和每个邻接它的格子生成一个结界。该结界是轻度模糊的，且它持续直到该\1下回合结束$/.exec(effect);
    if (charge && self(charge[1]) && p.kind==="standard" && p.target==="一个生物" &&
        prefix.startsWith("效果："+effect+"。攻击：") && quantity(charge[2])>0 && quantity(charge[2])<=1000) {
      fields.charge={powerKey:p.key,defMods:{}};
      fields.multiHits=quantity(charge[2]);
    } else if (after && self(after[1]) && quantity(after[2])>0) {
      fields.shiftAfter={distance:quantity(after[2])};
    } else if (around && self(around[1]) && prefix.startsWith("效果："+effect+"。攻击：")) {
      fields.shiftBefore=Number(around[2]);
      fields.shiftAfter={distance:Number(around[3])};
    } else if (grant && self(grant[1])) {
      fields.shiftAfter={distance:Number(grant[3]),allyWithin:Number(grant[2])};
    } else if (mark && self(mark[1])) {
      effects.push({kind:"mark",condition:"marked",raw:p.effect!,onResolve:true,
        untilSourceEnd:true,duration:"直到来源下回合结束"});
    } else if (zone && self(zone[1]) && p.target==="一个生物") {
      fields.targetZone={fog:"light",radius:1};
    } else return;
  }
  if ((prefix.includes("冲锋") && !fields.charge) || (prefix.includes("快步") && !fields.shiftBefore)) return;
  if (p.miss) {
    const miss=p.miss.replace(/\s/g,"").replace(/。$/,"");
    const fixed=/^([1-9]\d*)点伤害$/.exec(miss);
    if (fixed && !p.halfDamageOnMiss) fields.fixedMissDamage=Number(fixed[1]);
    else if (miss!=="一半伤害" || !p.halfDamageOnMiss) return;
  }
  if (fields.shiftBefore && (p.kind!=="standard" || p.target!=="一个生物")) return;
  if ((fields.multiHits??1)>1 && (fields.fixedMissDamage || fields.shiftAfter || p.miss)) return;
  return {fields,effects,free};
}

/** 只在整个威能的主语、时点、落点和附效均明确时替换初读结果。 */
function readMovementChoice(p:AttackOption,owner:string) {
  if (p.usageReview || p.triggerAction || p.trigger || p.multiHits || p.multiRefs || p.second ||
      p.sustain || p.attackVar || p.conditionalBasic || p.critExpr || p.target!=="一个生物") return;
  const text=p.effectText.replace(/\s/g,"");
  const effect=/^效果：该([^。，]+?)瞬移一个邻接它的生物([1-9]\d*)格然后瞬移到一个邻接该生物的格子。该生物提供战斗优势给该\1直到该\1下回合结束。$/.exec(text);
  const pair=(distance:number,when?:"hit"):NonNullable<AttackOption["teleports"]>=>[
    {when,mover:"target",destination:{distance}},
    {when,mover:"source",destination:{adjacentTo:"target"}},
  ];
  if (effect && effect[1]===owner && p.kind==="minor" && p.attack===null && p.effect && Number.isSafeInteger(+effect[2])) {
    p.range="近战 1";
    p.teleports=pair(+effect[2]);
    p.effectSpecs=[{kind:"grantCA",raw:p.effect.split("。")[1],grantCA:true,sourceOnly:true,
      untilSourceEnd:true,duration:"直到来源下回合结束",label:"向来源提供战斗优势"}];
  } else {
    if (p.kind!=="standard" || p.attack===null || !p.hit) return;
    const prefix=/^攻击：近战[1-9]\d*（一个生物）\+\d+vs\.?(?:AC|反射)命中：/.exec(text);
    if (!prefix) return;
    const body=text.slice(prefix[0].length);
    const base=baseHit.exec(body);
    if (!base || base[1]!==p.damageExpr || !parseDiceExpr(base[1])) return;
    const rest=body.slice(base[0].length);
    const teleport=/^，且该([^。，]+?)瞬移目标([1-9]\d*)格。然后该\1瞬移到一个邻接目标的空间。该\1可以选择让这次攻击不造成伤害。失手：该\1瞬移([1-9]\d*)格。$/.exec(rest);
    const advantage=/^，若该([^。，]+?)对目标拥有战斗优势则(外加|为)(\d+d\d+(?:[+-]\d+)?)伤害。(效果：|此外，)该\1可以快步([一二两三四五六七八九十]|[1-9]\d*)格。$/.exec(rest);
    const states=/^，若目标处于((?:定身|受缚|震慑|昏迷)(?:、(?:定身|受缚|震慑|昏迷))*或(?:定身|受缚|震慑|昏迷))则外加(\d+d\d+(?:[+-]\d+)?)伤害。此外，目标定身（豁免终止）。效果：该([^。，]+?)快步最多([一二两三四五六七八九十]|[1-9]\d*)格。$/.exec(rest);
    if (teleport && teleport[1]===owner && base[2]==="光耀" && p.damageType==="radiant" &&
        Number.isSafeInteger(+teleport[2]) && Number.isSafeInteger(+teleport[3])) {
      p.teleports=[...pair(+teleport[2],"hit"),{when:"miss",mover:"source",destination:{distance:+teleport[3]}}];
      p.optionalDamage=true;
      p.effectSpecs=undefined;
    } else if (!base[2] && advantage && owner.startsWith(advantage[1]) && parseDiceExpr(advantage[3]) &&
        Number.isSafeInteger(quantity(advantage[5]))) {
      const hitOnly=advantage[4]==="此外，";
      const replace=advantage[2]==="为";
      if (hitOnly!==replace) return;
      if (replace) p.damageReplacement={ifBattle:{kind:"combatAdvantage"},expr:advantage[3],label:"对目标拥有战斗优势"};
      else p.bonusDamage={requiresAdvantage:true,expr:advantage[3]};
      p.shiftAfter={distance:quantity(advantage[5]),hitOnly};
      p.effectSpecs=undefined;
    } else if (!base[2] && states && owner.endsWith(states[3]) && parseDiceExpr(states[2]) &&
        Number.isSafeInteger(quantity(states[4]))) {
      const ifState=stateOf("若目标"+states[1],owner);
      if (!ifState) return;
      p.bonusDamage={ifState,expr:states[2]};
      p.shiftAfter={distance:quantity(states[4])};
      p.effectSpecs=[{kind:"condition",condition:"immobilized",raw:"目标定身（豁免终止）",when:"hit",saveOn:"end",onResolve:true}];
    } else return;
  }
  p.coverage="fully";
  p.unparsed=undefined;
  return text;
}

/** 整段匹配，先读攻击前的状态。作为前提的倒地、定身不写到目标。 */
export function readDamageChoice(p:AttackOption,owner:string) {
  const grab=readActiveGrab(p,owner);
  if (grab) return grab;
  const movement=readMovementChoice(p,owner);
  if (movement) return movement;
  // 固定值没有骰式时，初读可能把整句标为手动。仅重试唯一未读的完整命中栏，
  // 不覆盖使用限制、触发、未知前缀或其他段落的裁决。
  if (p.coverage==="manual" && p.hit && !p.usageReview && !p.triggerAction && p.kind==="standard" &&
      p.effectSpecs?.length===1 && p.effectSpecs[0].kind==="manual" && p.effectSpecs[0].when==="hit" &&
      p.unparsed?.length===1 && p.unparsed[0]===p.hit.replace(/。$/,"") &&
      /^攻击：(?:近战|射程|远程)\d+（一个生物）\+\d+vs\.?(?:AC|强韧|反射|意志)命中：/.test(p.effectText.replace(/\s/g,""))) {
    const candidate:AttackOption={...p,coverage:"fully",unparsed:undefined};
    const matched=parseChoice(candidate,owner);
    if (matched && candidate.damageReplacement) {
      Object.assign(p,candidate);
      return matched;
    }
    return;
  }
  return parseChoice(p,owner);
}

function parseChoice(p:AttackOption,owner:string) {
  if (!p.hit || p.attack===null || p.multiRefs || p.multiHits || p.second || p.trigger || p.conditionalBasic ||
      p.critExpr || p.coverage!=="fully") return;
  const context=choiceContext(p,owner);
  if (!context) return;
  const {free,fields}=context;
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
    const prone=/。若该([^。，]+?)对目标有战斗优势，?则目标倒地$/.exec(rest);
    const push=/，且该([^。，]+?)推动目标([1-9]\d*)格$/.exec(rest);
    const control=/。目标被支配直到它在不邻接该([^。，]+?)的情况下开始回合$/.exec(rest);
    const extra=prone??push??control;
    if (extra) {
      if (!owner.includes(extra[1])) return;
      rest=rest.slice(0,-extra[0].length);
      if (prone) effects.push({kind:"prone",condition:"prone",when:"hit",onResolve:true,requiresAdvantage:true,raw});
      if (push) {
        fields.forcedDist=Number(push[2]);
        effects.push({kind:"push",value:fields.forcedDist,when:"hit",raw});
      }
      if (control) effects.push({kind:"condition",condition:"dominated",when:"hit",onResolve:true,
        untilNonAdjacentStart:true,duration:"直到目标在不邻接来源时开始回合",raw});
    } else if (rest.endsWith("，且目标倒地")) {
      rest=rest.slice(0,-"，且目标倒地".length);
      effects.push({kind:"prone",condition:"prone",when:"hit",onResolve:true,raw});
    }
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
    const single=/^(近战|射程|远程)/.test(p.range);
    if (test?.subject==="target" && !single) return;
    if (tail?.[2] && !owner.includes(tail[2])) return;
    const alternate=main.includes("改为受到");
    if (test) {
      p.damageReplacement={ifState:test,expr};
    } else {
      const label=condition.replace(/^(?:如果|若|在)/,"").replace(/，$/,"");
      const ifBattle=battlefieldTest(label,owner);
      if (!ifBattle || alternate) return;
      if (ifBattle.kind==="burstOrigin") {
        const a=parseDiceExpr(base[1])!, b=parseDiceExpr(expr)!;
        if (!/^区域\s*\d+\s*爆发/.test(p.range) || a.diceSides!==b.diceSides || a.diceCount!==b.diceCount) return;
      } else if (!single) return;
      p.damageReplacement={ifBattle,label,expr};
      if (ifBattle.kind==="endedForm" || ifBattle.kind==="hiddenFromTarget") {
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
  Object.assign(p,fields);
  effects.push(...context.effects);
  p.effectSpecs=effects.length ? effects : undefined;
  return hit;
}
