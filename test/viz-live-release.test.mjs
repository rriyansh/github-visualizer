import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHmac} from 'node:crypto';
import {createGitHubClient} from '../github-client.mjs';
import {buildServer} from '../server.mjs';
import {mergeLiveDelta,createLiveSchedule} from '../public/pro-live-sync.mjs';
import {scanProblems,previewProblemFix} from '../public/pro-problems.mjs';
import {makeLocalPatch} from '../public/pro-problems-panel.mjs';
const A='a'.repeat(40), B='b'.repeat(40), C='c'.repeat(40), repo='octo/demo';
const date='2026-01-03T08:10:21+05:30';
const baseCommit={sha:A,date,author:'Fixture',authorId:null,changes:[]};
const body={type:'delta',repo,base:A,head:B,commits:[{sha:B,parent:A,date,author:'Fixture',authorId:null,
  changes:[{path:'src/demo.json',status:'M',added:1,deleted:1,binary:false}]}]};
test('same-endpoint callers coalesce and a 304 reconstructs a verified response',async()=>{
  let asks=0, now=0;
  const client=createGitHubClient({now:()=>now,token:'fixture_token',fetcher:async(url,options)=>{
    assert.equal(url.origin,'https://api.github.com');
    asks++;
    if(asks===1)return Response.json({sha:A},{headers:{ETag:'W/"fixture-1"','x-poll-interval':'300'}});
    assert.equal(options.headers['if-none-match'],'W/"fixture-1"');
    return new Response(null,{status:304});
  }});
  const route='/repos/octo/demo/git/ref/heads/main';
  const one=client(route),two=client(route);
  assert.deepEqual(await one,{sha:A});assert.deepEqual(await two,{sha:A});assert.equal(asks,1);
  await assert.rejects(client(route),{status:429});
  now=300000;assert.deepEqual(await client(route),{sha:A});assert.equal(asks,2);
  assert.equal(client.diagnostics().conditionalHits,1);assert.equal(client.diagnostics().pollInterval,300);
});
test('live delta is append-only and obeys cooldown across hidden and offline states',()=>{
  const snapshot={meta:{repo,head:A},commits:[baseCommit]};
  assert.equal(mergeLiveDelta(snapshot,body,{frameSha:A}).frameSha,B);
  const wrong={...body,commits:body.commits.map(c=>({...c,parent:C}))};
  assert.equal(mergeLiveDelta(snapshot,wrong).status,'retained');
  assert.equal(mergeLiveDelta(snapshot,body,{maxCommits:1}).status,'retained');
  const schedule=createLiveSchedule({now:()=>1000,random:()=>0.5,baseMs:90000});
  assert.equal(schedule.next('rate-limited',{hidden:true,retryAfterMs:300000}),null);
  assert.equal(schedule.next('resume',{now:2000}),299000);
  assert.equal(schedule.next('initial',{online:false}),null);
});
test('same-origin live sync keeps a cached baseline and only reads an authorized fast-forward',async t=>{
  let head=A,initial=0,deltaReads=0;
  const lookup=async endpoint=>{
    if(endpoint==='/repos/octo/demo')return {private:false,visibility:'public',size:1,full_name:'octo/demo',default_branch:'main',owner:{login:'octo',id:1}};
    if(endpoint==='/repos/octo/demo/commits/main')return {sha:A};
    if(endpoint==='/users/octo')return {};
    if(endpoint.endsWith('/git/ref/heads/main'))return {ref:'refs/heads/main',object:{type:'commit',sha:head}};
    if(endpoint.includes('/compare/'))return {status:head===C?'diverged':'ahead',ahead_by:1,behind_by:head===C?1:0,
      base_commit:{sha:A},merge_base_commit:{sha:A}};
    throw Error('Unexpected route');
  };
  const server=buildServer({lookup,syncLookup:lookup,comparisonLookup:lookup,
    importRepo:async()=>{initial++;return {commits:[baseCommit],truncated:false};},
    syncReader:async()=>{deltaReads++;return body.commits;}});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.dispose());
  const url='http://127.0.0.1:'+server.address().port;
  const call=(route,payload,origin=url)=>fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(payload)});
  assert.equal((await call('/api/sync',{repo,base:A},'https://other.example')).status,403);
  assert.equal((await (await call('/api/sync',{repo,base:A})).json()).reason,'not_imported');
  await (await call('/api/import',{repo})).text();
  assert.equal((await (await call('/api/sync',{repo,base:A})).json()).type,'unchanged');
  head=C;
  assert.equal((await (await call('/api/sync',{repo,base:A})).json()).reason,'not_fast_forward');
  head=B;
  const delta=await (await call('/api/sync',{repo,base:A})).json();
  assert.equal(delta.type,'delta');assert.equal(delta.commits[0].parent,A);
  assert.equal((await (await call('/api/sync',{repo,base:B})).json()).type,'unchanged');
  assert.equal(initial,1);assert.equal(deltaReads,1);
});
test('Problems reports exact locations and emits only validated, read-only JSON fixes',()=>{
  const file={path:'src/demo.json',content:'{\r\n  "active": true,\r\n}\r\n'};
  const scanned=scanProblems([file.path],[file]);
  const issue=scanned.problems.find(x=>x.code==='json.trailing-comma');
  assert.equal(issue.line,2);
  const result=previewProblemFix(file.content,issue);
  assert.equal(result.ok,true);
  assert.equal(JSON.parse(result.content).active,true);
  assert.equal(previewProblemFix(file.content+'extra',issue).ok,false);
  assert.match(makeLocalPatch(file.path,file.content,result.content),/^--- a\/src\/demo.json/m);
  assert.match(makeLocalPatch(file.path,file.content,result.content),/^\+  "active": true\r$/m);
  assert.equal(scanProblems([file.path],[{...file,redacted:true}]).checked.length,0);
});

test('optional signed webhook only notifies listeners for verified public branch pushes',async t=>{
  const secret='fixture-only-unusable-webhook-secret';
  const lookup=async endpoint=>{
    if(endpoint==='/repos/octo/demo')return {private:false,visibility:'public',size:1,full_name:'octo/demo',default_branch:'main',owner:{login:'octo',id:1}};
    if(endpoint==='/repos/octo/demo/commits/main')return {sha:A};
    return {};
  };
  const server=buildServer({lookup,pushSecret:secret,importRepo:async()=>({commits:[baseCommit],truncated:false})});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.dispose());
  const origin='http://127.0.0.1:'+server.address().port;
  await (await fetch(origin+'/api/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({repo})})).text();
  const stream=await fetch(origin+'/api/live-hints?repo='+encodeURIComponent(repo));
  assert.equal(stream.status,200);const reader=stream.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.match((await reader.read()).value,/connected/);
  const payload=JSON.stringify({repository:{full_name:repo,private:false,default_branch:'main'},ref:'refs/heads/main',after:B});
  const digest=createHmac('sha256',secret).update(payload).digest('hex');
  const headers={'Content-Type':'application/json','X-GitHub-Event':'push','X-GitHub-Delivery':'eb042111-4810-4cc0-9229-a9a9a9a9a9a9'};
  const post=signature=>fetch(origin+'/api/webhooks/github',{method:'POST',headers:{...headers,'X-Hub-Signature-256':signature},body:payload});
  assert.equal((await post('sha256='+'0'.repeat(64))).status,403);
  assert.equal((await post('sha256='+digest)).status,204);
  assert.match((await reader.read()).value,new RegExp(B));
  await reader.cancel();
});
