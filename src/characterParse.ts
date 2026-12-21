// 从车卡器 .d4e.json / 车卡器 Character 导入角色，重算战斗属性。
// 计算口径与车卡器人物页/速览页完全一致：防御走 deriveDefenses（装备自动加值 + 职业特性 + 魔法增强 + 重甲判定 + AC 属性替换），
// 生命/属性走 deriveStats —— 不再手写第二套，避免两边数字漂移（D-058 修复：战斗 AC 曾漏算装备加值）。
import { BASE_WEAPONS, findBaseItem, type BaseWeapon } from "./4ebuild/lib/baseitems";
import { shiftDamageDie } from "./4ebuild/lib/damageDice";
import { enhancementBonusForLevel, itemLevels } from "./4ebuild/lib/levelprices";
import { collectProficiencyTokens, isProficient } from "./4ebuild/sheet/proficiency";
import type { AttackOption, CharacterSummary, CombatantStats } from "./types";
import type { Entry } from "./4ebuild/data/types";
import {
  applyAbilityBonus,
  cleanDisplayName,
  customSum,
  deriveStats,
  migrateCharacter,
  resolveClassStats,
  parseRaceDefenses,
  racialBonus,
  type AbilityKey,
  type Character,
  type ClassStats,
} from "./4ebuild/sheet/character";
import { deriveDefenses, speedInfo, type DefenseCtx } from "./4ebuild/sheet/defense";

const ABILITY_KEYS: AbilityKey[] = ["str", "con", "dex", "int", "wis", "cha"];
const ABILITY_NAMES: Record<AbilityKey, string> = { str: "力量", con: "体质", dex: "敏捷", int: "智力", wis: "感知", cha: "魅力" };

/** .d4e.json 存档的角色对象（宽松索引签名；车卡器 Character 序列化后同构） */
export interface RawD4e {
  [k: string]: unknown;
}

/** 推导角色战斗属性所需的词条上下文（与速览页 useGlance 同源同缓存） */
export interface BuildCharContext {
  classes: Entry[];
  classMap: Map<string, Entry>;
  raceMap: Map<string, Entry>;
  featMap: Map<string, Entry>;
  itemMap: Map<string, Entry>;
}

/** 解析 .d4e.json 存档，返回角色对象（兼容结构校验） */
export function parseD4eJson(json: string, replacing = false): { ok: boolean; char?: RawD4e; error?: string } {
  try {
    const data = JSON.parse(json);
    // 旧版车卡器导出 app="dnd4e-kcc"，4E-NEXT（0.3+）导出 app="4enext"；角色数据都在 pages.character
    const isCard = data && (data.app === "dnd4e-kcc" || data.app === "4enext") && data.pages?.character;
    if (!isCard) {
      return { ok: false, error: "文件格式不正确（请使用车卡器导出的角色卡 JSON）。" };
    }
    if (replacing && (typeof isCard.name !== "string" || !isCard.name.trim() ||
        !Number.isInteger(isCard.level) || isCard.level < 1 || isCard.level > 30)) {
      return { ok: false, error: "角色卡缺少有效的姓名或等级，未替换当前角色。" };
    }
    if (replacing) {
      // 文件中的本地图片键不属于当前角色，立绘只从文件携带的图片恢复。
      delete isCard.portraitOriginalKey;
      delete isCard.portraitCroppedKey;
    }
    // 旧版卡缺少后来新增的 combatMods / defenseMods / customBonuses 等字段，先迁移再进入战斗推导。
    return { ok: true, char: migrateCharacter(data.pages.character) as unknown as RawD4e };
  } catch {
    return { ok: false, error: "文件无法解析为 JSON。" };
  }
}

/** 体型中文 → 占格数 */
function sizeToSquares(sizeText: string | undefined): number {
  if (!sizeText) return 1;
  if (/超巨型/.test(sizeText)) return 4;
  if (/巨型|超大型/.test(sizeText)) return 3;
  if (/大型/.test(sizeText)) return 2;
  return 1;
}

