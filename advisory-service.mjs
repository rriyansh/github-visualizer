import {HttpError} from './http-security.mjs';
// Public metadata only. Never forward repository URLs, paths, content or credentials.
const MAX_PACKAGES=60, MAX_LATEST=16, MAX_BODY=1024*1024;
const err=(status,message)=>new HttpError(status,message);
const npm=/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const pypi=/^[a-z0-9][a-z0-9._-]*$/;
const version=/^v?\d[a-z0-9.+!_-]{0,63}$/i;
const idPattern=/^[A-Z][A-Z0-9-]{1,78}[A-Z0-9]$/i;
export function validatePackages(items){
  if(!Array.isArray(items)||items.length<1||items.length>MAX_PACKAGES)
    throw err(400,'Supply 1–60 exact package versions.');
  const unique=new Map();
  for(const {ecosystem,name,version:resolved} of items.map(item=>item??{})){
    if(!['npm','PyPI'].includes(ecosystem)||typeof name!=='string'||name.length>214||
      !(ecosystem==='npm'?npm:pypi).test(name)||typeof resolved!=='string'||!version.test(resolved))
      throw err(400,'Use a supported ecosystem, public package name and exact version.');
    const key=JSON.stringify([ecosystem,name,resolved]);
    if(!unique.has(key))unique.set(key,{ecosystem,name,version:resolved});
  }
  return [...unique.values()];
}
async function boundedJson(response,max=MAX_BODY){
  if(!response.ok||!response.body)throw Error('Upstream request failed.');
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let bytes=0,text='';
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      bytes+=value.byteLength;if(bytes>max){await reader.cancel();throw Error('Upstream response too large.');}
      text+=decoder.decode(value,{stream:true});
    }
  }finally{reader.releaseLock();}
  return JSON.parse(text+decoder.decode());
}

export async function queryPackageRisk(input,{signal,fetcher=fetch,latest=false}={}){
  const packages=validatePackages(input);
  const requestSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(7800)]):AbortSignal.timeout(7800);
  const query={queries:packages.map(({ecosystem,name,version})=>({package:{ecosystem,name},version}))};
  const age=new Map(), candidates=latest?[...new Set(packages.filter(x=>x.ecosystem==='npm').map(x=>x.name))]:[];
  let cursor=0;
  const updates=Array.from({length:Math.min(3,candidates.length,MAX_LATEST)},async()=>{
    while(!requestSignal.aborted&&cursor<Math.min(candidates.length,MAX_LATEST)){
      const name=candidates[cursor++];
      try{
        const res=await fetcher('https://registry.npmjs.org/'+encodeURIComponent(name)+'/latest',{
          redirect:'error',headers:{Accept:'application/json'},signal:requestSignal
        });
        const json=await boundedJson(res,256*1024);
        if(json.name===name&&typeof json.version==='string'&&version.test(json.version))age.set(name,json.version);
      }catch{/* Do not infer age from an unavailable registry response. */}
    }
  });
  let advisoryResults=null;
  try{
    const res=await fetcher('https://api.osv.dev/v1/querybatch',{
      method:'POST',redirect:'error',signal:requestSignal,
      headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(query),
    });
    const json=await boundedJson(res);
    if(Array.isArray(json.results)&&json.results.length===packages.length&&json.results.every(row=>row&&typeof row==='object'&&
      !Array.isArray(row)&&(row.vulns===undefined||Array.isArray(row.vulns))))advisoryResults=json.results;
  }catch{/* Null means no verified result, never no known advisories. */}
  await Promise.all(updates);
  return {
    packages:packages.map((item,i)=>{
      const result=advisoryResults?.[i], raw=result?.vulns??[];
      const ids=raw.map(v=>v?.id).filter(id=>typeof id==='string'&&idPattern.test(id));
      return {...item,advisories:result?[...new Set(ids)].slice(0,25):null,
        partial:!!(result?.next_page_token||raw.length!==ids.length||ids.length>25),
        latest:item.ecosystem==='npm'?age.get(item.name)??null:null};
    }),
    advisoryAvailable:advisoryResults!==null,latestRequested:latest,
    latestLimited:candidates.length>MAX_LATEST,latestVerified:age.size,
  };
}
