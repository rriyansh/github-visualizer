import test from 'node:test';
import assert from 'node:assert/strict';
import {dockTarget} from '../public/view-dock.mjs';

test('dock interpolates the pill and clamps the endpoints',()=>{
  const stops=[{mode:'diagram',center:50,width:80,left:10},{mode:'flow',center:150,width:100,left:100},{mode:'tree',center:245,width:90,left:200}];
  assert.equal(dockTarget(stops,-30).mode,'diagram');
  assert.deepEqual(dockTarget(stops,100),{mode:'flow',center:100,width:90,left:55});
  assert.equal(dockTarget(stops,500).mode,'tree');
  assert.equal(dockTarget([],100),null);
});
