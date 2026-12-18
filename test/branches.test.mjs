import {strict as assert} from 'node:assert';
import {once} from 'node:events';
import test from 'node:test';
import {buildServer,readBranches} from '../server.mjs';

const sha=n=>n.toString(16).padStart(40,'0');
const branch=(name,n,protectedBranch=false)=>({name,protected:protectedBranch,commit:{sha:sha(n)}});
const data=(status,ahead_by,behind_by,base,mergeBase)=>({status,ahead_by,behind_by,
  base_commit:{sha:sha(base)},merge_base_commit:{sha:sha(mergeBase)}});
const meta={repo:'Octo/Test',defaultBranch:'main',head:sha(1)};
const root='/repos/octo/test';

test('compares immutable current GitHub heads, deduplicating refs that share a head',async()=>{
  const compared=[];
  const graph=await readBranches(meta,undefined,async endpoint=>{
    if(endpoint===root+'/branches?per_page=33')return [branch('ahead',3),branch('same',2),branch('main',2,true),branch('aliased',3),branch('behind',4),branch('diverged',5),branch('unavailable',6),branch('bad',7)];
    const found=/\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})\?per_page=1$/.exec(endpoint);
    assert.equal(found?.[1],sha(2));
    const n=Number.parseInt(found[2],16);compared.push(n);
    if(n===6)throw new Error('unavailable');
    return {3:data('ahead',4,0,2,2),4:data('behind',0,2,2,4),5:data('diverged',3,4,2,1),7:data('ahead',4,0,1,1)}[n];
  });
  assert.equal(graph.defaultHead,sha(2));
  assert.equal(graph.defaultHeadFromReplay,false);
  assert.equal(graph.branches[0].protected,true);
  assert.equal(graph.truncated,false);
  assert.deepEqual(Object.fromEntries(graph.branches.map(b=>[b.name,[b.relation,b.ahead,b.behind,b.mergeBase]])),{
    main:['default',0,0,sha(2)],ahead:['ahead',4,0,sha(2)],aliased:['ahead',4,0,sha(2)],
    bad:['unknown',null,null,null],behind:['behind',0,2,sha(4)],diverged:['diverged',3,4,sha(1)],
    same:['same',0,0,sha(2)],unavailable:['unknown',null,null,null],
  });
  assert.deepEqual(compared.sort((a,b)=>a-b),[3,4,5,6,7]);
});

test('bounds branch and comparison work and labels an unavailable live default honestly',async()=>{
  let compares=0;
  const graph=await readBranches(meta,undefined,async endpoint=>{
    if(endpoint===root+'/branches?per_page=33')return Array.from({length:33},(_,i)=>branch('feature-'+i,i+2));
    if(endpoint===root+'/branches/main')throw new Error('unavailable');
    compares++;
    return data('ahead',1,0,1,1);
  });
  assert.equal(compares,8);
  assert.equal(graph.comparisonLimited,true);
  assert.equal(graph.branches.length,32);
  assert.equal(graph.branches.filter(ref=>ref.relation==='unknown').length,23);
  assert.equal(graph.defaultHeadFromReplay,true);
  assert.equal(graph.truncated,true);
});

test('HTTP branch map requires import, validates repo and origin, and shares an in-flight cached map',async t=>{
  let lists=0;
  const server=buildServer({
    lookup:async endpoint=>{
      if(endpoint===root)return {private:false,visibility:'public',size:1,full_name:'Octo/Test',default_branch:'main',owner:{login:'Octo',id:1}};
      if(endpoint===root+'/commits/main')return {sha:sha(1)};
      if(endpoint==='/users/octo')return {};
      if(endpoint===root+'/branches?per_page=33'){lists++;await new Promise(r=>setTimeout(r,20));return [branch('main',1)];}
      throw new Error('unexpected endpoint');
    },
    importRepo:async()=>({commits:[{sha:sha(1)}],truncated:false}),
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.dispose());
  const base='http://127.0.0.1:'+server.address().port, url=base+'/api/branches?repo=octo/test';
  assert.equal((await fetch(url)).status,404);
  assert.equal((await fetch(url.replace('octo/test','octo/..'))).status,400);
  assert.equal((await fetch(url,{headers:{origin:'https://example.invalid'}})).status,403);
  const imported=await fetch(base+'/api/import',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"repo":"octo/test"}'});
  assert.equal((await imported.text()).trim().split('\n').map(JSON.parse).at(-1).type,'result');
  const [a,b]=await Promise.all([fetch(url).then(r=>r.json()),fetch(url).then(r=>r.json())]);
  assert.deepEqual(a,b);
  assert.equal(a.branches[0].name,'main');
  assert.deepEqual(await fetch(url).then(r=>r.json()),a);
  assert.equal(lists,1);
});
