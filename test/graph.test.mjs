import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutGraph, cursorZoomFactor, diagramOverview, diagramViewport } from '../public/graph.mjs';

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

test('readable default keeps labels full size and gives broad and deep trees scroll extent', () => {
  const paths = Array.from({length: 400}, (_, i) => 'src/' + i + '/index.ts');
  paths.push('a/b/c/d/e/f/file.ts');
  const model = layoutGraph('test/wide', paths);
  const readable = diagramViewport(model, 390, 330);
  assert.equal(readable.s, 1);
  assert.ok(readable.width > 390);
  assert.ok(readable.height > 330);
  assert.ok(readable.ox - model.maxX * readable.s >= 100);
  assert.ok(readable.ox + model.maxX * readable.s <= readable.width - 100);
  assert.ok(readable.oy + model.maxY * readable.s < readable.height);
  const fit = diagramViewport(model, 390, 330, 'fit');
  assert.deepEqual([fit.width, fit.height], [390, 330]);
  assert.ok(fit.s < readable.s);
  const focus = diagramViewport(model, 390, 330, 'focus', 1.12);
  assert.ok(focus.ox-model.maxX*focus.s>=195);
  assert.ok(focus.height-focus.oy-model.maxY*focus.s>=164.999999);
});

test('small trees stay centered at readable scale without unnecessary scrolling', () => {
  const model=layoutGraph('test/small',['README.md','src/main.js']);
  const view=diagramViewport(model,1100,500);
  assert.deepEqual([view.width,view.height,view.ox],[1100,500,550]);
  assert.ok(view.s>=1);
});
