import {HttpError} from './http-security.mjs';
import {isRateLimited,retryDelay} from './public/request-cache.mjs';

const API_ORIGIN='https://api.github.com';
const RESPONSE_CAP=1024*1024;
const urlFor=endpoint=>{
  if(typeof endpoint!=='string'||!/^\/(?:repos|users)\//.test(endpoint)||/[\u0000-\u0020\\#]/.test(endpoint))throw new HttpError(502,'Invalid upstream request.');
  const url=new URL(endpoint,API_ORIGIN);
  if(url.origin!==API_ORIGIN||!/^\/(?:repos|users)\//.test(url.pathname))throw new HttpError(502,'Invalid upstream request.');
  return url;
};
async function boundedResponse(response,cap){
  if(!response.body)throw new HttpError(502,'GitHub returned no data.');
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let bytes=0,text='';
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      bytes+=value.byteLength;
      if(bytes>cap){await reader.cancel();throw new HttpError(502,'GitHub returned too much data.');}
      text+=decoder.decode(value,{stream:true});
    }
    try{return {value:JSON.parse(text+decoder.decode()),bytes};}
    catch{throw new HttpError(502,'GitHub returned invalid data.');}
  }finally{reader.releaseLock();}
}

export function createGitHubClient({fetcher=fetch,token,now=Date.now}={}){
  // Do not inherit generic credentials and never accept a token from the client.
  const credential=typeof token==='string'&&/^[A-Za-z0-9_-]{8,300}$/.test(token)?token:'';
  const validators=new Map(),flights=new Map(),pollWindows=new Map(),CAP_BYTES=8*1024*1024;
  let resumeAt=0,quota=null,bytesHeld=0,conditionalHits=0,sharedReads=0,httpRequests=0,pollInterval=null;
  const etag=value=>typeof value==='string'&&/^(?:W\/)?"[\u0021\u0023-\u007e]{1,196}"$/.test(value)?value:'';
  const modified=value=>typeof value==='string'&&/^\w{3}, \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)?value:'';
  function evict(key){
    const old=validators.get(key);
    if(old){bytesHeld-=old.bytes;validators.delete(key);}
  }
  function remember(key,candidate){
    evict(key);validators.set(key,candidate);bytesHeld+=candidate.bytes;
    while(bytesHeld>CAP_BYTES||validators.size>80)evict(validators.keys().next().value);
  }
  function follow(promise,signal){
    if(!signal)return promise;
    if(signal.aborted)return Promise.reject(new HttpError(499,'Client disconnected.'));
    return new Promise((resolve,reject)=>{
      const abort=()=>reject(new HttpError(499,'Client disconnected.'));
      signal.addEventListener('abort',abort,{once:true});
      promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
    });
  }
  const readCount=(headers,key)=>{const value=headers.get(key);return typeof value==='string'&&/^\d{1,12}$/.test(value)?Number(value):null;};
  const limited=()=>new HttpError(429,'GitHub is rate limiting requests. Your current replay is still available.',{
    code:'github_rate_limit',retryAfter:Math.max(1,Math.ceil((resumeAt-now())/1000))
  });
  async function upstream(target,key,maxBytes){
    if(now()<resumeAt)throw limited();
    const cached=validators.get(key);
    let response;
    try{
      httpRequests++;
      response=await fetcher(target,{redirect:'error',signal:AbortSignal.timeout(12000),
        headers:{accept:'application/vnd.github+json','user-agent':'GitHub-Visualizer',
          ...(credential?{authorization:'Bearer '+credential}:{}),
          ...(cached?.tag?{'if-none-match':cached.tag}:cached?.updated?{'if-modified-since':cached.updated}:{})}});
    }catch{throw new HttpError(502,'Could not reach the GitHub API.');}
    const remaining=readCount(response.headers,'x-ratelimit-remaining');
    if(remaining!==null)quota={remaining,limit:readCount(response.headers,'x-ratelimit-limit'),
      reset:readCount(response.headers,'x-ratelimit-reset'),checkedAt:now()};
    const wait=readCount(response.headers,'x-poll-interval');
    if(wait&&wait<=86400){
      pollInterval=wait;
      pollWindows.delete(target.href);pollWindows.set(target.href,now()+wait*1000);
      if(pollWindows.size>80)pollWindows.delete(pollWindows.keys().next().value);
    }
    let limitedResponse=isRateLimited(response);
    if(!limitedResponse&&response.status===403){
      const info=await boundedResponse(response,8192).catch(()=>null);
      limitedResponse=typeof info?.value?.message==='string'&&/secondary rate limit|rate limit exceeded/i.test(info.value.message);
    }
    if(limitedResponse){
      resumeAt=Math.max(resumeAt,now()+retryDelay(response.headers,{now:now()}));
      await response.body?.cancel().catch(()=>{});
      throw limited();
    }
    if(remaining===0)resumeAt=Math.max(resumeAt,now()+retryDelay(response.headers,{now:now()}));
    if(response.status===304&&cached){
      conditionalHits++;remember(key,cached);return cached.value;
    }
    if(!response.ok){
      await response.body?.cancel().catch(()=>{});
      if(response.status===404){evict(key);throw new HttpError(404,'Public GitHub repository or resource not found.');}
      if(response.status===409)throw new HttpError(422,'This repository has no commits yet.');
      throw new HttpError(502,'GitHub could not provide repository details.');
    }
    const result=await boundedResponse(response,maxBytes),tag=etag(response.headers.get('etag')),updated=modified(response.headers.get('last-modified'));
    if((tag||updated)&&!/(?:^|,)\s*no-store\b/i.test(response.headers.get('cache-control')??''))remember(key,{...result,tag,updated});
    else evict(key);
    return result.value;
  }
  async function github(endpoint,signal,maxBytes=RESPONSE_CAP){
    const target=urlFor(endpoint),cap=Math.min(maxBytes,RESPONSE_CAP),key=target.href+'#'+cap;
    if(!Number.isSafeInteger(cap)||cap<1)throw new HttpError(502,'Invalid upstream response budget.');
    if(signal?.aborted)throw new HttpError(499,'Client disconnected.');
    const pending=flights.get(key);
    if(pending){sharedReads++;return follow(pending,signal);}
    const next=pollWindows.get(target.href)??0;
    if(now()<resumeAt)throw limited();
    if(now()<next)throw new HttpError(429,'GitHub asked this endpoint to wait before it is polled again.',{
      code:'github_rate_limit',retryAfter:Math.ceil((next-now())/1000)
    });
    if(flights.size>=8)throw new HttpError(429,'GitHub reads are busy. Try again shortly.',{retryAfter:3});
    const work=upstream(target,key,cap).finally(()=>flights.delete(key));
    flights.set(key,work);
    return follow(work,signal);
  }
  github.diagnostics=()=>({quota:quota?{...quota}:null,resumeAt:resumeAt>now()?resumeAt:null,conditionalHits,sharedReads,httpRequests,pollInterval});
  return github;
}
