import {expect,it} from "vitest";
import {parseCreature} from "./monsterParse";
import type {AttackOption,Combatant,UndoUnit} from "./types";
import {appearanceFor,checkDisguise,currentForm,endFormOnAttack,previewForm,type FormChoice} from "./battle/form";
import {chooseHitDamage} from "./battle/hitState";
import {checkRequirements} from "./battle/monsterAttack";
import {beginPowerUse,powerEntry} from "./battle/powerEntry";
import {paidUses,PowerDeclarations,powerPayment} from "./battle/declaration";
import {restoreCombatants,snapshotBefore} from "./battle/combatantUndo";
import {endEncounterEffects} from "./battle/powerEffects";
import {effectiveStatsOf} from "./battle/effectiveStats";
import {initialAttackBonus} from "./attackDamagePreview";
import {dealDamage} from "./engine";
import {applyBoundary,planBoundary} from "./app/turnBoundary";
import {saveRoll} from "./battle/saveRoll";
import {defaultAuto} from "./uiPrefs";
import {tasks,settleTask} from "./battle/ManualTurn";

// 主管 2026-12-28 导出的 MM1/2/3 原文。样本没有动作栏和频率，外层标题仅供测试。
const rows:[number,string,string,string,string][]=[
  [1,"MM1","变形怪刺客大师","完美变形（幻术，变形）","效果：该变形怪改变其物理形态为一个中型类人生物且改变其衣物和装备的外观直到它再次使用完美变形或直到其生命值降到 0。要变成一个特定个体的形态，该变形怪必须见过该个体。其他生物可以通过一次 DC38 的洞察检定来识破该形态是伪装的。"],
  [2,"MM1","变形怪间谍","完美拷贝（幻术，变形）","效果：近战 1（一个中型生物）。该变形怪变成目标的形态且使衣物与装备变得跟目标的一样。直到该变形怪下回合结束，目标定身且从该变形怪的匕首威能会受到 6d8 额外伤害（又参见拷贝交换）。"],
  [3,"MM1","变形怪间谍","改变形态（变形）","效果：该变形怪改变其物理形态为一个中型类人生物直到它再次使用改变形态或直到它生命值降到 0。要变成一个特定个体的形态，该变形怪必须见过该个体。其他生物可以通过一次DC32 的洞察检定来识破该形态是伪装的。"],
  [4,"MM1","变形怪潜伏者","改变形态（变形）","效果：该变形怪改变其物理形态为一个中型类人生物直到它再次使用改变形态或直到它生命值降到 0。要变成一个特定个体的形态，该变形怪必须见过该个体。其他生物可以通过一次DC30 的洞察检定来识破该形态是伪装的。"],
  [5,"MM1","绿鬼婆","改变形态（变形）","效果：该鬼婆改变其物理形态为一个老年或年轻的任意中型类人生物种族的女性直到它再次使用改变形态或直到它生命值降到 0。要变形成一个特定个体的形态，该鬼婆必须见过该个体。其他生物可以进行一次 DC33 的洞察检定来识破该形态是伪装的。"],
  [6,"MM1","罗刹妖法师","迷罩（幻术）","效果：该罗刹妖改变其自身的物理形态为一个中型类人生物直到它再次使用迷罩或直到它生命值降到 0。其他生物可以进行一次 DC36 的洞察检定来识破该形态是幻术。"],
  [7,"MM1","罗刹妖弓箭手","迷罩（幻术）","效果：该罗刹妖改变其自身的物理形态为一个中型类人生物直到它再次使用迷罩或直到它生命值降到 0。其他生物可以进行一次 DC35 的洞察检定来识破该形态是幻术。"],
  [8,"MM1","罗刹妖战士","迷罩（幻术）","效果：该罗刹妖改变其自身的物理形态为一个中型类人生物直到它再次使用迷罩或直到它生命值降到 0。其他生物可以进行一次 DC35 的洞察检定来识破该形态是幻术。"],
  [9,"MM1","魅魔","改变形态（变形）","效果：该魅魔改变其物理形态为一个中型类人生物直到它再次使用改变形态或直到它生命值降到 0。要变成一个特定个体的形态，该魅魔必须见过该个体。其他生物可以通过一次 DC30 的洞察检定来识破这个形态是伪装的。"],
  [10,"MM1","泥沼鬼婆","画皮（变形）","效果：该鬼婆改变其物理形态为一个年轻的女性精灵、半精灵、雅灵或人类直到它再次使用画皮或直到它生命值降为 0。要变形成一个特定个体的形态，该鬼婆必须见过该个体。其他生物可以进行一次 DC31 的洞察检定来识破该形态是伪装的。"],
  [11,"MM1","石像鬼","石像形态","效果：该石像鬼进入石像形态直到它以一个次要动作终止该效果。在该形态下，它获得震动感知 10 和 25 点全伤害抗力，在它的每回合开始时获得 5 点临时生命值，且不能进行除了终止该效果以外的动作。当该石像鬼终止该效果时，在它下回合结束前它的下一次伤害骰获得+20加值。"],
  [12,"MM1","石像鬼搜寻者","石像形态","效果：该石像鬼进入石像形态直到它以一个次要动作终止该效果。在该形态下，它获得震动感知 10 和 20 点全伤害抗力，在它的每回合开始时获得 5 点临时生命值，且不能进行除了终止该效果以外的动作。当该石像鬼终止该效果时，在它下回合结束前它的下一次伤害骰获得+15加值。"],
  [13,"MM1","吸血鬼领主","蝙蝠之云（变形）","效果：该吸血鬼改变其物理形态为一片蝙蝠之云直到其下回合开始。在该状态下，该吸血鬼不能攻击但视为虚体，获得飞行 8（盘旋），隐秘技能获得+5威能加值，且可以移动穿过敌人的空间。"],
  [14,"MM1","岩石风暴石像鬼","石像形态","效果：该石像鬼进入石像形态直到它其以一个次要动作终止该效果。在该状态下，它获得震动感知 10 与 30 点全伤害抗力，在它的每回合开始时获得 10 点临时生命值，且不能进行除了终止该效果以外的动作。当该石像鬼终止该效果时，在它下回合结束前它的所有伤害骰获得+10加值。"],
  [15,"MM1","夜鬼婆","改变形态（变形）","效果：该鬼婆改变其物理形态为一个老年的任意中型类人生物种族直到它再次使用改变形态或直到它生命值降为 0。要变形成一个特定的个体，该鬼婆必须见过这个个体。其他生物可以进行一次 DC33 的洞察检定来识破该形态是伪装的。"],
  [16,"MM1","侏儒刺客","拳匕（武器）","攻击：近战 1（一个生物）+12 vs. AC 命中：2d6 + 8伤害，若该攻击终止了该侏儒的阴影形态，则为 4d6 + 8伤害。"],
  [17,"MM2","狄摩高根的化身","触手冲击","攻击：近程冲击 3（冲击内所有生物）+27 vs. 强韧 命中：2d8 + 5伤害，以及 10 点持续伤害（豁免终止）。若该狄摩高根的化身对一个已经承受着持续伤害的生物造成持续伤害，则该持续伤害增加 5点。"],
  [18,"MM2","冬狼雪牙","雪风","触发：当一次攻击伤害该冬狼雪牙时。 效果（直觉反应）：该冬狼雪牙变成一道雪旋风。它获得虚体并以一个移动动作快步其速度的格数。在该形态下，该冬狼雪牙只能使用严寒吐息攻击。该冬狼雪牙保持该形态直到它使用严寒吐息或直到它以一个次要动作恢复通常形态。"],
  [19,"MM2","费尔伯格血熊","血熊形态（医疗，变形）","触发：当首次重伤时。 效果（无动作）：该费尔伯格血熊变成一个类人生物与熊的混合体的形态。它恢复它所有的生命值，获得 10点临时生命值，且获得啮咬和爪击攻击。当该费尔伯格血熊再次重伤时，它恢复它的通常形态直到遭遇结束。"],
  [20,"MM3","嚎兽恐怖化身","恐怖暗影（魅惑，心灵）","攻击：近战 1（一个看不见该嚎兽恐怖化身且在该遭遇中还未被支配过的生物）+25 vs. 意志 命中：目标被支配且其随意攻击造成 1d8 额外心灵伤害且对抗意志（豁免终止；目标的该豁免掷骰受到-4减值；如果目标受到光耀伤害该效果便终止）。直到该效果终止，该嚎兽恐怖化身除出游戏。当该效果终止时，该嚎兽恐怖化身出现在目标最近的不被占据的空间。 后续效果：目标晕眩（豁免终止）。"],
  [21,"MM3","胡狼人劫掠者","改变外形（变形）","效果：该胡狼人劫掠者改变其物理形态为一匹中型的胡狼或一个人类直到它再次使用改变外形或直到其生命值降到 0。该生物在其新形态下保持其数据。其衣物、护甲和其他所有物不会改变。要变成一个特定个体的形态，该胡狼人劫掠者必须见过该个体。其他生物可以进行一次 DC26 的洞察检定来识破这两个形态是伪装的。"],
  [22,"MM3","胡狼人欺诈者","改变外形（变形）","效果：该胡狼人欺诈者改变其物理形态为一匹中型的胡狼或一个人类直到它再次使用改变外形或直到其生命值降到 0。该生物在其新形态下保持其数据。其衣物、护甲和其他所有物不会改变。要变成一个特定个体的形态，该胡狼人欺诈者必须见过该个体。其他生物可以进行一次 DC26 的洞察检定来识破这两个形态是伪装的。"],
  [23,"MM3","胡狼人亡命徒","改变外形（变形）","效果：该胡狼人亡命徒改变其物理形态为一匹中型的胡狼或一个人类直到它再次使用改变外形或直到其生命值降到 0。该生物在其新形态下保持其数据。其衣物、护甲和其他所有物不会改变。要变成一个特定个体的形态，该胡狼人亡命徒必须见过该个体。其他生物可以进行一次 DC26 的洞察检定来识破这两个形态是伪装的。"],
  [24,"MM3","激情魔","改变外形（变形）","效果：该激情魔改变其物理形态为一个中型类人生物直到它发动攻击，直到它再次使用改变外形，或直到其生命值降到 0。激情魔在其新形态下保持其数据。它的衣物，盔甲，或是其他的所有物不会改变。要变成一个特定个体的形态，该激情魔必须见过该个体。其他生物可以进行一次 DC36 的洞察检定来识破该形态是伪装的。"],
  [25,"MM3","凯丰之密使","欺诈面纱（幻术）","效果：该凯丰之密使可以伪装其自身为任何中型或小型的类人生物。一个生物进行一次 DC40 的洞察检定成功可以看穿该幻术。"],
  [26,"MM3","罗丝","蜘蛛神后形态（恐惧，变形）","触发：罗丝的生命值降到 0。 攻击（无动作）：近程爆发 10（爆发内所有敌人）+36 vs. 意志 命中：目标震慑并获得 20 点全伤害易伤（豁免终止两者）。 后续效果：罗丝推动目标其速度的格数，且目标晕眩直到其下回合结束。 效果：罗丝改变为蜘蛛神后形态直到遭遇结束。在蜘蛛神后形态下，她获得新的威能且不能使用她先前形态下的威能。"],
  [27,"MM3","罗丝的化身","改变外形（变形）","效果：该罗丝的化身改变其物理形态为一个中型的卓尔直到它再次使用改变外形或直到它的生命值降到 0。该生物在其新形态下保持其数据。其衣物、护甲和其他所有物不会改变。要变成一个特定个体的形态，该罗丝的化身必须见过该个体。其他生物可以进行一次 DC43的洞察检定来识破该形态是伪装的。"],
  [28,"MM3","模仿者拟形怪","切换形态（变形）","效果：该模仿者拟形怪呈现下面的一种形态。它不能改变其体型。它保持所选的形态直到它再次使用该威能。 泥型形态：该模仿者拟形怪变成一个泥型怪。当它在该形态下挤过时，它以完整的速度移动而不是一半速度。它不会因挤过而攻击骰受到-5 减值和提供战斗优势。 类人生物形态：该模仿者拟形怪的唬骗检定获得+4加值。此外，它可以使用它杀过的最后一个类人生物所会的所有语言。 物体形态：在该形态下，该模仿者拟形怪拥有 10 点全伤害抗力，处于定身，且不能攻击。此外，一个生物必须进行一次 DC31 的侦查检定成功才能注意到该模仿者拟形怪是一个活体生物。"],
  [29,"MM3","拟形怪衍体","切换形态（变形）","效果：该拟形怪衍体呈现下面的一种形态。它不能改变其体型。它保持所选的形态直到它再次使用该威能。 泥型形态：该拟形怪衍体变成一个泥型怪。当它在该形态下挤过时，它以完整的速度移动而不是一半速度。它不会因挤过而攻击骰受到-5 减值和提供战斗优势。 物体形态：在该形态下，该拟形怪衍体拥有 10 点全伤害抗力，处于定身，且不能攻击。此外，一个生物必须进行一次 DC31 的侦查检定成功才能注意到该拟形怪衍体是一个活体生物。"],
  [30,"MM3","潜伏人催眠师","欺诈面纱（幻术）","效果：该潜伏人催眠师可以伪装其自身为任何中型或小型的类人生物。一个生物进行一次DC26 的洞察检定成功可以看穿该幻术。"],
  [31,"MM3","物体拟形怪","切换形态（变形）","效果：该物体拟形怪呈现下面的一种形态。它不能改变其体型。它保持所选的形态直到它再次使用该威能。 泥型形态：该物体拟形怪变成一个泥型怪。当它在该形态下挤过时，它以完整的速度移动而不是一半速度。它不会因挤过而攻击骰受到-5 减值和提供战斗优势。 物体形态：在该形态下，该物体拟形怪拥有 10 点全伤害抗力，处于定身，且不能攻击。此外，一个生物必须进行一次 DC24 的侦查检定成功才能注意到该物体拟形怪是一个活体生物。"],
];
function parse(i:number,text?:string,freq="随意") {
  const [,source,name,title,raw]=rows[i-1];
  return parseCreature({source,name,id:name,category:"",tags:[],
    sourceText:'<div>生命值 100</div><div class="bg-category">次要动作</div>'+
      '<div class="bold bg-power">'+title+' ✦ '+freq+'</div><div class="description">'+(text??raw)+'</div>'})!.attacks[0];
}
function unit(cid:string,power:AttackOption):Combatant {
  return {cid,name:cid,kind:"monster",size:1,hp:100,maxHp:100,bloodied:50,tempHp:0,conditions:[],
    initResult:10,init:0,surgeValue:25,speed:6,pos:{x:1,y:1},ac:20,fort:17,ref:16,will:19,attacks:[power],currentForm:"原身"};
}
function apply(actor:Combatant,power:AttackOption,choice?:FormChoice){
  const result=previewForm(actor,power,choice);
  if (result.coverage==="partial") throw Error(result.reason);
  return result.next;
}
const full=[1,3,4,5,6,7,8,9,10,15,21,22,23,24,27];
it.each(rows)("原文 #%i %s %s %s",(i,_source,_name,_title,raw)=>{
  const power=parse(i);
  const rule=power.effectSpecs?.find(e=>e.form)?.form;
  if (!full.includes(i)) {
    expect(power.coverage).toBe("partial");
    expect(power.unparsed?.length).toBeTruthy();
    if (![16,17,20].includes(i)) {
      expect(rule?.review?.length).toBeTruthy();
      expect(previewForm(unit("a",power),power).coverage).toBe("partial");
    }
    return;
  }
  expect(power.unparsed).toBeUndefined();
  expect(power.coverage).toBe("fully");
  expect(powerEntry(power,[power]).kind).toBe("form");
  expect(rule?.ends).toEqual(i===24?["attack","reuse","zeroHp"]:["reuse","zeroHp"]);
  expect(!!rule?.requiresSeen).toBe(raw.includes("必须见过"));
  expect(power.effectSpecs?.map(s=>s.kind)).toEqual(["transform"]);
  const actor=unit("a",power),observer=unit("b",power);
  const next=apply(actor,power,{index:0});
  const dc=Number(raw.match(/DC(\d+)/)![1]);
  expect(rule?.insightDC).toBe(dc);
  expect(checkDisguise(next,observer,dc-1)).toMatchObject({success:false,next});
  const checked=checkDisguise(next,observer,dc);
  if (checked.coverage==="partial") throw Error(checked.reason);
  expect(appearanceFor(checked.next,"b")).toBeUndefined();
  expect(appearanceFor(checked.next,"c")).toBeDefined();
  expect(currentForm(checked.next)).toEqual(currentForm(next));
  expect(checkDisguise(next,next,dc).coverage).toBe("partial");
  const again=apply(checked.next,power,{index:0});
  expect(again.effects).toHaveLength(1);
  expect(appearanceFor(again,"b")).toBeDefined();
  expect(endFormOnAttack(again)===again).toBe(i!==24);
  dealDamage(again,100);
  expect(currentForm(again)).toBe("原身");
  expect(next.effects).toHaveLength(1);
});

