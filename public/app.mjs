import {platformLabels,platformIcons,renderPlatform} from './platform-panels.mjs';
import {proLabels,proIcons,renderPro,annotationMarks} from './pro-panels.mjs';
import {analyzeInWorker} from './pro-worker-client.mjs';
import {mergeLiveDelta,createLiveSchedule,parseRetryAfter} from './pro-live-sync.mjs';
import {readLiveReplay,rememberLiveReplay} from './pro-replay-cache.mjs';
import {inspectProblems,renderProblems} from './pro-problems-panel.mjs';
import {supportsProblemSource} from './pro-problems.mjs';
import {parseViewState,shareViewQuery} from './platform-models.mjs';
import {saveOfflineReplay,loadOfflineReplay,listOfflineReplays,readOfflineFile,removeOfflineReplay} from './offline-store.mjs';
import {createCommandPalette} from './command-palette.mjs';
import {moduleOf,sampleAnalysisPaths as sampleOfflinePaths} from './bus-factor.mjs';
import {parseRepositoryInput} from './repository-input.mjs';
import {createRequestCache,retryDelay} from './request-cache.mjs';
import {advancedLabels,advancedIcons,renderAdvanced} from './advanced-panels.mjs';
import {collectMarks,commitMarks} from './insight-marks.mjs';
import {compareImportCycles} from './impact-analysis.mjs';
import {workflowLabels,workflowIcons,renderWorkflow} from './workflow-panels.mjs';
import {createGraph} from './responsive-diagram.mjs';
import {createStructure} from './structure.mjs';
import {createViewDock} from './view-dock.mjs';
import {walkthroughStep} from './walkthrough.mjs';
import {summarizeBusFactor,sampleAnalysisPaths} from './bus-factor.mjs';
import {analyzeDependencies,supportsDependencySource} from './dependency-analysis.mjs';
import {analyzeComplexity} from './complexity-analysis.mjs';
import {summarizeChurn} from './churn.mjs';
import {tokenizeSyntax} from './syntax.mjs';
import {isSensitiveSourcePath,redactSecrets} from './secret-redaction.mjs';
import {contributionCalendar,buildGuide,guideManifestPaths,buildAiContext,isSafeContextPath,GUIDE_LOCALES} from './insights.mjs';

