import {expect,it} from "vitest";
import {parseCreature, timedEffects} from "./monsterParse";
import {planAttack} from "./attackPlan";
import {powerEntry} from "./battle/powerEntry";
import {specsToApplyTarget} from "./battle/triggers";
import {segmentRule,segmentViolation} from "./battle/segmentTargets";
import type {Combatant} from "./types";

// samples-parse-fixes-20261228 的白名单原文。属性、动作栏和频率为测试外壳。
// 未导出同卡子攻击，按测试参数补标题并借用骑枪正文，只验证引用绑定和分段。
const rows=[
  ["MM2","远古精金龙","龙息（雷鸣）","攻击：近程冲击 5（冲击内所有生物）+31 vs. 反射 命中：4d12 + 6雷鸣伤害，且目标倒地。失手：一半伤害。 效果：在该远古精金龙下回合开始时，它发出雷鸣般的咆哮：近程爆发 5；无攻击骰；20 点雷鸣伤害。"],
  ["MM2","老年精金龙","龙息（雷鸣）","攻击：近程冲击 5（冲击内所有生物）+24 vs. 强韧 命中：3d12 + 6雷鸣伤害，且目标倒地。失手：一半伤害。 效果：在该老年精金龙下回合开始时，它发出雷鸣般的咆哮：近程爆发 3；无攻击骰；15 点雷鸣伤害。"],
  ["MM3","海巨妖","抛砸","效果：该海巨妖滑移一个被其擒抱的生物 5 格到一个邻接一个生物的格子。该擒抱终止，且该海巨妖对这两个生物进行下述的近战攻击。 攻击：+13 vs. 强韧 命中：1d8 + 5伤害，且目标倒地。"],
  ["MM2","人类疯狂贵族","恶毒狂怒（武器）","触发：当首次重伤时。 攻击：近程爆发 1（范围内所有敌人）+26 vs. AC 命中：3d8 + 6伤害，且目标倒地。"],
  ["MM2","人类骑兵","骑枪（武器）","攻击：近战 1（一个生物）+14 vs. AC 命中：1d10 + 5伤害，且目标倒地。"],
  ["MM2","费尔伯格血熊","啮咬","攻击：近战 1（一个生物）+18 vs. AC 命中：3d12 + 9伤害，且如果目标提供战斗优势给该费尔伯格血熊 ，则目标受到 10点持续伤害（豁免终止）。"],
  ["MM3","泥型魔","洗刷精神（心灵）","攻击：近战 1（一个被该泥型魔擒抱的生物）+19 vs. 意志 命中：该泥型魔以心灵感应询问目标一个问题，目标必须如实回答这个问题，否则受到 3d8 + 11心灵伤害。"],
  ["MM1","树精猎人","引诱佯攻","效果：该树精使用爪击。如果该攻击命中，则该树精快步最多 4格，且拉动目标与它一同移动。如果该攻击失手，则该树精快步最多其速度。"],
  ["MM1","树精巫师","诱骗绿影（魅惑）","攻击：射程 5（一个晕眩的生物）+11 vs. 意志 命中：该树精滑移目标最多目标的速度，且之后目标必须以一个自由动作对一个由该树精选择的生物进行一次基本攻击。"],
  ["MM1","卓尔毒刃","游刃有余","效果：该卓尔使用一次长剑攻击和一次短剑攻击。"],
  ["MM1","穴居树绳妖","双重攻击","效果：该树绳妖使用两次触手攻击。"],
  ["MM2","恐怖守卫死亡使者","恐怖力场","该恐怖守卫死亡使者进行三次力场冲击攻击，每次攻击对不同的目标进行。"],
  ["MM2","元素裔元素托钵僧","双重攻击","该元素裔元素托钵僧进行两次双头剑攻击。"],
  ["MM2","狮身人面兽神秘者","大咆哮（雷鸣）","攻击：近程冲击 5（冲击内所有生物）+22 vs. 强韧 命中：3d10 + 10雷鸣伤害，且目标被推动 5格并倒地。"],
  ["MM1","矮人氏族守卫","近战/远程：二重锤击（武器）","效果：该矮人使用战锤然后使用飞锤。该矮人不会因使用这次飞锤而引发借机攻击。"],
  ["MM2","刺链魔","刺链狂鞭","该刺链魔对攻击范围内的每个敌人各进行一次刺链打击攻击。"],
] as const;
function parse(index:number, children:string[]=[], change?:(s:string)=>string) {
  const [source,name,power,text]=rows[index];
  const block=(label:string,body:string)=>`<div class="bold bg-power">${label}✦随意</div>
<div class="description">${body}</div>`;
  const sourceText=`<div class=creature>
<div class="bold font-size-h4 bg-title"><span>${name}</span><span>12级 蛮战</span></div>
<div><span>''生命值'' 140；''重伤'' 70</span><span>''先攻'' +11</span></div>
<div class="bold font-size-h4 bg-category">标准动作</div>
${block(power,change?change(text):text)}
${children.map(label=>block(label,rows[4][3])).join("\n")}</div>`;
  return parseCreature({id:name,name,tags:[],source,category:"creature",sourceText})!.attacks;
}
const target={cid:"target",conditions:[]} as unknown as Combatant;

