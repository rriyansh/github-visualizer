import test from 'node:test';
import assert from 'node:assert/strict';
import {cycleSubgraph,debtSignals} from '../public/workflow-signals.mjs';
test('cycle view uses only directed mapped links, and discloses omitted files',()=>{
  const data=cycleSubgraph(['a','b','c'],[{from:'a',to:'b'},{from:'b',to:'c'},{from:'c',to:'a'}],2);
  assert.deepEqual(data,{nodes:['a','b'],links:[{from:'a',to:'b'}],omitted:1});
});
test('debt ranks only evidence anchored to present files; missing coverage is not zero',()=>{
  const metrics={coverage:[{path:'src/a.js',total:10,covered:5},{path:'src/b.js',total:0,covered:0}],churn:[{path:'src/a.js',touches:3},{path:'gone.js',touches:9}],
    bus:[{module:'src',factor:1,touches:4}],cycles:[['src/a.js','src/a.js']],complexity:[{path:'src/b.js',band:'high'}]};
  const rows=debtSignals(['src/a.js','src/b.js','other.js'],metrics);
  assert.deepEqual(rows.map(x=>[x.path,x.score,x.signals.map(s=>s.key)]),[
    ['src/a.js',7,['cycle','churn','coverage']],['src/b.js',3,['complexity']]
  ]);
});
