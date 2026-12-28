import type {AttackOption,AttackEffect,ConditionKey,EffectSpec} from "../types.ts";

const modes={移动:"walk",飞行:"fly",快步:"shift",瞬移:"teleport",传送:"teleport"} as const;
const compact=(s:string)=>s.replace(/\s/g,"");

/** 整句核准。基本攻击只认原卡图标；名称引用去掉关键字后仍须唯一。 */
export function bindMovingAttacks(powers:AttackOption[],name:string,raw:string,conditions:Record<string,ConditionKey>) {
  const subject="该"+compact(name);
  for (const p of powers) {
    if (!name || p.attack!=null || p.attackVar || p.trigger || p.triggerAction || p.usageReview) continue;
    const text=compact(p.effectText).replace(/^效果[:：]/,"");
    const repeat=/^该([^，。]+)快步最多其速度一半。在该移动中的任意时点，它使用一次([^，。]+)，或使用两次，分别对不同的生物使用。?$/.exec(text);
    if (repeat && compact(name).includes(repeat[1]) && p.kind==="standard" && p.freq==="随意") {
      const refs=powers.filter(a=>compact(a.name).replace(/（[^）]*）$/,"")===repeat[2]);
      const ref=refs[0];
      if (refs.length===1 && ref.attack!==null && ref.kind==="standard" && ref.freq==="随意" &&
          ref.coverage==="fully" && !ref.effectSpecs?.length && !ref.multiHits && !ref.trigger &&
          /^攻击：近战\d+（一个生物）\+\d+vs\.?AC命中：?\d+d\d+(?:[+-]\d+)?伤害。?$/.test(compact(ref.effectText)) &&
          ref.damageExpr) {
        p.movingAttack={mode:"shift",distance:"halfSpeed",timing:"during",segmentCounts:[1,2],
          otherCreatures:true,attacks:[{op:"attack",target:"enemy",key:ref.key}]};
        p.segmentRule={distinct:true};
        delete p.multiRefs;
        continue;
      }
    }
    const entry=readEntry(text,compact(name),powers,conditions);
    if (entry) {
      if (entry.free) p.kind="free";
      p.movingAttack=entry.move;
      delete p.multiRefs;
      p.coverage="partial";
      p.unparsed=entry.move.review?[entry.move.review]:undefined;
      continue;
    }
    const after=/^该([^，。]+)快步([1-9]\d*)格并进行一次([^，。或]+)攻击或([^，。或]+)攻击。?$/.exec(text);
    if (after && compact(name).includes(after[1]) && after[3]!==after[4]) {
      const choices=after.slice(3).map(label=>powers.filter(a=>
        compact(a.name).replace(/^(?:基本)?(?:近战|远程)[：:]/,"").split(/[（(]/)[0]===label));
      if (choices.every(([a,...rest])=>a && !rest.length && a.kind==="standard" && a.attack!==null &&
          !a.trigger && !a.triggerAction && !a.usageReview && /^(近战|远程|射程)\s*\d+/.test(a.range))) {
        const refs=choices.map(([a])=>a);
        p.movingAttack={mode:"shift",distance:Number(after[2]),timing:"after",
          attacks:refs.map(a=>({op:"attack",key:a.key,target:"enemy"}))};
        delete p.multiRefs;
        p.effectSpecs=[];
        if (refs.some(a=>a.coverage!=="fully")) {
          p.coverage="partial";
          p.unparsed=[p.effectText];
        }
      }
      continue;
    }
    if (!text.startsWith(subject)) continue;
    const body=text.split(subject).join("");
    const parts=/^(移动|快步|飞行|瞬移|传送)([1-9]\d*格|其速度的格数)(且可以在该移动中移动穿过敌人的空间)?[。，,]?(?:并|然后)?(在该移动中(?:的)?任一时点|在该移动结束后)[，,]?(?:可以)?进行一次([^。]+)攻击(?:。|$)(.*)$/.exec(body);
    if (!parts) continue;
    const [,verb,amount,through,when,names,tail]=parts;
    const avoid=/^(?:在移动|在该移动中)离开(?:其目标|攻击目标)(或进行该远程攻击)?时不会?引发借机攻击。?$/.exec(tail);
    const safe=/^(?:在)?该移动(?:中)?不会?引发借机攻击。?$/.test(tail);
    const bonus=/^进行该攻击前在该移动中每有一次借机攻击对它进行它在该伤害骰中便获得\+(\d+)加值。?$/.exec(tail);
    if (tail && !avoid && !safe && !bonus) continue;
    const attacks:AttackEffect[]=[];
    for (const ref of names.split(/攻击或一次/)) {
      const basic=ref==="近战基本";
      const matches=powers.filter(a=>{
        if (a.kind!=="standard" || a.attack==null || a.trigger || a.triggerAction) return false;
        if (!basic) return compact(a.name).split(/[（(]/)[0]===ref;
        const s=a.monsterSource;
        return s && a.freq==="随意" && /^近战/.test(a.range) &&
          raw.slice(s.start,s.end).split("</div>",1)[0].includes("{{$:/dnd/images/meleebasic}}");
      });
      if (!matches.length || (!basic && matches.length!==1)) {attacks.length=0;break}
      for (const a of matches) attacks.push({op:"attack",key:a.key,target:"enemy"});
    }
    if (!attacks.length) continue;
    p.movingAttack={mode:modes[verb as keyof typeof modes],distance:amount.startsWith("其")?"speed":parseInt(amount),
      timing:when.endsWith("结束后")?"after":"during",attacks,
      ...(through?{throughEnemies:true}:{}),...(avoid?{avoidOA:"target"}:safe?{avoidOA:"all"}:{}),
      ...(avoid?.[1]?{safeRanged:true}:{}),...(bonus?{damage:{per:"opportunity",value:+bonus[1]}}:{})};
    // 旧解析的单段引用会吞掉移动和可选分支。
    delete p.multiRefs;
    p.coverage="partial";
  }
}

/** 自由动作的先攻条款只交 DM 核准，不据此自动插入回合。主语可为卡名中的类名。 */
function readEntry(text:string,name:string,powers:AttackOption[],conditions:Record<string,ConditionKey>):
  {free:boolean;move:NonNullable<AttackOption["movingAttack"]>}|undefined {
  const trigger=/^(.+。)每当该([^，。]+?)在该移动中(首次|每次)?进入一个敌人的空间时[，,]它可以对该敌人使用([^，。]+)。(?:如果该攻击命中[，,]则目标([^，。]+)。)?(.*)$/.exec(text);
  if (!trigger) return;
  const [,prefix,subject,frequency,ref,result,tail]=trigger;
  if (!name.includes(subject)) return;
  const actor="该"+subject;
  const route=prefix.replaceAll(actor,"它");
  const free=/^(重伤后激活此威能[，,])?在(\d+)\+它先攻检定值的先攻序位[，,]它可以以一个自由动作移动最多其速度。它在该移动中可以移动穿过敌人的空间(?:且获得([1-9]\d*)点全伤害抗力)?。$/.exec(route);
  if (!free && route!=="它移动最多其速度且在该移动中可以移动穿过敌人的空间。") return;
  if (tail && (!free || tail!=="如果"+actor+"因被支配或震慑效果无法使用一个自由动作来进行该移动，则作为"+actor+"进行该移动的代替，那效果终止。")) return;
  const refs=powers.filter(a=>a.kind==="standard" && a.attack!=null && !a.trigger && !a.triggerAction &&
    compact(a.name).split(/[（(]/)[0]===ref);
  if (refs.length!==1 || (result && !Object.hasOwn(conditions,result))) return;
  // 附效只装到这一次引用上。单独使用同一攻击时不受影响。
  const effectSpecs:EffectSpec[]|undefined=result?
    [{kind:"condition",condition:conditions[result],when:"hit",raw:"目标"+result}]:undefined;
  const review=free?["请 DM 核准"+(free[1]?"重伤激活及":"")+"先攻序位（先攻检定值 +"+free[2]+"）",
    free[3] && "手动处理移动中全伤害抗力 "+free[3],tail && "无法行动时按原文裁决替代效果"].filter(Boolean).join("，"):undefined;
  return {free:!!free,move:{mode:"walk",distance:"speed",throughEnemies:true,review,
    timing:frequency==="首次"?"firstEntry":"eachEntry",
    attacks:[{op:"attack",target:"enemy",key:refs[0].key,effectSpecs}]}};
}
