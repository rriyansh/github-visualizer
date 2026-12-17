import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutGraph, cursorZoomFactor, diagramOverview } from '../public/graph.mjs';

test('normalizes GitHub tree entries into connected, deterministic hierarchy', () => {
  const paths = [{path:'src',type:'tree'}, {path:'src/main.js',type:'blob'}, 'docs/', 'src/lib/main.js', 'test/main.js', 'src/main.js', 'README.md'];
  const layout = layoutGraph({ full_name:'team/example' }, paths);
  assert.equal(layout.root.name, 'team/example');
  assert.equal(layout.root.x, 0);
  assert.equal(layout.byPath.size, 9);
  for (const [layer, row] of layout.rows.entries()) {
    for (const [i, node] of row.entries()) {
      if (node.parent) assert.equal(node.y - node.parent.y, 100);
      if (i > 0) assert.ok(node.x - row[i - 1].x >= 132);
      assert.equal(node.y, layer * 100);
    }
  }
  assert.equal(layout.byPath.get('docs').kind, 'folder');
  assert.equal(layout.byPath.get('src/lib/main.js').parent.path, 'src/lib');
  assert.notEqual(layout.byPath.get('src/main.js'), layout.byPath.get('test/main.js'));
  const projection = m => m.rows.flat().map(({path,x,y}) => [path,x,y]);
  assert.deepEqual(projection(layout), projection(layoutGraph('team/example', [...paths].reverse())));
});

test('handles very deep paths without recursion and centers an empty graph', () => {
  const depth = 1000;
  const path = Array.from({length:depth}, (_, i) => 'd' + i).join('/');
  const m = layoutGraph('team/deep', [path]);
  assert.equal(m.maxY, depth * 100);
  assert.equal(m.byPath.get(path).x, 0);
  const empty = layoutGraph('team/empty');
  assert.equal(empty.rows.length, 1);
  assert.equal(empty.maxX, 0);
});

test('cursor zoom is quick, bounded and normalizes wheel units', () => {
  assert.ok(cursorZoomFactor(-120)>1.39);
  assert.equal(cursorZoomFactor(-1,1),cursorZoomFactor(-16));
  assert.equal(cursorZoomFactor(-1,2,300),cursorZoomFactor(-300));
  assert.equal(cursorZoomFactor(-1e6),Math.exp(.8));
  assert.equal(cursorZoomFactor(NaN),1);
});

test('diagram overview represents top-level folders without flattening thousands of children',()=>{
  assert.deepEqual(diagramOverview(['src/deep/index.js','src/app.ts','package.json','docs/how.md','README.md'],3),{
    paths:['docs/','src/','package.json'],total:4,
  });
});