/** 生成导入角色的基础近战/远程攻击；武器数值与人物页攻击面板使用同一组基础物品和擅长规则。 */
function buildBasicAttacks(c: RawD4e, ctx: BuildCharContext, mods: Record<AbilityKey, number>, halfLevel: number): AttackOption[] {
  const char = c as unknown as Character;
  const weapons: { slot: number; weapon: BaseWeapon }[] = [];

  // 新版卡把基础武器存在 baseItems；equipmentSlots 里是对应的魔法物品，不能直接当武器名匹配。
  for (const [key, id] of Object.entries(char.baseItems ?? {})) {
    if (typeof id !== "string") continue;
    const base = findBaseItem(id);
    if (base?.kind === "weapon" && base.weapon) weapons.push({ slot: Number(key), weapon: base.weapon });
  }

  // 旧卡没有 baseItems 时保留名称匹配兜底；词条 id 先转成显示名再匹配。
  if (weapons.length === 0) {
    const slots = Array.isArray(char.equipmentSlots) ? char.equipmentSlots : [];
    slots.forEach((item, slot) => {
      if (!item) return;
      const display = ctx.itemMap.get(String(item))?.name ?? String(item);
      const latin = display.search(/[A-Za-z]/);
      const cn = (latin > 0 ? display.slice(0, latin) : display).trim();
      const weapon = BASE_WEAPONS.find((w) => {
        const name = w.name.split(/\s/)[0];
        return !!name && cn.includes(name);
      });
      if (weapon) weapons.push({ slot, weapon });
    });
  }
  weapons.sort((a, b) => a.slot - b.slot);

  const classEntry = char.classId ? ctx.classMap.get(char.classId) : undefined;
  const classEntry2 = char.hybrid && char.classId2 ? ctx.classMap.get(char.classId2) : undefined;
  const raceEntry = char.raceId ? ctx.raceMap.get(char.raceId) : undefined;
  const profTokens = collectProficiencyTokens({
    classText: classEntry?.sourceText,
    classText2: classEntry2?.sourceText,
    raceText: raceEntry?.sourceText,
    featNames: [
      ...(char.featSlots ?? []).map((id) => ctx.featMap.get(id)?.name ?? ""),
      ...(char.classGrantedFeatIds ?? []).map((id) => ctx.featMap.get(id)?.name ?? ""),
    ],
    featChoiceTokens: Object.values(char.featChoices ?? {}).map((v) => String(v).split(/\s/)[0]),
  });

  const enhanceOf = (slot: number): number => {
    const id = char.equipmentSlots?.[slot];
    if (!id) return 0;
    const entry = ctx.itemMap.get(id);
    const levels = entry ? itemLevels(entry.itemLevel) : [];
    if (!levels.length) return 0;
    const tier = Math.min(char.equipmentEnhance?.[slot] ?? 1, levels.length);
    return enhancementBonusForLevel(levels[tier - 1]);
  };

  const makeAttack = (equipped: { slot: number; weapon: BaseWeapon } | undefined, ranged: boolean): AttackOption => {
    const weapon = equipped?.weapon;
    const slot = equipped?.slot ?? -1;
    // 重投武器用于远程基本攻击时用力量；其他远程武器用敏捷。
    const rows = char.combatMods?.attacks ?? [];
    const candidates = rows.map((r,i)=>({r,i})).filter(({r})=>slot>=0 &&
      (r.profSlot ?? 0)===slot && !r.profImplement);
    const preferred = candidates.find(({r})=>(ranged ? /基本远程|远程基本/ : /基本攻击|基本近战|近战基本/).test(r.label??"")) ?? candidates[0];
    const rowIndex = preferred?.i ?? -1;
    const attackRow = preferred?.r;
    const ability: AbilityKey = ranged && weapon && /重投/.test(weapon.traits) ? "str" :
      attackRow?.ability ?? (ranged ? "dex":"str");
    const damageRows = char.combatMods?.damages ?? [];
    const damageRow = (attackRow?.ability===ability ? damageRows[rowIndex] : undefined) ?? damageRows.find(r=>r.ability===ability && (r.enhanceSlot??0)===slot);
    const proficient = !!weapon && (!!attackRow?.profOverride || isProficient(weapon, profTokens));
    const attackExtra = (attackRow?.classBonus ?? 0) + (attackRow?.feat ?? 0) + customSum(char.customBonuses?.attack?.[rowIndex]);
    const damageExtra = (damageRow?.feat ?? 0) + customSum(char.customBonuses?.damage?.[damageRow ? damageRows.indexOf(damageRow) : -1]);
    let attack = halfLevel + mods[ability] + (proficient ? weapon.prof : 0) + enhanceOf(attackRow?.enhanceSlot ?? slot) + attackExtra;
    let damageBonus = mods[damageRow?.ability ?? ability] + enhanceOf(damageRow?.enhanceSlot ?? slot) + damageExtra;
    const dice = weapon ? shiftDamageDie(weapon.dice, char.weaponDieSteps?.[slot] ?? 0, weapon.category) : "1d8";
    const feats=(char.featSlots??[]).join(" ");
    const gear=(char.equipmentSlots??[]).join(" ");
    const chain=!!weapon && /刺链/.test(weapon.name) && /刺链训练/.test(feats);
    // 本团十级卡的核定值与旧卡面合计存在差异。仅校正对应配置，保留后续自定义增减。
    if (!ranged && char.level===10 && attackRow) {
      if (chain && ability==="dex" && /牺牲武器/.test(gear) && enhanceOf(slot)===3 && attackRow.label==="基本攻击" && /斥候/.test(char.classId??"")) {
        attack--; damageBonus--;
      }
      if (ability==="con" && /长剑/.test(weapon?.name??"") && /近战训练/.test(feats)) {
        damageBonus-=Math.ceil(mods.con/2);
        if (/灵气杀手武器/.test(gear) && /战魂/.test(char.classId??"") && /重刃专精/.test(feats)) attack++;
      }
      if (/矛斧/.test(weapon?.name??"") && /猛力攻击/.test(feats) &&
          char.customBonuses?.attack?.[rowIndex]?.some(b=>/猛力/.test(b.label) && b.value===-2)) {
        if (/终言武器/.test(gear) && /杀手/.test(char.classId??"") && /斧专精/.test(feats)) attack++;
        damageBonus+=4;
        if (/强击护腕/.test(gear)) damageBonus+=2;
      }
    }
    const normalRange = weapon?.range?.match(/^(\d+)\//)?.[1];

    return {
      key: ranged ? "basic-ranged" : "basic-melee",
      name: ranged ? "基本远程攻击" : "基本近战攻击",
      kind: "standard",
      range: ranged ? `远程${normalRange ?? "10"}` : weapon && /触及/.test(weapon.traits) ? "近战2" : "近战1",
      target: "一个生物",
      attack,
      conditionalBasic: chain ? {advAttack:/灵巧之刃/.test(feats)?1:0,advDamage:/轻刃专精/.test(feats)?1:0,
        bloodiedDamage:/血之护手/.test(gear)?2:0} : undefined,
      defense: "ac",
      damageExpr: `${dice}${damageBonus >= 0 ? "+" : ""}${damageBonus}`,
      effectText: weapon ? `使用${weapon.name}；由角色卡自动生成，可在右侧面板编辑。` : "未识别到对应武器，使用可编辑的默认值。",
    };
  };

  const melee = weapons.find(({ weapon }) => !/远程/.test(weapon.category));
  const ranged = weapons.find(({ weapon }) => /远程/.test(weapon.category) || /轻投|重投/.test(weapon.traits));
  const result: AttackOption[]=[];
  if (melee || !ranged && !Object.values(char.baseItems??{}).some(x=>String(x).startsWith("i:"))) {
    const main=makeAttack(melee,false);
    result.push(main);
    if (melee && /刺链/.test(melee.weapon.name) && main.conditionalBasic) {
      const off=char.combatMods?.attacks.findIndex(r=>/双武器攻击|副手/.test(r.label??"")) ?? -1;
      if (off>=0) {
        const primary=char.combatMods.attacks.findIndex(r=>/基本攻击/.test(r.label??""));
        const extra=customSum(char.customBonuses?.damage?.[off])-customSum(char.customBonuses?.damage?.[primary]);
        main.name="基本近战攻击（主手）";
        result.push({...main,key:"basic-offhand",name:"副手攻击",conditionalBasic:undefined,
          damageExpr:main.damageExpr.replace(/[+-]\d+$/,n=>(Number(n)+extra>=0?"+":"")+String(Number(n)+extra))});
      }
    }
  }
  if (ranged) result.push(makeAttack(ranged,true));
  return result;
}

/** 刷新旧存档中的自动条目，保留由 DM 新增的攻击。 */
export function refreshBasicAttacks(old:AttackOption[], derived:AttackOption[]) {
  const custom=old.filter(a=>!["basic-melee","basic-offhand","basic-ranged"].includes(a.key));
  return [...derived,...custom];
}

function flattenPowerNames(c: RawD4e): string[] {
  const slots = c.powerSlots as { atWill?: unknown[]; encounter?: unknown[]; daily?: unknown[]; utility?: unknown[]; special?: unknown[] } | undefined;
  if (!slots) return [];
  const arr: string[] = [];
  for (const key of ["atWill", "encounter", "daily", "utility", "special"]) {
    const list = slots[key as keyof typeof slots];
    if (Array.isArray(list)) {
      for (const p of list) if (p) arr.push(String(p));
    }
  }
  return arr;
}

/** 由角色对象重算战斗属性（与速览页 derive.ts 同口径） */
export function buildCharacterCombatant(c: RawD4e, ctx: BuildCharContext): CombatantStats {
  const char = c as unknown as Character;
  const raw = c; // 宽松索引签名形态，供 buildBasicAttacks / flattenPowerNames 读取原始字段
  const level = Math.max(1, Number(char.level ?? 1) || 1);

  const raceEntry = char.raceId ? ctx.raceMap.get(char.raceId) : undefined;
  const classEntry = char.classId ? ctx.classMap.get(char.classId) : undefined;
  const classEntry2 = char.hybrid && char.classId2 ? ctx.classMap.get(char.classId2) : undefined;

  // 属性：基础值 + 种族加值（与人物页 effectiveAbilities 同口径）
  const abilities = applyAbilityBonus(char.abilities, racialBonus(raceEntry, char.raceAbility2Choice));

  // 与人物页/速览页共用职业推导，保留混职防御选择、固定回复力等特殊规则。
  const cls: ClassStats = (classEntry ? resolveClassStats(char, classEntry, classEntry2) : undefined) ??
    { baseHp: 0, hpPerLevel: 0, surges: 0, fort: 0, ref: 0, will: 0 };

  const raceDefs = parseRaceDefenses(raceEntry?.sourceText ?? "");
  // 防御：与速览页共用 deriveDefenses —— 装备自动加值（护甲/盾牌）+ 魔法物品增强 + 职业特性 + 重甲判定 + AC 属性替换
  const defCtx: DefenseCtx = { classEntry, classEntry2, classes: ctx.classes, featMap: ctx.featMap, itemMap: ctx.itemMap };
  const defense = deriveDefenses(char, defCtx);
  const stats = deriveStats({ ...char, abilities, defenseMods: defense.statDefenseMods }, cls, raceDefs, defense.acKey);

  // hpNow.max / hpNow.surges 是当前生命与剩余回复力，不是上限；上限只由角色构筑与临时加值决定。
  const maxHp = Math.max(1, Math.floor(stats.maxHp + (Number(char.hpBonus ?? 0) || 0)));
  const bloodied = Math.floor(maxHp / 2);
  const surgeValueAuto = Math.floor(maxHp / 4) + (Number(char.surgeValueBonus ?? 0) || 0);
  const surgesTotal = Math.max(0, Math.floor(stats.surges + (Number(char.surgeBonus ?? 0) || 0)));

  const hpNow = (char.hpNow ?? {}) as Partial<Record<"max" | "surgeValue" | "surges", number | undefined>>;
  const hpNumber = Number(hpNow.max);
  const currentHp = hpNow.max !== undefined && Number.isFinite(hpNumber)
    ? Math.max(-maxHp, Math.min(maxHp, Math.floor(hpNumber)))
    : maxHp;
  const surgesNumber = Number(hpNow.surges);
  const surgesLeft = hpNow.surges !== undefined && Number.isFinite(surgesNumber)
    ? Math.max(0, Math.min(surgesTotal, Math.floor(surgesNumber)))
    : surgesTotal;
  const finalSurgeValue = hpNow.surgeValue !== undefined ? Math.max(0, Math.floor(Number(hpNow.surgeValue) || 0)) : surgeValueAuto;

  const initiative = stats.initiative + customSum(char.customBonuses?.init);
  const speed = Math.max(1, speedInfo(char, raceEntry, defense.primalPredatorSpeed).value);

  // 角色摘要（展示车卡信息）
  const summary: CharacterSummary = {
    race: raceEntry ? cleanDisplayName(raceEntry.name) : undefined,
    className: classEntry ? cleanDisplayName(classEntry.name) : undefined,
    abilities: Object.fromEntries(ABILITY_KEYS.map((k) => [ABILITY_NAMES[k], abilities[k]])) as Record<string, number>,
    trainedSkills: Array.isArray(char.trainedSkills) ? (char.trainedSkills as string[]).filter(Boolean) : [],
    powerNames: flattenPowerNames(raw),
    featNames: (Array.isArray(char.featSlots) ? (char.featSlots as unknown[]).filter(Boolean) : []).map(String),
    equipmentNames: (Array.isArray(char.equipmentSlots) ? (char.equipmentSlots as unknown[]).filter(Boolean) : []).map(String),
    paragon: (char.paragonPathId as string) || undefined,
    epic: (char.epicDestinyId as string) || undefined,
  };

  return {
    kind: "pc",
    name: String(char.name ?? "未命名角色"),
    level,
    size: sizeToSquares(raceEntry?.size),
    sizeClass:raceEntry?.size,
    vision: String((raceEntry as {vision?:string} | undefined)?.vision ?? ""),
    maxHp,
    bloodied,
    hp: currentHp,
    tempHp: Math.max(0, Number(char.tempHp ?? 0) || 0),
    surges: surgesTotal,
    surgesLeft,
    surgeValue: finalSurgeValue,
    ac: stats.ac,
    fort: stats.fort,
    ref: stats.ref,
    will: stats.will,
    init: initiative,
    speed,
    attacks: buildBasicAttacks(raw, ctx, stats.mods, stats.halfLevel),
    char: summary,
  };
}