it("个体需核实目击和限制，外观复制不换装备，不给普通形态强加目击",()=>{
  const p=parse(1),actor=unit("a",p);
  for (const seen of [false,undefined]) expect(previewForm(actor,p,{individual:"乙",seen,eligible:true})).toMatchObject({coverage:"partial",reason:expect.stringContaining("见过")});
  expect(previewForm(actor,p,{individual:"乙",seen:true}).coverage).toBe("partial");
  const next=apply(actor,p,{individual:"乙",seen:true,eligible:true});
  expect(appearanceFor(next,"b")).toMatchObject({individual:"乙",equipment:"appearance",option:{name:"类人生物",size:"中型"}});
  expect(parse(5).effectSpecs![0].form?.options).toEqual([{size:"中型",name:"类人生物",restriction:"老年或年轻的女性"}]);
  expect(parse(10).effectSpecs![0].form?.options.map(o=>o.name)).toEqual(["精灵","半精灵","雅灵","人类"]);
  expect(apply(actor,p).effects).toHaveLength(1);
});

it.each([25,30])("无期限的幻术 #%i 需确认手动管理，不能冒充物理形态",i=>{
  const p=parse(i),actor=unit("a",p);
  expect(p.effectSpecs![0].form?.options.map(o=>o.size)).toEqual(["中型","小型"]);
  expect(previewForm(actor,p,{index:1}).coverage).toBe("partial");
  const next=apply(actor,p,{index:1,manualDuration:true});
  expect(currentForm(next)).toBe("原身");
  expect(appearanceFor(next,"b")?.option.size).toBe("小型");
  expect(checkDisguise(next,unit("b",p),i===25?40:26)).toMatchObject({success:true});
});

