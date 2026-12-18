import {prepareOfflineReplay} from './offline-store.mjs';
import {parseRepositoryInput} from './repository-input.mjs';
const NAME='github-visualizer-live-cache', STORE='public-replays', MAX=3;
let pending;
function open(){
  if(!globalThis.indexedDB)return Promise.reject(Error('Local cache unavailable.'));
  if(!pending)pending=new Promise((resolve,reject)=>{
    const req=indexedDB.open(NAME,1);
    req.onupgradeneeded=()=>req.result.createObjectStore(STORE,{keyPath:'key'});
    req.onsuccess=()=>{req.result.onversionchange=()=>{req.result.close();pending=null;};resolve(req.result);};
    req.onerror=req.onblocked=()=>{pending=null;reject(Error('Local cache unavailable.'));};
  });
  return pending;
}
function check(row,key){
  if(!row||row.key!==key||!Number.isFinite(row.savedAt)||Date.now()-row.savedAt>7*86400000)return null;
  try{return prepareOfflineReplay(row.snapshot).snapshot;}catch{return null;}
}
export async function readLiveReplay(repo){
  try{
    const key=parseRepositoryInput(repo)?.key;if(!key)return null;
    const db=await open();
    return await new Promise((resolve,reject)=>{
      const r=db.transaction(STORE,'readonly').objectStore(STORE).get(key);
      r.onsuccess=()=>resolve(check(r.result,key));r.onerror=reject;
    });
  }catch{return null;}
}
export async function rememberLiveReplay(snapshot){
  try{
    const safe=prepareOfflineReplay(snapshot);
    const key=safe.repo, db=await open();
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(STORE,'readwrite'), store=tx.objectStore(STORE);
      const r=store.getAll();
      r.onsuccess=()=>{
        const rest=r.result.filter(row=>row.key!==key&&Date.now()-row.savedAt<=7*86400000)
          .sort((a,b)=>b.savedAt-a.savedAt).slice(0,MAX-1);
        const keep=new Set(rest.map(item=>item.key));
        for(const row of r.result)if(row.key!==key&&!keep.has(row.key))store.delete(row.key);
        store.put({key,savedAt:Date.now(),snapshot:safe.snapshot});
      };
      tx.oncomplete=()=>resolve(true);tx.onerror=tx.onabort=reject;
    });
  }catch{return false;}
}
