// DDI 中文资料库怪物转换回归测试（scripts/import-ddi.mjs）
// 用两段代表性的 DDI 正文（F 格式：p.flavor 属性区；T 格式：table.bodytable + h2 分区 + 标签行）
// 验证：能转换为本工程 wiki 属性块并被 parseCreature 解析；书目/身份字段正确；分段/攻击/频率/灵气可识别。
import { describe, expect, it } from "vitest";
import { convertMonster, splitBooks, classifyMeta, parsePowerBody, normMonsterName, stripTrailingParen, sameCr } from "../scripts/import-ddi.mjs";
import { parseCreature, parseMonsterLibrary, matchEffectSentence } from "./monsterParse";

// ---------- F 格式（新式：属性区为 p.flavor，能力头为 flavor alt） ----------
const F_HTML = `<h1 class=monster>Test Fey Warrior<br><span class=type>Medium fey humanoid , 精灵</span><br><span class=level>Level 1 精英 蛮战<span class=xp> XP 200</span></span> </h1> <p class=flavor><b>先攻</b> +2 <b>Senses</b> 侦查 +3; 昏暗视觉<br><b>HP</b> 30; <b>重伤</b> 15<br><b>AC</b> 15; <b>强韧</b> 13, <b>反射</b> 15, <b>意志</b> 13<br><b>抗力</b> 5 火焰<br><b>豁免检定</b> +2<br><b>速度</b> 6, fly 6</p><p class='flavor alt'>(⚔) <b>长剑</b> (标准, 随意) ✦ <b>武器</b></p><p class=flavorIndent>近战 1 (一个生物); +7 vs. AC; 1d8 + 4 伤害. Miss: 一半 伤害. </p><p class='flavor alt'>ᗕ <b>狂怒冲击</b> (标准, 充能 ⚄⚅) ✦ <b>武器</b></p><p class=flavorIndent>近程 冲击 3; +7 vs. 反射; 2d6 + 3 伤害, 和 the 目标 is knocked 倒地. </p><p class='flavor alt'> <b>Fey Step</b> (移动; 遭遇)</p><p class=flavorIndent>The warrior teleports 5 格.</p><p class='flavor alt'><b>阵营</b> Evil <b> 语言</b> Common, Elven</p><p class=flavor><b>力量</b> 14 (+2) <b>敏捷</b> 18 (+4)</p>`;

const F_ROW = {
  id: "monster9998",
  name: "Test Fey Warrior",
  level: 1,
  role: "蛮战",
  group: "精英",
  size: "中型",
  type: "精灵, 妖精界, 类人生物",
  bookRaw: "TestBook, MM",
};

describe("DDI 导入：F 格式转换", () => {
  const { entry } = convertMonster(F_ROW, F_HTML) as any;
  const stats = parseCreature(entry);

  it("身份与书目：id=名称[首本书]，books 保留全部书目", () => {
    expect(entry.id).toBe("Test Fey Warrior [TestBook]");
    expect(entry.name).toBe("Test Fey Warrior");
    expect(entry.source).toBe("TestBook");
    expect(entry.books).toEqual(["TestBook", "MM"]);
    expect(entry.ddiId).toBe("monster9998");
    expect(entry.level).toBe("1");
    expect(entry["specialty-role"]).toBe("精英");
    expect(entry.role).toBe("蛮战");
  });

  it("属性：HP/防御/先攻/速度/抗力/飞行/豁免均可解析", () => {
    expect(stats).not.toBeNull();
    const s = stats!;
    expect(s.maxHp).toBe(30);
    expect(s.bloodied).toBe(15);
    expect(s.ac).toBe(15);
    expect(s.fort).toBe(13);
    expect(s.ref).toBe(15);
    expect(s.will).toBe(13);
    expect(s.init).toBe(2);
    expect(s.speed).toBe(6);
    expect(s.movementModes?.fly).toBe(true);
    expect(s.resistances?.fire).toBe(5);
  });

  it("攻击：近战加值/防御/伤害与失手半伤", () => {
    const sword = stats!.attacks.find((a) => a.name.startsWith("长剑"));
    expect(sword).toBeTruthy();
    expect(sword!.attack).toBe(7);
    expect(sword!.defense).toBe("ac");
    expect(sword!.range).toBe("近战1");
    expect(sword!.damageExpr).toBe("1d8+4");
    expect(sword!.freq).toBe("随意");
    expect(sword!.halfDamageOnMiss).toBe(true);
  });

  it("攻击：近程冲击射程、充能频率、倒地效果", () => {
    const rush = stats!.attacks.find((a) => a.name.startsWith("狂怒冲击"));
    expect(rush).toBeTruthy();
    expect(rush!.attack).toBe(7);
    expect(rush!.defense).toBe("ref");
    expect(rush!.range).toBe("近程冲击3");
    expect(rush!.damageExpr).toBe("2d6+3");
    expect(rush!.kind).toBe("standard");
    expect(rush!.freq).toContain("充能");
    expect(JSON.stringify(rush!.effectSpecs ?? [])).toMatch(/倒地|prone/);
  });
});

