import assert from 'node:assert/strict'

export function supplement(db,lines,csv) {
  db.exec(`DROP TABLE IF EXISTS xp;
    CREATE TABLE xp(level INTEGER PRIMARY KEY, budget INTEGER, standard INTEGER, minion INTEGER, elite INTEGER, solo INTEGER,
      complexity1 INTEGER, complexity2 INTEGER, complexity3 INTEGER, complexity4 INTEGER, complexity5 INTEGER) STRICT;
    CREATE TABLE issues(rule_id TEXT REFERENCES rules, topic TEXT, retained TEXT, pending TEXT, PRIMARY KEY(rule_id,topic));
    CREATE TABLE refs(origin TEXT REFERENCES rules,target TEXT REFERENCES rules,PRIMARY KEY(origin,target));
    PRAGMA user_version=2;`)
  const rows = csv.trim().split(/\r?\n/).slice(1)
  assert.equal(rows.length,40)
  rows.forEach((row,i)=>{
    const nums=row.split(',').map(x=>x===''?null:Number(x))
    assert.equal(nums[0],i+1)
    assert(nums.every(x=>x===null || Number.isInteger(x)))
    db.prepare('INSERT INTO xp VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(...nums)
  })
  const rules=db.prepare('SELECT id,body FROM rules').all()
  const ids=new Set(rules.map(x=>x.id))
  function extract(text) {
    const out=new Set()
    for(const [,prefix,start,end] of text.matchAll(/([A-Z]+)-(\d+)(?:\s*(?:至|–|～)\s*(?:\1-)?(\d+))?/g)) {
      for(let n=Number(start);n<=Number(end??start);n++) out.add(prefix+'-'+String(n).padStart(2,'0'))
    }
    if(text.includes('CONJ 系列')) for(const id of ids) if(id.startsWith('CONJ-')) out.add(id)
    return out
  }
  for(const {id,body} of rules) for(const target of extract(body)) {
    if(target!==id && ids.has(target)) db.prepare('INSERT INTO refs VALUES(?,?)').run(id,target)
  }
  const main=lines('通用规则依据')
  const start=main.findIndex(x=>x.includes('| 主题 | 保留的判定 | 暂缓部分 |'))
  assert(start>0)
  const summaries=main.slice(start+2,start+7).map(x=>x.split('|').map(v=>v.trim()))
  const issues=lines('十二个规则疑点详解').join('\n').split(/^## 问题/m).slice(1)
  assert.equal(issues.length,12)
  const insert=db.prepare('INSERT INTO issues VALUES(?,?,?,?)')
  issues.forEach((part,i)=>{
    const topic=part.split('\n')[0]
    const links=extract(part.split('\n').find(x=>x.startsWith('相关条款')))
    assert(links.size)
    for(const id of links) insert.run(id,topic,summaries[i]?.[2]??null,summaries[i]?.[3]??'参见疑点详解，仅争议部分交 DM 判断')
  })
  insert.run('MON-08','设计伤害修正',null,'蛮战与限定伤害修正的合并方式暂缓')
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
}
