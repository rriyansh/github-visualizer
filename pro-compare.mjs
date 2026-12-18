import {createHash} from 'node:crypto';
import {HttpError} from './http-security.mjs';
import {parseRepositoryInput} from './public/repository-input.mjs';
import {analyzeDependencies,supportsDependencySource} from './public/dependency-analysis.mjs';
import {analyzeComplexity} from './public/complexity-analysis.mjs';
import {isSensitiveSourcePath} from './public/secret-redaction.mjs';

const SHA=/^[a-f0-9]{40}$/;
const CAP=18, MAX_FILES=20000, MAX_SOURCE=64*1024;
const safePath=path=>typeof path==='string'&&path.length<=4096&&
 !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\\]/.test(path)&&
 path.split('/').every(p=>p&&p!=='.'&&p!=='..');
const isComplex=p=>/\.(?:[cm]?[jt]s|pyw?)$/i.test(p)&&!/\.d\.(?:ts|mts|cts)$/i.test(p);

/** Build a bounded two-revision sample without fetching or sending credential files. */
export async function readRegressionInputs(repo,comparison,{lookup,signal}={}){
  const key=parseRepositoryInput(repo)?.key;
  const before=comparison?.pullRequest?comparison.mergeBase:comparison?.base,after=comparison?.head;
  if(!key||typeof lookup!=='function'||!SHA.test(before??'')||!SHA.test(after??'')||comparison.publicHead===false)
    throw new HttpError(422,'These revisions cannot be verified for a public source comparison.');
  const prefix='/repos/'+key;
  const preferred=new Set((comparison.files??[]).flatMap(row=>[row.path,row.previousPath].filter(safePath)));
  async function snapshot(sha){
    const commit=await lookup(prefix+'/git/commits/'+sha,signal);
    if(commit?.sha!==sha||!SHA.test(commit?.tree?.sha??''))throw new HttpError(502,'GitHub did not verify the revision tree.');
    const listing=await lookup(prefix+'/git/trees/'+commit.tree.sha+'?recursive=1',signal);
    if(listing?.sha!==commit.tree.sha||!Array.isArray(listing.tree))
      throw new HttpError(502,'GitHub did not verify the requested file tree.');
    const files=[],entries=new Map();
    let incomplete=listing.truncated===true;
    for(const entry of listing.tree){
      const {path,size,sha:blob,type,mode}=entry??{};
      if(type!=='blob'||!['100644','100755'].includes(mode))continue;
      if(files.length>=MAX_FILES){incomplete=true;break;}
      if(!safePath(path)||!SHA.test(blob??'')||!Number.isSafeInteger(size)||size<0||entries.has(path)){incomplete=true;continue;}
      if(isSensitiveSourcePath(path))continue;
      const row={path,bytes:size};files.push(row);entries.set(path,{row,blob});
    }
    const eligible=files.filter(({path})=>supportsDependencySource(path)||isComplex(path));
    const ordered=eligible.slice().sort((a,b)=>Number(preferred.has(b.path))-Number(preferred.has(a.path))||a.path.localeCompare(b.path));
    const requested=ordered.slice(0,CAP),sources=[];
    let i=0;
    await Promise.all(Array.from({length:Math.min(requested.length,3)},async()=>{
      while(i<requested.length&&!signal?.aborted){
        const row=requested[i++],{path,bytes}=row,{blob}=entries.get(path);
        if(bytes>MAX_SOURCE)continue;
        try{
          const value=await lookup(prefix+'/git/blobs/'+blob,signal,196608);
          if(value?.sha!==blob||value.size!==bytes||value.encoding!=='base64'||typeof value.content!=='string'||
            value.content.length>100000||!/^[A-Za-z0-9+/\r\n]*={0,2}[\r\n]*$/.test(value.content))continue;
          const raw=Buffer.from(value.content,'base64');
          if(raw.length!==bytes||raw.includes(0)||createHash('sha1').update('blob '+bytes+'\0').update(raw).digest('hex')!==blob)continue;
          const content=new TextDecoder('utf-8',{fatal:true}).decode(raw);
          if(supportsDependencySource(path))sources.push({path,content});
          if(isComplex(path)){
            const complexity=analyzeComplexity(path,content);
            if(complexity.status==='analyzed'&&complexity.complete)row.complexity=complexity.functionCount?1+complexity.maxBranches:0;
          }
        }catch{/* An unavailable or malformed blob reduces evidence coverage. */}
      }
    }));
    const graph=analyzeDependencies(files.map(row=>row.path),sources);
    return {sha,files,edges:graph.edges.filter(edge=>edge.static).map(({from,to})=>({from,to})),
      coverage:{files:!incomplete,complexity:!incomplete&&eligible.filter(x=>isComplex(x.path)).every(x=>x.complexity!==undefined),
        edges:!incomplete&&!graph.truncated&&graph.skipped===0&&graph.unresolved===0},
      sampled:{imports:sources.length,eligible:eligible.length,cap:CAP}};
  }
  const [base,head]=before===after?await snapshot(before).then(x=>[x,x]):await Promise.all([snapshot(before),snapshot(after)]);
  return {base,head};
}
