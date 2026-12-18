import test from 'node:test';
import assert from 'node:assert/strict';
import {parseViewState,shareViewQuery,sizeGroups,treemap} from '../public/platform-models.mjs';
test('share query keeps validated view, zoom and accepted filters only',()=>{
  const query=shareViewQuery({repo:'OCTO/demo',sha:'a'.repeat(40),mode:'flow',panel:'complexity',zoom:1.4,file:'src/test.js',
    filters:{query:'async&await',scope:'assets',privateToken:'not shared',year:'\u001b'}});
  assert.deepEqual(parseViewState(query),{repo:'octo/demo',sha:'a'.repeat(40),mode:'flow',panel:'complexity',zoom:1.4,
    file:'src/test.js',filters:{query:'async&await',scope:'assets'}});
  assert.equal(parseViewState('repo=bad%2f..&mode=unknown&zoom=200&file=..%2Fx').zoom,1.6);
  assert.equal(shareViewQuery({repo:'evil.invalid/demo'}).size,0);
});
test('treemap area totals match blob sizes and keep the capped tail visible',()=>{
  const files=[{path:'src/a.js',bytes:20},{path:'src/b.js',bytes:10},{path:'public/photo.png',bytes:70},
    {path:'node_modules/vendor/x.js',bytes:10},{path:'bad',bytes:-10}];
  assert.equal(sizeGroups(files,'assets')[0].bytes,70);
  assert.equal(sizeGroups(files,'vendor')[0].bytes,10);
  assert.deepEqual(sizeGroups(files).map(x=>[x.path,x.bytes]),[['public',70],['src',30],['node_modules',10]]);
  const cells=treemap(sizeGroups(files),{limit:1,width:110,height:10});
  assert.equal(cells.length,2);
  assert.equal(cells[0].w*cells[0].h,700);
  assert.equal(cells[1].bytes,40);
  assert.equal(cells[1].combined,true);
});
