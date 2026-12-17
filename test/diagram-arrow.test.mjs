import test from 'node:test';
import assert from 'node:assert/strict';
import {connectorPath} from '../public/diagram-arrow.mjs';
test('diagram connectors use two rounded corners and a straight terminal segment',()=>{
  const right=connectorPath(20,10,90,60);
  assert.match(right,/^M20,10 V/);
  assert.equal((right.match(/ Q/g)||[]).length,2);
  assert.match(right,/ V60$/);
  assert.match(connectorPath(90,10,20,60),/H28 Q20,/);
  assert.match(connectorPath(20,10,20,60),/^M20,10 L20,60$/);
});
