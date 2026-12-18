import {analyzeDependencies,supportsDependencySource} from './dependency-analysis.mjs';
import {analyzeImpact,compareImportCycles} from './impact-analysis.mjs';
import {buildConfigMap,supportsConfigSource} from './config-map.mjs';
import {collectPackageVersions,isPackageManifest,isNewerNpmVersion} from './package-risk.mjs';
import {moduleOf} from './bus-factor.mjs';

export const advancedLabels={
  impact:'Impact analysis',config:'Environment & configuration',security:'Dependency advisories',
  replay:'Architecture replay',cycleAlerts:'Import cycle alerts'
};
export const advancedIcons={
  impact:'<circle cx="5" cy="12" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="18" cy="19" r="2"/><path d="m7 11 9-5M7 13l9 5"/>',
  config:'<path d="M4 5h16M4 12h16M4 19h16M8 3v4m8 3v4m-5 3v4"/>',
  security:'<path d="m12 3 8 4v5c0 4-3 7-8 9-5-2-8-5-8-9V7zM12 8v5m0 3v1"/>',
  replay:'<path d="M4 4v16m0-8h16M14 7l5 5-5 5M8 6v2m0 8v2"/>',
  cycleAlerts:'<path d="M5 8a8 8 0 1 1 0 8m0-13v5h5m2 0v5m0 3v1"/>'
};

