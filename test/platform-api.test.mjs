import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {buildServer} from '../server.mjs';
import {execFileSync} from 'node:child_process';
import {mkdtemp,writeFile,cp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readHistory} from '../server.mjs';

test('size and diff endpoints require an imported public repo; comparison is same-origin only',async t=>{
 const fixture=await mkdtemp(join(tmpdir(),'viz-platform-api-'));
 t.after(()=>rm(fixture,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',['-C',fixture,...args],{encoding:'utf8'}).trim();
 git('init','-qb','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.test');
 await writeFile(join(fixture,'demo.js'),'const a=1;\n');
 git('add','.');git('commit','-qm','fixture');
 const sha=git('rev-parse','HEAD');
 const lookup=async endpoint=>{
  if(endpoint==='/repos/octo/demo')return {private:false,visibility:'public',size:2,full_name:'Octo/Demo',default_branch:'main',owner:{login:'Octo',id:1}};
  if(endpoint.endsWith('/commits/main'))return {sha};
  return {};
 };
 const server=buildServer({lookup,comparisonLookup:async()=>({name:'main',commit:{sha}}),
  importRepo:async(info,target,signal)=>{await cp(join(fixture,'.git'),target,{recursive:true});return readHistory(target,info.head,{signal});}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.dispose());
 const base='http://127.0.0.1:'+server.address().port;
 const sizes=base+'/api/sizes?repo=octo/demo&sha='+sha;
 const diff=origin=>fetch(base+'/api/diff',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
  body:'{"repo":"octo/demo","base":"main","head":"main"}'});
 assert.equal((await fetch(sizes)).status,404);
 assert.equal((await diff('https://example.test')).status,403);
 assert.equal((await diff(base)).status,404);
 await (await fetch(base+'/api/import',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"repo":"octo/demo"}'})).text();
 const exact=await (await fetch(sizes)).json();
 assert.equal(exact.totalFiles,1);assert.deepEqual(exact.files,[{path:'demo.js',bytes:11}]);
 const response=await diff(base);assert.equal(response.status,200);
 const comparison=await response.json();assert.deepEqual(comparison.files,[]);assert.equal(comparison.evidence.complete,true);
});