const $ = id => document.getElementById(id);
const element = (tag,text='',className='') => {
  const n=document.createElement(tag); n.className=className;
  if(text)n.textContent=text; return n;
};
const button = (text,action,cls='glass') => {
  const n=element('button',text,cls); n.type='button'; n.onclick=action; return n;
};
const dateFormat=new Intl.DateTimeFormat('en',{dateStyle:'medium',timeZone:'UTC'});
const shaOk=s=>typeof s==='string'&&/^[a-f\d]{40}$/i.test(s);
const mark='<svg class="mark" aria-hidden="true" viewBox="0 0 16 16"><path d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38l-.01-1.49c-2.22.49-2.69-1.07-2.69-1.07-.36-.92-.88-1.17-.88-1.17-.72-.49.06-.48.06-.48.8.06 1.22.82 1.22.82.71 1.22 1.87.87 2.33.67.07-.52.28-.87.51-1.07-1.77-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.01.08-2.11 0 0 .67-.21 2.2.82a7.67 7.67 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.91.08 2.11.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48l-.01 2.31c0 .21.14.46.55.38A8 8 0 0 0 8 0Z"/></svg>';
$('info-logo').innerHTML=mark;
const labels={files:'Files',contributions:'Contributions',churn:'Code churn',guide:'Guide',tour:'Walkthrough',dependencies:'Dependencies',complexity:'Complexity',bus:'Bus factor',source:'Source code',...workflowLabels,...advancedLabels,...platformLabels,...proLabels,proProblems:'Problems'};
const icons={
  ...workflowIcons,...advancedIcons,...platformIcons,...proIcons,
  proProblems:'<path d="M12 3 2 20h20zM12 9v4m0 3v1"/>',
  files:'<path pathLength="1" class="file-outline" d="M15 2h-4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/><path pathLength="1" class="file-fold" d="M16.706 2.706A2.4 2.4 0 0 0 15 2v5a1 1 0 0 0 1 1h5a2.4 2.4 0 0 0-.706-1.706z"/><path pathLength="1" class="file-back" d="M5 7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 1.732-1"/>',
  contributions:[0,1,2,1,3,4,0,2,4,1,3,2].map((level,i)=>'<rect width="4" height="4" rx=".8" x="'+(1+i%4*5.8)+'" y="'+(4+Math.floor(i/4)*6)+'" class="contribution-icon-level-'+level+'"/>').join(''),
  churn:'<path d="M3 4v16h18M7 14v3m4-8v8m4-5v5m4-10v10" stroke-linecap="round"/>',
  dependencies:'<path d="M12 7v5m-6 5v-5h12v5"/><circle cx="12" cy="4.5" r="2.5"/><circle cx="6" cy="19.5" r="2.5"/><circle cx="18" cy="19.5" r="2.5"/>',
  complexity:'<path d="M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18"/><path fill="currentColor" d="M9 9h6v6H9z"/>',
  bus:'<circle cx="12" cy="7" r="3"/><path d="M6 21v-2a6 6 0 0 1 12 0v2M4 7a2.5 2.5 0 0 1 0 5m16-5a2.5 2.5 0 0 0 0 5M2 19v-1a4 4 0 0 1 3-4m17 5v-1a4 4 0 0 0-3-4"/>',
  tour:'<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.5 6H17a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h8.5" stroke-linecap="round"/>',
  guide:'<path pathLength="1" d="M2 5q5-2 10 2 5-4 10-2v14q-5-2-10 2-5-4-10-2zM12 7v14"/>'
};
const icon=key=>{const node=element('span','','menu-icon menu-icon-'+key);node.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round">'+icons[key]+'</svg>';if(key==='contributions')node.querySelectorAll('rect').forEach((rect,i)=>rect.style.setProperty('--step',i));return node;};
let data, graph, mapMode='diagram', frame=0, selected='', view='menu', back='menu', query='', filtered=false, cap=80;
let runtimeTrace;
const assetSizes=createRequestCache({maxEntries:8,ttlMs:180000});
let zoom=1, offlineMode=false, installPrompt, lastExportKind='architecture', diffPreset, overlayPaths=[];
let shareFilters={}, pendingFilters={};
const NO_DIFF_LINKS=[];let overlayLinks=NO_DIFF_LINKS;
const shareDropdownKeys={'Commit window':'churn','Year':'year','Guide language':'locale','Filter signals':'signals',
  'Inspect module':'deps','Simulate':'simulate','Size grouping':'scope','Cycle group':'cycle','Baseline commit':'baseline','License status':'license','Export view':'exportView','File format':'exportFormat'};
const matchingFilters={files:['query','hide'],churn:['churn'],contributions:['year'],guide:['locale'],
  debt:['signals'],dependencies:['deps'],impact:['simulate'],sizes:['scope'],cycles:['cycle'],drift:['baseline'],licenses:['license'],exports:['exportView','exportFormat'],diff:['dfBase','dfHead','dfPr']};

const coverageReports=new Map(), riskReports=new Map();
const EMPTY_MARKS=new Map(), replayMarks=new WeakMap();
let advancedMarks=EMPTY_MARKS, replayDraw, cycleText='', cycleRevision=0;
let tourStep, churnWindow='0', churnLimit=25;
const churnCache=new WeakMap();
let dateChoice='', year, locale='en', started=false, timer, noticeTimer, activeImport=false, epoch=0;
const snapshots=createRequestCache({maxEntries:60,ttlMs:180000}), recent=createRequestCache({maxEntries:20,ttlMs:25000}), portraits=new Map();
let upstreamResumeAt=0, importRetryTimer, returnControl='';
let portraitRequested='',portraitTimer;
const head=()=>data.commits[frame];
const structure=createStructure($('structure'),selectFile);
const dock=createViewDock($('map-modes'),changeMap);
const repoUrl=()=>safeUrl(data.meta.url,'github.com')||'https://github.com/'+data.meta.repo;
const author=c=>typeof c.author==='string'? c.author : (c.author?.name||c.author?.login||'Unknown author');
const day=c=>dateFormat.format(new Date(c.date));
function safeUrl(value,host){
  try {const u=new URL(value);return u.protocol==='https:'&&u.host===host&&!u.username&&!u.password?u.href:'';}catch{return '';}
}
function notify(text){
  clearTimeout(noticeTimer);$('notice').textContent=text;$('notice').hidden=false;
  noticeTimer=setTimeout(()=>$('notice').hidden=true,6500);
}
function requestError(payload,response,fallback){
  const error=Error(typeof payload?.error==='string'?payload.error:fallback);
  if(payload?.code==='github_rate_limit'){
    const numeric=Number(payload.retryAfter);
    const wait=Number.isSafeInteger(numeric)&&numeric>0?Math.min(numeric,3600)*1000:retryDelay(response?.headers);
    upstreamResumeAt=Math.max(upstreamResumeAt,Date.now()+wait);
    error.retryableAt=upstreamResumeAt;
  }
  return error;
}
async function fetchJson(url){
  const load=async()=>{
    let response;
    try{response=await fetch(url,{signal:AbortSignal.timeout(9000)});}
    catch{throw Error('Connection unavailable. Try again.');}
    const payload=await response.json().catch(()=>null);
    if(!response.ok||!payload)throw requestError(payload,response,'Request failed. Try again.');
    return payload;
  };
  if(url.startsWith('/api/branches?')||url.startsWith('/api/author?'))return recent.get(url,load);
  return load();
}
async function ingest(route,repo,progress){
  let res;
  try{res=await fetch(route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({repo}),signal:AbortSignal.timeout(100000)});}
  catch{throw Object.assign(Error('Connection unavailable. Try again.'),{network:true});}
  if(!res.ok||!res.body)throw requestError(await res.json().catch(()=>null),res,'Unable to import repository.');
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='',result;
  function read(line){
    if(!line.trim())return;
    let row;
    try{row=JSON.parse(line);}catch{throw Error('The replay response was interrupted. Try again.');}
    if(row.type==='error')throw requestError(row,res,'Import failed.');
    if(row.type==='progress')progress(row.message);
    if(row.type==='result')result=row;
  }
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      buffer+=value;let end;
      while((end=buffer.indexOf('\n'))!==-1){read(buffer.slice(0,end));buffer=buffer.slice(end+1);}
      if(buffer.length>25_000_000)throw Error('Replay is larger than the preview limit.');
    }
    read(buffer);
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  if(!result?.commits?.length)throw Error('No commits were returned.');
  return result;
}
function hydrate(snapshot){
  const history=new Map();
  snapshot.commits.forEach((commit,i)=>commit.changes.forEach(change=>{
    if(!change.path)return; const rows=history.get(change.path)||[];
    rows.push({commit,change,i});history.set(change.path,rows);
  }));
  if(data?.meta?.repo!==snapshot.meta.repo){snapshots.clear();recent.clear();} portraits.clear(); portraitRequested=''; clearTimeout(portraitTimer);
  return {...snapshot,history};
}
function paths(at=frame){
  const pathsAtFrame=new Set(data.seedPaths??[]);
  for(const [path,items] of data.history){
    let lo=0,hi=items.length;
    while(lo<hi){const m=(lo+hi)>>>1;if(items[m].i<=at)lo=m+1;else hi=m;}
    if(lo){
      if(items[lo-1].change.status==='D')pathsAtFrame.delete(path);else pathsAtFrame.add(path);
    }
  }
  return [...pathsAtFrame].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
}
let noteMarks=new Map(),noteScope='',annotationTarget='';
const problemReports=new Map();
let problemSubscriber,codeLocation=null;
const problemKey=()=>data?data.meta.repo.toLowerCase()+'@'+head().sha:'';
function getProblemReport(key=problemKey()){return problemReports.get(key);}
function updateProblemReport(key,next,touched=undefined,previous=undefined,removed=[]){
  const old=previous??getProblemReport(key),usable=new Set([...(next.checked??[]),...removed]);
  const flagged=new Set(next.problems.map(p=>p.path));
  const replaced=new Set([...usable,...flagged]);
  const map=new Map();
  if(touched&&old)for(const issue of old.problems){
    if(!replaced.has(issue.path))map.set(issue.id,issue);
  }
  for(const issue of next.problems)map.set(issue.id,issue);
  const checked=new Set(touched?old?.checked??[]:[]);
  for(const file of touched??[])checked.delete(file);
  for(const file of next.checked??[])checked.add(file);
  const previousKeys=new Set(old?.problems.map(issue=>issue.id)??[]);
  let added=0,resolved=0;
  if(old&&touched){
    for(const issue of next.problems)if(!previousKeys.has(issue.id))added++;
    for(const issue of old.problems)if(usable.has(issue.path)&&!map.has(issue.id))resolved++;
  }
  const edges=[...(touched?old?.edges??[]:[]).filter(edge=>!replaced.has(edge.from)&&!removed.includes(edge.to)),...(next.edges??[])];
  const result={problems:[...map.values()].slice(0,600),checked:[...checked],scanned:checked.size,
    eligible:next.eligible??checked.size,added,resolved,edges:edges.slice(0,4000),
    partial:next.truncated===true||map.size>600||checked.size<(next.eligible??checked.size)};
  problemReports.delete(key);problemReports.set(key,result);
  while(problemReports.size>8)problemReports.delete(problemReports.keys().next().value);
  if(key===problemKey()){displayMarks();problemSubscriber?.(result);}
  return result;
}
async function scanProblemSnapshot(sourcePaths,readPaths,active,update,sha,base,touched,removed){
  const key=data.meta.repo.toLowerCase()+'@'+sha, chosen=new Set(readPaths);
  const sampled=await analyzeSources(sourcePaths,p=>supportsProblemSource(p)&&chosen.has(p),active,update,sha);
  if(!active())throw Error('The selected revision changed.');
  const result=await inspectProblems(sourcePaths,sampled.sources);
  if(!active())throw Error('The selected revision changed.');
  return updateProblemReport(key,{...result,eligible:sourcePaths.filter(supportsProblemSource).length},touched,base,removed);
}
function scanLatestProblems(previousKey,changed,removed){
  const current=data,sha=head().sha,before=getProblemReport(previousKey);
  const changes=new Set(changed);
  for(const edge of before?.edges??[])if(changed.has(edge.to))changes.add(edge.from);
  const targets=[...changes].filter(supportsProblemSource).slice(0,60);
  const active=()=>data===current&&head().sha===sha;
  void scanProblemSnapshot(paths(),targets,active,()=>{},sha,before,new Set(changes),removed).catch(()=>{});
}
function displayMarks(){
  const scope=data?data.meta.repo+'@'+head().sha:'';
  if(noteScope!==scope){noteScope=scope;noteMarks=scope?collectMarks(annotationMarks(data.meta.repo,head().sha)):new Map();}
  let marks=advancedMarks;
  if(view==='replay'){
    const commit=head();
    if(!replayMarks.has(commit))replayMarks.set(commit,commitMarks(commit));
    marks=replayMarks.get(commit);
  }
  const report=getProblemReport();
  if(report){
    const problemPaths=new Set(report.problems.map(issue=>issue.path));
    const signal=collectMarks([
      ...report.checked.filter(path=>!problemPaths.has(path)).map(path=>({path,kind:'problem-healthy'})),
      ...report.problems.map(issue=>({path:issue.path,kind:'problem-'+issue.severity}))
    ]);
    marks=new Map([...noteMarks,...marks,...signal]);
  }else if(noteMarks.size)marks=new Map([...noteMarks,...marks]);
  graph?.setInsights(marks);structure.setInsights(marks);
}
function sync(focus=false){
  displayMarks();
  graph?.setZoom(zoom);graph?.setComparisonLinks(view==='diff'?overlayLinks:NO_DIFF_LINKS);
  const files=paths();
  if(view==='diff'&&overlayPaths.length){const present=new Set(files);for(const path of overlayPaths)if(!present.has(path)){present.add(path);files.push(path);}}if(selected&&!files.includes(selected))files.push(selected);
  if(mapMode==='diagram'){graph?.render({repo:data.meta.repo,paths:files,selected});if(focus&&selected)graph?.focus(selected);}
  else structure.render(mapMode,files,selected);
  $('timeline').value=String(frame);$('timeline').setAttribute('aria-valuetext','Commit '+(frame+1)+' of '+data.commits.length);
  $('play-meta').hidden=!started;
  if(started)renderPlayMeta(head());
}
function renderPlayMeta(commit,fetchPortrait=true){
  const key=data.meta.repo+'@'+commit.sha, meta=$('play-meta');
  const text=element('span',day(commit)+' · '+author(commit)+' · '+commit.sha.slice(0,8));
  const avatar=safeUrl(portraits.get(key),'avatars.githubusercontent.com');
  if(avatar){
    const picture=element('img');picture.alt='';picture.src=avatar;picture.width=22;picture.height=22;
    picture.onerror=()=>picture.remove();meta.replaceChildren(picture,text);
  }else meta.replaceChildren(text);
  if(!fetchPortrait||offlineMode||!navigator.onLine||portraits.has(key)||portraitRequested===key)return;
  clearTimeout(portraitTimer);portraitRequested=key;
  portraitTimer=setTimeout(async()=>{
    const current=data;
    try{
      const result=await fetchJson('/api/author?'+new URLSearchParams({repo:current.meta.repo,sha:commit.sha}));
      if(data!==current||result.sha!==commit.sha)return;
      portraits.set(key,safeUrl(result.author?.avatarUrl,'avatars.githubusercontent.com'));
      if(started&&head().sha===commit.sha)renderPlayMeta(commit,false);
    }catch{/* Unlinked and unavailable commit profiles keep the Git author name. */}
  },400);
}
function stop(){clearInterval(timer);timer=null;$('play').textContent='Play';}
function move(i,focus=false,redraw=true){
  frame=Math.max(0,Math.min(i,data.commits.length-1));sync(focus);
  if(view==='replay'&&replayDraw)replayDraw(frame);
  else if(redraw&&view!=='menu')render(false);
}
function show(name){
  if(name==='menu'&&view!=='menu')returnControl=view==='source'?back:view;
  if(name==='exports')lastExportKind=view==='dependencies'||view==='complexity'?view:'architecture';
  if(name!=='diff'){overlayPaths=[];overlayLinks=NO_DIFF_LINKS;}
  view=name;if(name!=='source')selected='';sync();render();
}
function focusModule(name){
  stop();
  const file=paths().find(path=>moduleOf(path)===name);
  if(!file){notify('No file for this module in the selected snapshot.');return;}
  if(mapMode==='tree')changeMap('diagram');
  view='files';query=name==='(root)'?'':name+'/';cap=80;render();selected=file;sync(true);
}
function configureView(restored){
  if(!restored)return;
  zoom=restored.zoom;$('diagram-zoom').value=String(zoom);
  shareFilters={...restored.filters};pendingFilters={...restored.filters};
  query=shareFilters.query||'';filtered=shareFilters.hide==='1';
  changeMap(restored.mode);
  if(restored.panel==='diff'){
    if(shareFilters.dfPr)diffPreset={pr:shareFilters.dfPr};
    else if(shareFilters.dfBase&&shareFilters.dfHead)diffPreset={base:shareFilters.dfBase,head:shareFilters.dfHead};
  }
  if(restored.mode!=='tree'&&Object.hasOwn(labels,restored.panel)&&restored.panel!=='source')show(restored.panel);
  if(restored.file&&paths().includes(restored.file))selectFile(restored.file);
  else sync();
}
async function refreshSavedList(){
  const area=$('saved-replays');if(!area)return;
  try{
    const rows=await listOfflineReplays();
    area.replaceChildren();
    area.hidden=!rows.length;
    if(rows.length)area.append(element('h2','Saved offline replays'));
    for(const item of rows)area.append(button('Open '+item.repo,()=>void openSaved(item.repo)));
  }catch{area.hidden=true;}
}
async function openSaved(repo,restored){
  try{
    const record=await loadOfflineReplay(repo);
    if(!record){showImportFailure('No saved replay for this repository. Connect to import it.');return;}
    offlineMode=true;closePushHints();setup(record.snapshot,restored?.sha);
    setLiveBadge('Offline · saved replay','stale',{sha:record.snapshot.meta.head});
    configureView(restored);
    notify('Opened saved replay · '+record.fileCount+' source files available offline.');
  }catch{showImportFailure('Offline storage is unavailable.');}
}
async function saveCurrentOffline(update=()=>{}){
  if(!data||offlineMode)throw Error('Open an online replay before saving a new copy.');
  const pinned=data,at=head().sha;
  const source=paths(), set=sampleOfflinePaths(source,isSafeContextPath,24).selected;
  let next=0,done=0;const docs=[];update(0,set.length);
  await Promise.all(Array.from({length:Math.min(3,set.length)},async()=>{
    while(data===pinned&&next<set.length){
      const path=set[next++];try{docs.push(await exact(path,at));}catch{}
      update(++done,set.length);
    }
  }));
  if(data!==pinned)throw Error('Replay changed while saving. Try again.');
  const saved=await saveOfflineReplay(pinned,{files:docs});void refreshSavedList();return saved.fileCount;
}

