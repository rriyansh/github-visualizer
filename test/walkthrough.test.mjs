import test from 'node:test';
import assert from 'node:assert/strict';
import {walkthroughStep} from '../public/walkthrough.mjs';

test('walks nested file paths in display order and clamps both boundaries',()=>{
  const files=Object.freeze(['README.md','src/index.js','src/lib/helpers.js']);
  const first=walkthroughStep(files);
  assert.deepEqual(first,{index:0,path:'README.md'});
  assert.deepEqual(walkthroughStep(files,first,-1),first);
  const second=walkthroughStep(files,first,1);
  assert.deepEqual(second,{index:1,path:'src/index.js'});
  const last=walkthroughStep(files,second,1);
  assert.deepEqual(last,{index:2,path:'src/lib/helpers.js'});
  assert.deepEqual(walkthroughStep(files,last,1),last);
  assert.deepEqual(walkthroughStep(files,last,-1),second);
});

test('retains an existing path or a nearby position when the commit changes',()=>{
  const previous={index:1,path:'src/index.js'};
  assert.deepEqual(walkthroughStep(['src/index.js','z.js'],previous),{index:0,path:'src/index.js'});
  assert.deepEqual(walkthroughStep(['README.md','src/renamed.js'],previous),{index:1,path:'src/renamed.js'});
  assert.deepEqual(walkthroughStep(['README.md'],previous),{index:0,path:'README.md'});
  assert.equal(walkthroughStep([],previous),null);
});