it("形态前提按实例核对，复用换形不叠加，充能与效果共用撤回",()=>{
  const p=parse(23,undefined,"充能 5 6"),actor=unit("a",p);
  const blade=parse(23,"前提：该胡狼人亡命徒必须处于人类形态。攻击：近战 1（一个生物）+8 vs. AC 命中：4d4 + 4伤害。");
  expect(p.effectSpecs![0].form).toMatchObject({keepStats:true,equipment:"unchanged"});
  expect(previewForm(actor,p).coverage).toBe("partial");
  const first=apply(actor,p,{index:0});
  expect(currentForm(first)).toBe("胡狼");
  expect(checkRequirements(first,blade).unmet).toHaveLength(1);
  const before={before:{}} as UndoUnit;
  const payment=beginPowerUse(new PowerDeclarations(),{},first,p,1,true,()=>snapshotBefore(before,[first],"a"));
  if (payment.status!=="accepted") throw Error("应可宣告");
  const second={...apply(first,p,{index:1}),powerUses:paidUses(first.powerUses,payment)};
  expect(checkRequirements(second,blade)).toEqual({unknown:[],unmet:[]});
  expect(powerPayment(p,second.powerUses).status).toBe("exhausted");
  const charge=tasks(second,2).find(t=>t.kind==="charge")!;
  expect(powerPayment(p,settleTask(second,2,charge,"充能成功").powerUses).status).toBe("accepted");
  expect(restoreCombatants([second],new Map(Object.entries(before.before)),new Map())[0]).toEqual(first);
  const limited=parse(23,undefined,"遭遇");
  expect(powerPayment(limited,{[limited.key]:1}).status).toBe("exhausted");
});