function selectFile(path,location=null){
  codeLocation=location?.path===path?location:null;
  if(view==='diff'&&!paths().includes(path)){notify('This path is not present at the selected imported commit.');return;}
  stop();if(view!=='source')back=view;selected=path;view='source';overlayPaths=[];sync(true);render();
}
function changeMap(mode){
  const wasTree=mapMode==='tree';
  mapMode=mode;$('diagram-zoom').disabled=mode!=='diagram';$('graph').hidden=mode!=='diagram';$('structure').hidden=mode==='diagram';
  $('info').classList.toggle('file-tree-detail',mode==='tree');
  $('info-overview').inert=mode==='tree';
  $('info-overview').setAttribute('aria-hidden',String(mode==='tree'));
  dock.set(mode);
  if((mode==='tree')!==wasTree){
    selected='';view=mode==='tree'?'tree':'menu';
    if(data)render(false);
  }
  if(data)sync();
}
function setup(snapshot,pinned){
  shareFilters={};pendingFilters={};overlayPaths=[];diffPreset=undefined;zoom=1;$('diagram-zoom').value='1';
  churnWindow='0';churnLimit=25;runtimeTrace=undefined;coverageReports.clear();riskReports.clear();cycleText='';cycleRevision++;
  data=hydrate(snapshot);frame=data.commits.length-1;selected='';view='menu';started=false;dateChoice='';year=undefined;
  if(shaOk(pinned)){const i=data.commits.findIndex(c=>c.sha===pinned);if(i>=0)frame=i;else notify('Shared commit is outside this replay window.');}
  $('workspace').hidden=false;$('landing').hidden=true;$('timeline').max=String(data.commits.length-1);
  const owner=data.meta.owner||{}, ownerName=owner.login||data.meta.repo.split('/')[0];
  structure.reset();
  $('owner-link').textContent=ownerName;$('owner-link').href=safeUrl(owner.url,'github.com')||'https://github.com/'+encodeURIComponent(ownerName);
  $('bio').textContent=owner.bio||'';
  const avatar=safeUrl(owner.avatarUrl,'avatars.githubusercontent.com');$('avatar').hidden=!avatar;if(avatar)$('avatar').src=avatar;
  graph?.destroy();graph=createGraph($('graph'),{onSelect:selectFile});changeMap('diagram');render();
  $('map-modes').querySelector('[data-mode=diagram]').focus({preventScroll:true});
  if(data.truncated)notify('Showing the latest available default-branch history.');
}
function showImportFailure(message,invalid=false){
  $('import-error').textContent=message;$('import-error').hidden=false;
  if(invalid)$('repo').setAttribute('aria-invalid','true');else $('repo').removeAttribute('aria-invalid');
  $('repo').setAttribute('aria-describedby','repo-hint import-error');
}
function restoreImportControl(){
  clearTimeout(importRetryTimer);
  const left=upstreamResumeAt-Date.now();
  $('visualize').disabled=activeImport||left>0;
  if(left>0){
    const mins=Math.max(1,Math.ceil(left/60000));
    showImportFailure('GitHub is rate limiting requests. Try again in about '+mins+' '+(mins===1?'minute':'minutes')+'.');
    importRetryTimer=setTimeout(restoreImportControl,Math.min(left,60000));
  }else if($('import-error').textContent.startsWith('GitHub is rate limiting')){
    showImportFailure('GitHub retry window has passed. You can try again.');
  }
}
async function submit(raw,pinned,restored){
  if(activeImport)return;
  const input=parseRepositoryInput(raw);
  if(!input){showImportFailure('Enter owner/repository or an HTTPS URL on github.com.',true);$('repo').focus();return;}
  if(!navigator.onLine){
    const cached=await readLiveReplay(input.key);
    if(cached&&(!pinned||cached.commits.some(commit=>commit.sha===pinned))){
      offlineMode=true;setup(cached,pinned);configureView(restored);
      setLiveBadge('Offline · cached replay','stale',{sha:cached.meta.head});return;
    }
    await openSaved(input.key,restored);return;
  }
  if(Date.now()<upstreamResumeAt){restoreImportControl();return;}
  activeImport=true;$('visualize').disabled=true;
  const cache=await readLiveReplay(input.key);
  if(cache&&(!pinned||cache.commits.some(commit=>commit.sha===pinned))){
    offlineMode=false;setup(cache,pinned);configureView(restored);
    setLiveBadge('Cached replay · verifying head','stale',{sha:cache.meta.head});
    activeImport=false;restoreImportControl();scheduleLive('resume');return;
  }
  $('visualize').disabled=true;$('visualize').setAttribute('aria-busy','true');
  $('repo').hidden=true;$('progress').hidden=false;$('import-error').hidden=true;
  $('repo').removeAttribute('aria-invalid');$('repo').setAttribute('aria-describedby','repo-hint');
  const progress=text=>$('progress').replaceChildren(element('span',text));
  progress('Checking repository…');
  let failed=false;
  try{const snapshot=await ingest('/api/import',input.key,progress);offlineMode=false;setup(snapshot,pinned);configureView(restored);
    void rememberLiveReplay(snapshot);setLiveBadge('Live','live',{sha:snapshot.meta.head});connectPushHints();scheduleLive('initial');}
  catch(error){
    if(error.network){
      const stored=await loadOfflineReplay(input.key).catch(()=>null);
      if(stored){await openSaved(input.key,restored);return;}
    }
    failed=true;showImportFailure(error.retryableAt?'GitHub is rate limiting requests.':error.message);
  }
  finally{
    activeImport=false;$('repo').hidden=false;$('progress').hidden=true;
    $('visualize').removeAttribute('aria-busy');restoreImportControl();
    if(failed)$('repo').focus();
  }
}
function exact(path,sha=head().sha){
  if(!path||!shaOk(sha))return Promise.reject(Error('An exact file snapshot is unavailable.'));
  if(isSensitiveSourcePath(path))return Promise.reject(Error('Credential files are not previewed.'));
  const repo=data.meta.repo, savedOnly=offlineMode;
  const key=new URLSearchParams({repo,path,sha}).toString();
  return snapshots.get(key,async()=>{
    let file;
    if(!savedOnly){
      try{file=await fetchJson('/api/source?'+key);}catch(error){
        file=await readOfflineFile(repo,sha,path).catch(()=>null);
        if(!file)throw error;
      }
    }else file=await readOfflineFile(repo,sha,path);
    if(!file)throw Error('This exact source file was not saved. Open the online replay to fetch it.');
    if(file.sha!==sha||file.path!==path||typeof file.content!=='string')throw Error('Could not verify this source snapshot.');
    const safe=redactSecrets(file.content);
    return {...file,content:safe.text,redacted:file.redacted===true||safe.redactions>0};
  });
}
function render(focus=true){
  const root=$('panel');root.replaceChildren();const revision=++epoch;problemSubscriber=null;
  advancedMarks=EMPTY_MARKS;replayDraw=undefined;
  if(view==='diff'&&overlayPaths.length){overlayPaths=[];overlayLinks=NO_DIFF_LINKS;sync();}else displayMarks();
  if(mapMode==='tree'){
    const detail=element('section','','tree-detail panel-view');
    const header=element('div','','tree-detail-nav');
    const goBack=button('Back',()=>{
      changeMap('diagram');
      $('map-modes').querySelector('[data-mode="diagram"]').focus({preventScroll:true});
    });
    header.append(goBack);detail.append(header);root.append(detail);
    if(view==='source'&&selected){
      const title=element('h3','File changes','sr');title.tabIndex=-1;detail.append(title);
      sourcePanel(detail,revision);
      if(focus)title.focus({preventScroll:true});
    }else detail.append(element('p','Choose a file to see its source and changes.','quiet'));
    return;
  }
  if(view==='menu'){
    const nav=element('nav','','menu');nav.setAttribute('aria-label','Repository information');
    for(const name of ['files','contributions','churn','dependencies','complexity','bus','guide','tour',...Object.keys(workflowLabels),...Object.keys(advancedLabels),...Object.keys(platformLabels),...Object.keys(proLabels),'proProblems']){
      if(name==='drift')nav.append(element('h4','Workflow analytics','suite-menu-label'));
      if(name==='impact')nav.append(element('h4','Architecture & risk','suite-menu-label'));
      if(name==='exports')nav.append(element('h4','Developer workspace','suite-menu-label'));
      if(name==='proAst')nav.append(element('h4','Pro workspace','suite-menu-label'));
      if(name==='proProblems')nav.append(element('h4','Live code health','suite-menu-label'));
      const action=button('',()=>{
        if(name==='files')cap=80;
        if(name==='tour'){stop();tourStep=undefined;}
        if(['dependencies','complexity','bus'].includes(name)||Object.hasOwn(workflowLabels,name)||Object.hasOwn(advancedLabels,name)||Object.hasOwn(platformLabels,name)||Object.hasOwn(proLabels,name)||name==='proProblems')stop();
        show(name);
      });
      action.dataset.action=name;
      const arrow=element('span','›');arrow.setAttribute('aria-hidden','true');
      action.append(icon(name),element('span',labels[name]),arrow);nav.append(action);
    }root.append(nav);nav.addEventListener('keydown',event=>{
      const targets=[...nav.querySelectorAll('button')], at=targets.indexOf(event.target);let next;
      if(event.key==='ArrowDown')next=targets[at+1];
      if(event.key==='ArrowUp')next=targets[at-1];
      if(event.key==='Home')next=targets[0];
      if(event.key==='End')next=targets.at(-1);
      if(next){event.preventDefault();next.focus();}
    });
    if(focus&&returnControl)nav.querySelector('[data-action="'+returnControl+'"]')?.focus({preventScroll:true});
    returnControl='';return;
  }
  const page=element('section','','panel-view');root.append(page);
  const bar=element('div','','panel-bar'),title=element('h3',labels[view]);title.tabIndex=-1;
  const close=button('×',()=>show('menu'));close.setAttribute('aria-label','Close information panel');
  bar.append(button('Back',()=>show(view==='source'?back:'menu')),title,close);page.append(bar);if(focus)title.focus({preventScroll:true});
  if(view==='files')filesPanel(page);
  if(view==='source')sourcePanel(page,revision);
  if(view==='contributions')calendarPanel(page);
  if(view==='churn')churnPanel(page);
  if(view==='dependencies')dependencyPanel(page,revision);
  if(view==='complexity')complexityPanel(page,revision);
  if(view==='bus')busPanel(page);
  if(view==='guide')guidePanel(page,revision);
  if(view==='tour')tourPanel(page,revision);
  if(Object.hasOwn(platformLabels,view)){
    const active=()=>epoch===revision, sha=head().sha, repo=data.meta.repo;
    const current=paths();
    const platformMark=rows=>{if(active()){advancedMarks=collectMarks(rows);displayMarks();}};
    renderPlatform(view,page,{
      element,button,dropdown,sharedDropdown:dropdown,active,all:current,
      scan:(eligible,update)=>analyzeSources(current,eligible,active,update,sha),mark:platformMark,openSource:selectFile,
      commit:head(),repo,exportKind:lastExportKind,selected,trace:runtimeTrace?.key===repo+'@'+sha?runtimeTrace.edges:[],
      share:copyViewLink,focusModule,
      getSizes:pinned=>assetSizes.get(repo+'@'+pinned,()=>fetchJson('/api/sizes?'+new URLSearchParams({repo,sha:pinned}))),
      getDiff:async payload=>{
        const response=await fetch('/api/diff',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({repo,...payload}),signal:AbortSignal.timeout(15000)});
        const value=await response.json().catch(()=>null);
        if(!response.ok||!value)throw requestError(value,response,'Comparison is unavailable.');
        return value;
      },
      setOverlay:(rows,files,links=NO_DIFF_LINKS)=>{if(active()){overlayPaths=files;overlayLinks=links;platformMark(rows);sync();}},
      rememberDiff:values=>{for(const key of ['dfPr','dfBase','dfHead'])delete shareFilters[key];Object.assign(shareFilters,values);},
      diffPreset:view==='diff'?diffPreset:null,listOffline:listOfflineReplays,saveOffline:saveCurrentOffline,
      removeSaved:async key=>{await removeOfflineReplay(key);await refreshSavedList();},openSaved,
      install:async()=>{const prompt=installPrompt;if(prompt){installPrompt=undefined;await prompt.prompt();}},
      canInstall:!!installPrompt
    });
    if(view==='diff')diffPreset=undefined;
  }
  if(view==='proProblems'){
    const active=()=>epoch===revision;
    renderProblems(page,{element,button,dropdown,active,current:getProblemReport,
      subscribe:fn=>{problemSubscriber=fn;},read:path=>exact(path,head().sha),
      scan:update=>{
        const current=paths(),sha=head().sha,pinned=()=>active()&&head().sha===sha;
        return scanProblemSnapshot(current,current,pinned,update,sha);
      },
      open:issue=>selectFile(issue.path,issue)
    });
  }
  if(Object.hasOwn(proLabels,view)){
    const active=()=>epoch===revision,current=paths(), commit=head(), repo=data.meta.repo;
    const startPath=view==='proWorkspace'?annotationTarget:selected;
    if(view==='proWorkspace')annotationTarget='';
    const request=async (route,payload,timeout)=>{
      const response=await fetch(route,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload),signal:AbortSignal.timeout(timeout)});
      const model=await response.json().catch(()=>null);
      if(!response.ok||!model)throw requestError(model,response,'Analysis request failed.');
      return model;
    };
    renderPro(view,page,{element,button,dropdown,active,all:current,commit,repo,selected:startPath,
      scan:(eligible,update)=>analyzeSources(current,eligible,active,update,commit.sha),
      openSource:selectFile,mark:rows=>{if(active()){advancedMarks=collectMarks(rows);displayMarks();}},
      refreshMarks:()=>{noteScope='';displayMarks();},cacheStats:()=>snapshots.stats(),
      diagnostics:()=>fetchJson('/api/diagnostics'),
      regression:payload=>request('/api/regression',{repo,...payload},20000),
      risk:packages=>request('/api/package-risk',{consent:true,latest:true,packages},10500)
    });
  }
  if(Object.hasOwn(advancedLabels,view)){
    const {repo}=data.meta, sha=head().sha, key=repo+'@'+sha;
    const active=()=>epoch===revision;
    const sourcePaths=paths();
    renderAdvanced(view,page,{
      element,button,dropdown,active,all:sourcePaths,commits:data.commits,frame,
      scan:(eligible,update)=>analyzeSources(sourcePaths,eligible,active,update,sha),
      mark:rows=>{if(active()){advancedMarks=collectMarks(rows);displayMarks();}},
      openSource:selectFile,openAt:(path,i)=>{stop();move(i,false,false);selectFile(path);},
      move:delta=>{stop();move(frame+delta);},
      playing:()=>Boolean(timer),setReplayDraw:draw=>{replayDraw=draw;},
      atStatus:scanCoverage,trace:runtimeTrace?.key===key?runtimeTrace.edges:[],
      complete:snapshot=>!data.truncated&&snapshot.sources.length===snapshot.eligibleCount,
      alertText:cycleText,getRisk:()=>riskReports.get(key),
      setRisk:value=>{riskReports.set(key,value);if(riskReports.size>4)riskReports.delete(riskReports.keys().next().value);},
      checkRisk:async(packages,latest)=>{
        const res=await fetch('/api/package-risk',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({consent:true,packages,latest}),signal:AbortSignal.timeout(10000)});
        if(!res.ok)throw Error('Lookup failed.');
        return res.json();
      }
    });
  }
  if(Object.hasOwn(workflowLabels,view)){
    const {repo}=data.meta, sha=head().sha, key=repo+'@'+sha;
    const active=()=>epoch===revision;
    renderWorkflow(view,page,{
      element,button,dropdown,active,commits:data.commits,frame,pathsAt:paths,
      scan:(at,eligible,update,still=active)=>analyzeSources(paths(at),eligible,()=>active()&&still(),update,data.commits[at].sha),
      fetchJson,openSource:selectFile,repo,repoUrl:repoUrl(),statusText:scanCoverage,truncated:data.truncated,
      trace:runtimeTrace?.key===key?runtimeTrace.edges:[],
      getCoverage:pinned=>coverageReports.get(repo+'@'+pinned),
      setCoverage:(pinned,value)=>{
        const scope=repo+'@'+pinned;
        coverageReports.delete(scope);
        if(value)coverageReports.set(scope,value);
        if(coverageReports.size>5)coverageReports.delete(coverageReports.keys().next().value);
      }
    });
  }
}
function filesPanel(page){
  const search=element('input','','search');search.type='search';search.placeholder='Find a file';search.setAttribute('aria-label','Find a file');search.value=query;
  const filter=element('label','','filter');const check=element('input');check.type='checkbox';check.checked=filtered;filter.append(check,document.createTextNode('Hide build and lock files'));
  const rows=element('ul','','rows'),more=button('Show more',()=>{cap+=80;fill()});
  function fill(){
    rows.replaceChildren();
    const results=paths().filter(path=>path.toLowerCase().includes(query.toLowerCase())&&(!filtered||!/(^|\/)(dist|build|node_modules|coverage|\.next)(\/|$)|(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock)$/i.test(path)));
    for(const path of results.slice(0,cap)){const li=element('li');li.append(button(path,()=>selectFile(path),'row'));rows.append(li);}
    if(!results.length)rows.append(element('li','No matching files.','quiet'));more.hidden=results.length<=cap;
  }
  search.oninput=()=>{query=search.value;cap=80;fill()};check.onchange=()=>{filtered=check.checked;cap=80;fill()};
  page.append(search,filter,rows,more);fill();
}
function tourPanel(page,revision){
  const files=paths();
  const status=element('p','','quiet');status.setAttribute('role','status');
  const controls=element('div','','jump'), preview=element('div');
  const previous=button('Previous file',()=>step(-1,previous,next));
  const next=button('Next file',()=>step(1,next,previous));
  controls.append(previous,next);page.append(status,controls,preview);
  function draw(){
    status.textContent=tourStep
      ? 'File '+(tourStep.index+1)+' of '+files.length+' · '+tourStep.path
      : 'No files at this commit.';
    selected=tourStep?.path||'';
    controls.hidden=!tourStep;
    previous.disabled=!tourStep||tourStep.index===0;
    next.disabled=!tourStep||tourStep.index===files.length-1;
    preview.replaceChildren();sync(true);
    if(tourStep)sourcePanel(preview,revision,false);
  }
  function step(delta,active,other){
    tourStep=walkthroughStep(files,tourStep,delta);
    draw();
    if(active.disabled&&!other.disabled)other.focus({preventScroll:true});
  }
  tourStep=walkthroughStep(files,tourStep);draw();
}
function sourcePanel(page,revision,showHistory=true){
  const path=selected,sha=head().sha;
  page.append(element('h4',path,'source-title'));
  if(shaOk(sha)&&!isSensitiveSourcePath(path)){
    page.append(button('Annotate file',()=>{if(mapMode==='tree')changeMap('diagram');annotationTarget=path;show('proWorkspace');}));
    const anchor=element('a','','glass');anchor.href=repoUrl().replace(/\/$/,'')+'/blob/'+sha+'/'+path.split('/').map(encodeURIComponent).join('/');
    anchor.target='_blank';anchor.rel='noopener noreferrer';anchor.innerHTML=mark+'<span>Open</span>';anchor.setAttribute('aria-label','Open file on GitHub');page.append(anchor);
  }
  const content=element('div','Loading exact source…','quiet');content.setAttribute('role','status');page.append(content);
  exact(path,sha).then(file=>{if(epoch===revision&&content.isConnected){const pre=element('pre','','source');
    const code=element('code'),fragment=document.createDocumentFragment();
    const diagnostics=getProblemReport()?.problems.filter(item=>item.path===path)??[];
    const issue=codeLocation?.path===path?codeLocation:diagnostics.find(item=>item.line);
    const offset=(line,column)=>{
      let lineNo=1,start=0;const breaks=/\r\n|[\r\n\u2028\u2029]/gu;
      while(lineNo<line){const match=breaks.exec(file.content);if(!match)return file.content.length;start=breaks.lastIndex;lineNo++;}
      return Math.min(file.content.length,start+Math.max(0,column-1));
    };
    const from=issue?.line?offset(issue.line,issue.column):-1,to=issue?.line?Math.max(from+1,offset(issue.endLine??issue.line,issue.endColumn??issue.column+1)):-1;
    let cursor=0, firstMark;
    function addPart(text,kind,highlight=false){
      if(!text)return;
      const token=kind==='plain'?document.createTextNode(text):element('span',text,'syntax-'+kind);
      if(!highlight){fragment.append(token);return;}
      const marked=element('mark','','pro-source-mark');marked.title=issue.message;marked.append(token);fragment.append(marked);firstMark??=marked;
    }
    for(const [text,kind] of tokenizeSyntax(file.content||'(Empty file)',path)){
      const a=Math.max(0,Math.min(text.length,from-cursor)),b=Math.max(0,Math.min(text.length,to-cursor));
      if(from>=0&&b>a){addPart(text.slice(0,a),kind);addPart(text.slice(a,b),kind,true);addPart(text.slice(b),kind);}
      else addPart(text,kind);
      cursor+=text.length;
    }
    if(issue)page.append(element('aside',(issue.line?'Line '+issue.line+', column '+issue.column+': ':'')+issue.message,'pro-issue-callout'));
    if(firstMark&&codeLocation?.path===path)requestAnimationFrame(()=>{if(firstMark.isConnected)pre.scrollTop=Math.max(0,firstMark.offsetTop-pre.offsetTop-40);});
    if(!diagnostics.length&&view==='source'&&!file.redacted&&supportsProblemSource(path)){
      const key=problemKey(), commitFiles=paths(), current=data;
      void inspectProblems(commitFiles,[file]).then(result=>{
        if(data===current)updateProblemReport(key,result,new Set([path]));
      }).catch(()=>{});
    }
    code.append(fragment);pre.append(code);pre.tabIndex=0;content.replaceChildren();
    if(file.redacted)content.append(element('p','Possible credentials were hidden.','quiet'));
    content.append(pre);}}).catch(error=>{if(epoch===revision&&content.isConnected)content.textContent=error.message;});
  if(!showHistory)return;
  const history=data.history.get(path)||[], nav=element('div','','jump');
  const positions=[history[0],history.findLast(x=>x.i<frame),history.find(x=>x.i>frame),history.at(-1)];
  function jump(row){stop();move(row.i,true);}
  ['First','Previous','Next','Latest'].forEach((label,i)=>{const row=positions[i], control=button(label,()=>jump(row));control.disabled=!row||row.i===frame;nav.append(control);});
  page.append(nav);const rows=element('ul','','rows'),more=button('Show more changes',()=>{count+=30;paint();});let count=30;
  function paint(){
    rows.replaceChildren();
    for(const row of history.slice().reverse().slice(0,count)){
      const li=element('li'),item=button('',()=>jump(row),'row');
      item.setAttribute('aria-current',String(row.i===frame));
      const details=element('span');details.append(element('b','Commit #'+(row.i+1)+' · '+row.commit.sha.slice(0,8)),element('small',author(row.commit)+' · '+day(row.commit)));
      const amounts=element('span','','counts');amounts.append(element('b','+'+(row.change.added??0),'plus'),document.createTextNode(' / '),element('b','−'+(row.change.deleted??0),'minus'));
      item.append(details,amounts);li.append(item);rows.append(li);
    }
    more.hidden=history.length<=count;
  }
  page.append(rows,more);paint();
}
function dropdown(label,opts,value,change,cls='calendar-label'){
  const wrapper=element('label',label+' ',cls),select=element('select','','glass');
  const key=shareDropdownKeys[label];
  for(const [id,text] of opts){const option=element('option',text);option.value=String(id);select.append(option);}
  select.value=String(value);
  const apply=()=>{if(key)shareFilters[key]=select.value;change(select.value);};
  select.onchange=apply;wrapper.append(select);
  if(key&&Object.hasOwn(pendingFilters,key)){
    const restore=pendingFilters[key];delete pendingFilters[key];
    if([...select.options].some(option=>option.value===restore)&&select.value!==restore){
      select.value=restore;queueMicrotask(()=>{if(select.isConnected)apply();});
    }
  }
  if(key)shareFilters[key]=select.value;
  return wrapper;
}
function churnPanel(page){
  let cache=churnCache.get(data.commits);
  if(!cache){cache=new Map();churnCache.set(data.commits,cache);}
  const period=dropdown('Commit window',[
    ['0','All imported commits'], ['30','Last 30 days in replay'], ['90','Last 90 days in replay']
  ],churnWindow,value=>{churnWindow=value;churnLimit=25;draw();});
  const scope=element('p','','quiet');scope.setAttribute('role','status');
  const rows=element('ol','','rows churn-rows');
  const more=button('Show more files',()=>{
    const previous=rows.children.length;
    churnLimit+=25;draw();
    rows.children[previous]?.querySelector('button')?.focus();
  });
  function draw(){
    const days=Number(churnWindow);
    if(!cache.has(days))cache.set(days,summarizeChurn(data.commits,{days}));
    const {commitCount,rows:files}=cache.get(days);
    scope.textContent=commitCount+' '+(commitCount===1?'commit':'commits')+' · '+files.length+' '+(files.length===1?'file':'files')+
      (data.truncated?' · Imported window only':'');
    rows.replaceChildren();
    if(!files.length) rows.append(element('li','No file changes in this window.','quiet'));
    for(const file of files.slice(0,churnLimit)){
      const li=element('li'), row=button('',()=>{
        stop();move(file.previewIndex,false,false);selectFile(file.path);
      },'row churn-row');
      row.disabled=file.previewIndex<0;
      const name=element('b',file.path);
      const touches=element('small',file.touches+(file.touches===1?' commit':' commits')+
        (file.binary?' · '+file.binary+' binary '+(file.binary===1?'change':'changes'):'')+
        (row.disabled?' · No snapshot in replay':''));
      const numbers=element('span','','counts');
      numbers.append(element('b','+'+file.added.toLocaleString('en'),'plus'),
        document.createTextNode(' / '),element('b','−'+file.deleted.toLocaleString('en'),'minus'));
      numbers.setAttribute('aria-label',file.added+' lines added, '+file.deleted+' lines deleted');
      const track=element('span','','churn-track'),fill=element('span');
      track.setAttribute('aria-hidden','true');fill.style.inlineSize=(file.touches/files[0].touches*100)+'%';track.append(fill);
      row.append(name,numbers,touches,track);li.append(row);rows.append(li);
    }
    more.hidden=files.length<=churnLimit;
  }
  page.append(element('p','Files ranked by how many commits touched them. Line totals exclude binary changes.','quiet'),period,scope,rows,more);
  draw();
}
const complexitySource=path=>!/\.d\.(?:ts|mts|cts)$/i.test(path)&&/\.(?:[cm]?[jt]s|pyw?)$/i.test(path);

