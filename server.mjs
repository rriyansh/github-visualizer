import {parseTreeSizes} from './repo-sizes.mjs';
import {readRepositoryDiff,readDiffEvidence} from './diff-api.mjs';
import {readRegressionInputs} from './pro-compare.mjs';
import {parseRepositoryInput} from './public/repository-input.mjs';
import {isSensitiveSourcePath,redactSecrets} from './public/secret-redaction.mjs';
import {HttpError,publicError,httpSecurityHeaders} from './http-security.mjs';
import {createPushHints} from './live-webhooks.mjs';
import {createGitHubClient} from './github-client.mjs';
import {createSiteMetadata} from './site-metadata.mjs';
import {queryPackageRisk} from './advisory-service.mjs';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {mkdtemp,rm,readdir,stat,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {once} from 'node:events';

const LIMIT=200, DISK=128*1024*1024, SOURCE=256*1024, SHA=/^[a-f0-9]{40}$/;
const authorKey=randomBytes(32);
const root=fileURLToPath(new URL('./public/',import.meta.url));
const err=(status,message)=>new HttpError(status,message);
const github=createGitHubClient({token:process.env.VISUALIZER_GITHUB_TOKEN});
const publicGitHub=createGitHubClient();
export function repoKey(input) {
  const value=parseRepositoryInput(input);
  if(!value)throw err(400,'Enter owner/repository or an HTTPS URL on github.com.');
  return value.key;
}
async function usage(dir) {
  let size=0;
  for(const entry of await readdir(dir,{withFileTypes:true})) {
    const path=join(dir,entry.name);
    if(entry.isDirectory()) size+=await usage(path);
    else if(entry.isFile()) size+=await stat(path).then(s=>s.size,()=>0);
  }
  return size;
}
function git(cwd,args,{signal,cap=12*1024*1024,download=false,progress}={}) {
  return new Promise((resolve,reject)=>{
    const separate=process.platform!=='win32';
    const child=spawn('git',['-c','protocol.allow=never','-c','protocol.https.allow=always',
      '-c','http.followRedirects=false','-c','core.hooksPath=/dev/null','-c','core.attributesFile=/dev/null',
      '-c','credential.helper=','-c','gc.auto=0','-c','maintenance.auto=false',...args],
      {cwd,detached:separate,stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH,LANG:'C',
        GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',GIT_NO_REPLACE_OBJECTS:'1',
        ...(process.env.HTTPS_PROXY ? {HTTPS_PROXY:process.env.HTTPS_PROXY} : {}),
        ...(process.env.NODE_EXTRA_CA_CERTS ? {GIT_SSL_CAINFO:process.env.NODE_EXTRA_CA_CERTS} : {})}});
    let cause,bytes=0,last=0,checking=false; const output=[];
    const stop=e=>{if(cause)return;cause=e;try{separate?process.kill(-child.pid,'SIGKILL'):child.kill('SIGKILL');}catch{}};
    const abort=()=>stop(err(499,'Client disconnected.'));
    if(signal?.aborted) abort();
    signal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(()=>stop(err(504,'Git operation timed out.')),download?65000:15000);
    const disk=download&&setInterval(async()=>{
      if(checking)return; checking=true;
      try{if(await usage(cwd)>DISK) stop(err(413,'Repository exceeds the local storage limit.'));}catch{}
      finally{checking=false;}
    },200);
    child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>cap)stop(err(413,'Git output exceeds the safety limit.'));else output.push(chunk);});
    child.stderr.on('data',chunk=>{
      const phase=chunk.toString().match(/(?:Receiving objects|Resolving deltas):\s+\d+%/g)?.at(-1);
      if(phase&&Date.now()-last>350){last=Date.now();progress?.(phase);}
    });
    child.on('error',()=>{cause=err(500,'Git CLI is unavailable.');});
    child.on('close',code=>{
      clearTimeout(timer);clearInterval(disk);signal?.removeEventListener('abort',abort);
      if(cause||code!==0)reject(cause||err(422,'Git could not access this repository or object.'));
      else resolve(Buffer.concat(output));
    });
  });
}
export async function getMeta(repo,signal,lookup=github){
  const info=await lookup('/repos/'+repoKey(repo),signal);
  if(info.private||info.visibility!=='public')throw err(404,'Only public repositories are supported.');
  if(info.size>DISK/1024)throw err(413,'Repository exceeds the 128 MiB GitHub size limit.');
  const canonical=repoKey(info.full_name);
  const owner=repoKey(info.owner.login+'/account').split('/')[0];
  const [head,profile]=await Promise.all([
    lookup('/repos/'+canonical+'/commits/'+encodeURIComponent(info.default_branch),signal),
    lookup('/users/'+owner,signal).catch(()=>({})),
  ]);
  if(!SHA.test(head.sha))throw err(502,'GitHub did not provide a valid branch head.');
  return {repo:info.full_name,description:info.description||'',defaultBranch:info.default_branch,head:head.sha,
    url:'https://github.com/'+canonical,owner:{login:info.owner.login,bio:profile.bio||'',
      avatarUrl:'https://avatars.githubusercontent.com/u/'+Number(info.owner.id),url:'https://github.com/'+owner}};
}
const BRANCH_LIMIT=32, COMPARISON_LIMIT=8;
const validBranchName=name=>typeof name==='string'&&name.length>0&&name.length<=1024&&
  !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name);