export function renderAdvanced(name,page,c){
  const {element:e,button,dropdown,active,all,scan,mark,openSource,commits,frame,atStatus}=c;
  const info=text=>e('p',text,'quiet');
  const status=text=>{const n=info(text);n.setAttribute('role','status');page.append(n);return n;};
  const ticker=(node,label)=>(done,total)=>{node.textContent=total?label+' ('+done+'/'+total+')…':'No eligible files.';};
  function list(host,items,render,batch=20){
    if(!items.length)return;
    let count=batch;const rows=e('ul','','rows'),more=button('Show more',()=>{const first=rows.children.length;count+=batch;draw();rows.children[first]?.querySelector('button,a,summary')?.focus();});
    function draw(){rows.replaceChildren(...items.slice(0,count).map(render));more.hidden=count>=items.length;}
    host.append(rows,more);draw();
  }
  function row(path,note,action=()=>openSource(path)){
    const li=e('li'),item=button('',action,'row suite-file-row');
    item.append(e('b',path),e('small',note));li.append(item);return li;
  }
  function block(host,title){
    const box=e('section','','analysis-card');box.append(e('h4',title));host.append(box);return box;
  }
  const observed=()=>c.trace;
  function deps(snapshot,trace=[]){return analyzeDependencies(all,snapshot.sources,trace);}
  function impact(){
    page.append(info('Choose a file or module to simulate changing or removing it. Reverse links show consumers; no files are edited.'));
    const news=status('Building the dependency map…'), area=e('div','','analytics-output');page.append(area);
    scan(supportsDependencySource,ticker(news,'Reading imports')).then(snapshot=>{
      if(!active())return;
      const graph=deps(snapshot,observed());
      news.textContent=atStatus(snapshot)+' Only mapped dependencies are counted.';
      const nodes=graph.nodes.filter(x=>x.analyzed||x.incoming||x.outgoing).map(x=>x.path).sort();
      if(!nodes.length){area.append(info('No source files to simulate in this snapshot.'));return;}
      const byModule=new Map();
      for(const file of nodes){const module=moduleOf(file);if(!byModule.has(module))byModule.set(module,[]);byModule.get(module).push(file);}
      let target='file:'+nodes[0], mode='change', include=false;
      const results=e('div'), flag=e('input');flag.type='checkbox';
      const trace=e('label','','filter');trace.append(flag,document.createTextNode('Include links from attached runtime trace'));
      trace.hidden=!observed().length;
      flag.onchange=()=>{include=flag.checked;draw();};
      const options=[...byModule.keys()].map(x=>['module:'+x,'Module: '+x]).concat(nodes.map(x=>['file:'+x,x]));
      area.append(dropdown('Simulate', [['change','Change'],['remove','Remove']], mode,v=>{mode=v;draw();}),
        dropdown('Target',options,target,v=>{target=v;draw();}),trace,results);
      function draw(){
        const targets=target.startsWith('module:')?byModule.get(target.slice(7)):[target.slice(5)];
        const report=analyzeImpact(graph,targets,{includeObserved:include});
        const summary=info(report.direct.length+' direct consumers · '+report.transitive.length+' indirect consumers'+
          (mode==='remove'?' · direct imports would lose the selected target.':'.'));summary.setAttribute('role','status');
        results.replaceChildren(summary);
        mark(targets.map(path=>({path,kind:'target'})).concat(report.impacted.map(x=>({path:x.path,kind:'impacted'}))));
        list(results,report.impacted,item=>row(item.path,(item.distance===1?'Direct':'Indirect')+
          ' · '+item.distance+(item.distance===1?' hop':' hops')+(item.via?' via '+item.via:'')));
      }
      draw();
    }).catch(()=>{if(active())news.textContent='Could not build the impact map.';});
  }

  function config(){
    page.append(info('See environment variable names and configuration paths that sampled source references. This view never opens .env files or displays values.'));
    const news=status('Reading source references…'), area=e('div','','analytics-output');page.append(area);
    scan(supportsConfigSource,ticker(news,'Reading source references')).then(snapshot=>{
      if(!active())return;
      const model=buildConfigMap(all,snapshot.sources,deps(snapshot).edges);
      news.textContent=atStatus(snapshot)+' '+model.variables.length+' variable names · '+model.files.length+' config files.';
      const details=e('div','','analysis-card');details.hidden=true;
      function show(title,paths,configPath){
        details.hidden=false;details.replaceChildren(e('h4',title),info(paths.length?paths.length+' mapped source paths.':'No direct reference was found in the sample.'));
        mark(paths.map(path=>({path,kind:'config'})).concat(configPath?[{path:configPath,kind:'target'}]:[]));
        list(details,paths,path=>row(path,'Open referencing source'));
      }
      const vars=block(area,'Environment names'), files=block(area,'Configuration files');
      if(!model.variables.length)vars.append(info('No literal environment references were detected.'));
      if(!model.files.length)files.append(info('No recognized configuration paths were found.'));
      list(vars,model.variables,v=>row(v.name,v.modules.length+' referencing files',()=>show(v.name,v.modules)));
      list(files,model.files,v=>row(v.path,v.kind+' · '+v.modules.length+' referencing files',()=>show(v.path,v.modules,v.path)));
      area.append(details);
    }).catch(()=>{if(active())news.textContent='Could not build the environment map.';});
  }

  function security(){
    page.append(info('Map exact public dependency versions to OSV advisories. The optional npm check compares against the registry’s latest tag, which does not by itself indicate a vulnerability.'));
    const news=status('Reading dependency manifests…'), results=e('div','','analytics-output');page.append(results);
    scan(isPackageManifest,ticker(news,'Reading manifests')).then(snapshot=>{
      if(!active())return;
      const model=collectPackageVersions(snapshot.sources);
      const {packages}=model;
      news.textContent=atStatus(snapshot)+' '+packages.length+' exact versions · '+model.unresolved+' unresolved'+(model.truncated?' · package list capped':'')+'.';
      if(!packages.length){results.append(info('No supported exact dependency versions to query.'));return;}
      const option=e('input');option.type='checkbox';option.checked=true;
      const label=e('label','','filter');label.append(option,document.createTextNode('Also check npm latest versions'));
      const checklist=info('Checking sends only package names, versions and ecosystems to OSV and, if selected, package names to npm. No files or repo links are sent.');
      const outcome=info('');outcome.setAttribute('role','status');
      const target=e('div','','analytics-output');
      const check=button('Check public advisories',async()=>{
        check.disabled=option.disabled=true;check.setAttribute('aria-busy','true');outcome.textContent='Checking public advisory metadata…';
        try{
          const query=packages.map(({ecosystem,name,version})=>({ecosystem,name,version}));
          const data=await c.checkRisk(query,option.checked);
          if(!active())return;
          c.setRisk(data);draw(data);
        }catch{if(active())outcome.textContent='Advisory lookup failed. No clean result can be inferred.';}
        finally{if(active()){check.disabled=option.disabled=false;check.removeAttribute('aria-busy');}}
      });
      results.append(checklist,label,check,outcome,target);
      function draw(data){
        target.replaceChildren();const findings=[], marks=[];
        for(const hit of data.packages??[]){
          const source=packages.find(x=>x.ecosystem===hit.ecosystem&&x.name===hit.name&&x.version===hit.version);
          if(!source)continue;
          const vulnerable=Boolean(hit.advisories?.length);
          const outdated=hit.latest?isNewerNpmVersion(hit.version,hit.latest)===true:false;
          const unknown=hit.advisories==null;
          const text=vulnerable?hit.advisories.join(', '):unknown?'Advisory status unavailable':'No advisory found in this response';
          findings.push({...hit,source,vulnerable,outdated,note:text+(outdated?' · npm latest '+hit.latest:'')+(hit.partial?' · advisory result partial':'')});
          if(vulnerable||outdated){
            const kind=vulnerable?'advisory':'outdated';
            for(const path of source.manifests)marks.push({path,kind});
            for(const path of source.modules)marks.push({path:path==='(root)'?'':path,kind});
          }
        }
        const risks=findings.filter(x=>x.vulnerable).length, later=findings.filter(x=>x.outdated).length;
        outcome.textContent=(data.advisoryAvailable?risks+' versions with listed advisories':'Advisory lookup unavailable')+
          ' · '+later+' behind npm latest'+(data.latestLimited?' · some age checks capped':'')+
          (data.latestRequested?' · '+data.latestVerified+' npm tags verified':'')+'. No result confirms a package is safe.';
        mark(marks);
        findings.sort((a,b)=>Number(b.vulnerable)-Number(a.vulnerable)||Number(b.outdated)-Number(a.outdated)||a.name.localeCompare(b.name,'en'));
        list(target,findings,item=>{
          const li=e('li','','analysis-card');
          li.append(e('strong',item.name+'@'+item.version+' · '+item.ecosystem),info(item.note),
            info('Modules: '+item.source.modules.join(', ')));
          for(const id of item.advisories??[]){
            if(!/^[A-Z][A-Z0-9-]{1,78}[A-Z0-9]$/i.test(id))continue;
            const link=e('a',id,'glass');link.href='https://osv.dev/vulnerability/'+encodeURIComponent(id);link.target='_blank';link.rel='noopener noreferrer';li.append(link);
          }
          return li;
        });
      }
      if(c.getRisk())draw(c.getRisk());
    }).catch(()=>{if(active())news.textContent='Could not read supported dependency manifests.';});
  }

  function replay(){
    page.append(info('Use the existing scrubber or step commit by commit. The diagram marks added and modified paths; removals are listed here.'));
    const stamp=status('');
    const nav=e('div','','jump'), prev=button('Previous commit',()=>c.move(-1)),next=button('Next commit',()=>c.move(1));
    const panel=e('div','','analytics-output');
    nav.append(prev,next);page.append(nav,panel);
    function draw(i){
      if(!active())return;
      const row=commits[i];if(!row)return;
      prev.disabled=i===0;next.disabled=i===commits.length-1;
      const change=row.changes??[], added=change.filter(x=>x.status==='A'), removed=change.filter(x=>x.status==='D'),
        changed=change.filter(x=>x.status!=='A'&&x.status!=='D');
      const names=new Set(change.map(x=>moduleOf(x.path)).filter(Boolean));
      stamp.textContent='Commit '+(i+1)+' of '+commits.length+' · '+row.sha.slice(0,8)+' · '+names.size+' modules touched';
      stamp.setAttribute('aria-live',c.playing()?'off':'polite');
      panel.replaceChildren(info(added.length+' added · '+changed.length+' changed · '+removed.length+' removed'));
      for(const [title,items] of [['Added',added],['Changed',changed],['Removed',removed]]){
        if(!items.length)continue;
        const section=block(panel,title);
        list(section,items,item=>item.status==='D'?e('li',item.path+' · removed','suite-list-row'):
          rowFor(item,i),12);
      }
    }
    function rowFor(item,i){return row(item.path,'Open source at this commit',()=>c.openAt(item.path,i));}
    c.setReplayDraw(draw);draw(frame);
  }

  function cycleAlerts(){
    page.append(info('Checked GitHub updates can trigger alerts while this tab is visible. Paste a proposed replacement or watch a local file for immediate feedback. Source stays in the browser for this comparison.'));
    const live=status(c.alertText||'Watching the default branch while the tab is visible.');live.id='cycle-live-result';
    const host=e('div','','analytics-output');page.append(host);
    scan(supportsDependencySource,ticker(live,'Reading baseline imports')).then(snapshot=>{
      if(!active())return;
      live.textContent=(c.alertText?c.alertText+' ':'')+atStatus(snapshot);
      if(!snapshot.sources.length){host.append(info('No eligible file with readable text was sampled.'));return;}
      const old={...deps(snapshot),complete:c.complete(snapshot)};
      let selected=snapshot.sources[0].path,timer,watchId=0;
      const details=info('Edit a snippet to compare its imports.');details.setAttribute('role','status');
      const groups=e('div','','analytics-output');
      const label=e('label','Proposed file content','trace-label'), input=e('textarea','','search suite-input');input.rows=8;input.maxLength=256*1024;label.append(input);
      function showPath(path){
        clearTimeout(timer);selected=path;
        input.value=snapshot.sources.find(x=>x.path===path).content;
        details.textContent='Edit a snippet to compare its imports.';groups.replaceChildren();mark([]);
      }
      const localStatus=info('');localStatus.setAttribute('role','status');
      const localActions=e('div','','jump');
      const endWatch=button('Stop watching',()=>{
        watchId++;endWatch.hidden=true;localStatus.textContent='Local file watch stopped.';
      });
      endWatch.hidden=true;
      const choose=button('Watch local file',async()=>{
        if(typeof window.showOpenFilePicker!=='function')return;
        const id=++watchId;
        let last=-1;
        try{
          const [handle]=await window.showOpenFilePicker({multiple:false});
          if(!active()||id!==watchId||!handle)return;
          if(handle.name!==selected.split('/').at(-1))throw Error('Choose the same file name as the selected repository path.');
          endWatch.hidden=false;localStatus.textContent='Watching the local copy every 1.5 seconds.';
          async function poll(){
            if(!active()||id!==watchId)return;
            try{
              const file=await handle.getFile();
              if(file.size>256*1024)throw Error('Local file exceeds the 256 KiB analysis limit.');
              if(file.lastModified!==last){
                const value=await file.text();
                if(!active()||id!==watchId)return;
                last=file.lastModified;
                input.value=value;queueCompare();
              }
              setTimeout(poll,1500);
            }catch(error){
              if(active()&&id===watchId){endWatch.hidden=true;localStatus.textContent=error.message||'Could not read the local file.';}
            }
          }
          void poll();
        }catch(error){
          if(active()&&id===watchId){
            endWatch.hidden=true;
            if(error.name!=='AbortError')localStatus.textContent=error.message||'Could not watch the local file.';
          }
        }
      });
      localActions.hidden=typeof window.showOpenFilePicker!=='function';
      localActions.append(choose,endWatch);
      host.append(dropdown('File to simulate',snapshot.sources.map(x=>[x.path,x.path]),selected,path=>{
        watchId++;endWatch.hidden=true;localStatus.textContent='';showPath(path);
      }),localActions,localStatus,label,details,groups);
      function queueCompare(){
        clearTimeout(timer);
        timer=setTimeout(()=>{
          if(!active())return;
          const changed=snapshot.sources.map(x=>x.path===selected?{path:selected,content:input.value}:x);
          const newer={...analyzeDependencies(all,changed),complete:c.complete(snapshot)};
          const delta=compareImportCycles(old,newer,{previousPaths:all,currentPaths:all});
          details.textContent=delta.introduced.length?delta.introduced.length+' newly mapped circular groups.':
            delta.suppressed?'No verified new cycle; some comparisons had incomplete evidence.':'No newly mapped cycle in this comparison.';
          groups.replaceChildren();mark(delta.introduced.flatMap(g=>g.paths.map(path=>({path,kind:'advisory'}))));
          for(const group of delta.introduced)groups.append(info(group.paths.join(' → ')+' · circular group'));
        },250);
      }
      input.oninput=queueCompare;
      showPath(selected);
    }).catch(()=>{if(active())live.textContent='Could not check imports in this snapshot.';});
  }
  ({impact,config,security,replay,cycleAlerts}[name])?.();
}
