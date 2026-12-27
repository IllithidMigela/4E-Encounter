import { cardRegeneration, parseCreature, stripTags } from "./monsterParse";
import type { CombatantStats } from "./types";

export function descriptionText(html: string) {
  return html.split(/<br\s*\/?\s*>/i).map(stripTags).join("\n");
}

export function editMonsterEffect(c: CombatantStats, start: number, source: string, value: string) {
  const raw = c.rawText;
  if (!raw || raw.slice(start,start+source.length) !== source || !value.trim()) return null;
  // Numeric references remain escaped through the wiki renderer's named entity pass.
  const html = value.trim().replace(/&/g,"&#38;").replace(/</g,"&#60;")
    .replace(/>/g,"&#62;").replace(/\r?\n/g,"<br>");
  const rawText = raw.slice(0,start) + html + raw.slice(start+source.length);
  const parse = (sourceText: string) => parseCreature({
    id:"local", name:c.name, category:"creature", tags:[], sourceText
  })?.attacks;
  const before = parse(raw), after = parse(rawText);
  if (!before || !after || before.length !== after.length) return null;
  const attacks = c.attacks.slice();
  for (let i=0; i<after.length; i++) {
    const a = after[i];
    if (a.effectText === before[i].effectText) continue;
    const index = attacks[i]?.name === a.name ? i : attacks.findIndex(old => old.name === a.name && old.key.endsWith(a.key.slice("local".length)));
    const slot = index >= 0 ? index : attacks[i]?.name === a.name ? i : -1;
    if (slot < 0) return null;
    // Keep encounter identity (usage, recharge) and leave unrelated attacks untouched.
    attacks[slot] = {...a, key:attacks[slot].key};
  }
  const regeneration = cardRegeneration(after);
  return {rawText, attacks, ...(regeneration !== cardRegeneration(before) ? {regeneration} : {})};
}
