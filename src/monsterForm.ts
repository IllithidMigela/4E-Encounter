import type {AttackOption, DefenseKey, FormEnd, FormOption, FormRule} from "./types.ts";

const compact=(s:string)=>s.normalize("NFKC").replace(/\s/g,"");
const size="超巨型|巨型|大型|中型|小型|微型";
const sizeOnly=new RegExp("^("+size+")$");
const sized=new RegExp("^("+size+")的?(.+)$");
const sharedType=new RegExp("^("+size+")或("+size+")的?(.+)$");

// 体型可并列修饰同一类别，年龄、性别也是限制，不能拆成独立形态。
function options(raw:string):FormOption[] {
  const text=raw.replace(/^(?:一个|一名|一匹|一片|任何|任意)/,"");
  const limited=/^((?:老年或年轻|年轻|老年)的)(?:任意)?(.+?)(?:种族)?(的女性)?$/.exec(text);
  if (limited) {
    const body=limited[2].replace(/^女性/,"");
    const restriction=limited[1]+(body!==limited[2] || limited[3]?"女性":"");
    return options(body).map(o=>({...o,restriction}));
  }
  const pair=sharedType.exec(text);
  const list=pair?[pair[1]+pair[3],pair[2]+pair[3]]:text.split(/或|、/);
  if (list.length>1) {
    const choices=list.map(options);
    return choices.every(group=>group.length)?choices.flat():[];
  }
  const match=sized.exec(text);
  const name=(match?.[2]??text).replace(/形态$/,"");
  if (sizeOnly.test(name) || !/^[\p{Script=Han}]{1,16}$/u.test(name) || /如果|直到|只能|不能|除非|并|且|获得|任意|任何|目标|生命值|需要|必须|受到|使用|选择|改变|保持|若|所有|攻击|防御/.test(name)) return [];
  return [{name,...match && {size:match[1]}}];
}

function deadline(text:string,title:string,form:FormRule) {
  if (!text) return;
  form.duration=text==="(豁免终止)"?"豁免终止":text;
  const ends:FormEnd[]=[];
  for (const part of text.split(/,或?|或(?=直到)/)) {
    const ref=/^直到(?:它|其|她|他)再次使用(.+)$/.exec(part);
    if (ref && [title,"该威能","此威能"].includes(ref[1])) ends.push("reuse");
    else if (/^直到[它其她他]的?生命值降[到为至]0$/.test(part)) ends.push("zeroHp");
    else if (/^直到[它其她他]发动攻击$/.test(part)) ends.push("attack");
    else if (/^直到[它其她他]的?下一?回合(开始|结束)$/.test(part)) ends.push(part.endsWith("开始")?"start":"end");
    else if (part==="直到遭遇结束") ends.push("encounter");
    else if (form.duration==="豁免终止") ends.push("save");
    else return;
  }
  form.ends=ends;
}

const stats:Record<string,DefenseKey|"attack">={AC:"ac",强韧:"fort",反射:"ref",意志:"will",攻击骰:"attack",攻击加值:"attack",攻击:"attack"};
function readStats(sentence:string,form:FormRule) {
  const clause=/^在(.+?)形态下,?(?:[它其她他]的?)?(.+)$/.exec(sentence);
  if (!clause || form.keepStats) return false;
  const targets=form.options.filter(o=>clause[1]==="该" || clause[1]===o.name);
  if (!targets.length || (clause[1]!=="该" && targets.length!==1)) return false;
  for (const part of clause[2].split(/[,、和与]/)) {
    const m=/^(AC|强韧|反射|意志|攻击骰|攻击加值|攻击)(?:为|变为|改为)([+-]?\d+)$/.exec(part);
    const mod=/^(AC|强韧|反射|意志|攻击骰)(?:获得|受到)?([+-]\d+)(加值|减值)?$/.exec(part);
    const data=m??mod;
    if (!data || (part.includes("受到") && !data[2].startsWith("-")) ||
        (part.includes("获得") && data[2].startsWith("-")) || !Number.isSafeInteger(+data[2]) || (mod?.[3] && (mod[3]==="减值")!==mod[2].startsWith("-"))) return false;
    const key=stats[data[1]];
    for (const o of targets) {
      if (o.stats?.[key]!==undefined || o.modifiers?.[key]!==undefined) return false;
      (o[m?"stats":"modifiers"]??={})[key]=+data[2];
    }
  }
  return true;
}

