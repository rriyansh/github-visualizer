import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtemp,rm,writeFile,symlink,cp} from 'node:fs/promises';
import {once} from 'node:events';
import {get} from 'node:http';
import {buildServer,getMeta,repoKey,readHistory,readSource} from '../server.mjs';

const run=(cwd,...cmd)=>execFileSync('git',cmd,{cwd,encoding:'utf8'}).trim();
async function fixture(t){
  const cwd=await mkdtemp(join(tmpdir(),'visualizer-fixture-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  run(cwd,'init','-q','-b','main');
  run(cwd,'config','user.name','Test Author');
  run(cwd,'config','user.email','test@example.invalid');
  await writeFile(join(cwd,'file with\ttab.txt'),'one\ntwo\n');
  await writeFile(join(cwd,'bin.dat'),Buffer.from([0,1]));
  await symlink('/etc/passwd',join(cwd,'link'));
  run(cwd,'add','.');run(cwd,'commit','-qm','initial');const first=run(cwd,'rev-parse','HEAD');
  await writeFile(join(cwd,'file with\ttab.txt'),'one\nthree\nmore\n');
  run(cwd,'rm','bin.dat');run(cwd,'add','.');run(cwd,'commit','-qm','changed');
  return {cwd,first,head:run(cwd,'rev-parse','HEAD')};
}

test('repository input permits GitHub only and rejects traversal',()=>{
  assert.equal(repoKey('https://github.com/Octo/Test.git/'),'octo/test');
  assert.equal(repoKey('Octo/Test'),'octo/test');
  for(const s of ['https://github.com.evil.test/Octo/Test','https://evil.test/Octo/Test','owner/..','owner/a/b','owner/%2e','owner/a?x','git@github.com:owner/a'])
    assert.throws(()=>repoKey(s),{status:400});
});
test('history is ordered with exact SHA, author, binary marker and line changes',async t=>{
  const {cwd,first,head}=await fixture(t);
  const {commits,truncated}=await readHistory(join(cwd,'.git'),head);
  assert.equal(truncated,false);
  assert.deepEqual(commits.map(c=>c.sha),[first,head]);
  assert.equal(commits[0].author,'Test Author');
  assert.match(commits[0].authorId,/^[a-f0-9]{64}$/);
  assert.equal(commits[0].authorId,commits[1].authorId);
  assert.equal(JSON.stringify(commits).includes('test@example.invalid'),false);
  assert.equal(commits[1].changes.find(c=>c.path==='bin.dat').status,'D');
  assert.equal(commits[0].changes.find(c=>c.path==='bin.dat').binary,true);
  assert.deepEqual(commits[1].changes.find(c=>c.path.includes('tab')),{
    path:'file with\ttab.txt',status:'M',added:2,deleted:1,binary:false});
});
test('different author emails use distinct opaque IDs even with identical Git names',async t=>{
  const {cwd}=await fixture(t);
  run(cwd,'config','user.email','second@example.invalid');
  run(cwd,'commit','--allow-empty','-qm','another author with the same name');
  const {commits}=await readHistory(join(cwd,'.git'),run(cwd,'rev-parse','HEAD'));
  assert.equal(commits[0].author,commits.at(-1).author);
  assert.notEqual(commits[0].authorId,commits.at(-1).authorId);
  assert.equal(JSON.stringify(commits).includes('@example.invalid'),false);
});
test('readSource checks exact commit, relative paths and regular UTF-8 blobs',async t=>{
  const {cwd,first,head}=await fixture(t);const bare=join(cwd,'.git');
  assert.equal((await readSource(bare,first,'file with\ttab.txt')).content,'one\ntwo\n');
  assert.equal((await readSource(bare,head,'file with\ttab.txt')).content,'one\nthree\nmore\n');
  await assert.rejects(readSource(bare,first,'link'),{status:404});
  await assert.rejects(readSource(bare,first,'bin.dat'),{status:415});
  await assert.rejects(readSource(bare,head,'bin.dat'),{status:404});
  await assert.rejects(readSource(bare,head,'../config'),{status:400});
  await assert.rejects(readSource(bare,'HEAD','link'),{status:400});
});
test('merge counts use first parent only',async t=>{
  const {cwd}=await fixture(t);
  run(cwd,'switch','-qc','branch');
  await writeFile(join(cwd,'branch.txt'),'branch\n');run(cwd,'add','.');run(cwd,'commit','-qm','branch');
  run(cwd,'switch','-q','main');
  await writeFile(join(cwd,'main.txt'),'main\n');run(cwd,'add','.');run(cwd,'commit','-qm','main');
  run(cwd,'merge','-q','--no-ff','-m','merge','branch');
  const {commits}=await readHistory(join(cwd,'.git'),run(cwd,'rev-parse','HEAD'));
  assert.equal(commits.length,4);
  assert.deepEqual(commits.at(-1).changes.map(c=>c.path),['branch.txt']);
});
test('HTTP API: metadata, streaming import, unchanged refresh and security guards',async t=>{
  const {cwd,first,head}=await fixture(t);let imports=0;let currentHead=head;
  const lookup=async endpoint=>{
    if(endpoint==='/repos/octo/test')return {private:false,visibility:'public',size:1,full_name:'Octo/Test',default_branch:'main',owner:{login:'Octo',id:1}};
    if(endpoint.endsWith('/commits/main'))return {sha:currentHead};
    if(endpoint==='/users/octo')return {bio:'Bio'};
    if(endpoint==='/repos/octo/test/commits/'+first)return {sha:first,author:{login:'fixture',id:42}};
    throw Error('Unexpected network route '+endpoint);
  };
  assert.equal((await getMeta('Octo/Test',undefined,lookup)).owner.bio,'Bio');
  const server=buildServer({lookup,importRepo:async(info,target,signal)=>{
    imports++;await cp(join(cwd,'.git'),target,{recursive:true});
    return readHistory(target,info.head,{signal});
  }});
  server.listen(0,'127.0.0.1'); await once(server,'listening'); t.after(()=>server.dispose());
  const base='http://127.0.0.1:'+server.address().port;
  assert.equal((await fetch(base+'/api/meta?repo=octo/test')).status,200);
  assert.equal((await fetch(base+'/api/meta?repo=octo/test',{headers:{origin:'https://evil.test'}})).status,403);
  assert.equal(await new Promise(resolve=>get(base+'/api/meta?repo=octo/test',{headers:{host:'evil.test'}},r=>{r.resume();resolve(r.statusCode);})),403);
  assert.equal((await fetch(base+'/server.mjs')).status,404);
  for(const action of ['import','refresh']){
    const response=await fetch(base+'/api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({repo:'Octo/Test'})});
    const events=(await response.text()).trim().split('\n').map(JSON.parse);
    assert.equal(events[0].type,'progress');assert.equal(events.at(-1).type,'result');
    assert.equal(events.at(-1).meta.head,head);
  }
  assert.equal(imports,1);
  assert.equal((await fetch(base+'/api/author?repo=octo/test&sha='+'f'.repeat(40))).status,404);
  const identity=await (await fetch(base+'/api/author?repo=octo/test&sha='+first)).json();
  assert.deepEqual(identity,{sha:first,author:{login:'fixture',avatarUrl:'https://avatars.githubusercontent.com/u/42'}});
  assert.equal((await fetch(base+'/api/source?repo=octo/test&sha='+head+'&path=a')).status,404);
  const params=new URLSearchParams({repo:'octo/test',sha:first,path:'file with\ttab.txt'});
  assert.equal((await (await fetch(base+'/api/source?'+params)).json()).content,'one\ntwo\n');
  await writeFile(join(cwd,'next.txt'),'next\n');
  run(cwd,'add','.');run(cwd,'commit','-qm','next');currentHead=run(cwd,'rev-parse','HEAD');
  const refresh=await fetch(base+'/api/refresh',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"repo":"octo/test"}'});
  const update=(await refresh.text()).trim().split('\n').map(JSON.parse).at(-1);
  assert.equal(update.meta.head,currentHead);
  assert.equal(update.commits.length,3);
  assert.equal(imports,2);
});
