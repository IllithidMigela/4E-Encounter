// Node 22.13+。本地参考库，独立于模拟器的运行数据。
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { supplement } from './rules-supplement.mjs'

const [mode, key, root] = process.argv.slice(2)
const dir = resolve(root || fileURLToPath(new URL('../rules-db/source/', import.meta.url)))
const out = fileURLToPath(new URL('../rules-db/', import.meta.url))
const path = join(out, 'rules.sqlite')
const lines = name => readFileSync(join(dir, name + '.md'), 'utf8').split(/\r?\n/)
if (mode === 'build') {
  const source = lines('通用规则依据')
  const index = new Map(lines('第三阶段任务索引').filter(x => /^[^|]+\|(?:[A-Z]+-\d+|S\d+)\|/.test(x)).map(x => {
    const [pack,id,status,refs] = x.split('|')
    return [id,{pack,status,refs}]
  }))
  mkdirSync(out,{recursive:true})
  const db = new DatabaseSync(path)
  try {
    db.exec(`PRAGMA foreign_keys=ON; BEGIN;
      DROP TABLE IF EXISTS issues; DROP TABLE IF EXISTS refs;
      DROP TABLE IF EXISTS links; DROP TABLE IF EXISTS reviews;
      DROP TABLE IF EXISTS scenarios; DROP TABLE IF EXISTS rules;
      CREATE TABLE rules(id TEXT PRIMARY KEY, body TEXT, citation TEXT, line INTEGER, section TEXT);
      CREATE TABLE reviews(id TEXT PRIMARY KEY REFERENCES rules, status TEXT, code_hint TEXT, test_hint TEXT, pack TEXT);
      CREATE TABLE scenarios(id TEXT PRIMARY KEY, line INTEGER, setup TEXT, expected TEXT, observation TEXT, pack TEXT);
      CREATE TABLE links(scenario_id TEXT REFERENCES scenarios, rule_id TEXT REFERENCES rules, PRIMARY KEY(scenario_id,rule_id));
      CREATE INDEX by_rule ON links(rule_id);`)
    const rule = db.prepare('INSERT INTO rules VALUES(?,?,?,?,?)')
    const review = db.prepare('INSERT INTO reviews VALUES(?,?,?,?,?)')
    const scenario = db.prepare('INSERT INTO scenarios VALUES(?,?,?,?,?,?)')
    const link = db.prepare('INSERT INTO links VALUES(?,?)')
    for (const row of lines('二阶段逐条对照').filter(x=>/^[A-Z]+-\d+ L/.test(x))) {
      const [label,,status,code,test] = row.split('|')
      const [id,n] = label.split(' L')
      const [actual,body,...refs] = source[n-1].split('|').map(s=>s.trim()).filter(Boolean)
      assert.equal(actual,id)
      assert.equal(index.get(id).status,status)
      const prior = source.slice(0,n-1)
      const header = prior.findLast(x=>x.includes('|') && !/^\|?\s*[-:]/.test(x) && !/^\|?\s*[A-Z]+-\d+/.test(x))
      const cols = header?.split('|').map(s=>s.trim()).filter(Boolean) || []
      assert(body && refs.length)
      const condition = cols[2] === '对判定的影响'
      const text = condition ? body+'。'+refs.shift() : body
      const offset = condition ? 3 : 2
      rule.run(id,text,refs.map((x,i)=>(cols[i+offset] || '依据')+'：'+x).join(' / '),Number(n),prior.findLast(x=>/^## /.test(x)) || '')
      review.run(id,status,code,test,index.get(id).pack)
    }
    for (const row of lines('二阶段验证').filter(x=>/^S\d+ L/.test(x))) {
      const [label,,setup,expected,observation] = row.split('|')
      const [id,n] = label.split(' L')
      const {pack,refs} = index.get(id)
      assert(source[n-1].includes(setup),id)
      scenario.run(id,Number(n),setup,expected,observation,pack)
      for (const ref of refs.split('、')) link.run(id,ref)
    }
    supplement(db, lines, readFileSync(join(dir,'遭遇经验值核对表.csv'),'utf8'))
    const counts = db.prepare('SELECT (SELECT count(*) FROM rules) rules,(SELECT count(*) FROM scenarios) scenarios,count(*) links,count(distinct rule_id) covered FROM links').get()
    console.log(counts)
    assert.deepEqual(Object.values(counts),[456,250,383,330])
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    db.exec('COMMIT')
  } finally { db.close() }
} else if (mode === 'xp' && key) {
  const db = new DatabaseSync(path,{readOnly:true})
  const row = db.prepare('SELECT * FROM xp WHERE level=?').get(Number(key))
  assert(row,'等级应为 1–40')
  console.log(JSON.stringify(row))
  db.close()
} else if (mode === 'find' && key) {
  const db = new DatabaseSync(path,{readOnly:true})
  const result = db.prepare(`SELECT r.*,group_concat(l.scenario_id) scenarios FROM rules r
    LEFT JOIN links l ON r.id=l.rule_id WHERE r.id=? OR instr(r.body,?) OR r.id IN
    (SELECT rule_id FROM links WHERE scenario_id=?) GROUP BY r.id ORDER BY r.line`).all(key,/^(?:[A-Z]+-\d+|S\d+)$/.test(key)?null:key,key)
  const notes = db.prepare('SELECT topic, retained, pending FROM issues WHERE rule_id=?')
  const refs = db.prepare('SELECT target FROM refs WHERE origin=?')
  for (const rule of result) {
    rule.cautions = notes.all(rule.id)
    rule.references = refs.all(rule.id).map(x=>x.target)
  }
  console.log(JSON.stringify({rules:result,scenario:db.prepare('SELECT * FROM scenarios WHERE id=?').get(key)},null,2))
  db.close()
} else throw Error('build 或 find 规则号/场景号/关键词 或 xp 等级')
