import {parseRepositoryInput} from './repository-input.mjs';
import {moduleOf} from './bus-factor.mjs';
const modes=new Set(['diagram','flow','tree']);
const sha=/^[0-9a-f]{40}$/i;
const token=/^[a-zA-Z][a-zA-Z0-9-]{0,32}$/;
const allowedFilters=new Set(['query','hide','churn','year','locale','signals','method','deps','simulate','sort','scope','cycle','baseline','license','exportView','exportFormat','dfBase','dfHead','dfPr']);
const safe=(value,max)=>typeof value==='string'&&value.length<=max&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value);
export const validRepoPath=path=>safe(path,700)&&path.length>0&&path.split('/').every(p=>p&&p!=='.'&&p!=='..')&&!path.includes('\\');

export function parseViewState(params){
  const bag=params instanceof URLSearchParams?params:new URLSearchParams(params);
  const repo=parseRepositoryInput(bag.get('repo'));
  const zoom=Number(bag.get('zoom')||1), file=bag.get('file'), panel=bag.get('panel');
  const mode=bag.get('mode');
  const filters={};
  for(const key of allowedFilters){
    const value=bag.get('f.'+key);if(safe(value,180))filters[key]=value;
  }
  return {
    repo:repo?.key??'', sha:sha.test(bag.get('sha')??'')?bag.get('sha').toLowerCase():'',
    mode:modes.has(mode)?mode:'diagram', panel:token.test(panel??'')?panel:'',
    zoom:Number.isFinite(zoom)?Math.min(1.6,Math.max(.8,Math.round(zoom*10)/10)):1,
    file:validRepoPath(file)?file:'', filters
  };
}

export function shareViewQuery(state){
  const draft=new URLSearchParams();
  for(const key of ['repo','sha','mode','panel','zoom','file'])if(state[key]!=null)draft.set(key,String(state[key]));
  for(const [key,value] of Object.entries(state.filters??{}))if(allowedFilters.has(key)&&safe(value,180))draft.set('f.'+key,value);
  const parsed=parseViewState(draft), result=new URLSearchParams();
  if(!parsed.repo)return result;
  for(const key of ['repo','sha','mode','panel','zoom','file']){
    const value=parsed[key];
    if(value&&!(key==='mode'&&value==='diagram')&&!(key==='zoom'&&value===1)&&!(key==='panel'&&value==='menu'))result.set(key,String(value));
  }
  for(const [key,value] of Object.entries(parsed.filters)){
    if(value&&result.toString().length+new URLSearchParams({'f.x':value}).toString().length<1800)result.set('f.'+key,value);
  }
  return result;
}

const asset=/\.(?:png|jpe?g|gif|webp|avif|svg|ico|woff2?|otf|ttf|mp4|webm|mp3|wav|pdf|zip|wasm|bin)$/i;
const validSize=size=>Number.isSafeInteger(size)&&size>=0&&size<=Number.MAX_SAFE_INTEGER/40000;

export function sizeGroups(files,scope='modules'){
  const table=new Map();
  for(const row of files){
    if(!validRepoPath(row?.path)||!validSize(row.bytes))continue;
    if(scope==='assets'&&!asset.test(row.path))continue;
    if(scope==='vendor'&&!/(?:^|\/)(?:vendor|node_modules|third_party|third-party)(?:\/|$)/i.test(row.path))continue;
    const key=scope==='modules'?moduleOf(row.path):row.path;
    const entry=table.get(key)??{path:key,bytes:0,files:0,kind:scope};
    entry.bytes+=row.bytes;entry.files++;table.set(key,entry);
  }
  return [...table.values()].sort((a,b)=>b.bytes-a.bytes||(a.path<b.path?-1:1));
}

// Balanced binary partition: areas track Git blob bytes, not checkout or
// installed sizes. Limit the DOM and combine the tail without losing its weight.
export function treemap(rows,{limit=36,width=720,height=370}={}){
  const nonzero=rows.filter(row=>row.bytes>0);
  const arranged=nonzero.slice(0,limit);
  if(nonzero.length>limit){
    const tail=nonzero.slice(limit);
    arranged.push({path:'Other',bytes:tail.reduce((n,r)=>n+r.bytes,0),files:tail.reduce((n,r)=>n+r.files,0),combined:true});
  }
  const tiles=[];
  function split(items,x,y,w,h){
    if(!items.length)return;
    if(items.length===1){tiles.push({...items[0],x,y,w,h});return;}
    const total=items.reduce((n,a)=>n+a.bytes,0);
    let left=items[0].bytes, i=1;
    while(i<items.length-1&&Math.abs(total/2-left-items[i].bytes)<Math.abs(total/2-left))left+=items[i++].bytes;
    const ratio=left/total;
    if(w>=h){const a=w*ratio;split(items.slice(0,i),x,y,a,h);split(items.slice(i),x+a,y,w-a,h);}
    else{const a=h*ratio;split(items.slice(0,i),x,y,w,a);split(items.slice(i),x,y+a,w,h-a);}
  }
  split(arranged,0,0,width,height);
  return tiles;
}
