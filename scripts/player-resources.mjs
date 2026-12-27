// 只在统计进程中编译正式 TS 入口，不调用会重建 public/data 的 npm run build。
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'

function loadParsers() {
  const { outputFiles } = buildSync({
    stdin: {
      resolveDir: fileURLToPath(new URL('../', import.meta.url)),
      contents: `
        export { encounterPower, itemPowers } from "./src/battle/pcPower.ts"
        export { classPowerIds, racePowerIds, paragonPowerIds } from "./src/4ebuild/sheet/candidates.ts"
        export { CATEGORY_LABELS } from "./src/4ebuild/data/labels.ts"
        export { SKILLS, parseItemPowerSectionsHtml } from "./src/4ebuild/lib/homebrewSchema.ts"
      `,
    },
    bundle: true, write: false, platform: 'node', format: 'cjs',
  })
  const mod = { exports: {} }
  Function('module', 'exports', outputFiles[0].text)(mod, mod.exports)
  return mod.exports
}

// 与 resource-inventory.mjs 相同的固定速览上下文。不读角色存档，不按卡挑选最佳分支。
const profile = {
  characterLevel: 20, halfLevel: 10, mods: { str: 1, con: 2, int: 3, cha: 4, wis: 5, dex: 6 },
  attacks: [], damages: [{ ability: 'str', dice: '1d8', total: 1 }], enhanceOf: () => 0,
}

// 纯效果入口与攻击入口并列。只转换字段名，保留缺失的 coverage 和本体证据。
export function scoringOption(option) {
  const steps = option.powerEffects?.steps
  if (!steps?.length || option.effectSpecs?.length) return option
  return { ...option, effectSpecs: steps.map(({ op, ...step }) => ({ ...step, kind: op })) }
}

export function playerResources(read) {
  const { encounterPower, itemPowers, classPowerIds, racePowerIds, paragonPowerIds,
    CATEGORY_LABELS, SKILLS, parseItemPowerSectionsHtml } = loadParsers()
  const category = key => read('public/data/categories/' + key + '.json')
  const relations = read('public/data/relations.json')
  const powers = category('power')
  const library = new Map(powers.map(p => [p.id, p]))
  if (library.size !== powers.length || powers.some(p => !p.id)) throw Error('威能 ID 重复或缺失')

  // 按车卡器的授予关系归类。共享威能仍以库内的一条记录为单位。
  const classes = classPowerIds(category('class'), relations)
  const races = new Set(category('race').flatMap(r => [...racePowerIds(r, relations)]))
  const paths = new Set(category('paragon-path').flatMap(p => [...paragonPowerIds(p, relations)]))
  const granted = key => new Set(category(key).flatMap(e => relations.powerByGrantedBy[e.name] ?? []))
  const destinies = granted('epic-destiny')
  const themes = granted('theme')
  function group(p) {
    if (classes?.has(p.id)) return CATEGORY_LABELS.class
    if (races.has(p.id)) return CATEGORY_LABELS.race
    if (paths.has(p.id)) return CATEGORY_LABELS['paragon-path']
    if (destinies.has(p.id)) return CATEGORY_LABELS['epic-destiny']
    if (themes.has(p.id)) return CATEGORY_LABELS.theme
    if (p.grantedBy === CATEGORY_LABELS.feat) return CATEGORY_LABELS.feat
    if (SKILLS.includes(p.grantedBy)) return '技能'
    return '其他威能'
  }

  const resources = []
  const excluded = { missingSource: [], missingOption: [], missingItemActions: [] }
  function add(p, type, owner = p) {
    const meta = { type, id: p.id, card: owner.name, source: owner.source, grantedBy: p.grantedBy }
    if (!owner.source?.trim()) { excluded.missingSource.push(meta); return }
    const option = encounterPower(p, profile, [])
    if (!option) { excluded.missingOption.push(meta); return }
    resources.push({ meta: { ...meta, original: option.effectText, steps: option.powerEffects?.steps },
      option: scoringOption(option) })
  }
  for (const p of powers) add(p, group(p))

  let itemSections = 0
  let itemsWithoutAction = 0
  for (const item of category('equipment')) {
    const sections = parseItemPowerSectionsHtml(item.details ?? item.fields?.details ?? '')
      .filter(section => section.base !== '自定义')
    const actions = itemPowers(item, library)
    itemSections += sections.length
    if (!actions.length) itemsWithoutAction++
    // 仅逐物品对账，不能从缺失数反推哪一段应该得到 AttackOption。
    const missing = sections.length - actions.length
    if (missing < 0) throw Error('物品动作多于车卡器威能段，需复核：' + item.id)
    if (missing) excluded.missingItemActions.push({ id: item.id, missing })
    for (const action of actions) add(action, '物品动作', item)
  }
  return { resources, inventory: { powers: powers.length, itemSections, itemsWithoutAction, excluded } }
}