// ---------- T 格式（旧式：table.bodytable + h2 分区 + 标签行） ----------
const T_HTML = `<h1 class=monster>Test Goblin Lurker<br><span class=type>Small natural humanoid</span><br><span class=level>Level 2 游击<span class=xp> XP 125</span></span></h1><table class=bodytable><tr><td><b>HP</b> 34; <b>重伤</b> 17<td class=rightalign><b>先攻</b> +6<tr><td><b>AC</b> 16, <b>强韧</b> 13, <b>反射</b> 15, <b>意志</b> 12<td class=rightalign><b>侦查</b>+2<tr><td><b>速度</b> 6<td class=rightalign>Darkvision<tr><td colspan=2><b>免疫</b> 毒素<tr><td colspan=2></table><h2>Traits</h2><p class='flavor alt'>☼ <b>Shroud</b> ✦ <b>灵气</b> 2</p><p class=flavorIndent>任何 敌人 in the 灵气 takes 2 毒素 伤害.</p><h2>标准 Actions</h2><p class='flavor alt'>(⚔) <b>Dagger</b> (标准, 随意) ✦ <b>武器</b></p><p class=flavorIndent><i>攻击:</i> 近战 1 (一个生物); +8 vs. AC</p><p class=flavorIndent><i>命中:</i> 1d4 + 4 伤害.</p><p class='flavor alt'>⚔ <b>Dart</b> (标准, 充能 ⚄⚅) ✦ <b>武器</b></p><p class=flavorIndent><i>攻击:</i> 远程 10/20 (一个生物); +8 vs. AC</p><p class=flavorIndent><i>命中:</i> 1d6 + 3 伤害.</p><p class=flavorIndent><i>失手:</i> 一半 伤害.</p><h2>Triggered Actions</h2><p class='flavor alt'>ᗕ <b>Trip</b> ✦ <b>随意</b></p><p class=flavorIndent><i>触发:</i> 一个 敌人 enters 临近.</p><p class=flavorIndent><i>效果 (自由 Action):</i> The 目标 falls 倒地.</p><p class='flavor alt'><b>力量</b> 10 (+0) <b>敏捷</b> 16 (+3)</p><p class=publishedIn>Published in TestBook, page(s) 1.</p>`;

const T_ROW = {
  id: "monster9999",
  name: "Test Goblin Lurker",
  level: 2,
  role: "游击",
  group: "普通",
  size: "小型",
  type: "类人生物, 自然界, 地精",
  bookRaw: "TestBook",
};

describe("DDI 导入：T 格式转换", () => {
  const { entry } = convertMonster(T_ROW, T_HTML) as any;
  const stats = parseCreature(entry);

  it("属性：表格行解析 + 速度行右侧感官词归位", () => {
    expect(stats).not.toBeNull();
    const s = stats!;
    expect(s.maxHp).toBe(34);
    expect(s.ac).toBe(16);
    expect(s.init).toBe(6);
    expect(s.speed).toBe(6);
    expect(entry.sourceText).toMatch(/''侦查'' \+2/);
    expect(entry.sourceText).toContain("Darkvision");
    expect(entry.sourceText).not.toMatch(/''速度'' 6，.*Darkvision/);
    expect(entry.sourceText).toMatch(/''免疫'' 毒素/);
  });

  it("灵气：频率/射程为灵气2，效果保留原文", () => {
    const aura = stats!.attacks.find((a) => a.name === "Shroud");
    expect(aura).toBeTruthy();
    expect(aura!.kind).toBe("aura");
    expect(aura!.range).toBe("灵气2");
    expect(aura!.effectText).toContain("毒素");
  });

  it("攻击与失手：远程射程、充能频率、失手半伤", () => {
    const dagger = stats!.attacks.find((a) => a.name.startsWith("Dagger"));
    const dart = stats!.attacks.find((a) => a.name.startsWith("Dart"));
    expect(dagger!.attack).toBe(8);
    expect(dagger!.range).toBe("近战1");
    expect(dagger!.damageExpr).toBe("1d4+4");
    expect(dart!.range).toBe("远程10/20");
    expect(dart!.freq).toContain("充能");
    expect(dart!.halfDamageOnMiss).toBe(true);
  });

  it("触发动作：触发条件与效果分段", () => {
    const trip = stats!.attacks.find((a) => a.name === "Trip");
    expect(trip).toBeTruthy();
    expect(trip!.kind).toBe("immediate");
    expect(trip!.trigger).toContain("临近");
    expect(JSON.stringify(trip!.effectSpecs ?? [])).toMatch(/倒地|prone/);
  });
});