async function analyzeSources(all, eligible, active, update, sha=head().sha, cap=60){
  const {selected,eligibleCount}=sampleAnalysisPaths(all,eligible,cap);
  const sources=new Array(selected.length);
  let next=0, done=0, unavailable=0;
  update(0,selected.length,eligibleCount);
  async function worker(){
    while(active()&&next<selected.length){
      const i=next++, path=selected[i];
      try {sources[i]=await exact(path,sha);}
      catch {unavailable++;}
      done++;
      if(active())update(done,selected.length,eligibleCount);
    }
  }
  await Promise.all(Array.from({length:Math.min(3,selected.length)},worker));
  return {sources:sources.filter(Boolean),eligibleCount,requested:selected.length,unavailable};
}
const percent=(n,total)=>total?Math.round(n*100/total)+'%':'0%';
const scanCoverage=({sources,eligibleCount,requested,unavailable})=>
  'Read '+sources.length+' of '+eligibleCount+' eligible files at this commit'+
  (requested<eligibleCount?' · sample capped at '+requested:'')+
  (unavailable?' · '+unavailable+' unavailable':'')+'.';
function analysisProgress(page){
  const progress=element('p','','quiet'); progress.setAttribute('role','status');
  page.append(progress);
  const update=(done,total)=>{progress.textContent=total?'Reading pinned source ('+done+'/'+total+')…':'No eligible source files.';};
  return {progress,update};
}

