import {createGraph} from './responsive-diagram.mjs';
import {createStructure} from './structure.mjs';
import {createViewDock} from './view-dock.mjs';
import {walkthroughStep} from './walkthrough.mjs';
import {summarizeChurn} from './churn.mjs';
import {tokenizeSyntax} from './syntax.mjs';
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
const repoInput=/^(?:https:\/\/(?:www\.)?github\.com\/)?([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;
const mark='<svg class="mark" aria-hidden="true" viewBox="0 0 16 16"><path d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38l-.01-1.49c-2.22.49-2.69-1.07-2.69-1.07-.36-.92-.88-1.17-.88-1.17-.72-.49.06-.48.06-.48.8.06 1.22.82 1.22.82.71 1.22 1.87.87 2.33.67.07-.52.28-.87.51-1.07-1.77-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.01.08-2.11 0 0 .67-.21 2.2.82a7.67 7.67 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.91.08 2.11.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48l-.01 2.31c0 .21.14.46.55.38A8 8 0 0 0 8 0Z"/></svg>';
$('info-logo').innerHTML=mark;
const labels={files:'Files',contributions:'Contributions',churn:'Code churn',guide:'Guide',tour:'Walkthrough',source:'Source code'};
const icons={
  files:'<path pathLength="1" class="file-outline" d="M15 2h-4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/><path pathLength="1" class="file-fold" d="M16.706 2.706A2.4 2.4 0 0 0 15 2v5a1 1 0 0 0 1 1h5a2.4 2.4 0 0 0-.706-1.706z"/><path pathLength="1" class="file-back" d="M5 7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 1.732-1"/>',
  contributions:[0,1,2,1,3,4,0,2,4,1,3,2].map((level,i)=>'<rect width="4" height="4" rx=".8" x="'+(1+i%4*5.8)+'" y="'+(4+Math.floor(i/4)*6)+'" class="contribution-icon-level-'+level+'" style="--step:'+i+'"/>').join(''),
  churn:'<path d="M3 4v16h18M7 14v3m4-8v8m4-5v5m4-10v10" stroke-linecap="round"/>',
  tour:'<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.5 6H17a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h8.5" stroke-linecap="round"/>',
  guide:'<path pathLength="1" d="M2 5q5-2 10 2 5-4 10-2v14q-5-2-10 2-5-4-10-2zM12 7v14"/>'
};
const icon=key=>{const node=element('span','','menu-icon menu-icon-'+key);node.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round">'+icons[key]+'</svg>';return node;};
let data, graph, mapMode='diagram', frame=0, selected='', view='menu', back='menu', query='', filtered=false, cap=80;
let tourStep, churnWindow='0', churnLimit=25;
const churnCache=new WeakMap();
let dateChoice='', year, locale='en', started=false, timer, noticeTimer, activeImport=false, refreshing=false, epoch=0;
const snapshots=new Map(), portraits=new Map();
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
async function fetchJson(url){
  const response=await fetch(url,{signal:AbortSignal.timeout(9000)});
  const payload=await response.json();
  if(!response.ok)throw Error(payload.error||'Request failed.');
  return payload;
}
async function ingest(route,repo,progress){
  const res=await fetch(route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({repo})});
  if(!res.ok||!res.body)throw Error((await res.json().catch(()=>({}))).error||'Unable to import repository.');
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='',result;
  function read(line){
    if(!line.trim())return;
    const row=JSON.parse(line);
    if(row.type==='error')throw Error(row.error||'Import failed.');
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
  snapshots.clear(); portraits.clear(); portraitRequested=''; clearTimeout(portraitTimer);
  return {...snapshot,history};
}
function paths(){
  const output=[];
  for(const [path,items] of data.history){
    let lo=0,hi=items.length;
    while(lo<hi){const m=(lo+hi)>>>1;if(items[m].i<=frame)lo=m+1;else hi=m;}
    if(lo&&items[lo-1].change.status!=='D')output.push(path);
  }
  return output.sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
}
function sync(focus=false){
  const files=paths();if(selected&&!files.includes(selected))files.push(selected);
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
  if(!fetchPortrait||portraits.has(key)||portraitRequested===key)return;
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
  if(redraw&&view!=='menu')render(false);
}
function show(name){view=name;if(name!=='source')selected='';sync();render();}
function selectFile(path){
  stop();if(view!=='source')back=view;selected=path;view='source';sync(true);render();
}
function changeMap(mode){
  const wasTree=mapMode==='tree';
  mapMode=mode;$('graph').hidden=mode!=='diagram';$('structure').hidden=mode==='diagram';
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
  churnWindow='0';churnLimit=25;
  data=hydrate(snapshot);frame=data.commits.length-1;selected='';view='menu';started=false;dateChoice='';year=undefined;
  if(shaOk(pinned)){const i=data.commits.findIndex(c=>c.sha===pinned);if(i>=0)frame=i;else notify('Shared commit is outside this replay window.');}
  $('workspace').hidden=false;$('landing').hidden=true;$('timeline').max=String(data.commits.length-1);
  const owner=data.meta.owner||{}, ownerName=owner.login||data.meta.repo.split('/')[0];
  structure.reset();
  $('owner-link').textContent=ownerName;$('owner-link').href=safeUrl(owner.url,'github.com')||'https://github.com/'+encodeURIComponent(ownerName);
  $('bio').textContent=owner.bio||'';
  const avatar=safeUrl(owner.avatarUrl,'avatars.githubusercontent.com');$('avatar').hidden=!avatar;if(avatar)$('avatar').src=avatar;
  graph?.destroy();graph=createGraph($('graph'),{onSelect:selectFile});changeMap('diagram');render();
  if(data.truncated)notify('Showing the latest available default-branch history.');
}
async function submit(raw,pinned){
  if(activeImport)return;
  const input=repoInput.exec(raw.trim());
  if(!input||['.','..'].includes(input[2])){
    $('import-error').textContent='Enter a public GitHub repository such as owner/repository.';$('import-error').hidden=false;return;
  }
  activeImport=true;$('visualize').disabled=true;$('visualize').setAttribute('aria-busy','true');
  $('repo').hidden=true;$('progress').hidden=false;$('import-error').hidden=true;
  const progress=text=>$('progress').replaceChildren(element('span',text));
  progress('Checking repository…');
  try{setup(await ingest('/api/import',input[1]+'/'+input[2],progress),pinned);}
  catch(error){$('import-error').textContent=error.message;$('import-error').hidden=false;}
  finally{activeImport=false;$('repo').hidden=false;$('progress').hidden=true;$('visualize').disabled=false;$('visualize').removeAttribute('aria-busy');}
}
function exact(path,sha=head().sha){
  if(!path||!shaOk(sha))return Promise.reject(Error('An exact file snapshot is unavailable.'));
  const key=new URLSearchParams({repo:data.meta.repo,path,sha}).toString();
  if(snapshots.has(key))return snapshots.get(key);
  if(snapshots.size>=60)snapshots.delete(snapshots.keys().next().value);
  const request=fetchJson('/api/source?'+key).then(file=>{
    if(file.sha!==sha||file.path!==path||typeof file.content!=='string')throw Error('Could not verify this source snapshot.');
    return file;
  });
  request.catch(()=>snapshots.delete(key));snapshots.set(key,request);return request;
}
function render(focus=true){
  const root=$('panel');root.replaceChildren();const revision=++epoch;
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
    for(const name of ['files','contributions','churn','guide','tour']){
      const action=button('',()=>{
        if(name==='files')cap=80;
        if(name==='tour'){stop();tourStep=undefined;}
        show(name);
      });
      action.append(icon(name),element('span',labels[name]),element('span','›'));nav.append(action);
    }root.append(nav);return;
  }
  const page=element('section','','panel-view');root.append(page);
  const bar=element('div','','panel-bar'),title=element('h3',labels[view]);title.tabIndex=-1;
  const close=button('×',()=>show('menu'));close.setAttribute('aria-label','Close information panel');
  bar.append(button('Back',()=>show(view==='source'?back:'menu')),title,close);page.append(bar);if(focus)title.focus({preventScroll:true});
  if(view==='files')filesPanel(page);
  if(view==='source')sourcePanel(page,revision);
  if(view==='contributions')calendarPanel(page);
  if(view==='churn')churnPanel(page);
  if(view==='guide')guidePanel(page,revision);
  if(view==='tour')tourPanel(page,revision);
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
  if(shaOk(sha)){
    const anchor=element('a','','glass');anchor.href=repoUrl().replace(/\/$/,'')+'/blob/'+sha+'/'+path.split('/').map(encodeURIComponent).join('/');
    anchor.target='_blank';anchor.rel='noopener noreferrer';anchor.innerHTML=mark+'<span>Open</span>';anchor.setAttribute('aria-label','Open file on GitHub');page.append(anchor);
  }
  const content=element('div','Loading exact source…','quiet');content.setAttribute('role','status');page.append(content);
  exact(path,sha).then(file=>{if(epoch===revision&&content.isConnected){const pre=element('pre','','source');
    const code=element('code'),fragment=document.createDocumentFragment();
    for(const [text,kind] of tokenizeSyntax(file.content||'(Empty file)',path)){
      fragment.append(kind==='plain'?document.createTextNode(text):element('span',text,'syntax-'+kind));
    }
    code.append(fragment);pre.append(code);pre.tabIndex=0;content.replaceChildren(pre);}}).catch(error=>{if(epoch===revision&&content.isConnected)content.textContent=error.message;});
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
  for(const [id,name] of opts){const opt=element('option',name);opt.value=String(id);select.append(opt);}
  select.value=String(value);select.onchange=()=>change(select.value);wrapper.append(select);return wrapper;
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
$('share').onclick=async()=>{
  const url=new URL(location.href);url.search=new URLSearchParams({repo:data.meta.repo,sha:head().sha});
  try{await clipboard(url.href);$('share').classList.add('copied');setTimeout(()=>$('share').classList.remove('copied'),1300);notify('Share link copied.');}
  catch{notify('Clipboard is unavailable. Use localhost or HTTPS.');}
};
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
$('home').onclick=()=>{stop();clearTimeout(portraitTimer);graph?.destroy();graph=null;data=null;++epoch;$('workspace').hidden=true;$('landing').hidden=false;$('repo').focus();};
$('avatar').onerror=()=>{$('avatar').hidden=true;};
$('timeline').oninput=event=>{stop();move(Number(event.target.value));};
$('play').onclick=()=>{
  if(timer){stop();render(false);return;}
  if(view==='tour')show('menu');
  started=true;if(frame===data.commits.length-1)move(0,false,false);
  $('play').textContent='Pause';sync();
  timer=setInterval(()=>{
    const interval=Math.max(1,Math.ceil(data.commits.length/140))*Number($('speed').value);
    if(frame+interval>=data.commits.length-1){stop();move(data.commits.length-1);return;}move(frame+interval,false,false);
  },220);
};
setInterval(async()=>{
  if(!data||refreshing||timer||document.hidden)return;
  const current=data;
  refreshing=true;
  try{
    const latest=await fetchJson('/api/meta?'+new URLSearchParams({repo:current.meta.repo}));
    if(data!==current||!shaOk(latest.head)||latest.head===current.meta.head)return;
    notify('New commit found. Updating replay…');
    const result=await ingest('/api/refresh',current.meta.repo,()=>{});
    if(data!==current||result.meta.head===current.meta.head)return;
    stop();const seen=head().sha,atHead=frame===current.commits.length-1;
    data=hydrate(result);$('timeline').max=String(data.commits.length-1);
    const idx=data.commits.findIndex(c=>c.sha===seen);
    move(atHead||idx<0?data.commits.length-1:idx);notify('Replay updated with new GitHub commits.');
  }catch{/* A failed refresh leaves the current trusted snapshot intact. */}finally{refreshing=false;}
},90_000);
let runningVersion,versionCheck=false;
async function checkAppVersion(){
  if(document.hidden||versionCheck)return;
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
const params=new URLSearchParams(location.search);
if(params.has('repo')){$('repo').value=params.get('repo');void submit($('repo').value,params.get('sha'));}
