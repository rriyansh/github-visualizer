import {redactSecrets} from './secret-redaction.mjs';
/** Portable, local-only workspace annotations and static repository reports. */
const VERSION=1, MAX_JSON=120*1024, MAX_NOTES=64, MAX_TEXT=900, MAX_SCOPES=8;
const STORE_KEY='github-visualizer:pro-workspaces:v1';
const SHA=/^[a-f0-9]{40}$/i;
const REPO=/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100}$/i;
const SENSITIVE=/(?:^|[\/._-])(?:env|secrets?|credentials?|passwords?|tokens?|api[-_]?keys?|private[-_]?keys?|id_(?:rsa|ed25519|ecdsa|dsa)|kubeconfig|keyring|netrc|npmrc|pypirc|htpasswd)(?=$|[\/._-])|\.(?:pem|key|pfx|p12|der)(?:\.|$)/i;
const CONTROL=/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const bytes=s=>new TextEncoder().encode(s).byteLength;
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const exact=(v,keys)=>plain(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const invalid=()=>new Error('Invalid workspace file.');
function identity(repo,sha){
  if(typeof repo!=='string'||!REPO.test(repo)||/\/(?:\.|\.\.)$|\.git$/i.test(repo)||typeof sha!=='string'||!SHA.test(sha))throw invalid();
  return {repo:repo.toLowerCase(),sha:sha.toLowerCase()};
}
function safePath(path){
  return typeof path==='string'&&path.length<=300&&!CONTROL.test(path)&&!/[\\]/.test(path)&&
    path.split('/').every(part=>part&&part!=='.'&&part!=='..')&&!SENSITIVE.test(path);
}
function redact(note){
  return redactSecrets(note).text
    .replace(/-----BEGIN [^\n]{0,32}PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]{0,32}PRIVATE KEY-----|$)/gi,'[redacted private key]')
    .replace(/(?:gh[pousr]_|github_pat_|xox[baprs]-|sk-(?:proj-|live-|test-)?|AIza)[A-Za-z0-9_-]{15,}|(?:AKIA|ASIA)[A-Z0-9]{16}/g,'[redacted credential]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{8,}={0,2}/gi,'Bearer [redacted]')
    .replace(/\b((?:password|passwd|api[ _-]?key|secret|(?:access[_-]?)?token)\s*[:=]\s*)(?:"[^"\r\n]{4,}"|'[^'\r\n]{4,}'|[^\s,;]{4,})/gi,'$1[redacted]');
}
function empty(scope){return {version:VERSION,...identity(scope?.repo,scope?.sha),annotations:[]};}

export function normalizeWorkspace(value,scope){
  if(!exact(value,['version','repo','sha','annotations'])||value.version!==VERSION||!Array.isArray(value.annotations)||value.annotations.length>MAX_NOTES)throw invalid();
  const id=identity(value.repo,value.sha);
  if(scope){const expected=identity(scope.repo,scope.sha);if(id.repo!==expected.repo||id.sha!==expected.sha)throw new Error('This workspace belongs to a different repository or commit.');}
  const annotations=[], used=new Set();
  for(const row of value.annotations){
    if(!exact(row,['path','note'])||typeof row.path!=='string'||!row.path||row.path.length>300||CONTROL.test(row.path)||
      /[\\]/.test(row.path)||row.path.split('/').some(part=>!part||part==='.'||part==='..')||
      typeof row.note!=='string'||row.note.length>MAX_TEXT||CONTROL.test(row.note)||used.has(row.path))throw invalid();
    used.add(row.path);
    if(!safePath(row.path))continue;
    const note=redact(row.note.replace(/\r\n?/g,'\n').trim());
    if(note)annotations.push({path:row.path,note});
  }
  return {version:VERSION,...id,annotations};
}
export function importWorkspace(json,scope){
  if(typeof json!=='string'||json.length>MAX_JSON||bytes(json)>MAX_JSON)throw new Error('Workspace must be a JSON file under 120 KB.');
  let data;try{data=JSON.parse(json);}catch{throw invalid();}
  return normalizeWorkspace(data,scope);
}
export function exportWorkspace(value,scope){
  const json=JSON.stringify(normalizeWorkspace(value,scope),null,2)+'\n';
  if(bytes(json)>MAX_JSON)throw new Error('Workspace is too large to export.');
  return json;
}
function getAll(storage){
  const raw=storage.getItem(STORE_KEY);
  if(!raw||raw.length>MAX_JSON*MAX_SCOPES||bytes(raw)>MAX_JSON*MAX_SCOPES)return [];
  let values;try{values=JSON.parse(raw);}catch{return [];}
  if(!Array.isArray(values)||values.length>MAX_SCOPES)return [];
  return values.flatMap(value=>{try{return [normalizeWorkspace(value)];}catch{return [];}});
}
const key=w=>w.repo+'@'+w.sha;
const storageError='Local workspace storage is unavailable. Export a JSON file to keep your notes.';
export function readWorkspace(scope,storage){
  const fallback=empty(scope);
  try{return {workspace:getAll(storage??globalThis.localStorage).find(w=>key(w)===key(fallback))??fallback,error:null};}
  catch{return {workspace:fallback,error:storageError};}
}
export function writeWorkspace(value,scope,storage){
  const workspace=normalizeWorkspace(value,scope);
  try{
    storage??=globalThis.localStorage;
    const records=[workspace,...getAll(storage).filter(w=>key(w)!==key(workspace))].slice(0,MAX_SCOPES);
    const json=JSON.stringify(records);
    if(bytes(json)>MAX_JSON*MAX_SCOPES)return {ok:false,error:storageError};
    storage.setItem(STORE_KEY,json);
    return {ok:true,error:null};
  }catch{return {ok:false,error:storageError};}
}
export function clearWorkspace(scope,storage){
  const target=empty(scope);
  try{
    storage??=globalThis.localStorage;
    const records=getAll(storage).filter(w=>key(w)!==key(target));
    if(records.length)storage.setItem(STORE_KEY,JSON.stringify(records));else storage.removeItem(STORE_KEY);
    return {ok:true,error:null};
  }catch{return {ok:false,error:storageError};}
}

const METRICS={files:'Files',folders:'Folders',modules:'Modules',commits:'Commits',authors:'Contributors',
  edges:'Dependency edges',cycles:'Import cycles',coveredFiles:'Files with coverage',
  totalBytes:'Repository bytes',complexFiles:'Complex files',singleOwnerModules:'Single-owner modules'};
const fitNum=v=>Number.isSafeInteger(v)&&v>=0&&v<=Number.MAX_SAFE_INTEGER;
export function buildWorkspaceReport({workspace,metrics={},dependencies=[]}={}){
  const {repo,sha,annotations}=normalizeWorkspace(workspace);
  const counts=Object.entries(METRICS).filter(([key])=>Object.hasOwn(metrics??{},key)&&fitNum(metrics[key])).map(([key,label])=>({label,value:metrics[key]}));
  const list=Array.isArray(dependencies)?dependencies:Array.isArray(dependencies?.edges)?dependencies.edges:[];
  const pairs=[],seen=new Set();let truncated=list.length>2000;
  for(const item of list.slice(0,2000)){
    const from=item?.from??item?.source,to=item?.to??item?.target;
    if(!safePath(from)||!safePath(to))continue;
    const k=from+'\0'+to;if(seen.has(k))continue;
    if(pairs.length>=200){truncated=true;break;}
    pairs.push({from,to});seen.add(k);
  }
  return {version:VERSION,repo,sha,annotations,metrics:counts,dependencies:pairs,truncated};
}
const html=s=>String(s).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const md=s=>html(s).replace(/[\\`*_[\](){\}#!|~+.-]/g,'\\$&').replace(/\n/g,'\n  ');
export function workspaceReportMarkdown(model){
  const lines=['# GitHub Visualizer workspace', '', 'Repository: '+md(model.repo),'Commit: '+md(model.sha),
    '', '## Metrics', ...(model.metrics.length?model.metrics.map(r=>'- '+md(r.label)+': '+r.value):['No metrics included.']),
    '', '## Dependency links', ...(model.dependencies.length?model.dependencies.map(r=>'- '+md(r.from)+' → '+md(r.to)):['No dependency links included.']),
    ...(model.truncated?['','Dependency list shortened to fit this report.']:[]),'','## Annotations',
    ...(model.annotations.length?model.annotations.flatMap(r=>['','### '+md(r.path),'',md(r.note)]):['No annotations.']),''];
  return lines.join('\n');
}
export function workspaceReportHtml(model){
  const list=(rows,render,empty)=>rows.length?'<ul>'+rows.map(row=>'<li>'+render(row)+'</li>').join('')+'</ul>':'<p>'+empty+'</p>';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'+
    '<title>GitHub Visualizer workspace</title><style>:root{font:16px system-ui;color:#173649;background:white}main{max-width:70ch;margin:auto;padding:1.5rem}section{margin-block:2rem}code,p,li{overflow-wrap:anywhere}.note{white-space:pre-wrap}</style></head>'+
    '<body><main><h1>GitHub Visualizer workspace</h1><p>Repository: '+html(model.repo)+'</p><p>Commit: <code>'+html(model.sha)+'</code></p>'+
    '<section><h2>Metrics</h2>'+list(model.metrics,r=>html(r.label)+': '+html(r.value),'No metrics included.')+'</section>'+
    '<section><h2>Dependency links</h2>'+list(model.dependencies,r=>'<code>'+html(r.from)+'</code> → <code>'+html(r.to)+'</code>','No dependency links included.')+
    (model.truncated?'<p>Dependency list shortened to fit this report.</p>':'')+'</section>'+
    '<section><h2>Annotations</h2>'+list(model.annotations,r=>'<h3><code>'+html(r.path)+'</code></h3><p class="note">'+html(r.note)+'</p>','No annotations.')+
    '</section></main></body></html>\n';
}
