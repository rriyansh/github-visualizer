import assert from 'node:assert/strict';
import test from 'node:test';
import {analyzeComplexity} from '../public/complexity-analysis.mjs';

test('JS scores function length and real decisions, ignoring comments, strings and regex literals',()=>{
 const result=analyzeComplexity('src/app.js', [
  'export function route(input) {',
  '  // if (input) while (true) case 3:',
  '  const expression = /[?](if|case|for)/;',
  '  const text = "if || case";',
  '',
  '  if (input && expression.test(text)) {',
  '    return input ? text : "";',
  '  }',
  '  return null;',
  '}',
 ].join('\n'));
 assert.equal(result.status,'analyzed');
 assert.equal(result.complete,true);
 assert.equal(result.functionCount,1);
 assert.equal(result.longestFunction,8);
 assert.equal(result.maxBranches,3);
 assert.equal(result.score,3);
 assert.equal(result.band,'low');
});

test('JS methods and arrows count, without attributing nested decisions to their outer function',()=>{
 const result=analyzeComplexity('lib.mjs', [
  'class Tools {',
  '  check(input) {',
  '    if (input) {',
  '      const inner = (x) => { if (x && input) return 1; };',
  '      return inner(input);',
  '    }',
  '  }',
  '}',
  'const fallback = (x) => x ?? 2;',
 ].join('\n'));
 assert.equal(result.functionCount,3);
 assert.deepEqual(result.functions.map(f=>[f.line,f.branches]),[[2,1],[4,2],[9,1]]);
});

test('TypeScript declarations and optional properties do not inflate decisions',()=>{
 const result=analyzeComplexity('src/check.ts','function find(input?: string): string { return input?.trim() ?? ""; }');
 assert.equal(result.functionCount,1);
 assert.equal(result.maxBranches,1);
});

test('Python recognizes multiline async defs, inline defs, and stops at dedent',()=>{
 const result=analyzeComplexity('src/api.py',[
  'async def work(',
  '    enabled: bool,',
  '):',
  '    """if for or and while',
  '    except case"""',
  '    # if input: never counted',
  '    if enabled and True:',
  '        return 1',
  '    elif enabled or False:',
  '        return 2',
  '    return 0',
  '',
  'if False: pass',
  'def inline(a): return a if a else 1',
 ].join('\n'));
 assert.equal(result.functionCount,2);
 assert.equal(result.longestFunction,9);
 assert.equal(result.maxBranches,4);
 assert.deepEqual(result.functions.map(f=>[f.line,f.branches]),[[1,4],[14,1]]);
});

test('length and branching combine deterministically; unsupported or malformed input gets no score',()=>{
 const content=['def calculate(flag):',...Array.from({length:22},(_,i)=>'    if flag: value = '+i),'    return value'].join('\n');
 const result=analyzeComplexity('calc.py',content);
 assert.equal(result.longestFunction,24);
 assert.equal(result.maxBranches,22);
 assert.equal(result.score,24);
 assert.equal(result.band,'very-high');
 assert.equal(analyzeComplexity('docs/guide.md',content).status,'unsupported');
 assert.equal(analyzeComplexity('broken.js','function read(){').status,'unparsed');
 assert.equal(analyzeComplexity('broken.py','def read():').status,'unparsed');
 assert.equal(analyzeComplexity('anything.js','// no functions').score,0);
});

test('pathological nested expressions have a shared scan budget and flag partial coverage',()=>{
 const result=analyzeComplexity('deep.js','function outer(){ return '+ 'x=>'.repeat(3500)+'x; }');
 assert.equal(result.status,'analyzed');
 assert.equal(result.complete,false);
 assert.ok(result.functionCount<3501);
});
