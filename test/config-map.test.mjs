import test from 'node:test';
import assert from 'node:assert/strict';
import {buildConfigMap,supportsConfigSource} from '../public/config-map.mjs';

test('reads named JS environment usage without recording comments, strings, values, or dynamic references',()=>{
  const content=[
    '// process.env.COMMENT', '/* process.env.ALSO_COMMENT */',
    '"Deno.env.get(\\"JUST_TEXT\\")"', 'const pattern = /process.env.REGEX_LITERAL/;',
    'const a = process.env.PORT;',
    "const b = process.env['DATABASE_URL'];",
    'const c = process.env?.["API_KEY"];',
    'const d = import.meta.env.VITE_FLAG;',
    "const e = Deno.env.get('DENO_TOKEN');",
    'const f = Bun.env.FEATURE;',
    'const g = process.env[dynamic];',
    'ctx.process.env.FOREIGN;',
    'const privateExample = "DO_NOT_RETURN";'
  ].join('\n');
  const map=buildConfigMap(['src/index.ts'],[{path:'src/index.ts',content}]);
  assert.deepEqual(map.variables.map(x=>x.name),['API_KEY','DATABASE_URL','DENO_TOKEN','FEATURE','PORT','VITE_FLAG']);
  assert.deepEqual(map.variables[0].modules,['src/index.ts']);
  assert.equal(map.partial,false);
  assert.equal(JSON.stringify(map).includes('DO_NOT_RETURN'),false);
});

test('recognizes Python qualified and explicitly imported getenv forms; ignores Prose and env values',()=>{
  const content=[
    '"""from os import getenv; getenv("DOC")"""',
    'import os as sysos',
    'from os import (', '    getenv as readenv,', '    environ', ')',
    '# os.getenv("COMMENT")',
    'readenv("STRIPE", "DO_NOT_RETURN")',
    "sysos.environ['DJANGO_SETTINGS_MODULE']",
    "environ.get('LOG_LEVEL')",
    "os.getenv('CACHE')",
    "getenv('NOT_BOUND')"
  ].join('\n');
  const map=buildConfigMap(['pkg/app.py'],[{path:'pkg/app.py',content}]);
  assert.deepEqual(map.variables.map(x=>x.name),['CACHE','DJANGO_SETTINGS_MODULE','LOG_LEVEL','STRIPE']);
  assert.equal(JSON.stringify(map).includes('DO_NOT_RETURN'),false);
});

test('maps bounded known config paths via resource calls and static links; dotenv files are inventory only',()=>{
  const paths=['.env','.env.production','.github/workflows/check.yml','src/app.js','src/config.json','src/env.ts',
    'config/service.toml','else/settings.yaml','docs/example.js','vendor/fixture.js'];
  const sources=[
    {path:'src/app.js',content:[
      "readFileSync('./config.json');", "open('config/service.toml')",
      "new URL('../config/service.toml', import.meta.url);",
      "readFile('/else/settings.yaml')", "readFile('../missing/../settings.yaml')",
      "const help = 'else/settings.yaml';",
      "process.env.APP_PORT;"
    ].join('\n')},
    {path:'src/env.ts',content:"export const sample = process.env.APP_PORT;"},
    {path:'.env',content:"SENSITIVE_SECRET=DO_NOT_RETURN\nprocess.env.SECRET_DECOY"},
    {path:'.env.production',content:"process.env.SECOND_SECRET_DECOY"},
    {path:'docs/example.js',content:"process.env.EXAMPLE"}
  ];
  const model=buildConfigMap(paths,sources,[
    {from:'src/env.ts',to:'src/config.json',static:true},
    {from:'src/env.ts',to:'else/settings.yaml',observed:true},
    {from:'src/not-scanned.js',to:'else/settings.yaml',static:true},
  ]);
  assert.equal(supportsConfigSource('.env.production.ts'),false);
  assert.equal(supportsConfigSource('src/env.ts'),true);
  assert.deepEqual(model.variables,[{name:'APP_PORT',modules:['src/app.js','src/env.ts']}]);
  assert.equal(model.examined,2);
  assert.equal(model.partial,false);
  assert.deepEqual(model.files.map(x=>[x.path,x.modules]),[
    ['.env',[]],['.env.production',[]],['.github/workflows/check.yml',[]],
    ['config/service.toml',['src/app.js']],['else/settings.yaml',[]],['src/config.json',['src/app.js','src/env.ts']]
  ]);
  assert.equal(JSON.stringify(model).includes('DO_NOT_RETURN'),false);
});

test('signals sampled or unsupported lexical sections and rejects invalid inventory paths',()=>{
  const skipped=buildConfigMap(['a.js','b.js','../../.env'],[{path:'a.js',content:'process.env.VISIBLE;'}]);
  assert.equal(skipped.examined,1);
  assert.equal(skipped.eligible,2);
  assert.equal(skipped.partial,true);
  assert.equal(skipped.files.length,0);
  const template='const t = '+String.fromCharCode(96)+'sample '+String.fromCharCode(36)+'{process.env.HIDDEN}'+String.fromCharCode(96);
  const incomplete=buildConfigMap(['a.js'],[{path:'a.js',content:'process.env.VISIBLE;\n'+template}]);
  assert.deepEqual(incomplete.variables.map(x=>x.name),['VISIBLE']);
  assert.equal(incomplete.partial,true);
});
