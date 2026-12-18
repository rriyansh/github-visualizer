// Bounded, per-page cache for successful reads. In-flight results are never
// repopulated after clear/delete, even if their network request still finishes.
export function createRequestCache({maxEntries=60,ttlMs=120_000,maxPending=16,now=Date.now}={}){
  if(!Number.isSafeInteger(maxEntries)||maxEntries<0||!Number.isSafeInteger(maxPending)||maxPending<1||
      !Number.isFinite(ttlMs)||ttlMs<0||typeof now!=='function')throw TypeError('Invalid request cache limits.');
  const values=new Map(),pending=new Map();
  let active=0,hits=0,misses=0,coalesced=0;
  function peek(key,{stale=false}={}){
    const hit=values.get(key);
    return hit&&(stale||hit.expires>now())?hit.value:undefined;
  }
  function get(key,loader,options={}){
    const old=values.get(key);
    if(old&&old.expires>now()){
      hits++;values.delete(key);values.set(key,old);
      return Promise.resolve(old.value);
    }
    const flight=pending.get(key);
    if(flight){coalesced++;return flight;}
    misses++;
    if(active>=maxPending){
      return Promise.reject(Object.assign(Error('Too many reads in progress. Try again shortly.'),{code:'REQUEST_CACHE_BUSY'}));
    }
    const duration=options.ttlMs??ttlMs;
    if(!Number.isFinite(duration)||duration<0||typeof loader!=='function')
      return Promise.reject(TypeError('Invalid cache read.'));
    active++;
    let request;
    request=Promise.resolve().then(loader).then(value=>{
      if(pending.get(key)===request&&duration>0&&maxEntries>0){
        values.delete(key);values.set(key,{value,expires:now()+duration});
        while(values.size>maxEntries)values.delete(values.keys().next().value);
      }
      return value;
    }).finally(()=>{
      active--;
      if(pending.get(key)===request)pending.delete(key);
    });
    pending.set(key,request);
    return request;
  }
  function clear(){values.clear();pending.clear();}
  function remove(key){values.delete(key);pending.delete(key);}
  return {get,peek,clear,delete:remove,stats:()=>({hits,misses,coalesced,pending:active,entries:values.size})};
}

const field=(headers,key)=>{
  if(typeof headers?.get==='function')return String(headers.get(key)??'').trim();
  if(!headers||typeof headers!=='object')return '';
  const name=Object.keys(headers).find(name=>name.toLowerCase()===key);
  return name&&typeof headers[name]==='string'?headers[name].trim():'';
};
const integer=value=>/^\d{1,13}$/.test(value)?Number(value):null;
const httpDate=/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

export function isRateLimited(response){
  return response?.status===429||(response?.status===403&&
    (field(response.headers,'x-ratelimit-remaining')==='0'||!!field(response.headers,'retry-after')));
}

// GitHub advises waiting for Retry-After, or for the primary quota reset when
// the remaining quota is zero. Do not use a primary reset to defer secondary
// limits when there is still primary quota remaining.
export function retryDelay(headers,{now=Date.now(),fallbackMs=60_000,maxMs=3_600_000}={}){
  const ceiling=Number.isFinite(maxMs)&&maxMs>0?maxMs:3_600_000;
  const fallback=Number.isFinite(fallbackMs)&&fallbackMs>0?fallbackMs:60_000;
  const time=Number.isFinite(now)?now:Date.now();
  const after=field(headers,'retry-after'), delta=integer(after);
  const fromAfter=delta!==null?delta*1000:httpDate.test(after)?Date.parse(after)-time:NaN;
  const remaining=field(headers,'x-ratelimit-remaining'), reset=integer(field(headers,'x-ratelimit-reset'));
  const fromReset=(remaining===''||remaining==='0')&&reset!==null?reset*1000-time:NaN;
  const delays=[fromAfter,fromReset].filter(n=>Number.isFinite(n)&&n>0);
  return Math.ceil(Math.min(ceiling,Math.max(1000,delays.length?Math.max(...delays):fallback)));
}
