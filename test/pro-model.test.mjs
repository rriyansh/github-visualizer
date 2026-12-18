import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyzeCallGraph} from '../public/pro-ast.mjs';
import {analyzeRegression,parseBoundaryRules} from '../public/pro-regression.mjs';
import {buildRiskMatrix} from '../public/pro-risk-matrix.mjs';
import {buildWorkspaceReport,importWorkspace,workspaceReportHtml,writeWorkspace,readWorkspace} from '../public/pro-workspace.mjs';
import {runWorkerJob} from '../public/pro-worker.mjs';

const scope={repo:'octo/example',sha:'a'.repeat(40)};
test('AST explorer resolves pinned lexical and ESM calls without guessing dynamic calls',()=>{
  const a='src/a.js',b='src/b.js';
  const report=analyzeCallGraph([a,b],[
    {path:a,content:'import {b} from "./b.js"; function a(unused){ if (b()) { if (b()) return 1; } return obj.unknown(); }'},
    {path:b,content:'export function b(){ return true; }'}
  ]);
  assert.equal(report.calls.length,2);
  assert.notEqual(report.calls[0].column,report.calls[1].column);
  const fn=report.functions.find(x=>x.name==='a');
  assert.deepEqual(fn.unusedParameters,['unused']);
  assert.ok(fn.maxNesting>=2);
  assert.equal(report.unresolved,1);
});
test('regression shows new cyclic links, tracked growth and literal module-boundary matches',()=>{
  const files=[{path:'ui/main.js',bytes:10,complexity:1},{path:'db/record.js',bytes:30,complexity:1}];
  const coverage={files:true,edges:true,complexity:true};
  const base={sha:'a'.repeat(40),files,edges:[{from:'db/record.js',to:'ui/main.js'}],coverage};
  const head={sha:'b'.repeat(40),files:[{...files[0],bytes:20,complexity:3},files[1]],coverage,
    edges:[...base.edges,{from:'ui/main.js',to:'db/record.js'}]};
  const result=analyzeRegression({base,head,rules:[{from:'ui',to:'db'}]});
  assert.equal(result.newlyCyclicEdges.total,2);
  assert.equal(result.boundaryViolations.total,1);
  assert.equal(result.trackedBlobGrowth.items[0].delta,10);
  assert.equal(result.complexityIncreases.items[0].delta,2);
  assert.throws(()=>parseBoundaryRules([{from:'../elsewhere',to:'db'}]));
});
test('workspace validation pins scope, stores no recognizable credentials, and escapes reports',()=>{
  const saved={version:1,...scope,annotations:[{path:'src/a.js',note:'<script>token: ghp_'+'X'.repeat(36)+'</script>'}]};
  const workspace=importWorkspace(JSON.stringify(saved),scope);
  let memo;const storage={getItem:()=>memo,setItem:(_,v)=>{memo=v;}};
  assert.ok(writeWorkspace(workspace,scope,storage).ok);
  assert.deepEqual(readWorkspace(scope,storage).workspace,workspace);
  assert.doesNotMatch(memo,/ghp_/);
  assert.throws(()=>importWorkspace(JSON.stringify(saved),{...scope,sha:'b'.repeat(40)}));
  const html=workspaceReportHtml(buildWorkspaceReport({workspace,metrics:{files:2}}));
  assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);
});
test('risk model tracks exact transitive npm slots, including verified major lag and licensing',()=>{
  const content=JSON.stringify({name:'demo',lockfileVersion:3,packages:{
    '':{dependencies:{parent:'1'}},'node_modules/parent':{version:'1.0.0',dependencies:{child:'2'}},
    'node_modules/child':{version:'2.0.0',license:'GPL-3.0-only'}
  }});
  const risk=buildRiskMatrix([{path:'package-lock.json',content}],{packageRisks:[
    {ecosystem:'npm',name:'child',version:'2.0.0',latest:'3.1.0',advisories:[]}
  ]});
  const child=risk.packages.find(r=>r.name==='child');
  assert.equal(child.direct,false);
  assert.equal(child.majorBehind,1);
  assert.equal(child.license,'GPL-3.0-only');
  assert.ok(risk.edges.some(x=>x.to===child.id));
});
test('worker handles a 10,000-file plan and rejects unsupported job and oversize inputs',async()=>{
  const paths=Array.from({length:10000},(_,i)=>'src/group'+Math.floor(i/50)+'/file'+i+'.js');
  const result=await runWorkerJob('layout',{repo:'octo/example',paths,width:800,height:560});
  assert.equal(result.tree.byPath.size,10202);
  assert.ok(result.groups.length>120);
  await assert.rejects(runWorkerJob('no-such-job',{}));
  await assert.rejects(runWorkerJob('ast',{paths:[],sources:[{path:'x.js',content:' '.repeat(262145)}]}));
});