function dependencyPanel(page,revision){
  const all=paths(), key=data.meta.repo+'@'+head().sha;
  const active=()=>epoch===revision;
  let snapshot, selectedModule='';
  page.append(element('p','Explore internal module links and cycles. Static imports are inferred; runtime links are only shown when supplied in a trace.','quiet'));
  const {progress,update}=analysisProgress(page);
  let selectionSerial=0;
  const traceBlock=element('details','','analysis-card trace-card');
  const traceTitle=element('summary','Optional runtime trace');
  const help=element('p','Choose a local JSON array of {from, to} repository-relative file paths, for this commit. Nothing is uploaded.','quiet');
  const field=element('label','Load runtime trace ','trace-label'), input=element('input');
  input.type='file';input.accept='application/json,.json';field.append(input);
  const feedback=element('p','','quiet');feedback.setAttribute('role','status');
  const clear=button('Clear runtime trace',()=>{
    selectionSerial++;runtimeTrace=undefined;input.value='';feedback.textContent='Runtime trace cleared.';draw();
  });
  clear.hidden=runtimeTrace?.key!==key;
  const output=element('div','','analytics-output');
  traceBlock.append(traceTitle,help,field,feedback,clear);page.append(traceBlock,output);
  const traced=()=>runtimeTrace?.key===key?runtimeTrace.edges:[];
  input.onchange=async()=>{
    const serial=++selectionSerial,file=input.files[0];if(!file)return;
    try{
      if(file.size>96*1024)throw Error('Trace must be 96 KiB or smaller.');
      const parsed=JSON.parse(await file.text());
      if(!Array.isArray(parsed)||parsed.length>1000||parsed.some(edge=>!edge||
        typeof edge.from!=='string'||typeof edge.to!=='string'))throw Error('Use up to 1,000 {from, to} records.');
      if(!active()||serial!==selectionSerial)return;
      const known=new Set(all), edges=parsed.filter(edge=>known.has(edge.from)&&known.has(edge.to));
      runtimeTrace={key,edges}; clear.hidden=false;
      feedback.textContent=edges.length+' trace records matched this snapshot'+
        (edges.length<parsed.length?' · '+(parsed.length-edges.length)+' ignored':'')+'.';
      draw();
    }catch(err){
      if(active()&&serial===selectionSerial)feedback.textContent=err instanceof SyntaxError?'Invalid JSON trace.':err.message;
    }
  };
  let workerRevision=0;
  async function draw(){
    if(!snapshot||!active())return;
    const sequence=++workerRevision;
    let report;
    try{report=await analyzeInWorker('dependencies',{paths:all,sources:snapshot.sources,observed:traced()});}
    catch{if(active()&&sequence===workerRevision)progress.textContent='The dependency worker could not finish this sample.';return;}
    if(!active()||sequence!==workerRevision)return;
    output.replaceChildren();
    const nodes=report.nodes.filter(node=>node.incoming||node.outgoing);
    const detail=element('div','','analysis-card');
    const edgeCount=report.edges.length, observed=report.edges.filter(edge=>edge.observed).length;
    output.append(element('p',edgeCount+' mapped links · '+observed+' observed at runtime · '+report.cycles.length+(report.cycles.length===1?' cycle group':' cycle groups')+
      (report.truncated?' · graph capped':'')+'.','quiet'));
    if(report.unresolved)output.append(element('p',report.unresolved+' static references could not be resolved.','quiet'));
    if(!nodes.length){output.append(element('p','No internal dependency links were found in this sample.','quiet'));return;}
    if(!nodes.some(node=>node.path===selectedModule))selectedModule=nodes[0].path;
    const chooser=dropdown('Inspect module',nodes.map(node=>[node.path,node.path]),selectedModule,value=>{
      selectedModule=value;drawFocus();
    });
    const hotspots=element('section','','analysis-card');
    hotspots.append(element('h4','Coupling hotspots'));
    const rankings=element('ul','','rows');
    const maxLinks=Math.max(...nodes.map(node=>node.incoming+node.outgoing));
    for(const node of nodes.slice(0,6)){
      const li=element('li'), control=button('',()=>{
        selectedModule=node.path;chooser.querySelector('select').value=node.path;drawFocus();
      },'row coupling-row');
      control.append(element('strong',node.path),element('small',
        node.incoming+' in · '+node.outgoing+' out'+(node.cyclic?' · cycle':'')));
      const track=element('span','','churn-track'),fill=element('span');
      track.setAttribute('aria-hidden','true');
      fill.style.inlineSize=percent(node.incoming+node.outgoing,maxLinks);track.append(fill);
      control.append(track);li.append(control);rankings.append(li);
    }
    hotspots.append(rankings);output.append(hotspots,chooser,detail);
    function drawFocus(){
      detail.replaceChildren();
      const node=nodes.find(value=>value.path===selectedModule);
      if(!node)return;
      const header=element('div','','analysis-heading');
      header.append(element('strong',node.path),element('small',node.incoming+' incoming · '+node.outgoing+' outgoing'+(node.cyclic?' · cyclic':'')));
      const network=element('div','','dependency-network');
      const edges=report.edges.filter(edge=>edge.from===node.path||edge.to===node.path);
      function direction(label, incoming){
        const section=element('section','','dependency-side');
        section.append(element('h4',label));
        const links=edges.filter(edge=>incoming?edge.to===node.path:edge.from===node.path);
        if(!links.length)section.append(element('p','None mapped','quiet'));
        for(const edge of links.slice(0,12)){
          const path=incoming?edge.from:edge.to;
          const control=button(path,()=>{
            selectedModule=path;chooser.querySelector('select').value=path;drawFocus();
            chooser.querySelector('select').focus({preventScroll:true});
          },'row dependency-link');
          const flag=element('small',edge.observed?(edge.static?'Observed + static':'Observed'):'Static');
          control.append(flag);section.append(control);
        }
        if(links.length>12)section.append(element('p','+'+(links.length-12)+' more links','quiet'));
        return section;
      }
      network.append(direction('Incoming →',true),direction('→ Outgoing',false));
      detail.append(header,network,button('Open source',()=>selectFile(node.path)));
    }
    drawFocus();
    if(report.cycles.length){
      const cycles=element('details','','analysis-card');
      cycles.append(element('summary','Circular dependency groups'));
      const list=element('ul','','rows');
      for(const group of report.cycles.slice(0,12))
        list.append(element('li',group.join(' · '),'quiet'));
      cycles.append(list);output.append(cycles);
    }
  }
  analyzeSources(all,supportsDependencySource,active,update).then(result=>{
    if(!active())return;
    snapshot=result;progress.textContent=scanCoverage(result);draw();
  }).catch(()=>{if(active())progress.textContent='Could not build the dependency view.';});
}

