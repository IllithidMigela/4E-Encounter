import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { mm1Source } from './mm1-source.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const data = file => JSON.parse(readFileSync(root + 'public/data/' + file + '.json', 'utf8'))
const raw = data('creature')
const books = { MM1: mm1Source(raw, data('monsters')).cards }
const excluded = []
// source 与本地分册标题、展开后的正文三者均须相符。旧库重名和未匹配项不进入解析器。
for (const book of ['MM2','MM3']) {
  const folder = root + '../怪物数据/mm1~3怪物/' + book + '/'
  const originals = new Map()
  for (const file of readdirSync(folder).filter(x => x.endsWith('.json'))) {
    for (const t of JSON.parse(readFileSync(folder + file, 'utf8'))) {
      assert.equal(t.source, book)
      const body = t.text.replace(/\{\{!!([^}]+)\}\}/g, (_,k) => t[k] ?? '').replace(/''HP''/g,"''生命值''")
      assert.ok(!originals.has(t.title), '分册重名待核实 ' + t.title)
      originals.set(t.title, body)
    }
  }
  const selected = raw.filter(x => x.source === book)
  books[book] = selected.filter(x => originals.has(x.id) && originals.get(x.id) === x.sourceText)
  for (const x of selected) if (!books[book].includes(x)) excluded.push([book,x.id])
  assert.ok(books[book].length && new Set(books[book].map(x => x.id)).size === originals.size, book + ' 分册有卡未对齐')
}
console.log('核源通过', Object.entries(books).map(([b,a]) => [b,a.length]), '分册外另列', excluded.length)
export { books, excluded }
