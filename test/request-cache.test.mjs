import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequestCache,isRateLimited,retryDelay} from '../public/request-cache.mjs';

const deferred=()=>{
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
};

test('coalesces pending reads and measures TTL from successful fulfillment',async()=>{
  let time=0,calls=0;
  const cache=createRequestCache({ttlMs:20,now:()=>time}), held=deferred();
  const load=()=>{calls++;return held.promise;};
  const first=cache.get('a',load), second=cache.get('a',load);
  assert.equal(first,second);
  time=200;held.resolve('old');
  assert.deepEqual(await Promise.all([first,second]),['old','old']);
  time=219;assert.equal(await cache.get('a',load),'old');
  time=220;assert.equal(cache.peek('a'),undefined);
  assert.equal(cache.peek('a',{stale:true}),'old');
  assert.equal(await cache.get('a',()=> 'new'),'new');
  assert.equal(calls,1);
});

test('only caches successful results and evicts least recently used entries',async()=>{
  const cache=createRequestCache({maxEntries:2});
  await assert.rejects(cache.get('transient',()=>{throw Error('off');}),/off/);
  assert.equal(await cache.get('transient',()=>1),1);
  await cache.get('b',()=>2);
  await cache.get('transient',()=>100);
  await cache.get('c',()=>3);
  assert.equal(cache.peek('b'),undefined);
  assert.equal(cache.peek('transient'),1);
  assert.equal(cache.peek('c'),3);
});

test('clear and delete prevent stale requests from replacing current results',async()=>{
  const cache=createRequestCache(), old=deferred(), resurrect=deferred();
  const first=cache.get('a',()=>old.promise);
  cache.clear();
  assert.equal(await cache.get('a',()=>9),9);
  old.resolve(7);assert.equal(await first,7);
  assert.equal(cache.peek('a'),9);
  const later=cache.get('b',()=>resurrect.promise);
  cache.delete('b');resurrect.resolve(8);await later;
  assert.equal(cache.peek('b'),undefined);
});

test('caps total outstanding work, including invalidated requests',async()=>{
  const cache=createRequestCache({maxPending:1}), held=deferred();
  const first=cache.get('a',()=>held.promise);
  const reuse=cache.get('a',()=>false);
  assert.equal(first,reuse);
  cache.clear();
  await assert.rejects(cache.get('b',()=>2),{code:'REQUEST_CACHE_BUSY'});
  held.resolve(1);await first;
  assert.equal(await cache.get('b',()=>2),2);
});

test('identifies quota signals without relabeling ordinary permission failures',()=>{
  assert.equal(isRateLimited({status:429}),true);
  assert.equal(isRateLimited({status:403,headers:new Headers({'Retry-After':'9'})}),true);
  assert.equal(isRateLimited({status:403,headers:{'X-RateLimit-Remaining':'0'}}),true);
  assert.equal(isRateLimited({status:403,headers:{'X-RateLimit-Remaining':'3'}}),false);
  assert.equal(isRateLimited({status:200,headers:{'X-RateLimit-Remaining':'0'}}),false);
});

test('respects quota retry hints, falls back on malformed values and clamps long waits',()=>{
  const now=Date.UTC(2026,11,18,0,0,0), epoch=String(now/1000+30);
  assert.equal(retryDelay({'Retry-After':'5','X-RateLimit-Remaining':'0','X-RateLimit-Reset':epoch},{now}),30_000);
  assert.equal(retryDelay({'Retry-After':'5','X-RateLimit-Remaining':'10','X-RateLimit-Reset':epoch},{now}),5_000);
  assert.equal(retryDelay(new Headers({'Retry-After':new Date(now+9_000).toUTCString()}),{now}),9_000);
  assert.equal(retryDelay({'Retry-After':'3x','X-RateLimit-Reset':'999oops'},{now}),60_000);
  assert.equal(retryDelay({'Retry-After':'9999999999999'},{now,maxMs:120_000}),120_000);
  assert.equal(retryDelay({'Retry-After':'Wed, 01 Jan 2020 00:00:00 GMT'},{now,fallbackMs:2_000}),2_000);
});
