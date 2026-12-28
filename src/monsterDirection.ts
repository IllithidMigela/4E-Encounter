import type {AttackOption,EffectSpec,Prohibition} from "./types.ts";

const limits: Record<string,Prohibition> = {快步:"shift",站起:"stand",起身:"stand",瞬移:"teleport"};
const visibility = /(?:不能|无法)从隐形或隐蔽(?:中受益|获得增益)/;
const end = /直到([^，。；]+?)的?下(?:一个)?回合结束/;

/** 仅将主语和期限可验证的命中句编入同一次结算。其余禁令保留缺口，剔除读反的正向效果。 */
export function readDirections(p:AttackOption, owner:string) {
  const raw=p.hit??"";
  const text=raw.replace(/\s/g,"");
  const specs=p.effectSpecs??[];
  if (p.attack!==null && !p.second && !p.effect && !p.multiHits && p.coverage==="fully") {
    const exclusive=text.match(/(?:若|如果)[^，。]+重击，则目标被([^，。]+?)而不是([^（]+)（豁免终止）/);
    if (exclusive && specs.length===2 && specs.every(s=>s.kind==="condition" && s.saveOn==="end") &&
        specs[0].raw.includes(exclusive[2]) && specs[1].raw.includes("被"+exclusive[1])) {
      specs.forEach((s,i)=>{s.onResolve=true; s.critical=i===1});
      return;
    }
    const duration=text.match(end);
    const subject=duration?.[1].replace(/^该/,"");
    const restriction=text.match(/目标(?:迟缓[并且]|倒地且)?不能(快步|站起|起身|瞬移)直到/);
    const denySight=visibility.test(text);
    const body=text.replace(end,"").replace(/^，/,"").replace(/。$/,"");
    const supported=denySight
      ? /^目标(?:被标记[，且])?(?:提供(?:给该[^，且]+)?战斗优势(?:给该[^，且]+)?且|对所有攻击提供战斗优势，且目标|提供战斗优势给该[^，]+，且)?(?:不能|无法)从隐形或隐蔽(?:中受益|获得增益)$/.test(body)
      : /^(?:\d+d\d+(?:[+-]\d+)?(?:[\u4e00-\u9fa5]{1,4})?伤害，且)?目标(?:迟缓[并且]|倒地且)?不能(?:快步|站起|起身|瞬移)$/.test(body);
    if (supported && duration && subject && owner.includes(subject) && !/若|如果|额外|豁免|或站起|后效/.test(text) &&
        (denySight || restriction) && /目标/.test(text) &&
        (!/伤害/.test(text) || p.damageExpr) && !p.miss) {
      const prohibit=denySight?"concealment":limits[restriction![1]];
      const next:EffectSpec[]=[{kind:"prohibit",prohibit,raw,when:"hit",untilSourceEnd:true,
        duration:duration[0],onResolve:true,label:denySight?"不能从隐形或隐蔽受益":"不能"+restriction![1]}];
      if (text.includes("战斗优势")) next.push({kind:"grantCA",grantCA:true,raw,when:"hit",onResolve:true,
        sourceOnly:/提供给|战斗优势给/.test(text),untilSourceEnd:true,duration:duration[0],label:"提供战斗优势"});
      if (text.includes("被标记")) next.push({kind:"condition",condition:"marked",raw,when:"hit",
        untilSourceEnd:true,duration:duration[0],onResolve:true});
      if (text.includes("倒地")) next.push({kind:"prone",condition:"prone",raw,when:"hit",onResolve:true});
      if (text.includes("迟缓")) next.push({kind:"condition",condition:"slowed",raw,when:"hit",
        untilSourceEnd:true,duration:duration[0],onResolve:true});
      p.effectSpecs=next;
      return;
    }
  }
  if (!p.effectSpecs) return;
  p.effectSpecs=specs.filter(s=>{
    const phrase=s.raw.replace(/\s/g,"");
    if (s.kind==="hidden" && visibility.test(phrase)) return false;
    if (s.kind==="move" && /不能(?:冲锋或)?快步/.test(phrase)) return false;
    if (s.kind==="mark" && /不再被标记/.test(phrase)) return false;
    if (s.condition==="restrained" && /直到它不再被擒抱/.test(phrase)) return false;
    if (s.condition==="prone" && /如果目标处于倒地/.test(phrase)) return false;
    return true;
  });
}
