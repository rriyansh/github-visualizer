import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeImpact,compareImportCycles} from '../public/impact-analysis.mjs';
const edge=(from,to,source='static')=>({from,to,[source]:true});
const graph=(edges,options={})=>({edges,skipped:0,unresolved:0,truncated:false,...options});

test('finds reverse dependents, shortest distances, cycles and static/observed scope',()=>{
  const data=graph([edge('a','core'),edge('b','a'),edge('b','core'),edge('c','b'),edge('core','c'),edge('runtime','a','observed')]);
  const impact=analyzeImpact(data,'core');
  assert.deepEqual(impact.direct,[{path:'a',distance:1,via:'core'},{path:'b',distance:1,via:'core'}]);
  assert.deepEqual(impact.transitive,[{path:'c',distance:2,via:'b'}]);
  assert.deepEqual(analyzeImpact(data,'core',{includeObserved:true}).transitive.map(x=>x.path),['c','runtime']);
  assert.deepEqual(analyzeImpact(data,['core','b']).impacted.map(x=>x.path),['a','c']);
  assert.equal(analyzeImpact({...data,truncated:true},'core').complete,false);
});

test('detects new cycle edges, not already cyclic edges or observed-only links',()=>{
  const old=graph([edge('a','b'),edge('a','c','observed')]);
  const next=graph([edge('a','b'),edge('b','a'),edge('a','c','observed'),edge('c','a','observed')]);
  const added=compareImportCycles(old,next);
  assert.deepEqual(added.introduced.map(x=>x.paths),[['a','b']]);
  assert.deepEqual(added.introduced[0].edges.map(x=>[x.from,x.to]),[['a','b'],['b','a']]);
  const widened=compareImportCycles(next,graph([...next.edges,edge('b','b')]));
  assert.deepEqual(widened.introduced[0].edges.map(x=>[x.from,x.to]),[['b','b']]);
  assert.equal(compareImportCycles(next,old).resolved.length,1);
});

test('suppresses partial scans and allows cycles in newly inventoried files',()=>{
  const old=graph([edge('a','b')],{nodes:[{path:'a',analyzed:true},{path:'b',analyzed:true}]});
  const next=graph([edge('a','b'),edge('b','new'),edge('new','a')],{nodes:[{path:'a',analyzed:true},{path:'b',analyzed:true},{path:'new',analyzed:true}]});
  const scope={previousPaths:['a','b'],currentPaths:['a','b','new']};
  assert.deepEqual(compareImportCycles(old,next,scope).introduced[0].paths,['a','b','new']);
  assert.equal(compareImportCycles({...old,skipped:1},next,scope).suppressed,true);
  assert.equal(compareImportCycles(old,next,{...scope,currentPaths:['a','b']}).suppressed,true);
  assert.equal(compareImportCycles({...old,unresolved:1},next,scope).suppressed,true);
  assert.equal(compareImportCycles({...old,nodes:[{path:'a',analyzed:true},{path:'b',analyzed:false}]},next,scope).suppressed,true);
});

test('deep dependency chains do not use recursion',()=>{
  const edges=Array.from({length:15000},(_,i)=>edge('m'+i,'m'+(i+1)));
  assert.equal(analyzeImpact(graph(edges),'m15000').impacted.length,15000);
  assert.equal(compareImportCycles(graph(edges),graph(edges)).introduced.length,0);
});