function complexityPanel(page,revision){
  const all=paths(), active=()=>epoch===revision;
  page.append(element('p','A deterministic estimate from function length and logic. Each function scores decision points plus one per 10 code lines; the highest score sets the file’s color.','quiet'));
  const {progress,update}=analysisProgress(page);
  const legend=element('ul','','complexity-legend');
  for(const [band,label] of [['low','Low: 0–4'],['medium','Medium: 5–9'],['high','High: 10–19'],['very-high','Very high: 20+']]){
    const sample=element('li',label);sample.dataset.band=band;legend.append(sample);
  }
  page.append(legend);
  analyzeSources(all,complexitySource,active,update).then(async result=>{
    if(!active())return;
    const scored=await analyzeInWorker('complexity',{paths:all,sources:result.sources});
    if(!active())return;
    const rows=scored.filter(file=>file.status==='analyzed'&&file.functionCount>0)
      .sort((a,b)=>b.score-a.score||b.longestFunction-a.longestFunction||a.path.localeCompare(b.path,'en'));
    progress.textContent=scanCoverage(result)+' Scored '+rows.length+' files with recognized functions.';
    if(!rows.length){page.append(element('p','No functions were recognized in the sampled source.','quiet'));return;}
    const grid=element('ul','','complexity-grid');
    for(const file of rows){
      const li=element('li'), tile=button('',()=>selectFile(file.path),'row complexity-tile');
      tile.dataset.band=file.band;
      tile.append(element('strong',file.path),element('small',file.band.replace('-',' ')+' · score '+file.score),
        element('small','Longest: '+file.longestFunction+' lines · Max decisions: '+file.maxBranches),
        element('small',file.functionCount+' '+(file.functionCount===1?'function':'functions')+(file.complete?'':' · partial')));
      li.append(tile);grid.append(li);
    }
    page.append(grid);
  }).catch(()=>{if(active())progress.textContent='Could not build the complexity heatmap.';});
}

function busPanel(page){
  const {commitCount,rows}=summarizeBusFactor(data.commits,frame);
  page.append(element('p','Estimated contributors behind more than half of a module’s commit touches. One touch per module per commit. This measures activity, not who knows the code.','quiet'),
    element('p',commitCount+' '+(commitCount===1?'commit':'commits')+' through the selected commit'+(data.truncated?' · imported history only':'')+'.','quiet'));
  if(!rows.length){page.append(element('p','No module changes in this window.','quiet'));return;}
  const list=element('div','','analytics-output');
  let cursor=0;
  const more=button('Show more modules',()=>draw());
  function draw(){
    for(const item of rows.slice(cursor,cursor+20)){
      const card=element('details','','analysis-card');
      const summary=element('summary','','analysis-heading');
      const flag=element('span',item.factor===null?'Unknown':'Factor '+item.factor,'analysis-badge');
      if(item.factor===1)flag.dataset.risk='concentrated';
      const caption=element('strong'),arrow=element('span','›','analysis-disclosure');
      arrow.setAttribute('aria-hidden','true');caption.append(arrow,element('span',item.module));
      summary.append(caption,flag);
      card.append(summary,element('p',item.touches+' commit touches · '+item.contributors.length+' identifiable contributors'+
        (item.unknown?' · '+item.unknown+' unattributed':'')+(item.touches<5?' · limited history':'')+'.','quiet'));
      const authors=element('ul','','rows');
      for(const author of item.contributors){
        const row=element('li','','bus-author');
        row.append(element('span',author.name),element('strong',author.touches+' · '+percent(author.touches,item.touches)));
        authors.append(row);
      }
      card.append(authors);list.append(card);
    }
    cursor+=20;more.hidden=cursor>=rows.length;
  }
  page.append(list,more);draw();
}

