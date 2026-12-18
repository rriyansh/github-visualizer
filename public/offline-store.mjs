import {parseRepositoryInput} from './repository-input.mjs';
import {isSafeContextPath} from './insights.mjs';

const DB_NAME='github-visualizer-offline', STORE='replays';
const MAX_REPLAYS=5, MAX_BYTES=18*1024*1024, MAX_REPLAY_BYTES=5*1024*1024;
const MAX_FILES=24, MAX_FILE_BYTES=256*1024;
const SHA=/^[a-f0-9]{40}$/i;
const sensitivePath=/(?:^|[\/._-])(?:env|secrets?|credentials?|passwords?|tokens?|api[-_]?keys?|private[-_]?keys?|id_(?:rsa|ed25519|ecdsa|dsa)|kubeconfig|keyring|netrc|npmrc|pypirc|htpasswd)(?=$|[\/._-])|\.(?:pem|key|pfx|p12|der)(?:\.|$)/i;
const secretValue=/-----BEGIN [^\n]{0,30}PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|xox[baprs]-|sk-(?:proj-|live-|test-)?|AIza)[A-Za-z0-9_-]{15,}|(?:AKIA|ASIA)[A-Z0-9]{16}|(?:password|api[_-]?key|secret|token)\s*[:=]\s*['"][^'"\r\n]{8,}['"]/i;
const sizeOf=value=>new TextEncoder().encode(JSON.stringify(value)).byteLength;
const string=(value,n)=>typeof value==='string'?value.slice(0,n):'';
const whole=value=>Number.isSafeInteger(value)&&value>=0?value:0;

function cleanPath(path){
  return typeof path==='string'&&path.length<=4096&&!/[\x00\r\n]/.test(path)&&
    path.split('/').every(part=>part&&part!=='.'&&part!=='..')&&!sensitivePath.test(path);
}
function avatar(value){
  try{const parsed=new URL(value);return parsed.origin==='https://avatars.githubusercontent.com'&&!parsed.username&&!parsed.password?parsed.href:'';}
  catch{return '';}
}

export function prepareOfflineReplay(snapshot,{files=[],now=Date.now()}={}){
  const identity=parseRepositoryInput(snapshot?.meta?.repo);
  const incoming=snapshot?.commits;
  if(!identity||!Array.isArray(incoming)||!incoming.length||incoming.length>240)throw new Error('This replay cannot be saved offline.');
  const commits=[], known=new Set();
  let changesSeen=0;
  for(const row of incoming){
    if(!SHA.test(row?.sha??'')||!Number.isFinite(Date.parse(row?.date))||!Array.isArray(row?.changes)||known.has(row.sha))throw new Error('This replay cannot be saved offline.');
    changesSeen+=row.changes.length;
    if(changesSeen>25000)throw new Error('This replay is too large to save offline.');
    const changes=[];
    for(const change of row.changes){
      if(!cleanPath(change?.path)||!['A','M','D','T'].includes(change.status))continue;
      changes.push({path:change.path,status:change.status,added:whole(change.added),deleted:whole(change.deleted),binary:change.binary===true});
    }
    commits.push({sha:row.sha,date:row.date,author:string(row.author,500),authorId:string(row.authorId,100),changes});
    known.add(row.sha);
  }
  const head=string(snapshot.meta.head,40)||commits.at(-1).sha;
  if(!known.has(head))throw new Error('This replay has an invalid head.');
  const owner=string(snapshot.meta.owner?.login,39);
  const meta={repo:identity.key,head,defaultBranch:string(snapshot.meta.defaultBranch,1024),
    description:string(snapshot.meta.description,500),url:identity.url,
    owner:{login:/^[a-z\d-]{1,39}$/i.test(owner)?owner:identity.owner,
      bio:string(snapshot.meta.owner?.bio,512),avatarUrl:avatar(snapshot.meta.owner?.avatarUrl),
      url:'https://github.com/'+identity.owner}};
  const seedPaths=Array.isArray(snapshot.seedPaths)?[...new Set(snapshot.seedPaths.slice(0,20000).filter(cleanPath))]:[];
  const replay={type:'result',meta,commits,truncated:snapshot.truncated===true,...(seedPaths.length?{seedPaths,seedLimited:snapshot.seedLimited===true}:{})};
  let bytes=sizeOf(replay);
  if(bytes>MAX_REPLAY_BYTES)throw new Error('This replay is too large to save offline.');
  const documents=[], stored=new Set();
  for(const row of Array.isArray(files)?files.slice(0,240):[]){
    if(documents.length>=MAX_FILES)break;
    if(!known.has(row?.sha)||!isSafeContextPath(row?.path)||!cleanPath(row.path)||
      typeof row.content!=='string'||row.content.length>MAX_FILE_BYTES||row.content.includes('\x00')||
      secretValue.test(row.content)||stored.has(row.sha+'\x00'+row.path))continue;
    const {sha,path,content}=row, doc={sha,path,content};
    const size=sizeOf(doc);
    if(size>MAX_FILE_BYTES||bytes+size>MAX_REPLAY_BYTES)continue;
    documents.push(doc);stored.add(sha+'\x00'+path);bytes+=size;
  }
  return {repo:identity.key,savedAt:now,snapshot:replay,files:documents,bytes};
}

