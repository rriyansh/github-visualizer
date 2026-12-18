import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {buildServer} from '../server.mjs';
test('advisory endpoint requires same-origin explicit consent; sends only public tuples',async t=>{
  const calls=[];
  const server=buildServer({advisoryLookup:async (packages,{latest})=>{calls.push({packages,latest});return {packages:[]};}});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.dispose());
  const base='http://127.0.0.1:'+server.address().port;
  const send=(payload,origin)=>fetch(base+'/api/package-risk',{method:'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify(payload)});
  const packages=[{ecosystem:'npm',name:'example',version:'2.3.4'}];
  assert.equal((await send({packages,consent:true},'https://example.test')).status,403);
  assert.equal((await send({packages,consent:true})).status,403);
  assert.equal((await send({packages},base)).status,400);
  assert.equal((await send({packages,repo:'ignored',consent:true,latest:true},base)).status,200);
  assert.deepEqual(calls,[{packages,latest:true}]);
});
