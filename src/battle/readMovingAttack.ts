import type {AttackOption,AttackEffect} from "../types.ts";

const modes={移动:"walk",飞行:"fly",快步:"shift",瞬移:"teleport",传送:"teleport"} as const;
const compact=(s:string)=>s.replace(/\s/g,"");

/** 整句核准。基本攻击只认原卡图标；名称引用去掉关键字后仍须唯一。 */
export function bindMovingAttacks(powers:AttackOption[],name:string,raw:string) {
  const subject="该"+compact(name);
  for (const p of powers) {
    if (!name || p.attack!=null || p.attackVar || p.trigger || p.triggerAction || p.usageReview) continue;
    const text=compact(p.effectText).replace(/^效果[:：]/,"");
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