const asBranch=row=>validBranchName(row?.name)&&SHA.test(row?.commit?.sha)
  ? {name:row.name,sha:row.commit.sha,protected:typeof row.protected==='boolean'?row.protected:null}:null;
const uncertain=()=>({relation:'unknown',ahead:null,behind:null,mergeBase:null});
function comparison(value,base,head){
  const ahead=value?.ahead_by,behind=value?.behind_by,mergeBase=value?.merge_base_commit?.sha;
  if(value?.base_commit?.sha!==base||!Number.isSafeInteger(ahead)||ahead<0||
    !Number.isSafeInteger(behind)||behind<0||!SHA.test(mergeBase))return uncertain();
  const relation=ahead>0&&behind>0?'diverged':ahead>0?'ahead':behind>0?'behind':'unknown';
  if(relation==='unknown'||value.status!==relation||
    (relation==='ahead'&&mergeBase!==base)||(relation==='behind'&&mergeBase!==head)||
    (relation==='diverged'&&(mergeBase===head||mergeBase===base)))return uncertain();
  return {relation,ahead,behind,mergeBase};
}
export async function readBranches(meta,signal,lookup=github){
  const base='/repos/'+repoKey(meta.repo);
  const defaultBranch=meta.defaultBranch;
  if(!validBranchName(defaultBranch)||!SHA.test(meta.head))throw err(502,'The repository default branch is unavailable.');
  const rows=await lookup(base+'/branches?per_page='+(BRANCH_LIMIT+1),signal,512*1024);
  if(!Array.isArray(rows))throw err(502,'GitHub did not provide branch data.');
  let defaultRef=null;
  const refs=new Map();
  for(const item of rows.slice(0,BRANCH_LIMIT+1)){
    const ref=asBranch(item);
    if(!ref)continue;
    if(ref.name===defaultBranch)defaultRef??=ref;
    else if(!refs.has(ref.name))refs.set(ref.name,ref);
  }
  if(!defaultRef&&!signal?.aborted){
    try{
      const found=asBranch(await lookup(base+'/branches/'+encodeURIComponent(defaultBranch),signal,256*1024));
      if(found?.name===defaultBranch)defaultRef=found;
    }catch{/* When the live default is unavailable, label the imported fallback. */}
  }
  const defaultHeadFromReplay=!defaultRef;
  defaultRef??={name:defaultBranch,sha:meta.head,protected:null};
  const defaultHead=defaultRef.sha;
  const order=(a,b)=>a.name.localeCompare(b.name,'en')||(a.name<b.name?-1:a.name>b.name?1:0);
  const visible=[defaultRef,...[...refs.values()].sort(order).slice(0,BRANCH_LIMIT-1)];
  const heads=[...new Set(visible.slice(1).map(ref=>ref.sha).filter(sha=>sha!==defaultHead))];
  const pending=heads.slice(0,COMPARISON_LIMIT),comparisons=new Map();
  let index=0;
  await Promise.all(Array.from({length:Math.min(3,pending.length)},async()=>{
    while(!signal?.aborted&&index<pending.length){
      const sha=pending[index++];
      try{
        const data=await lookup(base+'/compare/'+defaultHead+'...'+sha+'?per_page=1',signal,1024*1024);
        comparisons.set(sha,comparison(data,defaultHead,sha));
      }catch{comparisons.set(sha,uncertain());}
    }
  }));
  const branches=visible.map((ref,i)=>({...ref,...(ref.sha===defaultHead
    ? {relation:i?'same':'default',ahead:0,behind:0,mergeBase:defaultHead}
    : comparisons.get(ref.sha)??uncertain())}));
  return {defaultBranch,defaultHead,defaultHeadFromReplay,truncated:rows.length>BRANCH_LIMIT||refs.size>=BRANCH_LIMIT,
    comparisonLimit:COMPARISON_LIMIT,comparisonLimited:heads.length>COMPARISON_LIMIT,branches};
}
const decode=buffer=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer);
export function parseDiff(buffer){
  let fields;
  try{fields=decode(buffer).split('\0');}catch{throw err(422,'Git contains a non-UTF-8 filename.');}
  const changes=new Map();
  for(let i=0;i<fields.length-1;i++){
    const field=fields[i].replace(/^\n+/,'');
    if(field.startsWith(':')){
      const path=fields[++i],status=field.split(' ').at(-1);
      if(!path||!/^[AMDT]$/.test(status))throw err(422,'Unsupported Git path or status.');
      changes.set(path,{path,status,added:0,deleted:0,binary:false});
    }else{
      const match=/^([0-9]+|-)\t([0-9]+|-)\t([\s\S]+)$/.exec(field);
      if(!match||!changes.has(match[3]))throw err(422,'Could not read Git file statistics.');
      Object.assign(changes.get(match[3]),{added:parseInt(match[1],10)||0,deleted:parseInt(match[2],10)||0,binary:match[1]==='-'});
    }
  }
  if(changes.size>2500)throw err(413,'A commit exceeds the changed-file limit.');
  return [...changes.values()];
}
export async function readHistory(cwd,head,{signal,progress}={}){
  if(!SHA.test(head))throw err(400,'Invalid commit SHA.');
  const lines=(await git(cwd,['log','--first-parent','-z','-n',String(LIMIT+1),'--format=%H%x00%aI%x00%an%x00%ae%x00%P',head],{signal})).toString().split('\0');
  lines.pop();
  const shallow=new Set((await readFile(join(cwd,'shallow'),'utf8').catch(()=> '')).trim().split('\n').filter(Boolean));
  let total=0;
  const commits=[];
  for(let i=0;i<Math.min(lines.length,5*LIMIT);i+=5){
    const [sha,date,author,email,parents]=lines.slice(i,i+5);
    if(!SHA.test(sha))throw err(422,'Invalid Git history.');
    if(shallow.has(sha))continue; // Never mislabel a shallow boundary as an initial commit.
    const diff=await git(cwd,['diff-tree','--root','-r','--no-commit-id',
      '--no-renames','--no-ext-diff','--no-textconv','--raw','--numstat','-z',...(parents?[parents.split(' ')[0],sha]:[sha]),'--'],{signal});
    const changes=parseDiff(diff);
    if((total+=changes.length)>25000)throw err(413,'Repository exceeds the total changed-file limit.');
    const identity=email.trim().toLowerCase();
    const authorId=identity?createHmac('sha256',authorKey).update(identity).digest('hex'):null;
    commits.push({sha,date,author,authorId,changes});
    if(i%100===0)progress?.('Indexed '+commits.length+' commits…');
  }
  commits.reverse();
  const truncated=lines.length>5*LIMIT||shallow.size>0;
  let seedPaths=[],seedLimited=false;
  if(truncated&&commits.length){
    const raw=decode(await git(cwd,['ls-tree','-r','-z','--full-tree',commits[0].sha],{signal}));
    const entries=raw.split('\0');
    for(const entry of entries){
      const match=/^100(?:644|755) blob [a-f0-9]{40}\t([\s\S]+)$/.exec(entry);
      if(!match)continue;
      if(seedPaths.length>=20000){seedLimited=true;break;}
      seedPaths.push(match[1]);
    }
  }
  return {commits,truncated,...(seedPaths.length?{seedPaths,seedLimited}:{})};
}
export async function readSource(cwd,sha,path,signal){
  if(!SHA.test(sha)||typeof path!=='string'||!path||Buffer.byteLength(path)>4096||/[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\\]/.test(path)||
    path.split('/').some(p=>!p||p==='.'||p==='..'))throw err(400,'Use an exact SHA and a repository-relative file path.');
  if(isSensitiveSourcePath(path))throw err(403,'Credential files are not previewed.');
  const tree=await git(cwd,['--literal-pathspecs','ls-tree','-z',sha,'--',path],{signal,cap:8192});
  const entry=/^100(?:644|755) blob ([a-f0-9]{40})\t([\s\S]+)\0$/.exec(tree.toString());
  if(!entry||entry[2]!==path)throw err(404,'No regular file at this path in the selected commit.');
  const size=Number((await git(cwd,['cat-file','-s',entry[1]],{signal,cap:32})).toString().trim());
  if(!Number.isSafeInteger(size)||size<0)throw err(422,'Source size could not be verified.');
  if(size>SOURCE)throw err(413,'Source preview is limited to 256 KiB.');
  const bytes=await git(cwd,['cat-file','blob',entry[1]],{signal,cap:SOURCE});
  if(bytes.length!==size)throw err(422,'Source size did not match the Git object.');
  let content;
  try{if(bytes.includes(0))throw new Error();content=decode(bytes);}
  catch{throw err(415,'Binary or non-UTF-8 files cannot be previewed.');}
  const safe=redactSecrets(content);
  return {path,sha,content:safe.text,...(safe.redactions?{redacted:true}:{})};
}
async function importGit(meta,cwd,signal,progress){
  await git(cwd,['init','--bare','--template=','--quiet','.'],{signal});
  await git(cwd,['fetch','--no-tags','--no-recurse-submodules','--depth='+String(LIMIT+1),'--progress',
    'https://github.com/'+repoKey(meta.repo)+'.git',meta.head],{signal,download:true,progress});
  if(await usage(cwd)>DISK)throw err(413,'Repository exceeds the local storage limit.');
  progress('Reading Git history and changed files…');
  return readHistory(cwd,meta.head,{signal,progress});
}

