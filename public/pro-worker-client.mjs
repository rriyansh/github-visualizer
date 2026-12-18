const jobs=new Map();
const workers=new Map();
let next=0;
const stats={jobs:0,failures:0,lastMs:null,totalMs:0};
const error=()=>Error('The analysis worker is unavailable. Try a smaller input or reload.');
function settled(id){
  const job=jobs.get(id);
  if(job){clearTimeout(job.timer);job.signal?.removeEventListener('abort',job.abort);jobs.delete(id);}
  return job;
}
function reset(slot){
  workers.get(slot)?.terminate();workers.delete(slot);
  for(const [id,job] of jobs)if(job.slot===slot){
    stats.failures++;
    settled(id).reject(error());
  }
}
function instance(slot){
  if(workers.has(slot))return workers.get(slot);
  if(typeof Worker!=='function')throw error();
  const worker=new Worker(new URL('./pro-worker.mjs',import.meta.url),{type:'module',name:'Visualizer '+slot});
  workers.set(slot,worker);
  worker.onmessage=({data})=>{
    const job=settled(data?.id);if(!job)return;
    if(data.error){stats.failures++;job.reject(error());return;}
    if(Number.isFinite(data.elapsed)){
      stats.jobs++;stats.lastMs=data.elapsed;stats.totalMs+=data.elapsed;
    }
    job.resolve(data.value);
  };
  worker.onerror=event=>{event.preventDefault();reset(slot);};
  worker.onmessageerror=()=>reset(slot);
  return worker;
}
export function workerDiagnostics(){
  return {...stats,pending:jobs.size};
}
export function analyzeInWorker(kind,value,{signal,timeout=8000}={}){
  if(signal?.aborted)return Promise.reject(signal.reason);
  if(jobs.size>=6)return Promise.reject(Error('The analysis worker is busy. Try again shortly.'));
  return new Promise((resolve,reject)=>{
    const slot=kind==='layout'?'layout':'analysis';
    const id=++next,abort=()=>{const job=settled(id);job?.reject(signal.reason);};
    try{
      const target=instance(slot),timer=setTimeout(()=>reset(slot),timeout);
      jobs.set(id,{resolve,reject,timer,signal,abort,slot});
      signal?.addEventListener('abort',abort,{once:true});
      target.postMessage({id,kind,value});
    }catch{settled(id);stats.failures++;reject(error());}
  });
}
