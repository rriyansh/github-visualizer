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
    try{return JSON.parse(text+decoder.decode());}
    catch{throw new HttpError(502,'GitHub returned invalid data.');}
  }finally{reader.releaseLock();}
}

export function createGitHubClient({fetcher=fetch,token,now=Date.now}={}){
  // Do not inherit generic credentials and never accept a token from the client.
  const credential=typeof token==='string'&&/^[A-Za-z0-9_-]{8,300}$/.test(token)?token:'';
  let resumeAt=0,quota=null;
  const readCount=(headers,key)=>{const value=headers.get(key);return typeof value==='string'&&/^\d{1,12}$/.test(value)?Number(value):null;};
  const limited=()=>new HttpError(429,'GitHub is rate limiting requests. Your current replay is still available.',{
    code:'github_rate_limit',retryAfter:Math.max(1,Math.ceil((resumeAt-now())/1000))
  });
  async function github(endpoint,signal,maxBytes=RESPONSE_CAP){
    const target=urlFor(endpoint);
    if(now()<resumeAt)throw limited();
    const deadline=AbortSignal.timeout(12000);
    let response;
    try{
      response=await fetcher(target,{redirect:'error',signal:signal?AbortSignal.any([signal,deadline]):deadline,
        headers:{accept:'application/vnd.github+json','user-agent':'GitHub-Visualizer',
          ...(credential?{authorization:'Bearer '+credential}:{})}});
    }catch{throw new HttpError(502,'Could not reach the GitHub API.');}
    const remaining=readCount(response.headers,'x-ratelimit-remaining');
    if(remaining!==null)quota={remaining,limit:readCount(response.headers,'x-ratelimit-limit'),
      reset:readCount(response.headers,'x-ratelimit-reset'),checkedAt:now()};
    let limitedResponse=isRateLimited(response);
    if(!limitedResponse&&response.status===403){
      const info=await boundedResponse(response,8192).catch(()=>null);
      limitedResponse=typeof info?.message==='string'&&/secondary rate limit|rate limit exceeded/i.test(info.message);
    }
    if(limitedResponse){
      resumeAt=Math.max(resumeAt,now()+retryDelay(response.headers,{now:now()}));
      await response.body?.cancel().catch(()=>{});
      throw limited();
    }
    if(!response.ok){
      await response.body?.cancel().catch(()=>{});
      if(response.status===404)throw new HttpError(404,'Public GitHub repository or resource not found.');
      if(response.status===409)throw new HttpError(422,'This repository has no commits yet.');
      throw new HttpError(502,'GitHub could not provide repository details.');
    }
    return boundedResponse(response,Math.min(maxBytes,RESPONSE_CAP));
  }
  github.diagnostics=()=>({quota:quota?{...quota}:null,resumeAt:resumeAt>now()?resumeAt:null});
  return github;
}
