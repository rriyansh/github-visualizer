import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeChurn} from '../public/churn.mjs';
const change = (path, status, added = 0, deleted = 0, binary = false) => ({path,status,added,deleted,binary});
const commit = (sha, date, ...changes) => ({sha,date,changes});

test('ranks by commits, not lines, counting each path only once per commit', () => {
  const a=commit('a','2025-01-01T23:06:00Z',change('src/main.js','A',4),change('src/main.js','A',4),change('bulk.txt','A',400));
  const b=commit('b','2025-02-01T00:03:00Z',change('src/main.js','M',1,2),change('logo.png','M',99,99,true));
  const result=summarizeChurn([a,a,b]);
  assert.equal(result.commitCount,2);
  assert.deepEqual(result.rows.map(row=>[row.path,row.touches,row.added,row.deleted,row.binary]),[
    ['src/main.js',2,5,2,0], ['bulk.txt',1,400,0,0], ['logo.png',1,0,0,1]
  ]);
});

test('uses UTC calendar windows anchored to the latest imported date', () => {
  const result=summarizeChurn([
    commit('a','2025-01-01T23:59:59Z',change('outside','A')),
    commit('b','2025-01-02T00:00:00Z',change('boundary','A')),
    commit('c','2025-01-31T12:00:00Z'),
    commit('d','bad date',change('unknown','A')),
  ],{days:30});
  assert.equal(result.commitCount,2);
  assert.deepEqual(result.rows.map(row=>row.path),['boundary']);
  assert.deepEqual(summarizeChurn([],{days:30}),{commitCount:0,rows:[]});
});

test('keeps the last changed snapshot for deleted paths and never reads a deletion commit', () => {
  const result=summarizeChurn([
    commit('a','2025-01-01',change('unknown','D'),change('known','A',5)),
    commit('b','2025-01-02',change('delete-only','D',0,4)),
    commit('c','2025-01-03',change('known','D',0,5)),
    commit('d','2025-01-04',change('recreated','D')),
    commit('e','2025-01-05',change('recreated','A',3)),
  ]);
  assert.deepEqual(Object.fromEntries(result.rows.map(x=>[x.path,x.previewIndex])),
    {known:0, 'delete-only':0, unknown:-1, recreated:4});
});
