import test from 'node:test';
import {deepEqual,equal} from 'node:assert/strict';
import {analyzeDependencies,findModuleSpecifiers,supportsDependencySource} from '../public/dependency-analysis.mjs';
test('finds runtime statements and skips comments, literals and type-only declarations',()=>{
  const code=[
    "// import './comment.js'",
    "const msg = \"require('./string.js')\";",
    "const regex = /require\\('\\.\\/regex\\.js'\\)/;",
    "import type { Shape } from './types.js';",
    "import { type Shape as T } from './inline-types.js';",
    "import { type Shape, parse } from './parser.js';",
    "export * from '../public/index.js';",
    "const item = require('./utils');",
    "const other = import('./defer.js');",
    "const incorrect = router.require('./method.js');",
    "import 'external-package';",
  ].join('\n');
  deepEqual(findModuleSpecifiers(code),['../public/index.js','./defer.js','./parser.js','./utils']);
  deepEqual(findModuleSpecifiers("type T = import('./types.js').T",{typescript:true}),[]);
  equal(supportsDependencySource('types.d.ts'),false);
});
test('distinguishes static and observed edges and finds cycles',()=>{
  const paths=['src/a.ts','src/b.ts','src/c.js','src/data.json'];
  const sources=[{path:'src/a.ts',content:"import './b.js'; import './missing'"},{path:'src/b.ts',content:"export * from './c.js';"}];
  const graph=analyzeDependencies(paths,sources,[{from:'src/a.ts',to:'src/b.ts'},{from:'src/c.js',to:'src/a.ts'},{from:'foo',to:'src/a.ts'}]);
  deepEqual(graph.edges,[
    {from:'src/a.ts',to:'src/b.ts',static:true,observed:true},
    {from:'src/b.ts',to:'src/c.js',static:true,observed:false},
    {from:'src/c.js',to:'src/a.ts',static:false,observed:true},
  ]);
  deepEqual(graph.cycles,[['src/a.ts','src/b.ts','src/c.js']]);
  deepEqual([graph.unresolved,graph.invalidObserved,graph.skipped],[1,1,1]);
});
test('avoids ambiguous resolution and traversal above the repository root',()=>{
  const graph=analyzeDependencies(['a.js','b.js','b.ts','folder/index.js'],[{path:'a.js',content:"import './b'; import '../b.js'; import './folder';"}]);
  deepEqual(graph.edges,[{from:'a.js',to:'folder/index.js',static:true,observed:false}]);
  equal(graph.unresolved,2);
});
