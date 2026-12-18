import {supportsDependencySource} from './dependency-analysis.mjs';
import {isLicenseManifest} from './license-check.mjs';
import {analyzeInWorker,workerDiagnostics} from './pro-worker-client.mjs';
import {parseBoundaryRules,analyzeRegression} from './pro-regression.mjs';
import {readWorkspace,writeWorkspace,normalizeWorkspace,importWorkspace,exportWorkspace,buildWorkspaceReport,workspaceReportMarkdown,workspaceReportHtml} from './pro-workspace.mjs';

export const proLabels={proAst:'AST & call graph',proRegression:'Architecture regressions',proRisk:'Dependency risk matrix',proWorkspace:'Workspace annotations',proRules:'Architecture rules',proDiagnostics:'Local diagnostics',proReports:'Architecture reports'};
export const proIcons=Object.fromEntries(Object.keys(proLabels).map(key=>[key,'<path d="M4 5h16v14H4zM8 9h8m-8 5h5"/>']));
const astPath=path=>/\.[cm]?js$/i.test(path);
const complexityPath=path=>/\.(?:[cm]?[jt]s|pyw?)$/i.test(path);
const riskPath=path=>isLicenseManifest(path)||/(?:^|\/)(?:npm-shrinkwrap\.json|requirements\.txt)$/i.test(path);
const ruleKey='visualizer:architecture-rules:v1:';
const followByRepo=new Map();
const ru=s=>ruleKey+s;
function readRules(repo){
  try{const text=localStorage.getItem(ru(repo)); if(text&&text.length<=16000)return parseBoundaryRules(JSON.parse(text));}
  catch{/* fall back to a fresh rule set */}
  return [];
}
function download(content,mime,name){
  const url=URL.createObjectURL(new Blob([content],{type:mime}));
  const anchor=document.createElement('a');anchor.href=url;anchor.download=name;
  document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
const pair=x=>x.from+' → '+x.to;
const count=n=>Number.isFinite(n)?new Intl.NumberFormat().format(n):'Unavailable';
const size=n=>n>=1024*1024?(n/1048576).toFixed(1)+' MiB':n>=1024?(n/1024).toFixed(1)+' KiB':n+' B';
const safeText='This view could not finish. Try a smaller input or reopen the panel.';

export function annotationMarks(repo,sha){
  if(!repo||!sha)return [];
  try{return readWorkspace({repo,sha}).workspace.annotations.map(({path})=>({path,kind:'annotation'}));}
  catch{return [];}
}

export function renderPro(view,page,c){
  const {element:e,button,dropdown,active,all,repo,commit,mark,openSource}=c;
  const scope={repo,sha:commit.sha},name=repo.replace('/','-')+'-'+commit.sha.slice(0,8);
  const note=text=>e('p',text,'quiet');
  const news=note(''), area=e('div','','analytics-output');news.setAttribute('role','status');
  const out=(text='')=>{news.textContent=text;};
  const input=(label,{multi=false,max=300,placeholder=''}={})=>{
    const wrap=e('label',label,'trace-label'),field=e(multi?'textarea':'input','','search suite-input');
    field.maxLength=max;field.placeholder=placeholder;field.spellcheck=false;wrap.append(field);return {wrap,field};
  };
  const list=(host,items,paint)=>{
    const rows=e('ul','','rows');let n=18;
    const more=button('Show more',()=>{const old=n;n+=18;draw();rows.children[old]?.querySelector('button')?.focus();});
    function draw(){rows.replaceChildren(...items.slice(0,n).map(paint));more.hidden=n>=items.length;}
    host.append(rows,more);draw();
  };
  const row=(label,sub,action)=>{
    const li=e('li'),ctl=action?button('',action,'row suite-file-row'):e('div','','row suite-file-row');
    ctl.append(e('b',label),e('small',sub));li.append(ctl);return li;
  };
  function run(label,work,onError){
    return button(label,async function(){
      if(this?.disabled)return;
      const ctl=this; if(ctl){ctl.disabled=true;ctl.setAttribute('aria-busy','true');}
      try{await work();}
      catch(error){if(active())out(onError?.(error)||safeText);}
      finally{if(ctl&&active()){ctl.disabled=false;ctl.removeAttribute('aria-busy');}}
    });
  }
  const scan=async(eligible,label)=>c.scan(eligible,(done,total)=>out(total?label+' '+done+'/'+total+'…':'No eligible files in this revision.'));
  const exportFile=(body,type,extension)=>download(body,type,name+'.'+extension);
  const known=new Set(all);
  const focusPath=path=>{if(known.has(path))openSource(path);else out('This file is not in the visible revision.');};
  const resultFilter=(label,values,draw)=>dropdown(label,values,'all',draw);

  function ast(){
    const pick=input('File path (optional)',{placeholder:'Run the bounded sample or analyse one path'});
    if(astPath(c.selected??''))pick.field.value=c.selected;
    const start=run('Analyze call graph',async()=>{
      const requested=pick.field.value.trim();
      if(requested&&(!known.has(requested)||!astPath(requested))){out('Choose a JavaScript file in this revision.');return;}
      const sampled=await scan(path=>astPath(path)&&(!requested||path===requested),'Reading JavaScript');
      if(!active())return;
      out('Parsing syntax trees in a worker…');
      const graph=await analyzeInWorker('ast',{paths:all,sources:sampled.sources});
      if(!active())return;
      const byId=new Map(graph.functions.map(fn=>[fn.id,fn]));
      const incoming=new Map(),outgoing=new Map();
      for(const edge of graph.calls){
        if(!incoming.has(edge.to))incoming.set(edge.to,[]);
        if(!outgoing.has(edge.from))outgoing.set(edge.from,[]);
        incoming.get(edge.to).push(edge);outgoing.get(edge.from).push(edge);
      }
      out(count(graph.functions.length)+' functions · '+count(graph.calls.length)+' resolved calls · '+sampled.sources.length+'/'+sampled.eligibleCount+
        ' files read · '+count(graph.unresolved)+' unresolved call sites · '+count(graph.parseErrors.length)+' unparsed.');
      area.replaceChildren();
      const entries=e('div'),detail=e('section','','analysis-card');
      detail.hidden=true;area.append(entries,detail);
      function diagram(fn){
        const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
        const from=(incoming.get(fn.id)??[]).slice(0,5).map(x=>byId.get(x.from)).filter(Boolean);
        const to=(outgoing.get(fn.id)??[]).slice(0,5).map(x=>byId.get(x.to)).filter(Boolean);
        if(!from.length&&!to.length)return note('No static links to draw.');
        const height=Math.max(from.length,to.length,1)*29+18,center=height/2;
        function shape(tag,attrs,label){
          const node=document.createElementNS(ns,tag);for(const [a,v] of Object.entries(attrs))node.setAttribute(a,String(v));
          if(label)node.textContent=label;svg.append(node);
        }
        svg.setAttribute('viewBox','0 0 430 '+height);svg.setAttribute('role','img');
        svg.setAttribute('aria-label','Call diagram. Incoming calls on the left; outgoing calls on the right. Interactive details follow below.');
        svg.classList.add('pro-call-diagram');
        for(const [nodes,left] of [[from,true],[to,false]])nodes.forEach((node,i)=>{
          const y=18+29*i,edge=left?124:306,x=left?158:272;
          shape('path',{d:'M '+edge+' '+y+' Q '+((edge+x)/2)+' '+y+' '+x+' '+center});
          label(node.name,left?3:307,y,left?'edge-in':'edge-out');
        });
        label(fn.name,158,center,'edge-self');
        function label(text,x,y,kind){
          shape('rect',{x,y:y-11,width:120,height:22,rx:7,class:kind});
          shape('text',{x:x+7,y:y+4},text.length>16?text.slice(0,15)+'…':text);
        }
        return svg;
      }
      const choose=fn=>{
        detail.hidden=false;detail.replaceChildren(e('h4',fn.name),diagram(fn),note(fn.path+':'+fn.line+' · depth '+fn.maxNesting),
          note(fn.unusedParameters.length?'Unread parameters: '+fn.unusedParameters.join(', '):'No unread parameters found.'),button('Open source',()=>focusPath(fn.path)));
        for(const [caption,links,key] of [['Called by',incoming,'from'],['Calls',outgoing,'to']]){
          detail.append(e('h5',caption));
          const related=(links.get(fn.id)??[]).filter(x=>byId.has(x[key]));
          if(!related.length)detail.append(note('No statically resolved links.'));
          else list(detail,related,edge=>{const other=byId.get(edge[key]);return row(other.name,other.path+':'+other.line,()=>choose(other));});
        }
        if(fn.nodes?.length){detail.append(e('h5','Syntax tree (selected function)'));
          list(detail,fn.nodes,node=>row(node.type,'Line '+node.line+' · depth '+node.depth));}
      };
      if(!graph.functions.length)entries.append(note('No supported functions in the files read.'));
      else list(entries,[...graph.functions].sort((a,b)=>b.maxNesting-a.maxNesting),fn=>
        row(fn.name,fn.path+':'+fn.line+' · depth '+fn.maxNesting,()=>choose(fn)));
    });
    page.append(note('Parses plain JavaScript without running it. Resolved calls use static bindings; dynamic dispatch, TypeScript and JSX are not inferred.'),pick.wrap,start,news,area);
  }
  function regression(){
    const pr=input('Public pull request URL',{placeholder:'https://github.com/owner/repo/pull/42'});
    const base=input('Base revision',{placeholder:'main, full SHA, or refs/tags/v1.0'});
    const head=input('Head revision',{placeholder:'feature/name or full SHA'});
    const follow=e('input');follow.type='checkbox';
    const toggle=e('label','Follow moving revisions (90-second checks) ','trace-label');toggle.append(follow);
    let interval,comparing=false;
    const restored=followByRepo.get(repo);
    if(restored){pr.field.value=restored.pr;base.field.value=restored.base;head.field.value=restored.head;follow.checked=true;}
    function remember(){
      followByRepo.delete(repo);
      followByRepo.set(repo,{pr:pr.field.value,base:base.field.value,head:head.field.value});
      if(followByRepo.size>5)followByRepo.delete(followByRepo.keys().next().value);
    }
    const go=run('Compare architecture',async()=>{
        if(comparing)return;
        comparing=true;
        try{
        const url=pr.field.value.trim(),a=base.field.value.trim(),b=head.field.value.trim();
        if((url&&(a||b))||(!url&&(!a||!b))){out('Use either a pull request URL or both revisions.');return;}
        if(!navigator.onLine){out('Connect to compare moving revisions.');return;}
        if(follow.checked)remember();
        out('Reading verified trees and a bounded source sample…');
        const payload=await c.regression(url?{pr:url}:{base:a,head:b});
        if(!active())return;
        const model=await analyzeInWorker('regression',{...payload,rules:readRules(repo)});
        if(!active())return;
        out(model.base.slice(0,8)+' → '+model.head.slice(0,8)+' · source comparison is static.');
        area.replaceChildren();const marks=[];
        for(const [key,heading,kind] of [['newlyCyclicEdges','Newly cyclic links','regression'],['trackedBlobGrowth','Tracked file growth','regression'],
          ['complexityIncreases','Cyclomatic complexity increases','regression'],['boundaryViolations','New boundary violations','rule']]){
          const group=model[key];area.append(e('h4',heading),note(count(group.total)+(group.complete?' found · complete evidence':' observed · partial evidence')));
          if(group.items.length)list(area,group.items,x=>{
            const file=x.path??x.from;
            return row(x.path??pair(x),key==='trackedBlobGrowth'?'+'+size(x.delta):x.delta!==undefined?'+'+x.delta+' peak cyclomatic complexity':x.rule?'Rule '+x.rule:'Static import',()=>focusPath(file));
          });
          for(const x of group.items)marks.push({path:x.path??x.from,kind});
        }
        mark(marks);
        }finally{comparing=false;}
      },()=> 'Could not verify and compare these public revisions. Check both refs and try again.');
    follow.onchange=()=>{
      clearInterval(interval);
      if(!follow.checked){followByRepo.delete(repo);return;}
      remember();
      if(!area.childElementCount)go.click();
      interval=setInterval(()=>{
        if(!active()){clearInterval(interval);return;}
        if(!document.hidden&&navigator.onLine&&!comparing)go.click();
      },90000);
    };
    page.append(note('Compare pinned revisions. Highlights mark files in the open replay. Tracked blob bytes are not production bundle size.'),
      pr.wrap,base.wrap,head.wrap,go,toggle,news,area);
    if(restored)follow.onchange();
  }
  function risk(){
    let sources=[],report,filter='all',latest;
    const results=e('div','','analytics-output');
    function draw(){
      results.replaceChildren();if(!report)return;
      const rows=filter==='all'?report.packages:report.packages.filter(x=>x.severity===filter);
      results.append(note(count(rows.length)+' showing · '+count(report.edges.length)+' resolved lockfile links'+(report.truncated?' · capped':'')+'.'));
      for(const warning of (report.warnings??[]).slice(0,4))if(typeof warning==='string')results.append(note(warning));
      const details=e('div','','analysis-card');details.hidden=true;results.append(details);
      if(!rows.length){results.append(note('No matching packages with a resolved lockfile record.'));return;}
      list(results,rows,item=>row(item.name+(item.version?'@'+item.version:''),item.severity+' · '+(item.declarationOnly?'pinned requirement':item.direct?'direct':'transitive')+
        ' · '+(item.latest?'Latest '+item.latest:'Latest not checked'),()=>{
          details.hidden=false;details.replaceChildren(e('h4',item.name),note((item.declarationOnly?'Pinned ':'Locked ')+item.version+' · '+(item.license||'License evidence unavailable')+
            (item.majorBehind?' · '+item.majorBehind+' major version(s) behind':'')+'.'));
          if(item.licenseReason)details.append(note(item.licenseReason));
          if(item.advisories?.length)details.append(note('Listed advisories: '+item.advisories.join(', ')));
          const byId=new Map(report.packages.map(row=>[row.id,row]));
          const children=report.edges.filter(edge=>edge.from===item.id).map(edge=>byId.get(edge.to)).filter(Boolean);
          if(children.length)details.append(note('Depends on: '+children.slice(0,14).map(dep=>dep.name+'@'+dep.version).join(', ')));
          const paths=[item.manifest,...item.modules.filter(x=>x!=='(root)')].filter(Boolean);
          mark(paths.map(path=>({path,kind:item.severity==='advisory'?'advisory':'license'})));
          for(const finding of (item.findings??[]).slice(0,12))details.append(note(typeof finding==='string'?finding:finding.label??finding.kind??'Review suggested'));
        }));
    }
    async function build(){
      report=await analyzeInWorker('risk',{paths:[],sources,packageRisks:latest});
      if(!active())return;
      out(report.totalPackages+' exact dependencies. Registry status is not inferred for packages that were not checked.');
      draw();
    }
    const load=run('Read dependency manifests',async()=>{sources=(await scan(riskPath,'Reading manifest evidence')).sources;if(active())await build();});
    const check=run('Check public registry versions',async()=>{
      if(!navigator.onLine){out('Connect to check public registry versions.');return;}
      if(!report?.packages?.length){out('Read dependency manifests first.');return;}
      const targets=report.packages.filter(x=>x.registryEvidence===true).slice(0,16)
        .map(({ecosystem,name,version})=>({ecosystem,name,version}));
      if(!targets.length){out('No verified public registry resolutions in the sample.');return;}
      out('Checking public package names and exact versions…');
      latest=await c.risk(targets);if(active())await build();
    });
    page.append(note('Review exact lockfile resolutions and license evidence. The registry button sends up to 16 public package names and versions; no source, repository or tokens. Review labels are not legal conclusions.'),
      load,check,resultFilter('Risk severity',[['all','All'],['advisory','Advisory'],['review','Review'],['unknown','Unverified'],['ok','No finding in available evidence']],v=>{filter=v;draw();}),news,results);
  }
  function workspace(){
    let {workspace,error}=readWorkspace(scope);
    if(error)out(error);
    const file=input('File or folder path',{placeholder:'src/module.js'});file.field.value=c.selected??'';
    const message=input('Local annotation',{multi:true,max:900,placeholder:'Describe a decision, warning, or note…'});
    const picker=e('input');picker.type='file';picker.accept='.json,application/json';picker.setAttribute('aria-label','Import workspace JSON');
    const confirm=button('Replace notes with imported workspace',()=>{if(staged){apply(staged);staged=null;confirm.hidden=true;picker.value='';}});confirm.hidden=true;
    let staged;
    const folders=new Set();
    for(const path of all){let p=path;while(p.includes('/')){p=p.slice(0,p.lastIndexOf('/'));folders.add(p);}}
    function apply(next){
      workspace=normalizeWorkspace(next,scope);
      const saved=writeWorkspace(workspace,scope);
      out(saved.error||'Saved '+workspace.annotations.length+' local notes.');draw();c.refreshMarks();
    }
    function draw(){
      area.replaceChildren();
      if(!workspace.annotations.length)area.append(note('No local annotations for this commit.'));
      list(area,workspace.annotations,x=>row(x.path,x.note,()=>{file.field.value=x.path;message.field.value=x.note;message.field.focus();}));
    }
    picker.onchange=async()=>{
      confirm.hidden=true;staged=null;
      try{
        const selected=picker.files?.[0];if(!selected)return;if(selected.size>120*1024){out('Choose a JSON file under 120 KB.');return;}
        const incoming=importWorkspace(await selected.text(),scope);
        if(!active())return;staged=incoming;confirm.hidden=false;
        out('Ready to replace this commit’s notes with '+incoming.annotations.length+' imported annotations.');
      }catch{if(active())out('Invalid workspace or a different repository/commit.');}
    };
    page.append(note('Notes live on this device at the selected commit. Share only by downloading and sending a JSON snapshot yourself.'),
      file.wrap,message.wrap,run('Save annotation',async()=>{
        const path=file.field.value.trim();if(!known.has(path)&&!folders.has(path)){out('Choose a visible file or folder.');return;}
        const next={...workspace,annotations:workspace.annotations.filter(x=>x.path!==path)};
        if(message.field.value.trim())next.annotations.push({path,note:message.field.value});
        const clean=normalizeWorkspace(next,scope);
        if(message.field.value.trim()&&!clean.annotations.some(x=>x.path===path)){out('This path is excluded from local snapshots.');return;}
        apply(clean);
      }),button('Download workspace JSON',()=>{try{exportFile(exportWorkspace(workspace,scope),'application/json','workspace.json');}catch{out(safeText);}}),
      picker,confirm,news,area);draw();
  }
  function rules(){
    const source=input('JSON rules',{multi:true,max:16000});
    source.field.value=JSON.stringify(readRules(repo).map(({from,to})=>({from,to})),null,2);
    source.field.placeholder='[{"from":"src/ui","to":"src/db"}]';
    page.append(note('Use literal repository-relative folder prefixes. A rule forbids direct imports from the first folder to the second. Rules stay in this browser.'),source.wrap,
      run('Save and check rules',async()=>{
        let configured;try{configured=parseBoundaryRules(JSON.parse(source.field.value));}catch{out('Use a JSON array with up to 30 valid from/to folder rules.');return;}
        try{localStorage.setItem(ru(repo),JSON.stringify(configured));}catch{out('Local storage is not available; checking this input only.');}
        const sample=await scan(supportsDependencySource,'Reading pinned imports');
        if(!active())return;
        const {graph}=await analyzeInWorker('metrics',{paths:all,sources:sample.sources});
        if(!active())return;
        const files=all.map(path=>({path}));
        const report=analyzeRegression({base:{sha:commit.sha,files,edges:[],coverage:{files:true,edges:true}},
          head:{sha:commit.sha,files,edges:graph.edges.filter(x=>x.static),coverage:{files:true,edges:graph.skipped===0&&graph.unresolved===0}},rules:configured});
        const findings=report.boundaryViolations;
        out(count(findings.total)+' matches across '+sample.sources.length+'/'+sample.eligibleCount+' sampled files'+(findings.complete?'': ' · incomplete evidence')+'.');
        area.replaceChildren();if(findings.items.length)list(area,findings.items,x=>row(pair(x),'Rule '+x.rule,()=>focusPath(x.from)));
        mark(findings.items.map(x=>({path:x.from,kind:'rule'})));
      }),news,area);
  }
  function diagnostics(){
    const stats=e('dl','','analysis-card');
    let quota=null,closed=false,frame;
    const def=(key,val)=>[e('dt',key),e('dd',val)];
    const update=()=>{
      if(!active()){closed=true;return;}
      const local=c.cacheStats(),worker=workerDiagnostics();
      const memory=globalThis.performance?.memory;
      const samples=local.hits+local.misses;
      const clients=performance.getEntriesByType('navigation')[0];
      stats.replaceChildren(...[
        def('GitHub requests remaining',quota?.quota?count(quota.quota.remaining)+' / '+count(quota.quota.limit):'Not observed or not available on this host'),
        def('Source cache hit rate',samples?Math.round(local.hits*100/samples)+'% ('+local.hits+'/'+samples+')':'No reads yet'),
        def('Coalesced reads',count(local.coalesced)),def('Worker jobs',count(worker.jobs)+' complete · '+worker.failures+' failed'),
        def('Last worker time',worker.lastMs===null?'No jobs yet':worker.lastMs.toFixed(1)+' ms'),
        def('Browser JS heap',memory&&Number.isFinite(memory.usedJSHeapSize)?size(memory.usedJSHeapSize):'This browser does not expose it'),
        def('Page load time',clients?.loadEventEnd?clients.loadEventEnd.toFixed(1)+' ms':'Unavailable')
      ].flat());
      frame=setTimeout(update,1200);
    };
    const snapshot=async()=>{try{if(navigator.onLine)quota=await c.diagnostics();}catch{/* private runtime stats may be unavailable */}if(active()&&!closed){clearTimeout(frame);update();}};
    page.append(note('Measurements stay in this browser or on the local Visualizer server. No analytics or tracking events are sent.'),run('Refresh GitHub quota',snapshot),stats);update();void snapshot();
  }
  function reports(){
    const action=format=>run('Download '+format+' report',async()=>{
      const sample=await scan(path=>supportsDependencySource(path)||complexityPath(path),'Collecting report evidence');
      if(!active())return;
      const {graph,complexity}=await analyzeInWorker('metrics',{paths:all,sources:sample.sources});
      if(!active())return;
      const {workspace}=readWorkspace(scope);
      const model=buildWorkspaceReport({workspace,metrics:{files:all.length,edges:graph.edges.length,cycles:graph.cycles.length,
        complexFiles:complexity.filter(x=>x.band==='high'||x.band==='very-high').length},dependencies:graph.edges});
      const evidence='Read '+sample.sources.length+' of '+sample.eligibleCount+' eligible sources. Unresolved imports and unmeasured files are not treated as absent.';
      if(format==='HTML')exportFile(workspaceReportHtml(model).replace('</main>','<p>'+evidence+'</p></main>'),'text/html','html');
      else exportFile(workspaceReportMarkdown(model)+'\n'+evidence+'\n','text/markdown','md');
      out('Offline '+format+' report downloaded.');
    });
    page.append(note('Export the pinned snapshot, local annotations, complexity counts, and sampled dependency links. No executable source is included.'),action('Markdown'),action('HTML'),news);
  }
  const handlers={proAst:ast,proRegression:regression,proRisk:risk,proWorkspace:workspace,proRules:rules,proDiagnostics:diagnostics,proReports:reports};
  try{handlers[view]?.();}catch{page.append(note(safeText));}
}
