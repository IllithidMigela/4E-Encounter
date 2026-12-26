import { augmentChoices } from "./augment";
import { parseMissClause } from "../monsterParse";
import { splitAttackSpecs } from "./resolve";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Entry } from "../4ebuild/data/types";
import type { GlanceData } from "../4ebuild/overview/derive";
import { abilityChoices, encounterPower,itemPowers,pcPowerHasAttack, pcPowerToAttack, weaponChoices } from "./pcPower";

const glance = {
  halfLevel: 5,
  mods: { str: 4, dex: 3, con: 2, int: 1, wis: 5, cha: 6 },
  attacks: [
    { ability: "str", total: 9 },
    { ability: "dex", total: 8 },
    { ability: "int", total: 6 },
    { ability: "wis", total: 10 },
    { ability: "cha", total: 11 },
  ],
  damages: [
    { ability: "str", dice: "1d10", total: 4 },
    { ability: "dex", dice: "1d8", total: 3 },
    { ability: "int", dice: "1d6", total: 1 },
    { ability: "wis", dice: "1d8", total: 5 },
    { ability: "cha", dice: "1d8", total: 6 },
  ],
  enhanceOf: () => 0,
} as unknown as GlanceData;

function power(actionType: string, attack: string, hit: string, extra = ""): Entry {
  return {
    id: `test:${actionType}:${attack}`,
    name: "测试威能",
    actionType,
    range: "近战1",
    usageZh: "随意",
    powerKind: "attack",
    details: `<table class=details><tbody><tr><th>目标：</th><td>一个生物</td></tr>${extra}<tr><th>攻击：</th><td>${attack}</td></tr><tr><th>命中：</th><td>${hit}</td></tr></tbody></table>`,
  } as Entry;
}

describe("pcPowerToAttack 动作类型", () => {
  it("灵气保留原文，不写入旧阶段标注",()=>{
    const aura = pcPowerToAttack(power("灵气","力量 vs. AC","目标倒地。"),glance);
    expect(aura).toMatchObject({kind:"aura",effectText:expect.stringContaining("倒地")});
    expect(aura).not.toHaveProperty("effectSpecs");
  });
  it.each([
    ["标准动作", "standard"],
    ["标准", "standard"],
    ["移动动作", "move"],
    ["次要动作", "minor"],
    ["自由动作", "free"],
    ["即时中断", "immediate"],
    ["即时反应", "immediate"],
    ["即使中断", "immediate"],
    ["标准反应", "immediate"],
    ["借机动作", "immediate"],
    ["无动作", "none"],
    ["攻击招数<br>&nbsp;&nbsp;标准动作", "standard"],
  ] as const)("%s → %s", (actionType, kind) => {
    const result = pcPowerToAttack(power(actionType, "力量 vs. AC", "1[W] + 力量调整值的伤害"), glance);
    expect(result).toMatchObject({ kind, attack: 9, defense: "ac", damageExpr: "1d10 + 4" });
  });

  it("无攻击行的辅助威能不进入攻击流程", () => {
    const p = power("次要动作", "", "");
    p.details = "<table class=details><tbody><tr><th>效果：</th><td>你获得+2防御加值。</td></tr></tbody></table>";
    expect(pcPowerHasAttack(p)).toBe(false);
    expect(pcPowerToAttack(p, glance)).toBeNull();
  });
});

