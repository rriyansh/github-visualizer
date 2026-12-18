import {strict as assert} from 'node:assert';
import test from 'node:test';
import {compareArchitecture,locateUnusedFiles} from '../public/architecture-audit.mjs';

const edge=(from,to,staticLink=true,observed=false)=>({from,to,static:staticLink,observed});
const node=(path,analyzed=true)=>({path,analyzed});
test('compares directional module links, counts unique file evidence, and ignores runtime-only links',()=>{
  const baseline={complete:true,edges:[
    edge('apps/web/index.js','packages/core/task.js'),
    edge('apps/web/auth.js','packages/core/task.js'),
    edge('apps/web/index.js','apps/web/auth.js'),
    edge('src/load.js','lib/store.js'),
  ]};
  const current={complete:true,edges:[
    edge('apps/web/index.js','packages/core/task.js'),
    edge('apps/web/index.js','packages/core/task.js'),
    edge('packages/core/task.js','apps/web/auth.js'),
    edge('src/load.js','private/tool.js',false,true),
  ]};
  const result=compareArchitecture(baseline,current);
  assert.equal(result.complete,true);
  assert.deepEqual([result.baselineCount,result.currentCount],[2,2]);
  assert.deepEqual(result.retained.map(r=>[r.from,r.to,r.files]),[['apps/web','packages/core',1]]);
  assert.deepEqual(result.changed.map(r=>[r.beforeFiles,r.files]),[[2,1]]);
  assert.deepEqual(result.added.map(r=>[r.from,r.to]),[['packages/core','apps/web']]);
  assert.deepEqual(result.removed.map(r=>[r.from,r.to]),[['src','lib']]);
});

test('keeps partial scans explicitly incomplete',()=>{
  assert.equal(compareArchitecture({complete:true,edges:[]},{complete:true,unresolved:1,edges:[]}).complete,false);
  assert.equal(compareArchitecture({complete:false,edges:[]},{complete:true,edges:[]}).complete,false);
});

test('walks static and observed links, lists disconnected code and avoids unread or non-production files',()=>{
  const paths=['src/index.js','src/use.js','src/observed.js','src/lost-a.js','src/lost-b.js','src/lonely.js',
    'src/unread.js','src/light.d.ts','src/Widget.test.js','examples/demo.js'];
  const graph={nodes:paths.map(path=>node(path,path!=='src/unread.js')),
    edges:[edge('src/index.js','src/use.js'),edge('src/use.js','src/observed.js',false,true),
      edge('src/lost-a.js','src/lost-b.js'),edge('src/lost-b.js','src/lost-a.js')]};
  const result=locateUnusedFiles(paths,graph,{complete:true});
  assert.deepEqual(result.entrypoints,['src/index.js']);
  assert.equal(result.reachableCount,3);
  assert.deepEqual(result.candidates,[
    {path:'src/lonely.js',incoming:0},{path:'src/lost-a.js',incoming:1},{path:'src/lost-b.js',incoming:1},
  ]);
});

test('reports no candidates without entrypoints and accepts explicit known roots',()=>{
  const paths=['src/a.js','src/b.js'],graph={nodes:paths.map(path=>node(path)),edges:[],skipped:1};
  assert.deepEqual(locateUnusedFiles(paths,graph).candidates,[]);
  const result=locateUnusedFiles(paths,graph,{entrypoints:['src/a.js','missing.js'],complete:true});
  assert.deepEqual(result.entrypoints,['src/a.js']);
  assert.deepEqual(result.candidates,[{path:'src/b.js',incoming:0}]);
  assert.equal(result.complete,false);
});
