import test from 'node:test';
import assert from 'node:assert/strict';
import {createGitHubClient} from '../github-client.mjs';

test('rate headers pause calls until the specified time and surface a safe retry',async()=>{
  let ms=1000,calls=0;
  const github=createGitHubClient({now:()=>ms,token:'test_only_token',fetcher:async(url,options)=>{
    assert.equal(url.origin,'https://api.github.com');assert.equal(options.redirect,'error');
    assert.equal(options.headers.authorization,'Bearer test_only_token');
    calls++;
    return calls===1?Response.json({message:'ignored'},{status:429,headers:{'Retry-After':'45'}}):Response.json({ok:true});
  }});
  await assert.rejects(github('/repos/octo/test'),error=>error.status===429&&error.code==='github_rate_limit'&&error.retryAfter===45);
  await assert.rejects(github('/repos/octo/test'),{status:429});
  assert.equal(calls,1);ms+=45000;
  assert.deepEqual(await github('/repos/octo/test'),{ok:true});assert.equal(calls,2);
});
test('external endpoints never receive credentials and errors never include upstream text',async()=>{
  let calls=0;
  const client=createGitHubClient({token:'test_only_token',fetcher:async(url)=>{calls++;return Response.json({message:'private server data'},{status:500});}});
  for(const value of ['//example.test/repos/foo','https://example.test/repos/x','/repos/../../bad','/users/x#secret'])
    await assert.rejects(client(value),{status:502});
  assert.equal(calls,0);
  await assert.rejects(client('/users/test'),e=>e.status===502&&!e.message.includes('private server data'));
});
test('secondary limit body triggers cooldown, not ordinary 403 or network errors',async()=>{
  const slow=createGitHubClient({fetcher:async()=>Response.json({message:'You have exceeded a secondary rate limit.'},{status:403})});
  await assert.rejects(slow('/users/test'),e=>e.status===429&&e.retryAfter>=60);
  const ordinary=createGitHubClient({fetcher:async()=>Response.json({message:'Not permitted.'},{status:403})});
  await assert.rejects(ordinary('/users/test'),{status:502});
});