describe("pcPowerToAttack 真实威能格式", () => {
  it("即时反应保留触发条件，并解析多属性攻击与伤害", () => {
    const p = power(
      "即时反应",
      "魅力、力量或感知 vs. 意志",
      "1[W] + 魅力、力量或感知调整值的伤害。",
      "<tr><th>触发：</th><td>一个敌人命中你的盟友</td></tr>",
    );
    const result = pcPowerToAttack(p, glance);
    expect(pcPowerHasAttack(p)).toBe(true);
    expect(result).toMatchObject({
      kind: "immediate",
      attack: 11,
      defense: "will",
      damageExpr: "1d8 + 6",
      trigger: "一个敌人命中你的盟友",
    });
    expect(result?.effectText).toContain("触发：一个敌人命中你的盟友");
  });

  it("多属性攻击线上的固定加值计入攻加", () => {
    const result = pcPowerToAttack(power(
      "即时反应",
      "智力，感知或魅力 + 6 vs. 强韧",
      "2d12 + 智力，感知或魅力调整值的心灵伤害。",
    ), glance);
    expect(result).toMatchObject({ attack: 12, defense: "fort", damageExpr: "2d12 + 1", damageType: "psychic" });
  });

  it("无动作攻击不误算为标准/自由动作，并支持带括号的多属性伤害", () => {
    const result = pcPowerToAttack(power(
      "无动作",
      "力量（投掷武器）或敏捷 vs. AC",
      "3[W] + 力量（投掷武器）或敏捷调整的伤害",
      "<tr><th>触发：</th><td>你掷先攻</td></tr><tr><th>要求：</th><td>你必须持用武器</td></tr>",
    ), glance);
    expect(result).toMatchObject({ kind: "none", attack: 9, damageExpr: "3d10 + 4", trigger: "你掷先攻" });
    expect(result?.effectText).toContain("要求：你必须持用武器");
  });

  it("完整威能库可转换攻击均产生有限攻加、已展开的伤害骰和正确即时动作", () => {
    const list = JSON.parse(readFileSync(new URL("../../public/data/categories/power.json", import.meta.url), "utf8")) as Entry[];
    const bad: string[] = [];
    let scanned = 0;
    for (const p of list) {
      if (!pcPowerHasAttack(p)) continue;
      scanned += 1;
      const result = pcPowerToAttack(p, glance);
      if (!result || !Number.isFinite(result.attack)) bad.push(`${p.name}：攻加 ${result?.attack}`);
      if (result && /\[W\]|力量|敏捷|体质|智力|感知|魅力/.test(result.damageExpr)) {
        bad.push(`${p.name}：伤害式 ${result.damageExpr}`);
      }
      if (result && /^(?:即时|即使)(?:中断|反应)$/.test(p.actionType ?? "") && result.kind !== "immediate") {
        bad.push(`${p.name}：${p.actionType} → ${result.kind}`);
      }
    }
    expect(scanned).toBeGreaterThan(4000);
    expect(bad.slice(0, 30)).toEqual([]);
  });
});

