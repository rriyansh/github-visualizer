import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {get} from 'node:http';
import {buildServer} from '../server.mjs';
import {readRegressionInputs} from '../pro-compare.mjs';
import {readRepositoryDiff} from '../diff-api.mjs';

test('regression checks Git blob identities and never fetches credential paths',async()=>{
  const sha='7'.repeat(40), tree='3'.repeat(40), secret='1'.repeat(40);
  const content=Buffer.from('export function f(x) { if(x)return 1; return 2; }');
  const expected=createHash('sha1').update('blob '+content.length+'\0').update(content).digest('hex');
  let bad=false;
  const requested=[];
  const lookup=async url=>{
    requested.push(url);
    if(url.includes('/git/commits/'))return {sha,tree:{sha:tree}};
    if(url.includes('/git/trees/'))return {sha:tree,truncated:false,tree:[
      {mode:'100644',type:'blob',sha:expected,path:'src/view.js',size:content.length},
      {mode:'100644',type:'blob',sha:secret,path:'config/.env',size:1}
    ]};
    if(url.endsWith(expected))return {sha:expected,size:content.length,encoding:'base64',content:(bad?Buffer.alloc(content.length,32):content).toString('base64')};
    throw Error('Unexpected input route');
  };
  const payload={base:sha,head:sha,files:[],publicHead:true};
  const valid=await readRegressionInputs('octo/demo',payload,{lookup});
  assert.deepEqual(valid.base.files,[{path:'src/view.js',bytes:content.length,complexity:2}]);
  assert.ok(!requested.some(x=>x.endsWith(secret)));
  bad=true;
  const invalid=await readRegressionInputs('octo/demo',payload,{lookup});
  assert.equal(invalid.base.files[0].complexity,undefined);
  assert.equal(invalid.base.coverage.complexity,false);
  await assert.rejects(readRegressionInputs('octo/demo',{...payload,publicHead:false},{lookup}),{status:422});
});

test('annotated tags resolve to verified commits and compare without executing repository code',async()=>{
  const a='a'.repeat(40), tag='b'.repeat(40);
  const lookup=async url=>{
    if(url.endsWith('/git/ref/tags/v1'))return {ref:'refs/tags/v1',object:{type:'tag',sha:tag}};
    if(url.endsWith('/git/tags/'+tag))return {sha:tag,object:{type:'commit',sha:a}};
    if(url.endsWith('/branches/main'))return {name:'main',commit:{sha:a}};
    throw Error('Unexpected input route');
  };
  const value=await readRepositoryDiff('octo/demo',{base:'refs/tags/v1',head:'main'},{lookup});
  assert.equal(value.base,a);assert.equal(value.head,a);assert.deepEqual(value.files,[]);
});

test('release serves same-origin pinned assets, private diagnostics, and strict headers',async t=>{
  const lookup=async()=>{throw Error('Do not call GitHub during diagnostics');};
  lookup.diagnostics=()=>({quota:{remaining:25,limit:60},resumeAt:null});
  const server=buildServer({publicOrigin:'https://visualizer.example.org',publicApi:true,lookup});
  server.listen(0,'127.0.0.1'); await once(server,'listening');t.after(()=>server.dispose());
  const local='http://127.0.0.1:'+server.address().port;
  const landing=await fetch(local+'/');
  assert.match(await landing.text(),/src="\/app\.mjs" integrity="sha384-[A-Za-z0-9+/]{64}(?: sha384-[A-Za-z0-9+/]{64})?"/);
  assert.match(landing.headers.get('content-security-policy'),/worker-src 'self'/);
  assert.doesNotMatch(landing.headers.get('content-security-policy'),/fonts\.g(?:static|oogleapis)/);
  assert.equal(landing.headers.get('referrer-policy'),'strict-origin-when-cross-origin');
  const font=await fetch(local+'/dm-sans-latin.woff2');assert.equal(font.status,200);assert.equal(font.headers.get('content-type'),'font/woff2');
  const api=await fetch(local+'/api/diagnostics');
  assert.equal(api.status,200);assert.equal((await api.json()).quota.remaining,25);
  const publicStatus=await new Promise((resolve,reject)=>get(local+'/api/diagnostics',{headers:{Host:'visualizer.example.org'}},response=>{response.resume();resolve(response.statusCode);}).on('error',reject));
  assert.equal(publicStatus,404);
  const cross=await fetch(local+'/api/diagnostics',{headers:{Origin:'https://unrelated.example.org'}});
  assert.equal(cross.status,403);assert.equal(cross.headers.get('access-control-allow-origin'),null);
});