function boundary(actor:Combatant,at:"start"|"end",face:number) {
  const plan=planBoundary({turnOrder:[actor.cid],turnIndex:0,round:1,combatants:[actor],mapCols:8,mapRows:8,
    obstacles:new Set(),zones:[],settings:{auto:defaultAuto(),manualMode:false}},at);
  if (plan?.kind!=="ready") throw Error("缺少可执行的回合边界");
  return applyBoundary(plan,1,(key,mod=0)=>({...saveRoll(key,mod),value:face,total:face+mod})).combatants[0];
}
// 以下为白名单原文的规则变体，仅验证组合，不计入原卡回流。
it("只切换明确给出的攻防，保留其他修正并在期限结束后还原",()=>{
  const raw=rows[20][4].split("。")[0]+"。在胡狼形态下，它的AC为23，攻击加值为+11。在人类形态下，它的反射获得+2加值。";
  const p=parse(21,raw);
  const actor=unit("a",p);
  actor.attacks.push(parse(16),parse(17));
  actor.effects=[{kind:"buff",label:"原有",atkMods:2}];
  const wolf=apply(actor,p,{index:0});
  const human=apply(wolf,p,{index:1});
  expect(initialAttackBonus(actor.attacks[2],wolf)).toBe(11);
  expect(initialAttackBonus(actor.attacks[2],human)).toBe(27);
  expect(effectiveStatsOf(wolf,initialAttackBonus(actor.attacks[1],wolf))).toMatchObject({attack:{effective:13},ac:{effective:23},ref:{effective:16}});
  expect(effectiveStatsOf(human,12)).toMatchObject({attack:{effective:14},ac:{effective:20},ref:{effective:18}});
  expect(previewForm(unit("a",p),p,{index:0}).coverage).toBe("partial");
});
it("未知期限、错误复用引用、未知检定与未识别的形态附效均不得自动生效",()=>{
  const raw=rows[2][4];
  for (const body of [raw.replace("DC32","DC未知"),raw.replace("再次使用改变形态","再次使用其他威能"),
    raw+"在该形态下，它的AC等同于目标的AC。",raw.replace("必须见过","必须击败")]){
    const p=parse(3,body);
    expect(p.coverage).toBe("partial");
    expect(previewForm(unit("a",p),p).coverage).toBe("partial");
  }
});
it("仅在明确由发动攻击结束对应形态时替换伤害，保留原始形态事实",()=>{
  const p=parse(24,rows[23][4].replace("中型类人生物","阴影形态"));
  const blade=parse(16),actor=unit("a",p),target=unit("b",blade);
  const source=apply(actor,p);
  const ctx={combatants:[source,target],obstacles:new Set<string>()};
  expect(chooseHitDamage(blade,source,target,ctx).expr).toBe("4d6+8");
  expect(chooseHitDamage(blade,{...actor,currentForm:"阴影形态"},target,ctx).coverage).toBe("partial");
  expect(currentForm(endFormOnAttack(source))).toBe("原身");
  expect(currentForm(source)).toBe("阴影");
});
it("下回合、遭遇和豁免期限沿用现有结算",()=>{
  const make=(duration:string)=>{
    const p=parse(3,rows[2][4].split("直到")[0]+duration+"。");
    return apply(unit("a",p),p);
  };
  expect(currentForm(boundary(make("直到其下回合开始"),"start",9))).toBe("原身");
  expect(currentForm(endEncounterEffects(make("直到遭遇结束")))).toBe("原身");
  const save=make("（豁免终止）");
  expect(currentForm(boundary(save,"end",9))).toBe("类人生物");
  expect(currentForm(boundary(save,"end",10))).toBe("原身");
  expect(currentForm(settleTask(save,1,tasks(save,1).find(t=>t.kind==="effectSave")!,"成功"))).toBe("原身");
});