describe("遭遇速览威能",()=>{
  const library=(name:string)=>new Map((JSON.parse(readFileSync(new URL("../../public/data/categories/"+name+".json",import.meta.url),"utf8")) as Entry[]).map(e=>[e.id,e]));
  const powers=library("power"),items=library("equipment");
  it("等级伤害只替换骰式，状态与期限独立保留",()=>{
    const ray=powers.get("冷冻射线 Ray of Frost")!;
    expect(ray.source).toBe("PH");
    for(const level of [20,21,30]){
      expect(pcPowerHasAttack(ray,level)).toBe(true);
      const a=encounterPower(ray,{...glance,characterLevel:level},[]);
      expect(a.damageExpr).toBe(level<21?"1d6+1":"2d6+1");
      expect(a.damageType).toBe("cold");
      expect(a.hit).toContain("目标迟缓直到你下一回合结束");
      expect(a.effectText).toContain("21级");
      expect(splitAttackSpecs(a.effectSpecs!).missSpecs).toEqual([]);
    }
    const other=power("标准动作","敏捷 vs. 反射","1d8雷鸣伤害，且目标虚弱直到你下一回合结束<br>11级：2d8雷鸣伤害。");
    expect(encounterPower(other,{...glance,characterLevel:11},[])).toMatchObject({damageExpr:"2d8",damageType:"thunder",hit:expect.stringContaining("虚弱")});
  });
  it("等级伤害条件不明、等级缺失或非法时交 DM",()=>{
    const ray=powers.get("冷冻射线 Ray of Frost")!;
    for(const level of [undefined,0,20.5,31,NaN]){
      expect(pcPowerHasAttack(ray,level)).toBe(false);
      expect(encounterPower(ray,{...glance,characterLevel:level},[])).toMatchObject({attack:null,damageExpr:"",primary:{levelDamage:true}});
    }
    for(const replacement of ["若目标重伤，2d6","2d6火焰伤害，且目标倒地。","2d6 + 感知调整值的寒冰伤害。"]){
      const p={...ray,details:ray.details!.replace(/21级：[^<]+/,"21级："+replacement)};
      expect(pcPowerToAttack(p,{...glance,characterLevel:21})).toBeNull();
    }
  });
  it("按攻击方式分别读取面板和武器骰，共用原卡次数，复杂双持交 DM",()=>{
    const p=powers.get("毁灭之路 Path of Destruction")!;
    expect(pcPowerToAttack(p,glance)).toBeNull();
    const [near,far]=weaponChoices(p,glance,[]);
    expect(near).toMatchObject({key:"pcp-"+p.id,attack:9,range:"近战1",defense:"ac"});
    expect(far).toMatchObject({key:near.key,attack:8,range:"远程10",defense:"ac"});
    expect([near.damageExpr,far.damageExpr]).toEqual(["2d10+4","2d8+3"]);
    expect(far.primary?.onHit).toBeUndefined();
    const dual=powers.get("钢铁爆发 Eruption of Steel")!;
    expect(weaponChoices(dual,glance,[])).toEqual([]);
    expect(encounterPower(dual,glance,[])).toMatchObject({attack:null,coverage:"manual",primary:{}});
  });
  it("固定属性即使命中栏简化为基础骰式也不能临场重选",()=>{
    const blast=powers.get("魔能爆 Eldritch Blast")!;
    const simple={...blast,details:blast.details!.replace(/<br>21级：[^<]*/,"")};
    for(const p of [blast,simple,powers.get("魔能击 Eldritch Strike")!]){
      expect(abilityChoices(p,glance,[])).toEqual([]);
      expect(encounterPower(p,glance,[])).toMatchObject({attack:null,coverage:"manual",primary:{fixedAbility:true}});
    }
  });
  it("双属性主攻只锁定本段，保留原文，配对不明时交 DM",()=>{
    const p=powers.get("双月之触 Touch of the Two Moons")!;
    const options=abilityChoices(p,glance,[]);
    expect(options.map(a=>[a.attack,a.defense,a.damageExpr,a.halfDamageOnMiss])).toEqual([
      [11,"fort","4d10+6",true],[7,"fort","4d10+2",true]
    ]);
    for(const a of options){
      expect(a.primary).toEqual({});
      expect(a.effectText).toContain("次攻击");
      expect(a.effectSpecs).toEqual([]);
    }
    const lance=powers.get("暗影长枪 Shadow Lance")!;
    expect(abilityChoices(lance,glance,[]).map(a=>[a.damageType,a.damageExpr,a.effectSpecs])).toEqual([
      ["necrotic","2d10+1",[]],["necrotic","2d10+6",[]]
    ]);
    for(const replacement of ["智力或体质调整值","智力调整值"]){
      const bad={...lance,details:lance.details!.replace("智力或魅力调整值",replacement)};
      expect(abilityChoices(bad,glance,[])).toEqual([]);
      expect(encounterPower(bad,glance,[])).toMatchObject({attack:null,coverage:"manual",primary:{}});
    }
  });
  it("不以次攻击的角色属性代替野兽主攻击，未选属性保留原文交 DM",()=>{
    for(const id of ["强力冲锋 Primal Rampage","双月之触 Touch of the Two Moons"]){
      const p=powers.get(id)!;
      expect(pcPowerHasAttack(p)).toBe(false);
      expect(encounterPower(p,glance,[])).toMatchObject({attack:null,coverage:"manual",primary:{}});
      expect(encounterPower(p,glance,[]).effectText).toContain("主攻击");
    }
  });
  it("分表的普通攻击栏属于次段，主次分别读取属性与骰式",()=>{
    const p=powers.get("力场球 Force Orb")!;
    const main=encounterPower(p,glance,[]);
    expect(main).toMatchObject({attack:6,defense:"ref",target:"一个生物",damageType:"force"});
    expect(main.damageExpr.replace(/\s/g,"")).toBe("2d8+1");
    expect(main.primary?.onHit).toMatchObject({radius:1,attack:{kind:"none",attack:6,defense:"ref",secondaryOf:main.key}});
    expect(main.primary?.onHit?.attack.damageExpr.replace(/\s/g,"")).toBe("1d10+1");
    expect(main.primary?.onHit?.attack.freq).toBeUndefined();
    const conditional={...p,details:p.details!.replace("且你进行次攻击","若目标重伤，你进行次攻击")};
    expect(encounterPower(conditional,glance,[]).primary?.onHit).toBeUndefined();
  });
  it("效果栏、延后触发和次段命中不并入主段",()=>{
    const shot=powers.get("暴雷击 Thundering Shot")!;
    expect(pcPowerHasAttack(shot)).toBe(true);
    const main=encounterPower(shot,glance,[]);
    expect(main.damageExpr.replace(/\s/g,"")).toBe("2d8+5");
    expect(main).toMatchObject({attack:10,defense:"ac",damageType:"thunder",target:"一个生物"});
    expect(main.primary?.onHit).toBeUndefined();
    expect(main.effectText).toContain("豁免终止所有");
    expect(main.effectSpecs?.some(s=>s.kind==="condition")).toBe(false);
    const stance=encounterPower(powers.get("钢铁协同打击 Steel Unity Strike")!,glance,[]);
    expect(stance.trigger).toBeUndefined();
    expect(stance.halfDamageOnMiss).toBe(true);
    expect(stance.effectText).toContain("触发");
    expect(stance.primary?.onHit).toBeUndefined();
    const later=encounterPower(powers.get("钢铁旋风 Adamantine Hurricane")!,glance,[]);
    expect(later.halfDamageOnMiss).toBeUndefined();
    expect(later.miss).toBeUndefined();
  });
  it("失手半伤不带命中附效，保留失手附效和原文",()=>{
    const ray=encounterPower(powers.get("衰弱射线 Ray of Enfeeblement")!,glance,[]);
    expect(ray.halfDamageOnMiss).toBe(true);
    expect(splitAttackSpecs(ray.effectSpecs!).missSpecs).toEqual([]);
    const stars=encounterPower(powers.get("十三凶星 Thirteen Baleful Stars")!,glance,[]);
    expect(stars.miss).toContain("伤害减半，同时目标晕眩");
    const {hitSpecs,missSpecs}=splitAttackSpecs(stars.effectSpecs!);
    expect(hitSpecs.map(s=>s.raw).join()).toContain("震慑");
    expect(missSpecs.map(s=>s.raw).join()).toContain("晕眩");
    expect(missSpecs.map(s=>s.raw).join()).not.toContain("震慑");
    for(const text of ["若目标重伤，则受到一半伤害。","不受到一半伤害","一半伤害改为全部伤害"])
      expect(parseMissClause(text)).toEqual({half:false,rest:text});
  });
  const chain={...pcPowerToAttack(powers.get("双武器攻击 Dual Weapon Attack")!,glance)!,key:"basic-melee",range:"近战2"};
  it("眼镜蛇打击各档独立选择目标和效果，共享使用次数",()=>{
    const p=powers.get("眼镜蛇打击 Vicious Cobra Strike")!;
    const [base,one,two]=augmentChoices(p).map(v=>encounterPower(v,glance,[chain]));
    expect(base.range).toBe("近战2");
    expect(base.effectText).not.toContain("邻近目标");
    expect(one.effectText).toContain("邻近目标");
    expect(one.effectText).not.toContain("同上");
    expect(two.range).toBe("近程爆发1");
    expect(two.target).toContain("敌人");
    expect(two.effectText).not.toContain("邻近目标");
    expect(two.attack).toBe(base.attack);
    expect(two.key).toBe(base.key);
    expect(two.name).toContain("强化2");
  });
  it("扫描威能库，包括粗体表格标题，每档可独立转换",()=>{
    let count=0;
    for(const p of powers.values()){
      const variants=augmentChoices(p);
      if(variants.length) count++;
      for(const v of variants) expect(encounterPower(v,glance,[chain]).name).toBe(v.name);
    }
    expect(count).toBeGreaterThan(225);
  });
  const use=(id:string)=>encounterPower(powers.get(id)!,glance,[chain]);
  it("双武器攻击沿用副手数值并保留威能身份",()=>{
    const off={...chain,key:"basic-offhand",attack:18,damageExpr:"2d4+13"};
    const p=powers.get("双武器攻击 Dual Weapon Attack")!;
    expect(encounterPower(p,glance,[chain,off])).toMatchObject({key:"pcp-"+p.id,attack:18,damageExpr:"2d4+13",range:"近战2"});
  });
  it("辉煌手套只增强对意志的法术，合并为单一骰式",()=>{
    const staff={...glance,attacks:[{ability:"int",total:15}],damages:[{ability:"int",total:12,dice:""}]} as GlanceData;
    const spell=(def:string)=>encounterPower(power("标准动作","智力 vs. "+def,"1d8 + 智力调整值伤害"),staff,[],["辉煌手套"]);
    expect(spell("意志")).toMatchObject({attack:15,damageExpr:"1d8+14"});
    expect(spell("反射").damageExpr.replaceAll(" ","")).toBe("1d8+12");
  });
  it("武器射程取刺链触及，不改变固定近战1",()=>{
    expect(use("双武器攻击 Dual Weapon Attack").range).toBe("近战2");
    expect(use("强力打击 Power Strike")).toMatchObject({attack:null,range:"近战2"});
    expect(use("精神之矛 Mind Spike").range).toBe("近战1");
  });
  it("自身防御、嵌套攻击、召唤指令分别处理",()=>{
    expect(use("护盾术 Shield")).toMatchObject({attack:null,range:"自身",kind:"immediate"});
    expect(use("海市蜃楼 Mirage Arcana")).toMatchObject({range:"区域10爆发2",defense:"will",attack:6});
    expect(use("召唤熔岩兽 Summon Magma Beast").attack).toBeNull();
  });
  it("多项魔法物品分开计次，被动特性不生成威能",()=>{
    const options=(name:string)=>itemPowers([...items.values()].find(p=>p.name===name)!,powers);
    const actions=options("力场武器");
    expect(actions.map(p=>p.usageZh)).toEqual(["随意","每日"]);
    expect(new Set(actions.map(p=>p.id)).size).toBe(2);
    expect(options("辉煌手套")).toHaveLength(0);
    expect(options("探索者之灯")).toHaveLength(3);
    expect(options("野法师手套").map(p=>p.range)).toEqual(["远程5","远程2"]);
  });
});