describe("DDI 元数据与标签归一", () => {
  it("splitBooks 拆分并去重书目", () => {
    expect(splitBooks("MM, Dun177，MM")).toEqual(["MM", "Dun177"]);
  });

  it("classifyMeta：界域归一（妖精界→精界）、类别/关键词分开、首领标记", () => {
    const m = classifyMeta({
      size: "中型",
      role: "蛮战, 首领",
      group: "精英",
      type: "精灵, 妖精界, 类人生物, 不死",
    } as any);
    expect(m.origin).toBe("精界");
    expect(m.category).toBe("类人生物");
    expect(m.keywords).toEqual(expect.arrayContaining(["精灵", "不死"]));
    expect(m.role).toBe("蛮战（头目）");
    expect(m.tier).toBe("精英");
  });

  it("分段标签：命中/失手/效果/触发 逐行识别", () => {
    const segs = parsePowerBody([
      "<i>触发:</i> 一个 敌人 moves away.",
      "<i>效果 (自由 Action):</i> The 目标 falls 倒地.",
    ]);
    expect(segs.map((s: any) => s.kind)).toEqual(["trigger", "effect"]);
    expect(segs[1].timing).toBe("自由 Action");
  });

  it("parseMonsterLibrary 透传书目字段（供界面按书目区分同名怪物）", () => {
    const { entry } = convertMonster(F_ROW, F_HTML) as any;
    // 与 parseCreature 同源：id/source/books 写入 CombatantStats
    const list = parseMonsterLibrary([entry as any]);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe("Test Fey Warrior [TestBook]");
    expect(list[0].source).toBe("TestBook");
    expect(list[0].books).toEqual(["TestBook", "MM"]);
  });

  it("同名不同书：id/身份互不冲突（不同 primaryBook 生成不同 id）", () => {
    const a = convertMonster({ ...T_ROW, name: "Mordain the Fleshweaver", bookRaw: "Dra372" }, T_HTML) as any;
    const b = convertMonster({ ...T_ROW, name: "Mordain the Fleshweaver", bookRaw: "ECS" }, T_HTML) as any;
    expect(a.entry.id).toBe("Mordain the Fleshweaver [Dra372]");
    expect(b.entry.id).toBe("Mordain the Fleshweaver [ECS]");
    expect(a.entry.id).not.toBe(b.entry.id);
  });
});

// ---------- 判重（以既有怪物库为准） ----------
describe("DDI 导入判重：英文名归一化与括号版本", () => {
  it("忽略大小写、空格、标点与弯引号/破折号差异", () => {
    expect(normMonsterName("Allabar, Opener of the Way")).toBe(normMonsterName("Allabar,Openerofthe Way"));
    expect(normMonsterName("Soulfang, Amon's Wolf")).toBe(normMonsterName("Soulfang, Amon\u2019s Wolf"));
    expect(normMonsterName("Will-o'-Wisp")).toBe(normMonsterName("Will-o\u2019-Wisp"));
    expect(normMonsterName("Duergar Raid Leader")).toBe(normMonsterName("Duergar RaidLeader"));
  });
  it("去掉末尾括号附注；保留名称内部的括号", () => {
    expect(stripTrailingParen("Wood Woad (Dungeon 185)")).toBe("Wood Woad");
    expect(stripTrailingParen("Death Knight (Human Fighter)")).toBe("Death Knight");
    expect(stripTrailingParen("Will-o'-Wisp")).toBe("Will-o'-Wisp");
  });
  it("括号版本须等级与 XP 一致才判为同一怪物", () => {
    const base: any = { level: "17", xp: "3200" };
    const same: any = { level: "17", xp: "3200" };
    const other: any = { level: "25", xp: "14000" };
    expect(sameCr(same, base)).toBe(true);
    expect(sameCr(other, base)).toBe(false);
  });
});

// ---------- 豁免终止措辞：按英文 save ends / both / all 保留语义 ----------
describe("豁免终止措辞（save ends / both / all）", () => {
  it("（豁免终止两者）仍识别为持续伤害的豁免终止，note 区分两者", () => {
    const specs = matchEffectSentence("目标受到5点持续伤害（豁免终止两者）");
    expect(specs[0].kind).toBe("ongoing");
    expect(specs[0].saveOn).toBe("end");
    expect(specs[0].note).toBe("豁免终止两者");
  });
  it("（豁免终止所有）note 保持原样", () => {
    const specs = matchEffectSentence("目标受到5点持续伤害（豁免终止所有）");
    expect(specs[0].note).toBe("豁免终止所有");
  });
  it("灵气回合触发持续伤害同样接受两者", () => {
    const specs = matchEffectSentence("任何在该灵气内开始回合的敌人受到5点持续伤害（豁免终止两者）");
    expect(specs[0].kind).toBe("auraOngoing");
    expect(specs[0].saveOn).toBe("end");
  });
});
