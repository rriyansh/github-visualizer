import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCoverageMap, MAX_COVERAGE_REPORT_SIZE} from '../public/coverage-map.mjs';

const lcov = (...records) => records.map(([path,...data])=>['SF:'+path,...data,'end_of_record'].join('\n')).join('\n');

test('line coverage merges duplicate reports without double counting line IDs',()=>{
  const result=buildCoverageMap(lcov(
    ['src/a.js','DA:2,0','DA:4,1','DA:5,0'],
    ['src/a.js','DA:2,1','DA:4,0','DA:6,0'],
    ['src/b.js','DA:1,0'],
    ['src/empty.js','LF:0','LH:0']
  ),['src/a.js','src/b.js','src/empty.js','src/missing.js']);
  assert.deepEqual(result.rows,[
    {path:'src/b.js',covered:0,total:1,percent:0},
    {path:'src/a.js',covered:2,total:4,percent:50},
    {path:'src/empty.js',covered:0,total:0,percent:null}
  ]);
  assert.equal(result.format,'lcov');
  assert.equal(result.percent,40);
  assert.equal(result.matchedFiles,3);
  assert.equal(result.unknownFiles,1);
});

test('maps exact, Windows, and local file URI paths while rejecting traversal and ambiguous suffixes',()=>{
  const windows=String.raw`D:\agent\build\src\b.js`;
  const result=buildCoverageMap(lcov(
    ['./a.js','DA:1,1'],
    [windows,'DA:2,0'],
    ['file:///tmp/checkout/src/good%20file.js','DA:3,1'],
    ['/foreign/packages/core/src/a.js','DA:4,1'],
    ['/outside/a.js','DA:5,1'],
    ['../a.js','DA:6,1'],
    ['file:///tmp/%2e%2e/checkout/src/good%20file.js','DA:7,1']
  ),['a.js','src/a.js','packages/core/src/a.js','src/b.js','src/good file.js']);
  assert.deepEqual(result.rows.map(x=>x.path),['src/b.js','a.js','src/good file.js']);
  assert.equal(result.ambiguousRecords,1);
  assert.equal(result.unmatchedRecords,3);
  assert.equal(result.inferredRecords,2);
});

test('absolute checkout root can be enforced and then permits root files',()=>{
  const result=buildCoverageMap(lcov(
    ['/checkout/repo/root.js','DA:1,1'],
    ['/checkout/repo/src/a.js','DA:1,0'],
    ['/checkout/repository/src/a.js','DA:2,1'],
    ['/different/src/a.js','DA:3,1']
  ),['root.js','src/a.js'],{sourceRoot:'/checkout/repo'});
  assert.deepEqual(result.rows.map(x=>x.percent),[0,100]);
  assert.equal(result.unmatchedRecords,2);
  assert.equal(result.inferredRecords,0);
  assert.throws(()=>buildCoverageMap(lcov(['root.js','DA:1,1']),['root.js'],{sourceRoot:'relative'}),/absolute/);
});

test('Istanbul line hits merge statements at the same starting line and skip invalid records',()=>{
  const result=buildCoverageMap(JSON.stringify({
    'src/a.js': {statementMap:{
      0:{start:{line:10}}, 1:{start:{line:10}}, 2:{start:{line:15}},
      3:{start:{line:17},skip:true}, 4:{start:{line:19}}, 5:{start:{line:21}}
    },s:{0:0,1:2,2:0,3:0,4:-1}}
  }),['src/a.js','src/excluded.js']);
  assert.equal(result.format,'istanbul');
  assert.deepEqual(result.rows,[{path:'src/a.js',covered:1,total:2,percent:50}]);
  assert.equal(result.unknownFiles,1);
});

test('does not invent a union for conflicting summary-only records or invalid values',()=>{
  const result=buildCoverageMap(lcov(
    ['conflict.js','LF:10','LH:2'],
    ['conflict.js','LF:10','LH:4'],
    ['invalid.js','LF:2','LH:3'],
    ['good.js','LF:2','LH:1'],
    ['good.js','LF:2','LH:1']
  ),['conflict.js','invalid.js','good.js']);
  assert.equal(result.conflictingFiles,1);
  assert.equal(result.invalidRecords,1);
  assert.equal(result.unknownFiles,2);
  assert.equal(result.total,2);
  assert.equal(result.covered,1);
});

test('unsupported and oversized reports fail without treating missing evidence as zero',()=>{
  assert.throws(()=>buildCoverageMap('arbitrary text',[]),/No source-file records/);
  assert.throws(()=>buildCoverageMap('[]',[]),/Istanbul/);
  assert.throws(()=>buildCoverageMap('é'.repeat(MAX_COVERAGE_REPORT_SIZE/2+1),[]),/4 MiB/);
  const result=buildCoverageMap(lcov(['out/not-checked.js','DA:1,1']),['in.js']);
  assert.equal(result.percent,null);
  assert.equal(result.unknownFiles,1);
  assert.equal(result.unmatchedRecords,1);
});
