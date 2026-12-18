import test from 'node:test';
import assert from 'node:assert/strict';
import {collectMarks,commitMarks} from '../public/insight-marks.mjs';
test('folders pick up the strongest finding and unrelated paths stay unmarked',()=>{
  const result=collectMarks([{path:'packages/web/a.js',kind:'outdated'},{path:'packages/web/b.js',kind:'advisory'},{path:'other/a.js',kind:'toString'}]);
  assert.equal(result.get('packages/web'),'advisory');
  assert.equal(result.get('packages'),'advisory');
  assert.equal(result.get('packages/web/a.js'),'outdated');
  assert.equal(result.has('other'),false);
});
test('replay marks added and changed paths, but not deleted nodes',()=>{
  const result=commitMarks({changes:[{path:'a',status:'A'},{path:'b',status:'M'},{path:'c',status:'D'}]});
  assert.deepEqual([...result],[['a','added'],['b','modified']]);
});
