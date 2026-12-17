import {strict as assert} from 'node:assert';
import test from 'node:test';
import {moduleOf, sampleAnalysisPaths, summarizeBusFactor} from '../public/bus-factor.mjs';
const item=(sha,author,authorId,...paths)=>({sha,author,authorId,changes:paths.map(path=>({path}))});

test('module keys distinguish root, ordinary folders and common monorepo packages',()=>{
  assert.deepEqual(['README.md','src/math/a.js','packages/core/a.js','apps/web/src/a.js','apps/config.yml','../a'].map(moduleOf),
    ['(root)','src','packages/core','apps/web','apps',null]);
});
test('weights a commit once in each module, dedupes replay and stops at selected frame',()=>{
  const a=item('a','Ada','1','src/a','src/b','packages/core/readme');
  const b=item('b','Ada','2','src/c');
  const c=item('c','Ada','1','src/d');
  const result=summarizeBusFactor([a,a,b,c],2);
  assert.equal(result.commitCount,2);
  assert.equal(result.rows.find(row=>row.module==='src').factor,2);
  assert.equal(result.rows.find(row=>row.module==='src').contributors.length,2);
  assert.equal(result.rows.find(row=>row.module==='packages/core').factor,1);
  assert.equal(summarizeBusFactor([a,b,c]).rows.find(row=>row.module==='src').factor,1);
});
test('an unknown author cannot manufacture a single-owner result',()=>{
  const result=summarizeBusFactor([item('a','Ada','1','src/a'),item('b','',null,'src/b')]).rows[0];
  assert.equal(result.unknown,1);
  assert.equal(result.factor,null);
});
test('bounded sampling spans different modules and avoids generated output',()=>{
  const result=sampleAnalysisPaths(['src/c.js','src/b.js','vendor/no.js','src/a.js','pkg/a.js','no.txt','a.min.js'],path=>path.endsWith('.js'),2);
  assert.deepEqual(result,{selected:['pkg/a.js','src/a.js'],eligibleCount:4});
});