const SYNC_LIMIT=24, SYNC_WINDOW=240;
const syncRetained=(repo,base,reason)=>({type:'retained',repo,base,reason});
async function readSyncRef(repo,branch,lookup,signal){
  if(!validBranchName(branch)||branch.split('/').some(part=>!part||part==='.'||part==='..'||part.includes('\\')))throw err(502,'The imported branch could not be verified.');
  const ref=await lookup('/repos/'+repo+'/git/ref/heads/'+branch.split('/').map(encodeURIComponent).join('/'),signal,16384);
  if(ref?.ref!=='refs/heads/'+branch||ref?.object?.type!=='commit'||!SHA.test(ref?.object?.sha))
    throw err(502,'GitHub did not verify the imported branch head.');
  return ref.object.sha;
}
async function readSyncDelta(cwd,{repo,tip,base,head,bound,signal}){
  if(tip!==head){
    await git(cwd,['fetch','--no-tags','--no-recurse-submodules','--no-write-fetch-head',
      '--negotiation-tip='+tip,'https://github.com/'+repo+'.git',head],{signal,download:true});
    if(await usage(cwd)>DISK)throw err(413,'Repository exceeds the local storage limit.');
  }
  // Do not pretend merge-side commits form part of the first-parent replay.
  // Read the parent on every returned commit, requiring a contiguous base pin.
  const raw=(await git(cwd,['log','--first-parent','-z','-n',String(bound+2),
    '--format=%H%x00%aI%x00%an%x00%ae%x00%P',head],{signal,cap:128*1024})).toString().split('\0');
  raw.pop();
  if(raw.length%5)throw err(422,'Commit metadata could not be verified.');
  const rows=[];let next=head;
  for(let i=0;i<raw.length;i+=5){
    const [sha,date,author,email,parents]=raw.slice(i,i+5);
    if(sha!==next)throw err(422,'The replay chain was not contiguous.');
    if(sha===base)break;
    if(rows.length===bound)throw err(422,'The replay window could not be verified.');
    const parent=parents.split(' ')[0];
    if(!SHA.test(parent))throw err(422,'The previous replay is not on the first-parent chain.');
    next=parent;rows.push({sha,parent,date,author,email});
  }
  if(next!==base||!rows.length||(tip!==base&&tip!==head&&!rows.some(row=>row.sha===tip)))
    throw err(422,'The previous replay is not on the first-parent chain.');
  let total=0;
  const commits=[];
  for(const {sha,parent,date,author,email} of rows.reverse()){
    const diff=await git(cwd,['diff-tree','-r','--no-commit-id','--no-renames','--no-ext-diff','--no-textconv',
      '--raw','--numstat','-z',parent,sha,'--'],{signal,cap:1024*1024});
    const changes=parseDiff(diff);
    if((total+=changes.length)>4000)throw err(413,'This sync exceeds the changed-file limit.');
    const identity=email.trim().toLowerCase();
    commits.push({sha,parent,date,author,authorId:identity?createHmac('sha256',authorKey).update(identity).digest('hex'):null,changes});
  }
  return commits;
}