it.each([0,1,2,3,4,13])("同一命中句的两条倒地规格合为一条，原文、时点和其他效果仍在 #%i",index=>{
  const [p]=parse(index);
  const raw=p.hit!.replace(/。$/,"");
  expect(p.effectSpecs?.filter(s=>s.condition==="prone")).toEqual([{kind:"prone",condition:"prone",when:"hit",raw}]);
  expect(specsToApplyTarget(target,p.effectSpecs!)?.conditions).toEqual(["prone"]);
  if(index<2) expect(p).toMatchObject({halfDamageOnMiss:true,coverage:"partial",damageType:"thunder"});
  if(index===13) expect(p).toMatchObject({coverage:"fully",effectSpecs:[{kind:"push",value:5},{kind:"prone"}]});
});

it("倒地保留豁免和期限，不合并不同句子",()=>{
  const specs=timedEffects("目标倒地（豁免终止）。目标倒地直到你下回合结束。","hit");
  expect(specs).toMatchObject([{kind:"prone",saveOn:"end"},{kind:"prone",untilSourceEnd:true}]);
  expect(specsToApplyTarget(target,[specs[0]])?.condUntil?.prone?.saveOn).toBe("end");
  expect(specsToApplyTarget(target,[specs[1]],undefined,{sourceId:"a",activeId:"a"})?.condUntil?.prone)
    .toMatchObject({at:"end",source:"a",untilSourceEnd:true});
});

it("血熊只结算基础伤害，提供战斗优势是前提",()=>{
  const [p]=parse(5);
  expect(p).toMatchObject({coverage:"partial",damageExpr:"3d12+9",unparsed:[expect.stringMatching(/判定.*战斗优势.*持续伤害/)]});
  expect(specsToApplyTarget(target,p.effectSpecs??[])).toBeNull();
  expect(p.effectSpecs??[]).toHaveLength(0);
});

it("泥型魔的否则伤害不进入普通命中骰式",()=>{
  const [p]=parse(6);
  expect(p).toMatchObject({coverage:"partial",damageExpr:"",unparsed:[expect.stringMatching(/如实回答.*否则.*3d8/)]});
  expect(p.damageType).toBeUndefined();
  expect(p.effectText).toBe(rows[6][3]);
});

it("更换条件和后果，保留条件前的独立状态，移除条件位移和伤害类型",()=>{
  const [p]=parse(5,[],s=>s.replace(/且如果.+/,"且目标倒地，若目标重伤，则推离目标 2 格并造成 1d6 火焰伤害。"));
  expect(p).toMatchObject({damageExpr:"3d12+9",coverage:"partial",effectSpecs:[{kind:"prone",when:"hit"}]});
  expect(p.forcedDist).toBeUndefined();
  expect(p.damageType).toBeUndefined();
  expect(p.unparsed).toEqual([expect.stringContaining("若目标重伤")]);
});

