// 仅用于本地验收。MM 简称本身不足以证明来源，缺分册或证据冲突时停止。
import {readFileSync,readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import assert from 'node:assert/strict'

const dir=fileURLToPath(new URL('../../怪物数据/mm1~3怪物/MM/',import.meta.url))
// 合订本给重名卡追加 (LVn)#n，少数中文别名带括号及方括号英文名。
const key=id=>id.split('[')[0].replace(/\s*\(LV\d+\)#\d+$/,'').replace(/[（）\s]/g,'')

export function mm1Source(creatures,encyclopedia){
  const raw=new Map()
  let files=0
  for(const file of readdirSync(dir).filter(f=>f.endsWith('.json'))){
    const [t]=JSON.parse(readFileSync(join(dir,file),'utf8'))
    assert.equal(t.source,'MM')
    files++
    // 与 import-creatures.mjs 的 renderText 对齐，只比较，不改写入场卡。
    const body=t.text.replace(/\{\{!!([^}]+)\}\}/g,(_,k)=>t[k]??'').replace(/''HP''/g,"''生命值''")
    if(!raw.has(t.title))raw.set(t.title,new Set())
    raw.get(t.title).add(body)
  }
  const aliases=creatures.filter(c=>c.source==='MM')
  const cards=aliases.filter(c=>raw.get(c.id)?.has(c.sourceText))
  const legacy=encyclopedia.filter(c=>c.book==='MM1')
  const index=new Map(legacy.map(c=>[key(c.id),c]))
  const others=new Set(encyclopedia.filter(c=>['MM2','MM3'].includes(c.book)).map(c=>key(c.id)))
  assert.ok(raw.size>0)
  for(const count of [cards.length,new Set(cards.map(c=>key(c.id))).size,index.size,legacy.length]){
    assert.equal(count,raw.size,'MM1 分册、正式库、合订本须一一对应')
  }
  for(const c of cards){
    const ref=index.get(key(c.id))
    assert.ok(ref && (ref.bookMatched===true || (ref.bookMatched===false && !others.has(key(c.id)))),c.id)
    assert.equal(+c.level,+ref.level,c.id)
    assert.equal(Number(c.sourceText.match(/''生命值''\s*([\d,]+)/)?.[1].replaceAll(',','')),+ref.hp,c.id)
  }
  const direct=legacy.filter(c=>c.bookMatched).length
  console.log('MM1 分册文件、去重、MM候选、正文一致、合订本同ID、目录直接对齐、跨证补足',
    files,raw.size,aliases.length,cards.length,legacy.filter(c=>raw.has(c.id)).length,direct,legacy.length-direct)
  return {cards,legacy}
}
