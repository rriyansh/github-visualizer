import test from 'node:test';
import assert from 'node:assert/strict';
import {planDiagram} from '../public/responsive-diagram.mjs';

test('small repository stays in a single fitted chart',()=>{
  const source=['README.md','src/app.py','src/helper.py'];
  const plan=planDiagram('team/sample',source,390,500);
  assert.equal(plan.compact,true);
  assert.equal(plan.tree.root.name,'team/sample');
  assert.equal(plan.tree.byPath.get('src/helper.py').parent.path,'src');
});
test('large or deep repository emits bounded vertical groups without losing a file',()=>{
  const source=Array.from({length:230},(_,i)=>'module/'+i+'/app.py');
  const plan=planDiagram('team/sample',source,390,500);
  assert.equal(plan.compact,false);
  assert.ok(plan.groups.every(item=>item.children.length<=plan.cols*3));
  assert.deepEqual(new Set(plan.groups.flatMap(item=>item.children.filter(node=>node.kind==='file').map(node=>node.path))),new Set(source));
  const deep=planDiagram('team/sample',['a/b/c/d/e/f/g/h/i/j/k.py'],1200,390);
  assert.equal(deep.compact,false);
});