it("树精猎人需确认引用攻击的结果，不能把命中和失手移动一起执行",()=>{
  const [p]=parse(7);
  expect(p).toMatchObject({coverage:"partial",unparsed:[expect.stringContaining("使用爪击"),
    expect.stringMatching(/判定.*命中.*拉动/),expect.stringMatching(/判定.*失手.*快步/)]});
  expect(p.effectSpecs?.every(s=>s.kind==="manual")).toBe(true);
  expect(powerEntry(p,[p]).kind).toBe("review");
});

it("树精巫师无执行字段的命中效果交 DM，纯伤害仍可完整解析",()=>{
  const [p]=parse(8);
  expect(p).toMatchObject({coverage:"partial",attack:11,unparsed:[expect.stringMatching(/滑移.*基本攻击/)]});
  const [pure]=parse(4,[],s=>s.replace("，且目标倒地",""));
  expect(pure).toMatchObject({coverage:"fully",damageExpr:"1d10+5"});
  for(const power of [pure,...rows.map((_,i)=>parse(i)[0])]) {
    if(power.coverage!=="fully") continue;
    expect(power.unparsed??[]).toHaveLength(0);
    if(power.hit) expect(power.effectSpecs?.length || power.damageExpr).toBeTruthy();
  }
});

it.each([
  [9,["长剑","短剑"],[1,1]], [10,["触手"],[2]], [11,["力场冲击"],[3]], [12,["双头剑"],[2]],
] as const)("引用整项绑定、按次展开且没有重复待裁决句 #%i",(index,names,counts)=>{
  const attacks=parse(index,names.map(n=>n+"（武器）"));
  const [p]=attacks;
  expect(p.multiRefs).toEqual(names.map((name,i)=>({name,count:counts[i]})));
  expect(p.unparsed??[]).toHaveLength(0);
  expect(powerEntry(p,attacks).kind).toBe("reference");
  expect(planAttack(p,attacks,1)).toMatchObject({segRefs:names.flatMap((n,i)=>Array(counts[i]).fill({label:n+"（武器）"}))});
  if(index===11) {
    expect(p.multiSplit).toBe(true);
    expect(segmentViolation(segmentRule(p),["a","a","b"],()=>undefined)).toContain("不同目标");
  }
});

it("后置次数只读一次，条件内的同名引用不能成为无条件连击",()=>{
  const [post]=parse(10,["触手"],s=>s.replace("两次触手攻击","触手两次"));
  expect(post.multiRefs).toEqual([{name:"触手",count:2}]);
  const [guarded]=parse(10,["触手"],s=>s.replace("效果：","效果：若目标重伤，则"));
  expect(guarded.multiRefs).toBeUndefined();
  expect(guarded.unparsed?.join("")).toContain("若目标重伤");
});

it.each([[],["长剑"],["长剑","短剑刺击"],["长剑","短剑","短剑（武器）"]].map(children=>({children})))("缺项、近似名和同名歧义均不产出引用 $children",({children})=>{
  const [p]=parse(9,children);
  expect(p.multiRefs).toBeUndefined();
  expect(p.coverage).toBe("manual");
  expect(p.unparsed).toContain(rows[9][3]);
});

it("保留二重锤击的借机例外和刺链狂鞭的逐敌限制",()=>{
  const [hammer]=parse(14,["战锤","飞锤"]);
  expect(hammer.unparsed?.join("")).toContain("借机攻击");
  const [chain]=parse(15,["刺链打击"]);
  expect(chain.multiRefs).toEqual([{name:"刺链打击",count:1}]);
  expect(chain.unparsed?.join("")).toContain("每个敌人");
});
