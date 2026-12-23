import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

test('只使用仓库源表重建、查询、失败回滚',()=>{
  const tmp=mkdtempSync(join(tmpdir(),'rule-check-'))
  const query=(...args)=>JSON.parse(execFileSync(process.execPath,['scripts/rules-reference.mjs',...args],{cwd:tmp,stdio:'pipe'}))
  try {
    for(const name of ['scripts/rules-reference.mjs','scripts/rules-supplement.mjs','rules-db/source'])
      cpSync(new URL('../'+name,import.meta.url),join(tmp,name),{recursive:true})
    execFileSync(process.execPath,['scripts/rules-reference.mjs','build'],{cwd:tmp,stdio:'pipe'})
    const sample=query('find','ACT-02')
    assert(sample.rules[0].cautions[0].pending.includes('同时响应'))
    assert.equal(query('find','S001').rules.length,2)
    assert(query('find','全隐蔽').rules.some(x=>x.id==='CON-01'))
    assert.equal(query('xp','1').minion,25)
    assert.equal(query('xp','40').complexity1,null)
    writeFileSync(join(tmp,'rules-db/source/遭遇经验值核对表.csv'),'')
    assert.throws(()=>execFileSync(process.execPath,['scripts/rules-reference.mjs','build'],{cwd:tmp,stdio:'pipe'}))
    assert.deepEqual(query('find','ACT-02'),sample)
  } finally {rmSync(tmp,{recursive:true,force:true})}
})
