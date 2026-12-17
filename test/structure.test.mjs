import test from 'node:test';
import assert from 'node:assert/strict';
import {listStructure} from '../public/structure.mjs';

test('flowchart keeps descendants under their parents; tree expands only open folders',()=>{
  const paths=['src/index.js','README.md','src/test/spec.js','docs/guide.md'];
  const locate=rows=>rows.map(({node,depth})=>[node.path,depth]);
  assert.deepEqual(locate(listStructure(paths)),[
    ['docs',0],['docs/guide.md',1],['src',0],['src/test',1],['src/test/spec.js',2],['src/index.js',1],['README.md',0]
  ]);
  assert.deepEqual(locate(listStructure(paths,new Set(['src']))),[['docs',0],['src',0],['src/test',1],['src/index.js',1],['README.md',0]]);
});