function calendarPanel(page){
  const years=[...new Set(data.commits.map(c=>new Date(c.date).getUTCFullYear()).filter(Number.isFinite))].sort((a,b)=>b-a);
  if(!years.length){page.append(element('p','No dated commits.','quiet'));return;}
  year=years.includes(year)?year:years[0];const calendar=contributionCalendar(data.commits,year);
  const dates=calendar.weeks.flat().filter(c=>c?.count).reverse();if(!dates.some(cell=>cell.date===dateChoice))dateChoice=dates[0]?.date||'';
  const pick=value=>{dateChoice=value;render(false);};
  page.append(dropdown('Year',years.map(y=>[y,String(y)]),year,value=>{year=Number(value);dateChoice='';render(false);}));
  const card=element('div','','calendar');card.setAttribute('aria-label','Repository commit calendar in UTC');
  const grid=element('div','','tiles');grid.style.gridTemplateColumns='repeat('+calendar.weeks.length+',minmax(0,1fr))';
  for(const cell of calendar.weeks.flat()){
    if(!cell?.count){const tile=element('span','','tile');tile.setAttribute('aria-hidden','true');grid.append(tile);continue;}
    const tile=button('',()=>pick(cell.date),'tile');tile.dataset.level=String(cell.level);
    tile.title=cell.date+' · '+cell.count+' commits';tile.setAttribute('aria-label',tile.title);tile.setAttribute('aria-pressed',String(cell.date===dateChoice));tile.tabIndex=cell.date===dateChoice?0:-1;grid.append(tile);
  }
  card.append(grid);page.append(card,dropdown('Commits on',dates.map(c=>[c.date,c.date+' · '+c.count]),dateChoice,pick));
  const commits=dates.find(c=>c.date===dateChoice)?.commits||[], rows=element('ul','','rows');let limit=20;
  const more=button('Show more',()=>{limit+=20;draw()});
  function draw(){
    rows.replaceChildren();for(const commit of commits.slice(0,limit)){
      const idx=data.commits.findIndex(c=>c.sha===commit.sha);
      const li=element('li'), row=button('',()=>{if(idx>=0){stop();move(idx);}},'row');const details=element('span');
      details.append(element('b',author(commit)),element('small',commit.message||'UTC · '+new Date(commit.date).toISOString().slice(11,16)));
      row.append(details,element('code',commit.sha?.slice(0,8)||'—'));li.append(row);rows.append(li);
    }more.hidden=commits.length<=limit;
  }
  page.append(rows,more);draw();
}
const guideMeta=()=>({full_name:data.meta.repo,description:data.meta.description,language:data.meta.language,default_branch:data.meta.defaultBranch});
const readmePath=list=>list.find(p=>/^readme(?:\.[\w.-]+)?$/i.test(p));
function guidePanel(page,revision){
  const content=element('div','','guide-copy'), all=paths(), readme=readmePath(all);
  let documentText,manifests=[];
  page.append(dropdown('Guide language',GUIDE_LOCALES.map(({id,label})=>[id,label]),locale,value=>{locale=value;paint()},'guide-select'),content);
  function paint(){
    content.replaceChildren();const guide=buildGuide(guideMeta(),{readme:documentText,files:all,manifests,complete:false},locale);
    for(const {title,body} of guide.sections){
      content.append(element('h4',title));for(const text of (Array.isArray(body)?body:[body]).flatMap(value=>String(value||'').split('\n')))if(text)content.append(element('p',text));
    }
    if(readme)content.append(button('README',()=>selectFile(readme)));
  }paint();
  const sha=head().sha, evidence=guideManifestPaths(all);
  Promise.all([readme?exact(readme,sha).catch(()=>null):null,...evidence.map(path=>exact(path,sha).catch(()=>null))]).then(([doc,...files])=>{
    if(epoch!==revision)return;
    documentText=doc?.content;manifests=files.filter(Boolean);paint();
  });
}
function clipboard(payload){
  if(typeof ClipboardItem==='function'&&navigator.clipboard?.write){
    return navigator.clipboard.write([new ClipboardItem({'text/plain':Promise.resolve(payload).then(s=>new Blob([s],{type:'text/plain'}))})]);
  }
  return Promise.resolve(payload).then(s=>navigator.clipboard.writeText(s));
}
async function copyViewLink(){
  const url=new URL(location.href);
  const filters=Object.fromEntries((matchingFilters[view]??[]).map(key=>[key,shareFilters[key]]));
  if(view==='files'){filters.query=query;filters.hide=filtered?'1':'0';}
  url.search=shareViewQuery({repo:data.meta.repo,sha:head().sha,mode:mapMode,panel:view,zoom,file:selected,filters});
  url.hash='';
  try{await clipboard(url.href);$('share').classList.add('copied');setTimeout(()=>$('share').classList.remove('copied'),1300);notify('Shareable view link copied.');}
  catch{notify('Clipboard is unavailable. Use localhost or HTTPS.');}
}
$('share').onclick=copyViewLink;
$('copy-ai').onclick=async()=>{
  const sha=head().sha;if(!shaOk(sha))return;
  const all=paths().filter(isSafeContextPath), meta=guideMeta();
  const candidates=[...new Set([selected,'package.json','pyproject.toml','go.mod','Cargo.toml','src/index.js','src/main.ts','main.py','app.py'].filter(p=>all.includes(p)))].slice(0,3);
  const read=async p=>p?exact(p,sha).catch(()=>null):null;const action=$('copy-ai');action.disabled=true;action.setAttribute('aria-busy','true');
  try{
    await clipboard(Promise.all([read(readmePath(all)),...candidates.map(read)]).then(([doc,...files])=>buildAiContext(meta,{sha,readme:doc?.content,files:files.filter(Boolean),paths:all})));
    action.classList.add('copied');setTimeout(()=>action.classList.remove('copied'),1300);notify('AI context copied.');
  }catch{notify('Could not copy AI context.');}finally{action.disabled=false;action.removeAttribute('aria-busy');}
};
$('load-form').onsubmit=event=>{event.preventDefault();void submit($('repo').value);};
$('panel').addEventListener('keydown',event=>{
  if(event.key!=='Escape'||view==='menu'||mapMode==='tree'||
    event.target.closest('input,textarea,select,[contenteditable]'))return;
  event.preventDefault();show(view==='source'?back:'menu');
});
$('home').onclick=()=>{clearTimeout(liveTimer);liveRequest?.abort();closePushHints();liveRate=null;liveChecked=null;reimportNeeded=false;stop();cycleRevision++;snapshots.clear();recent.clear();coverageReports.clear();riskReports.clear();assetSizes.clear();offlineMode=false;clearTimeout(portraitTimer);graph?.destroy();graph=null;data=null;++epoch;$('workspace').hidden=true;$('landing').hidden=false;$('repo').focus();void refreshSavedList();};
$('avatar').onerror=()=>{$('avatar').hidden=true;};
$('timeline').oninput=event=>{stop();move(Number(event.target.value));};
$('play').onclick=()=>{
  if(timer){stop();render(false);return;}
  if(['tour','dependencies','complexity','bus'].includes(view)||Object.hasOwn(workflowLabels,view)||(Object.hasOwn(advancedLabels,view)&&view!=='replay')||Object.hasOwn(platformLabels,view)||Object.hasOwn(proLabels,view)||view==='proProblems')show('menu');
  started=true;if(frame===data.commits.length-1)move(0,false,false);
  $('play').textContent='Pause';sync();
  timer=setInterval(()=>{
    const interval=Math.max(1,Math.ceil(data.commits.length/140))*Number($('speed').value);
    if(frame+interval>=data.commits.length-1){stop();move(data.commits.length-1);return;}move(frame+interval,false,false);
  },220);
};
const liveSchedule=createLiveSchedule({baseMs:90000}),liveBadge=element('div','','pro-live-strip');
const liveText=element('span'),syncButton=button('Sync now',()=>scheduleLive('resume')),reloadReplay=button('Re-import replay',()=>void reimportLive());
liveText.setAttribute('role','status');liveBadge.hidden=true;reloadReplay.hidden=true;liveBadge.append(liveText,syncButton,reloadReplay);
$('workspace').querySelector('.top').append(liveBadge);
let liveTimer,liveRequest,hintChannel,hintRepo,liveState='Offline',liveTone='stale',liveRate=null,liveChecked=null,reimportNeeded=false;
function setLiveBadge(state,tone='stale',{rate,sha}={}){
  liveState=state;liveTone=tone;if(rate)liveRate=rate;
  if(sha&&data)liveChecked=sha;
  paintLiveBadge();
}
function paintLiveBadge(){
  liveBadge.hidden=!data;
  if(!data)return;
  const short=(liveChecked??data.meta.head).slice(0,8),quota=liveRate?.quota;
  const cache=snapshots.stats(),total=cache.hits+cache.misses;
  const seconds=Number.isFinite(quota?.reset)?Math.max(0,Math.ceil(quota.reset-Date.now()/1000)):null;
  const reset=seconds===null?'':seconds?' · resets in '+Math.ceil(seconds/60)+' min':' · reset window reached';
  liveBadge.dataset.state=liveTone;
  syncButton.disabled=offlineMode||!navigator.onLine||!!liveRequest;
  reloadReplay.hidden=!reimportNeeded;
  reloadReplay.disabled=!navigator.onLine||!!liveRequest||activeImport;
  liveText.textContent=liveState+' · '+short+' · '+(quota?.remaining??'—')+' GitHub requests remaining'+reset+
    ' · '+(total?Math.round(cache.hits*100/total)+'%':'—')+' source cache'+(data.seedLimited?' · file inventory capped':'');
}
function closePushHints(){
  hintChannel?.close();hintChannel=null;hintRepo=null;
}
function connectPushHints(enabled=data?.meta?.pushHints===true){
  if(!enabled||!data||offlineMode||document.hidden||!navigator.onLine||typeof EventSource!=='function'){
    closePushHints();return;
  }
  const repo=data.meta.repo;
  if(hintRepo===repo)return;
  closePushHints();hintRepo=repo;
  hintChannel=new EventSource('/api/live-hints?'+new URLSearchParams({repo}));
  hintChannel.addEventListener('head',event=>{
    if(!data||data.meta.repo!==repo)return;
    try{const notice=JSON.parse(event.data);if(shaOk(notice.sha)&&notice.sha!==data.meta.head)scheduleLive('resume');}catch{/* Never apply an unverified hint. */}
  });
}
function scheduleLive(outcome='idle',delay=0){
  clearTimeout(liveTimer);
  if(!data||offlineMode)return;
  const next=liveSchedule.next(outcome,{online:navigator.onLine,hidden:document.hidden,retryAfterMs:delay});
  if(next!==null)liveTimer=setTimeout(syncLatest,next);
}
async function reimportLive(){
  if(!data||activeImport||liveRequest||!navigator.onLine)return;
  clearTimeout(liveTimer);
  const prior=data,old=head().sha,pinned=old!==data.meta.head;
  activeImport=true;setLiveBadge('Re-importing verified history');
  try{
    const current=await ingest('/api/refresh',prior.meta.repo,()=>{});
    if(data!==prior)return;
    data=hydrate(current);
    const at=pinned?data.commits.findIndex(commit=>commit.sha===old):-1;
    frame=at<0?data.commits.length-1:at;$('timeline').max=String(data.commits.length-1);
    offlineMode=false;reimportNeeded=false;sync();render(false);
    setLiveBadge('Up to date','live',{sha:data.meta.head});connectPushHints();
    void rememberLiveReplay(data);
  }catch{if(data===prior)setLiveBadge('Re-import unavailable · keeping replay');}
  finally{activeImport=false;paintLiveBadge();scheduleLive('initial');}
}
async function syncLatest(){
  if(!data||offlineMode||!navigator.onLine||document.hidden||timer||liveRequest){
    scheduleLive('initial');return;
  }
  const current=data,base=current.meta.head,repo=current.meta.repo,abort=new AbortController();
  const deadline=AbortSignal.timeout(22000);
  liveRequest=abort;paintLiveBadge();let outcome='idle',delay=0;
  try{
    const response=await fetch('/api/sync',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({repo,base}),signal:AbortSignal.any([abort.signal,deadline])});
    const result=await response.json().catch(()=>null);
    if(data!==current||abort.signal.aborted)return;
    if(!response.ok){
      delay=Math.max(parseRetryAfter(response.headers.get('Retry-After')),Number(result?.retryAfter||0)*1000);
      outcome=response.status===429?'rate-limited':'error';
      setLiveBadge(response.status===429?'Quota cooldown · cached view':'Sync unavailable · cached view');return;
    }
    if(result?.type==='retained'){
      outcome='error';delay=Math.max(0,Number(result.rate?.pollInterval||0)*1000);
      reimportNeeded=['not_imported','not_fast_forward','base_not_cached','window_exceeded'].includes(result.reason);
      if(reimportNeeded)closePushHints();
      setLiveBadge(result.reason==='busy'?'Sync busy · cached view':
        result.reason==='window_exceeded'?'Replay window full · re-import to continue':
        result.reason==='not_fast_forward'?'Branch history changed · re-import to continue':'Cached replay · re-import if sync stays unavailable','stale',{rate:result.rate});return;
    }
    if(result?.type==='unchanged'&&result.base===base&&result.head===base){
      data.meta.pushHints=result.pushHints===true;connectPushHints();reimportNeeded=false;setLiveBadge('Up to date','live',{rate:result.rate,sha:base});
      delay=Math.max(0,Number(result.rate?.pollInterval||0)*1000);return;}
    const merged=mergeLiveDelta(current,result,{frameSha:head().sha});
    if(merged.status!=='updated'){outcome='error';setLiveBadge('Unverified update · keeping replay','stale',{rate:result?.rate});return;}
    const beforeKey=problemKey(),oldFrame=head().sha,previousSize=current.commits.length;
    const changes=new Set(),removed=new Set(),history=current.history;
    for(let i=previousSize;i<merged.snapshot.commits.length;i++){
      const commit=merged.snapshot.commits[i];
      for(const change of commit.changes){
        const rows=history.get(change.path)??[];
        rows.push({commit,change,i});history.set(change.path,rows);changes.add(change.path);
        if(change.status==='D')removed.add(change.path);else removed.delete(change.path);
      }
    }
    data={...current,...merged.snapshot,history};
    data.meta.pushHints=result.pushHints===true;connectPushHints();
    frame=data.commits.findIndex(commit=>commit.sha===merged.frameSha);
    $('timeline').max=String(data.commits.length-1);
    const following=oldFrame!==head().sha;
    if(following){
      sync(false);
      if(view==='source'&&changes.has(selected)){
        const oldScroll=$('info').scrollTop;render(false);$('info').scrollTop=oldScroll;
      }else if(view==='replay'&&replayDraw)replayDraw(frame);
      scanLatestProblems(beforeKey,changes,[...removed]);
    }else $('timeline').value=String(frame);
    outcome='success';reimportNeeded=false;delay=Math.max(0,Number(result.rate?.pollInterval||0)*1000);
    setLiveBadge(merged.added+' new commit'+(merged.added===1?'':'s')+' · live','live',{rate:result.rate,sha:data.meta.head});
    void rememberLiveReplay(data);
  }catch{
    if(!abort.signal.aborted&&data===current){outcome='error';setLiveBadge('Connection unavailable · cached view');}
  }finally{
    if(liveRequest===abort){liveRequest=null;paintLiveBadge();scheduleLive(outcome,delay);}
  }
}
function connectivity(){
  if(document.hidden||!navigator.onLine){
    clearTimeout(liveTimer);liveRequest?.abort();closePushHints();
    if(!navigator.onLine&&data)setLiveBadge('Offline · cached view');
  }else{connectPushHints();scheduleLive('resume');}
}
document.addEventListener('visibilitychange',connectivity);
window.addEventListener('online',connectivity);
window.addEventListener('offline',connectivity);
setInterval(()=>{if(data&&!document.hidden)paintLiveBadge();},60000);
let runningVersion,versionCheck=false;
async function checkAppVersion(){
  if(document.hidden||versionCheck||!navigator.onLine)return;
  versionCheck=true;
  try{
    const result=await fetchJson('/api/version');
    if(!shaOk(result.revision))return;
    if(runningVersion&&runningVersion!==result.revision){
      const next=new URL(location.href);
      if(data){
        next.searchParams.set('repo',data.meta.repo);
        if(frame!==data.commits.length-1)next.searchParams.set('sha',head().sha);
        else next.searchParams.delete('sha');
      }else{next.searchParams.delete('repo');next.searchParams.delete('sha');}
      history.replaceState(null,'',next);
      location.reload();
      return;
    }
    runningVersion=result.revision;
  }catch{/* A restart or network interruption can briefly leave the app offline. */}
  finally{versionCheck=false;}
}
void checkAppVersion();
setInterval(checkAppVersion,3000);
$('diagram-zoom').onchange=event=>{zoom=Number(event.target.value);sync(true);};
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;});
function registerOfflineShell(){
  if(navigator.onLine&&'serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).catch(()=>{});
}
registerOfflineShell();
window.addEventListener('online',()=>{registerOfflineShell();void checkAppVersion();});
const palette=createCommandPalette({
  isEnabled:()=>!!data,
  onError:()=>notify('That destination could not be opened.'),
  getActions:({update,signal})=>{
    if(!data)return [];
    const current=data, livePaths=paths();
    const actions=[
      ...['diagram','flow','tree'].map(mode=>({label:{diagram:'Diagram',flow:'Flowchart',tree:'File Tree'}[mode],group:'Views',run:()=>changeMap(mode)})),
      ...Object.entries({...workflowLabels,...advancedLabels,...platformLabels,...proLabels,proProblems:'Problems'}).map(([name,label])=>({label,group:'Views',run:()=>{if(mapMode==='tree')changeMap('diagram');show(name);}})),
      ...[...new Set(livePaths.map(moduleOf).filter(Boolean))].map(name=>({label:name,group:'Modules',run:()=>focusModule(name)})),
      ...livePaths.map(path=>({label:path,group:'Files',run:()=>selectFile(path)})),
      ...data.commits.map((commit,i)=>({label:commit.sha.slice(0,8),group:'Commits',description:day(commit)+' · '+author(commit),keywords:commit.sha,
        run:()=>{stop();move(i);$('timeline').focus();}})),
    ];
    if(!offlineMode&&navigator.onLine)void fetchJson('/api/branches?'+new URLSearchParams({repo:current.meta.repo})).then(result=>{
      if(signal.aborted||data!==current)return;
      update(actions.concat((result.branches??[]).map(branch=>({label:branch.name,group:'Branches',
        description:'Compare against '+result.defaultBranch,run:()=>{if(mapMode==='tree')changeMap('diagram');
          diffPreset={base:result.defaultBranch,head:branch.name};show('diff');}}))));
    }).catch(()=>{});
    return actions;
  }
});
$('palette-launch').onclick=()=>palette.open();
void refreshSavedList();
const initialView=parseViewState(location.search);
if(initialView.repo){$('repo').value=initialView.repo;void submit(initialView.repo,initialView.sha,initialView);}
