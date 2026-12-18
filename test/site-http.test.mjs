import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {buildServer} from '../server.mjs';
import {HttpError} from '../http-security.mjs';

async function harness(t,opts={}){
  const server=buildServer({publicOrigin:null,publicApi:false,...opts});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.dispose());
  const port=server.address().port;
  return (path,{headers={},method='GET',payload}={})=>new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port,path,method,headers},res=>{
      const chunks=[];res.on('data',c=>chunks.push(c));res.once('end',()=>resolve({status:res.statusCode,headers:res.headers,text:Buffer.concat(chunks).toString()}));
    });req.on('error',reject);req.end(payload);
  });
}
test('local mode cannot be indexed; validated HTTPS mode serves canonical metadata',async t=>{
  const get=await harness(t,{publicOrigin:'https://visualizer.example.com'});
  const local=await get('/');
  assert.equal(local.status,200);assert.match(local.headers['x-robots-tag'],/noindex/);assert(!local.text.includes('rel="canonical"'));
  assert.equal(local.headers['strict-transport-security'],undefined);
  assert.match(local.headers['content-security-policy'],/style-src-attr 'none'/);
  const publicHost={Host:'visualizer.example.com','X-Forwarded-Host':'evil.example.com'};
  const item=await get('/',{headers:{...publicHost,'Sec-Fetch-Site':'cross-site'}});
  assert.equal(item.status,200);assert.match(item.text,/rel="canonical" href="https:\/\/visualizer\.example\.com\//);
  assert.match(item.text,/property="og:image"/);assert.match(item.text,/softwareapplication/i);
  assert.match(item.headers['strict-transport-security'],/max-age/);
  assert.match(item.headers['content-security-policy'],/script-src.*sha256-/);
  assert(!item.text.includes('evil.example.com'));
  const share=await get('/?repo=octo%2Fdemo',{headers:publicHost});assert.match(share.headers['x-robots-tag'],/noindex/);
  assert.match((await get('/robots.txt',{headers:publicHost})).text,/Sitemap: https:\/\/visualizer\.example\.com\/sitemap\.xml/);
  assert.match((await get('/sitemap.xml',{headers:publicHost})).text,/<loc>https:\/\/visualizer\.example\.com\/<\/loc>/);
  assert.match((await get('/robots.txt')).text,/Disallow: \//);
  assert.equal((await get('/api/version',{headers:publicHost})).status,403);
  assert.equal((await get('/',{headers:{Host:'evil.example.com'}})).status,403);
});
test('static assets have type, HEAD support and cache revalidation; routing stays restricted',async t=>{
  const get=await harness(t);
  const image=await get('/social-preview.png',{method:'HEAD'});
  assert.equal(image.status,200);assert.equal(image.headers['content-type'],'image/png');assert.equal(image.text,'');
  assert.equal((await get('/social-preview.png',{headers:{'If-None-Match':image.headers.etag}})).status,304);
  assert.match((await get('/site.webmanifest')).headers['content-type'],/^application\/manifest\+json/);
  assert.equal((await get('/%2e%2e/server.mjs')).status,400);
  assert.equal((await get('/.env')).status,404);
});
test('returns safe retry hints for both JSON and streamed import failures',async t=>{
  let incident=new HttpError(429,'GitHub throttled the request.',{code:'github_rate_limit',retryAfter:90});
  const get=await harness(t,{lookup:async()=>{throw incident;}});
  const api=await get('/api/meta?repo=octo%2Ftest');
  assert.equal(api.status,429);assert.equal(api.headers['retry-after'],'90');
  assert.deepEqual(JSON.parse(api.text),{error:'GitHub throttled the request.',code:'github_rate_limit'});
  const headers={'Content-Type':'application/json'},payload='{"repo":"octo/test"}';
  const stream=await get('/api/import',{method:'POST',headers,payload});
  assert.deepEqual(JSON.parse(stream.text.trim().split('\n').at(-1)),{type:'error',error:'GitHub throttled the request.',code:'github_rate_limit',retryAfter:90});
  incident=Object.assign(Error('secret upstream error'),{status:502});
  const failed=await get('/api/import',{method:'POST',headers,payload});
  assert.match(failed.text,/Unexpected server error/);assert(!failed.text.includes('secret upstream error'));
});