let openPromise;
function database(){
  if(!globalThis.indexedDB)return Promise.reject(new Error('Offline storage is not available in this browser.'));
  if(!openPromise){
    openPromise=new Promise((resolve,reject)=>{
      let abandoned=false;
      const request=globalThis.indexedDB.open(DB_NAME,1);
      request.onupgradeneeded=()=>request.result.createObjectStore(STORE,{keyPath:'repo'});
      request.onsuccess=()=>{
        const db=request.result;
        if(abandoned){db.close();return;}
        db.onversionchange=()=>{db.close();openPromise=null;};
        resolve(db);
      };
      request.onerror=()=>reject(new Error('Could not open offline storage.'));
      request.onblocked=()=>{abandoned=true;reject(new Error('Close other Visualizer tabs and retry offline storage.'));};
    }).catch(error=>{openPromise=null;throw error;});
  }
  return openPromise;
}
async function transact(mode,run){
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,mode), store=tx.objectStore(STORE);
    let result;
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(new Error('Offline storage could not finish. Check browser storage space and try again.'));
    run(store,value=>{result=value;},()=>tx.abort());
  });
}
const metadata=entry=>({repo:entry.repo,head:entry.snapshot.meta.head,savedAt:entry.savedAt,fileCount:entry.files.length});
function keyFor(repo){return parseRepositoryInput(repo)?.key??null;}

export async function saveOfflineReplay(snapshot,{files=[]}={}){
  const data=prepareOfflineReplay(snapshot,{files});
  return transact('readwrite',(store,set,abort)=>{
    const existing=store.getAll();
    existing.onsuccess=()=>{
      try{
        const retained=existing.result.filter(x=>x.repo!==data.repo).sort((a,b)=>b.savedAt-a.savedAt);
        let remaining=MAX_BYTES-data.bytes, count=MAX_REPLAYS-1;
        for(const row of retained){
          if(count&&row.bytes<=remaining){count--;remaining-=row.bytes;}
          else store.delete(row.repo);
        }
        store.put(data);set(metadata(data));
      }catch{abort();}
    };
  });
}
async function getOffline(repo){
  const key=keyFor(repo);if(!key)return null;
  return transact('readonly',(store,set)=>{
    const request=store.get(key);
    request.onsuccess=()=>set(request.result??null);
  });
}
export async function loadOfflineReplay(repo){
  const entry=await getOffline(repo);
  if(!entry)return null;
  const snapshot={...entry.snapshot,meta:{...entry.snapshot.meta,owner:{...entry.snapshot.meta.owner,avatarUrl:''}}};
  return {snapshot,fileCount:entry.files.length};
}
export async function listOfflineReplays(){
  return transact('readonly',(store,set)=>{
    const request=store.getAll();
    request.onsuccess=()=>set(request.result.sort((a,b)=>b.savedAt-a.savedAt).map(metadata));
  });
}
export async function readOfflineFile(repo,sha,path){
  if(!SHA.test(sha??'')||!cleanPath(path))return null;
  const entry=await getOffline(repo);
  return entry?.files.find(item=>item.sha===sha&&item.path===path)??null;
}
export function removeOfflineReplay(repo){
  const key=keyFor(repo);if(!key)return Promise.resolve();
  return transact('readwrite',store=>store.delete(key));
}
export function clearOfflineReplays(){
  return transact('readwrite',store=>store.clear());
}