const pinnedAssets=new Map([
  ['acorn.mjs', '76254fc76529713b4dfd2532972d17a991ffd9aafeebb1f977445b5506b9fb0b'],
  ['dm-sans-ext.woff2', '2e245f4ea3cbc7cbc0db4e966f4b9b354eb5c4d0e9e5ac24f27331b99fad4cdb'],
  ['dm-sans-latin.woff2', '69cbbfbf61f2ff14887e7454765bb8837b28678f6a4dd57f4246bae623c7e569'],
  ['ranchers-ext.woff2', '07fa178b5aabd888a11a35780b0a55ca4c5b8c509244d40de9fb5d9c2de54e58'],
  ['ranchers-latin.woff2', '32d496ad6d097112639d190245b34e5f6fc768d076ff22c3d723a8a114093000']
]);
const types=new Map([['html','text/html; charset=utf-8'],['js','text/javascript; charset=utf-8'],
  ['mjs','text/javascript; charset=utf-8'],['css','text/css; charset=utf-8'],['svg','image/svg+xml'],
  ['png','image/png'],['woff2','font/woff2'],['webmanifest','application/manifest+json; charset=utf-8']]);
async function body(req,limit=4096){
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw err(415,'Send an application/json request.');
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>limit)throw err(413,'Request body too large.');chunks.push(chunk);}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
  catch{throw err(400,'Invalid JSON.');}
}
const localHost=host=>{
  const match=/^(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/.exec(host);
  return !!match&&(!match[1]||(+match[1]>=1&&+match[1]<=65535));
};
export function buildServer({lookup=github,importRepo=importGit,advisoryLookup=queryPackageRisk,comparisonLookup=publicGitHub,
  syncLookup=comparisonLookup,syncReader=readSyncDelta,
  publicOrigin=process.env.VISUALIZER_PUBLIC_ORIGIN,publicApi=process.env.VISUALIZER_PUBLIC_API==='1',
  pushSecret=process.env.VISUALIZER_GITHUB_WEBHOOK_SECRET}={}){
  const site=createSiteMetadata(publicOrigin), publicHost=site.origin?new URL(site.origin).host:null;
  const assets=new Map(),pushHints=createPushHints(pushSecret);
  async function staticAsset(file){
    if(assets.has(file))return assets.get(file);
    const value=await readFile(join(root,file)).catch(()=>{throw err(404,'Asset not found.');});
    const expected=pinnedAssets.get(file);
    if(expected&&createHash('sha256').update(value).digest('hex')!==expected)throw err(503,'A bundled asset failed integrity verification.');
    const result={value,etag:'"'+createHash('sha256').update(value).digest('base64url')+'"'};
    assets.set(file,result);
    return result;
  }
  const cache=new Map(),metadata=new Map(),active=new Set(),pending=new Set();
  let busy=false,reads=0,branchReads=0,advisoryReads=0,diffReads=0,rate=[];
  function remove(path){
    const job=rm(path,{force:true,recursive:true}).catch(()=>{});
    pending.add(job);job.finally(()=>pending.delete(job));return job;
  }
  function expire(key){
    const entry=cache.get(key);
    if(!entry)return;
    cache.delete(key);clearTimeout(entry.timer);entry.expired=true;
    if(!entry.readers)void remove(entry.cwd);
  }
  async function meta(key,signal,fresh){
    const old=metadata.get(key);
    if(!fresh&&old&&Date.now()-old.at<120000)return old.value;
    const value=await getMeta(key,signal,lookup);
    if(metadata.size>=32)metadata.delete(metadata.keys().next().value);
    metadata.set(key,{value,at:Date.now()});return value;
  }
  const server=createServer({requestTimeout:20000,headersTimeout:10000},async(req,res)=>{
    const ctrl=new AbortController();active.add(ctrl);
    res.once('close',()=>{active.delete(ctrl);ctrl.abort();});
    const host=req.headers.host||'', onPublic=!!publicHost&&host===publicHost;
    const applicationOrigin=onPublic?site.origin:'http://'+host;
    for(const [name,value] of Object.entries(httpSecurityHeaders({
      structuredDataHash:site.structuredDataHash,publicHttps:onPublic,
    })))res.setHeader(name,value);
    res.setHeader('Cache-Control','no-store');
    const json=(status,payload)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(payload));};
    try{
      if(!localHost(host)&&!onPublic)throw err(403,'Request host is not allowed.');
      const target=req.url||'', rawPath=target.split('?')[0];
      if(!target.startsWith('/')||target.startsWith('//')||target.length>16384||/[\u0000-\u0020\\#]/.test(target)||rawPath.includes('%'))
        throw err(400,'Invalid request target.');
      const {pathname,searchParams:q,search}=new URL(target,applicationOrigin);
      if(!pathname.startsWith('/api/')){
        if(!['GET','HEAD'].includes(req.method))throw err(405,'Use GET or HEAD for site files.');
        if(pathname==='/robots.txt'||pathname==='/sitemap.xml'){
          const robots=pathname==='/robots.txt', selected=onPublic?site:createSiteMetadata();
          const value=robots?selected.robotsTxt():selected.sitemapXml();
          res.writeHead(200,{'Content-Type':robots?'text/plain; charset=utf-8':'application/xml; charset=utf-8',
            'Cache-Control':'public, max-age=300'});return res.end(value);
        }
        const file=pathname==='/'?'index.html':pathname.slice(1);
        const type=types.get(file.split('.').at(-1));
        if(!type||!/^[a-z0-9_-]+\.(?:html|js|mjs|css|svg|png|woff2|webmanifest)$/i.test(file))throw err(404,'Asset not found.');
        const {value,etag}=await staticAsset(file);
        if(file==='index.html'){
          const indexable=onPublic&&pathname==='/'&&!search;
          if(!indexable)res.setHeader('X-Robots-Tag','noindex, follow');
          const selected=onPublic?site:createSiteMetadata();
          res.writeHead(200,{'Content-Type':type});
          return res.end(selected.renderHtml(value.toString('utf8'),{indexable}));
        }
        const cacheControl=/\.(?:png|svg)$/i.test(file)?'public, max-age=3600':'public, no-cache';
        res.setHeader('Cache-Control',cacheControl);res.setHeader('ETag',etag);
        if((req.headers['if-none-match']||'').split(',').some(part=>part.trim().replace(/^W\//,'')===etag||part.trim()==='*')){
          res.writeHead(304);return res.end();
        }
        res.writeHead(200,{'Content-Type':type,'Content-Length':value.length});return res.end(value);
      }
      if((onPublic&&!publicApi)||['cross-site','same-site'].includes(req.headers['sec-fetch-site'])||
        (req.headers.origin&&req.headers.origin!==applicationOrigin))
        throw err(403,onPublic&&!publicApi?'This public site is a preview. Run GitHub Visualizer locally to import repositories.':'Only same-origin API requests are allowed.');
      if(req.method==='GET'&&pathname==='/api/version')return json(200,{revision:process.env.VISUALIZER_REVISION||null});
      if(req.method==='POST'&&pathname==='/api/webhooks/github'){
        await pushHints.receive(req);res.writeHead(204);return res.end();
      }
      if(req.method==='GET'&&pathname==='/api/live-hints'){
        const key=repoKey(q.get('repo'));
        if(!cache.has(key))throw err(404,'Import this public replay before opening live hints.');
        pushHints.watch(key,res);return;
      }
      if(req.method==='GET'&&pathname==='/api/diagnostics'){
        if(onPublic)throw err(404,'Local diagnostics are not available on the public host.');
        return json(200,lookup.diagnostics?.()??{quota:null,resumeAt:null});
      }
      const now=Date.now();rate=rate.filter(t=>now-t<60000);
      if(rate.length>=120)throw err(429,'Too many local requests. Try again shortly.');rate.push(now);
      if(req.method==='POST'&&pathname==='/api/package-risk'){
        if(req.headers.origin!==applicationOrigin)throw err(403,'Use the Visualizer page to query advisories.');
        if(advisoryReads>=2)throw err(429,'Advisory lookups are busy; retry shortly.');
        advisoryReads++;
        try{
          const payload=await body(req,24*1024);
          if(payload?.consent!==true)throw err(400,'Confirm before sending public package versions.');
          return json(200,await advisoryLookup(payload.packages,{signal:ctrl.signal,latest:payload.latest===true}));
        }finally{advisoryReads--;}
      }
      if(req.method==='GET'&&pathname==='/api/meta')return json(200,await meta(repoKey(q.get('repo')),ctrl.signal));
      if(req.method==='GET'&&pathname==='/api/branches'){
        const key=repoKey(q.get('repo')),entry=cache.get(key);
        if(!entry)throw err(404,'Import this repository before viewing its branches.');
        const held=entry.branchMap;
        if(held?.value&&now<held.until)return json(200,held.value);
        if(held?.pending)return json(200,await held.pending);
        if(branchReads>=2)throw err(429,'Too many branch maps are loading. Try again shortly.');
        branchReads++;
        const map={pending:readBranches(entry.meta,AbortSignal.any([ctrl.signal,AbortSignal.timeout(7800)]),lookup)};
        entry.branchMap=map;
        try{
          const value=await map.pending, partial=value.defaultHeadFromReplay||value.branches.some(row=>row.relation==='unknown');
          map.value=value;map.until=Date.now()+(partial?30000:120000);
          return json(200,value);
        }finally{map.pending=null;branchReads--;}
      }
      if(req.method==='GET'&&pathname==='/api/author'){
        const key=repoKey(q.get('repo')), sha=q.get('sha')||'', entry=cache.get(key);
        if(!entry?.commits.some(c=>c.sha===sha))throw err(404,'Import this commit first.');
        if(!entry.profiles)entry.profiles=new Map();
        if(entry.profiles.has(sha))return json(200,entry.profiles.get(sha));
        if(entry.profiles.size>=12||Date.now()-(entry.profileCheck||0)<6000)return json(200,{sha,author:null});
        entry.profileCheck=Date.now();
        const remote=await lookup('/repos/'+key+'/commits/'+sha,ctrl.signal);
        const author=remote.sha===sha&&remote.author&&Number.isSafeInteger(remote.author.id)&&remote.author.id>0
          ? {login:remote.author.login,avatarUrl:'https://avatars.githubusercontent.com/u/'+remote.author.id} : null;
        const value={sha,author};
        entry.profiles.set(sha,value);
        return json(200,value);
      }
      if(req.method==='GET'&&pathname==='/api/sizes'){
        const entry=cache.get(repoKey(q.get('repo'))),sha=q.get('sha')||'';
        if(!entry?.commits.some(c=>c.sha===sha))throw err(404,'Import this commit before reading its sizes.');
        entry.sizes??=new Map();
        if(entry.sizes.has(sha))return json(200,entry.sizes.get(sha));
        if(reads>=6)throw err(429,'Source reads are busy. Try again shortly.');
        reads++;entry.readers++;
        try{
          const result=parseTreeSizes(await git(entry.cwd,['ls-tree','--full-tree','-r','-l','-z',sha],{signal:ctrl.signal}));
          if(entry.sizes.size>=4)entry.sizes.delete(entry.sizes.keys().next().value);
          entry.sizes.set(sha,result);
          return json(200,result);
        }finally{reads--;if(!--entry.readers&&entry.expired)void remove(entry.cwd);}
      }
      if(req.method==='POST'&&pathname==='/api/regression'){
        if(req.headers.origin!==applicationOrigin)throw err(403,'Open the Visualizer to compare revisions.');
        if(diffReads>=2)throw err(429,'Comparison lookups are busy. Try again shortly.');
        const payload=await body(req), repo=repoKey(payload?.repo);
        const entry=cache.get(repo);
        if(!entry)throw err(404,'Import this public repository before comparing revisions.');
        const signal=AbortSignal.any([ctrl.signal,AbortSignal.timeout(17500)]);
        const options={lookup:comparisonLookup,signal};
        diffReads++;
        try{
          let comparison=await readRepositoryDiff(repo,payload,options);
          if(comparison.pullRequest&&comparison.publicHead){
            const resolved=await readRepositoryDiff(repo,{base:comparison.base,head:comparison.head},options);
            comparison={...comparison,mergeBase:resolved.mergeBase};
          }
          const key=[comparison.base,comparison.head,comparison.mergeBase,comparison.publicHead].join(':');
          entry.regressions??=new Map();
          if(entry.regressions.get(key)?.until>Date.now())return json(200,entry.regressions.get(key).evidence);
          const evidence=await readRegressionInputs(repo,comparison,options);
          if(entry.regressions.size>=2)entry.regressions.delete(entry.regressions.keys().next().value);
          if(!signal.aborted&&evidence.base.coverage.files&&evidence.head.coverage.files)entry.regressions.set(key,{evidence,until:Date.now()+120000});
          return json(200,evidence);
        }finally{diffReads--;}
      }
      if(req.method==='POST'&&pathname==='/api/diff'){
        if(req.headers.origin!==applicationOrigin)throw err(403,'Open the Visualizer to compare revisions.');
        if(diffReads>=2)throw err(429,'Diff lookups are busy. Try again shortly.');
        const payload=await body(req),repo=repoKey(payload?.repo);
        if(!cache.has(repo))throw err(404,'Import this public repository before comparing revisions.');
        diffReads++;
        try{
          const options={lookup:comparisonLookup,signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(8500)])};
          const comparison=await readRepositoryDiff(repo,payload,options);
          let baseline=comparison;
          const evidenceOptions={lookup:comparisonLookup,signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(4500)])};
          if(comparison.pullRequest&&comparison.publicHead&&comparison.files.length){
            const resolved=await readRepositoryDiff(repo,{base:comparison.base,head:comparison.head},evidenceOptions).catch(()=>null);
            if(resolved?.mergeBase)baseline={...comparison,mergeBase:resolved.mergeBase};
          }
          const evidence=await readDiffEvidence(repo,baseline,evidenceOptions).catch(()=>null);
          return json(200,{...comparison,evidence});
        }finally{diffReads--;}
      }

      if(req.method==='POST'&&pathname==='/api/sync'){
        if(req.headers.origin!==applicationOrigin)throw err(403,'Open the Visualizer to sync the imported replay.');
        const payload=await body(req),repo=repoKey(payload?.repo),base=payload?.base;
        if(typeof base!=='string'||base.length!==40||!SHA.test(base))throw err(400,'Send an exact replay commit SHA.');
        const quota=()=>syncLookup.diagnostics?.()??null;
        const retained=reason=>json(200,{...syncRetained(repo,base,reason),rate:quota()});
        const entry=cache.get(repo);
        if(!entry)return retained('not_imported');
        const tip=entry.meta.head,index=entry.commits.findIndex(commit=>commit.sha===base);
        if(index<0)return retained('base_not_cached');
        if(busy)return retained('busy');
        busy=true;entry.readers++;
        const signal=AbortSignal.any([ctrl.signal,AbortSignal.timeout(17500)]);
        try{
          let head,relation;
          try{
            head=await readSyncRef(repo,entry.meta.defaultBranch,syncLookup,signal);
            if(head===base){
              if(tip!==base)return retained('not_fast_forward');
              return json(200,{type:'unchanged',repo,base,head,rate:quota(),pushHints:pushHints.enabled});
            }
            const data=await syncLookup('/repos/'+repo+'/compare/'+base+'...'+head+'?per_page=1',signal,1024*1024);
            relation=comparison(data,base,head);
          }catch(error){
            if(error?.status===429)throw error;
            return retained('source_unavailable');
          }
          if(relation.relation!=='ahead'||relation.behind!==0||relation.mergeBase!==base)return retained('not_fast_forward');
          if(relation.ahead>SYNC_LIMIT)return retained('window_exceeded');
          if(tip===base&&entry.commits.length>=SYNC_WINDOW)return retained('window_exceeded');
          let delta;
          try{
            delta=await syncReader(entry.cwd,{repo,tip,base,head,bound:relation.ahead,signal});
          }catch{return retained('content_unavailable');}
          if(signal.aborted||entry.expired||cache.get(repo)!==entry||!Array.isArray(delta)||!delta.length||delta.length>relation.ahead||
            delta.at(-1)?.sha!==head||delta.some((row,i)=>!SHA.test(row?.sha)||row.parent!==(i?delta[i-1].sha:base)||!Array.isArray(row.changes)))
            return retained('content_unavailable');
          const tipIndex=tip===base?-1:delta.findIndex(commit=>commit.sha===tip);
          if(tip!==base&&tipIndex<0)return retained('not_fast_forward');
          const combined=[...entry.commits,...delta.slice(tipIndex+1)];
          if(combined.length>SYNC_WINDOW||combined.reduce((n,row)=>n+row.changes.length,0)>25000)return retained('window_exceeded');
          entry.commits=combined;
          entry.meta={...entry.meta,head};
          metadata.set(repo,{value:entry.meta,at:Date.now()});
          return json(200,{type:'delta',repo,base,head,commits:delta,truncated:entry.truncated,window:SYNC_WINDOW,rate:quota(),pushHints:pushHints.enabled});
        }finally{
          busy=false;if(!--entry.readers&&entry.expired)void remove(entry.cwd);
        }
      }

      if(req.method==='GET'&&pathname==='/api/source'){
        const entry=cache.get(repoKey(q.get('repo'))),sha=q.get('sha')||'';
        if(!entry?.commits.some(c=>c.sha===sha))throw err(404,'Import this commit before opening its source.');
        if(reads>=6)throw err(429,'Too many source previews are running.');
        reads++;entry.readers++;
        try{return json(200,await readSource(entry.cwd,sha,q.get('path'),ctrl.signal));}
        finally{reads--;if(!--entry.readers&&entry.expired)void remove(entry.cwd);}
      }
      if(req.method==='POST'&&['/api/import','/api/refresh'].includes(pathname)){
        const key=repoKey((await body(req))?.repo);
        if(busy)throw err(429,'An import is already running.');
        busy=true;let cwd;
        try{
          const fresh=pathname==='/api/refresh',old=cache.get(key);
          res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','X-Accel-Buffering':'no'});
          const progress=message=>{if(!res.destroyed&&!res.writableNeedDrain)res.write(JSON.stringify({type:'progress',message})+'\n');};
          progress('Verifying public GitHub repository…');
          const info=old&&!fresh?old.meta:await meta(key,ctrl.signal,fresh);
          let entry=old;
          if(old?.meta.head!==info.head){
            cwd=await mkdtemp(join(tmpdir(),'github-visualizer-'));
            progress('Fetching default-branch Git objects (no checkout)…');
            const history=await importRepo(info,cwd,ctrl.signal,progress);
            expire(key);if(cache.size>=3)expire(cache.keys().next().value);
            entry={...history,cwd,meta:info,readers:0};
            entry.timer=setTimeout(()=>expire(key),30*60000).unref();
            cache.set(key,entry);cwd=undefined;
          }
          entry.meta=info;
          if(!res.destroyed&&!res.write(JSON.stringify({type:'result',meta:{...info,pushHints:pushHints.enabled},commits:entry.commits,truncated:entry.truncated,seedPaths:entry.seedPaths,seedLimited:entry.seedLimited})+'\n'))
            await once(res,'drain',{signal:ctrl.signal});
        }catch(e){
          const failure=publicError(e);
          if(!res.destroyed)res.write(JSON.stringify({type:'error',...failure.body,...(failure.retryAfter?{retryAfter:failure.retryAfter}:{})})+'\n');
        }
        finally{if(cwd)await remove(cwd);busy=false;res.end();}
        return;
      }
      throw err(404,'Route not found.');
    }catch(e){
      if(!res.destroyed&&!res.headersSent){
        const failure=publicError(e);
        if(failure.retryAfter)res.setHeader('Retry-After',String(failure.retryAfter));
        json(failure.status,failure.body);
      }
    }
  });
  server.on('close',()=>{for(const ctrl of active)ctrl.abort();for(const key of cache.keys())expire(key);});
  server.dispose=async()=>{for(const ctrl of active)ctrl.abort();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await Promise.all(pending);};
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const port=Number(process.env.PORT||3000);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('PORT must be 1–65535.');
  const server=buildServer();
  server.listen(port,'127.0.0.1',()=>console.log('GitHub Visualizer: http://127.0.0.1:'+port));
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.dispose());
}