// 整段核对识破、数据保留和后续条款，避免将附带机制按孤立句子提前结算。
export function readMonsterForm(power:AttackOption,owner:string) {
  const raw=power.effect;
  if (!raw || power.kind==="aura") return;
  const body=compact(raw);
  const [first,...rest]=body.replace(/。$/,"").split("。");
  const intro=/^([^,。:]+?)(改变其(?:自身的)?物理形态为|可以伪装其自身为|进入|改变为)(.+?)(直到.+|\(豁免终止\))?$/.exec(first);
  const missing:string[]=[];
  const subject=(s:string)=>s==="该生物" || (s!=="该" && compact(owner).includes(s.replace(/^该/,"")));
  if (!intro || !subject(intro[1]) || /^(进入|改变为)$/.test(intro[2]) && !intro[3].endsWith("形态")) {
    if (/变成目标的形态/.test(body)) missing.push("需核对复制目标、接触范围、复制期限和关联伤害");
    else if (/呈现下面的一种形态/.test(body)) missing.push("缺少分形态的挤过、攻击限制、感知检定等规则");
    else if (/变成.+。.*保持该形态/.test(body)) missing.push("缺少移动、限定攻击与主动恢复的联动");
    else if (/变成.+的形态。.*再次重伤/.test(body)) missing.push("缺少首次／再次重伤、恢复与解锁攻击的联动");
    else if (/改变(?:其(?:自身的)?|他的|她的|它的)?物理形态|伪装其自身为/.test(body)) missing.push("无法确定变形主体、可选形态或期限");
    else return;
  }
  const equipment="且改变其衣物和装备的外观";
  const changes=!!intro?.[3].endsWith(equipment);
  const description=intro?.[3]??"";
  const form:FormRule={physical:intro?.[2]!=="可以伪装其自身为",ends:[],
    options:missing.length?[]:options(changes?description.slice(0,-equipment.length):description)};
  if (!missing.length) {
    if (changes) form.equipment="appearance";
    if (!form.options.length) missing.push("缺少明确的体型或形态选项："+description);
    deadline(intro?.[4]??"",compact(power.name).split("(")[0],form);
    if (!form.ends.length) missing.push("需 DM 确认形态期限"+(intro?.[4]?"："+intro[4]:""));
    for (const sentence of rest) {
      const seen=/^要变形?成一个特定的?个体(?:的形态)?,(.+?)必须见过(?:该|这个)个体$/.exec(sentence);
      const dc=/^(?:其他生物可以(?:通过|进行)一次DC(\d+)的洞察检定来识破(?:该|这个|这两个)形态是(?:伪装的|幻术)|一个生物进行一次DC(\d+)的洞察检定成功可以看穿该幻术)$/.exec(sentence);
      const insight=dc && Number(dc[1]??dc[2]);
      const keep=/^(.+?)在其新形态下保持其数据$/.exec(sentence);
      if (seen && subject(seen[1])) form.requiresSeen=true;
      else if (insight && !form.insightDC && Number.isSafeInteger(insight) && insight>0) form.insightDC=insight;
      else if (keep && subject(keep[1]) && !form.options.some(o=>o.stats || o.modifiers)) form.keepStats=true;
      else if (!changes && /^(?:其|它的)衣物[、,](?:护甲|盔甲)(?:和|,或是)其他的?所有物不会改变$/.test(sentence)) form.equipment="unchanged";
      else if (!readStats(sentence,form)) {
        const reason=/识破|看穿|洞察/.test(sentence)?"缺少有效的固定洞察 DC 或检定条件":
          /个体|见过/.test(sentence)?"无法确定个体复制前提":"未支持的形态条件、攻防或联动效果";
        missing.push(reason+"："+sentence);
      }
    }
  }
  const standalone=compact(power.effectText)==="效果:"+body && power.attack===null && !power.attackVar &&
    !power.trigger && !power.triggerAction && !power.usageReview && !power.multiRefs && !power.sustain &&
    ["standard","move","minor","free"].includes(power.kind);
  if (!standalone) missing.push("需核对使用限制、触发或前置攻击");
  if (missing.length) form.review=missing;
  const prior=power.effectSpecs?.filter(s=>s.when)??[];
  power.effectSpecs=[...prior,{kind:"transform",form,raw,duration:form.duration,label:form.physical?"改变形态":"伪装"}];
  power.coverage=missing.length?"partial":"fully";
  power.unparsed=missing.length?[...prior.filter(s=>s.kind==="manual").map(s=>s.raw),...missing]:undefined;
  if (standalone && form.options.length) power.target=power.range="自身";
}
