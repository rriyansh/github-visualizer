import {analyzeDependencies,supportsDependencySource} from './dependency-analysis.mjs';
import {analyzeComplexity} from './complexity-analysis.mjs';
import {compareArchitecture,locateUnusedFiles} from './architecture-audit.mjs';
import {buildCoverageMap,MAX_COVERAGE_REPORT_SIZE} from './coverage-map.mjs';
import {cycleSubgraph,debtSignals} from './workflow-signals.mjs';
import {summarizeChurn} from './churn.mjs';
import {summarizeBusFactor} from './bus-factor.mjs';

export const workflowLabels = {
  drift:'Architecture drift',cycles:'Circular dependencies',unused:'Dead code review',
  branches:'Branches',coverage:'Test coverage',debt:'Tech debt hub'
};
export const workflowIcons = {
  drift:'<path d="M3 5h7v5H3zM14 14h7v5h-7zM10 8h4v8m-3-3 3 3 3-3"/>',
  cycles:'<path d="M19.5 8a8 8 0 0 0-13-2L4 9m0-5v5h5m-4.5 7a8 8 0 0 0 13 2l2.5-3m0 5v-5h-5"/>',
  unused:'<circle cx="10" cy="10" r="6"/><path d="m14.5 14.5 5 5M7 10h6"/>',
  branches:'<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10m0-2c0-5 12-2 12-6"/>',
  coverage:'<path d="M4 3h16v18H4zM4 8h16M10 8v13m3-6 2 2 3-5"/>',
  debt:'<path d="M5 3h14v18H5zM8 8h8m-8 4h8m-8 4h5"/>'
};
const complexityPath=path=>!/\.d\.(?:ts|mts|cts)$/i.test(path)&&/\.(?:[cm]?[jt]s|pyw?)$/i.test(path);
const branchRelation={default:'Default',same:'Same tip',ahead:'Ahead',behind:'Behind',diverged:'Diverged',unknown:'Not compared'};
const ns='http://www.w3.org/2000/svg';
const shaShort=sha=>String(sha??'').slice(0,8);
const supportedFormat='.info,.lcov,.json,text/plain,application/json';

export function renderWorkflow(name,page,c){
  const {element:e,button,dropdown,active,commits,frame,pathsAt,scan,fetchJson,openSource,repo,repoUrl,statusText}=c;
  const all=pathsAt(frame);
  const info=(text)=>e('p',text,'quiet');
  const status=(text)=>{
    const node=info(text);node.setAttribute('role','status');page.append(node);return node;
  };
  const confirmCoverage=()=>c.getCoverage(commits[frame].sha);
  const read=(text)=>{
    const node=e('p',text,'quiet');node.setAttribute('role','status');return node;
  };
  const preview=path=>{if(active())openSource(path);};
  const appendRows=(target,contents,make,limit=20)=>{
    if(!contents.length)return;
    const list=e('ul','','rows');let count=limit;
    const more=button('Show more',()=>{
      const first=list.children.length;count+=limit;fill();
      list.children[first]?.querySelector('button,a,summary')?.focus();
    });
    function fill(){list.replaceChildren(...contents.slice(0,count).map(make));more.hidden=count>=contents.length;}
    target.append(list,more);fill();
  };
  const plainRow=text=>e('li',text,'suite-list-row');
  const fileRow=(path,label)=>{
    const li=e('li'),action=button('' ,()=>preview(path),'row suite-file-row');
    action.append(e('b',path),e('small',label));li.append(action);return li;
  };
  async function sourceGraph(at,update,observed=[],still=active){
    const paths=pathsAt(at), snap=await scan(at,supportsDependencySource,update,still);
    if(!active())return null;
    const graph=analyzeDependencies(paths,snap.sources,observed);
    return {paths,snap,graph,complete:!c.truncated&&snap.sources.length===snap.eligibleCount&&!graph.truncated&&!graph.skipped&&!graph.unresolved};
  }
  const scanStatus=(node,label='Reading pinned source')=>(done,total)=>{
    node.textContent=total?label+' ('+done+'/'+total+')…':'No eligible source files.';
  };
  const showCoverage=(f)=>!f.total?'No executable lines':
    (100*f.covered/f.total).toFixed(1)+'% · '+f.covered+'/'+f.total+' lines';

  function cycles(){
    page.append(info('See directed links inside each strongly connected group. Inferred imports and trace links are labeled separately.'));
    const news=status('Loading mapped links…');
    sourceGraph(frame,scanStatus(news),c.trace).then(result=>{
      if(!result||!active())return;
      const {snap,graph}=result;
      news.textContent=statusText(snap)+' '+graph.cycles.length+(graph.cycles.length===1?' circular group':' circular groups');
      if(!graph.cycles.length){page.append(info('No cycles were found in the mapped links. This does not rule out cycles elsewhere.'));return;}
      const area=e('div','','analysis-card cycle-card');
      const filter=dropdown('Cycle group',graph.cycles.map((group,i)=>[i,'Group '+(i+1)+' · '+group.length+' files']),0,value=>show(Number(value)));
      page.append(filter,area);
      function show(index){
        const {nodes,links,omitted}=cycleSubgraph(graph.cycles[index],graph.edges);
        area.replaceChildren(buildCycleSvg(nodes,links));
        if(omitted)area.append(info(omitted+' additional files in this group are listed below, but not drawn.'));
        appendRows(area,graph.cycles[index],(path)=>fileRow(path,(graph.cycles[index].indexOf(path)+1)+' · Open source'));
        const edgeTitle=e('h4','Directed links'), key=e('p','Solid: inferred. Dashed: observed only.','quiet');area.append(edgeTitle,key);
        const group=new Set(graph.cycles[index]);
        appendRows(area,graph.edges.filter(x=>group.has(x.from)&&group.has(x.to)),
          edge=>plainRow(edge.from+' → '+edge.to+' · '+(edge.observed?(edge.static?'inferred + observed':'observed'):'inferred')));
      }
      show(0);
    }).catch(()=>{if(active())news.textContent='Could not map circular dependencies.';});
  }

  function drift(){
    page.append(info('Compare static links between modules at a baseline and the selected replay commit. Runtime traces are not used in the diff.'));
    if(frame===0){page.append(info('Select a later replay commit to compare against a baseline.'));return;}
    const options=commits.slice(0,frame).map((x,i)=>[i,'#'+(i+1)+' · '+shaShort(x.sha)]);
    const news=read('Select a baseline.'), area=e('div','','analytics-output');let request=0;
    page.append(dropdown('Baseline commit',options,0,value=>void compare(Number(value))),news,area);
    async function compare(index){
      const run=++request;
      const still=()=>active()&&run===request;
      area.replaceChildren();
      try{
        const baseline=await sourceGraph(index,(done,total)=>{if(still())scanStatus(news,'Reading baseline')(done,total);},[],still);
        if(!baseline||!still())return;
        const current=await sourceGraph(frame,(done,total)=>{if(still())scanStatus(news,'Reading selected commit')(done,total);},[],still);
        if(!current||!still())return;
        const delta=compareArchitecture({...baseline.graph,complete:baseline.complete},{...current.graph,complete:current.complete});
        news.textContent='Baseline: '+baseline.snap.sources.length+'/'+baseline.snap.eligibleCount+' files read · selected: '+current.snap.sources.length+'/'+current.snap.eligibleCount+' read.';
        area.append(info(delta.complete?'Compare mapped relative imports; dynamic loads and aliases may still be absent.':'Partial scans: a link missing on one side is not a verified removal or addition.'));
        for(const [title,rows] of [['Newly mapped',delta.added],['Not mapped at selected commit',delta.removed],['Changed link counts',delta.changed]]){
          const section=e('details','','analysis-card');section.open=rows.length>0;
          section.append(e('summary',title+' · '+rows.length));
          appendRows(section,rows,x=>{
            const li=plainRow(x.from+' → '+x.to+' · '+(x.beforeFiles===undefined?'':x.beforeFiles+' → ')+x.files+' file links');
            if(x.examples?.length)li.append(e('small',x.examples.map(p=>p.from+' → '+p.to).join(' · '),'quiet'));
            return li;
          });area.append(section);
        }
      }catch{if(still())news.textContent='Could not compare these two commits.';}
    }
    void compare(0);
  }

  function unused(){
    page.append(info('Find reviewed source paths that the mapped imports cannot reach from known entry files. Candidates are not proven dead code.'));
    const field=e('label','Entry file paths (one per line; blank to infer)','trace-label');
    const input=e('textarea','','search suite-input');input.rows=3;input.placeholder='src/index.js';input.maxLength=6000;
    field.append(input);
    const news=read('Reading pinned source…'), output=e('div','','analytics-output');
    const apply=button('Check entry files',()=>draw());apply.disabled=true;
    page.append(field,apply,news,output);
    let result;
    function draw(){
      if(!result||!active())return;
      const roots=input.value.trim()?input.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean):undefined;
      const model=locateUnusedFiles(all,result.graph,{entrypoints:roots,complete:result.complete});
      output.replaceChildren(info(model.entrypoints.length?
        (model.inferred?'Inferred roots: ':'Selected roots: ')+model.entrypoints.join(', '):
        (roots?'None of those paths are present in this commit.':'No entry files were inferred. Add one or more known entry paths.')));
      if(roots&&model.entrypoints.length<new Set(roots).size)output.append(info('Some entered paths were not present in this commit.'));
      if(!model.complete)output.append(info('Partial mapping: unscanned files and indirect loads can hide real uses.'));
      output.append(info(model.examinedCount+' files examined · '+model.reachableCount+' reachable paths · '+model.candidates.length+' review candidates'));
      appendRows(output,model.candidates,item=>fileRow(item.path,item.incoming+' mapped incoming links'));
    }
    sourceGraph(frame,scanStatus(news),c.trace).then(value=>{
      if(!value||!active())return;result=value;apply.disabled=false;news.textContent=statusText(result.snap);draw();
    }).catch(()=>{if(active())news.textContent='Could not check reachability.';});
  }

  function coverage(){
    page.append(info('Load LCOV or Istanbul line coverage for this commit. The app does not run tests, upload the file, or verify which revision produced it.'));
    const selector=e('label','Coverage report','trace-label'), input=e('input');
    input.type='file';input.accept=supportedFormat;selector.append(input);
    const rootField=e('label','Report checkout root (optional)','trace-label'), root=e('input','','search suite-input');
    root.placeholder='/workspace/project';root.maxLength=4096;rootField.append(root);
    page.append(rootField,selector);
    const news=status('No coverage report attached to this commit.'), output=e('div','','analytics-output');
    page.append(output);
    let serial=0;
    const sha=commits[frame].sha;
    const clear=button('Remove report',()=>{
      ++serial;c.setCoverage(sha,null);input.value='';draw();
    });
    page.append(clear);
    function draw(){
      const report=confirmCoverage();output.replaceChildren();clear.hidden=!report;
      if(!report){news.textContent='No coverage report attached to this commit.';return;}
      news.textContent=report.matchedFiles+' matched files · '+report.unknownFiles+' without matched measurements'+
        (report.unmatchedRecords?' · '+report.unmatchedRecords+' unmatched records':'')+
        (report.ambiguousRecords?' · '+report.ambiguousRecords+' ambiguous records':'')+
        (report.conflictingFiles?' · '+report.conflictingFiles+' conflicting files':'')+
        (report.inferredRecords?' · '+report.inferredRecords+' suffix-mapped records':'')+'.';
      output.append(info(report.total?showCoverage(report)+' in the attached report.':'No executable line totals in the matched records.'));
      appendRows(output,[...report.rows].sort((a,b)=>(a.percent??101)-(b.percent??101)),row=>{
        const li=fileRow(row.path,showCoverage(row));
        const ratio=row.total?row.covered/row.total:null;
        li.firstChild.dataset.coverage=ratio===null?'unknown':ratio<0.6?'low':ratio<0.8?'medium':'high';
        return li;
      });
    }
    input.onchange=async()=>{
      const run=++serial,file=input.files[0];if(!file)return;
      try{
        if(file.size>MAX_COVERAGE_REPORT_SIZE)throw Error('Choose a report no larger than 4 MiB.');
        const sourceRoot=root.value.trim()||undefined;
        const raw=await file.text();
        if(!active()||run!==serial)return;
        const report=buildCoverageMap(raw,all,{sourceRoot});
        c.setCoverage(sha,report);draw();
      }catch(error){if(active()&&run===serial)news.textContent=error.message||'Could not read this report.';}
    };
    draw();
  }

  function branches(){
    page.append(info('Compare live public branch tips against the default branch. These comparisons do not change the selected replay commit.'));
    const news=status('Getting branch tips…');
    fetchJson('/api/branches?'+new URLSearchParams({repo})).then(result=>{
      if(!active())return;
      const {branches=[], defaultBranch, defaultHead}=result;
      news.textContent=branches.length+' branches · default '+defaultBranch+' @ '+shaShort(defaultHead)+
        (result.truncated?' · branch list capped':'')+(result.comparisonLimited?' · comparisons capped':'')+
        (result.defaultHeadFromReplay?' · default head from replay':'')+'.';
      if(!branches.length)return;
      appendRows(page,branches,item=>{
        const li=e('li','','analysis-card branch-card'), label=e('strong',item.name);
        const link=e('a','View on GitHub','glass');
        link.href=repoUrl.replace(/\/$/,'')+'/tree/'+item.name.split('/').map(encodeURIComponent).join('/');
        link.target='_blank';link.rel='noopener noreferrer';
        const lane=e('div','','branch-lane');lane.dataset.relation=item.relation;lane.setAttribute('aria-hidden','true');
        li.append(label,lane,info((branchRelation[item.relation]??'Not compared')+' · '+shaShort(item.sha)+
          (item.ahead==null||item.behind==null?'':' · '+item.ahead+' ahead / '+item.behind+' behind')+
          (item.mergeBase?' · merge base '+shaShort(item.mergeBase):'')+(item.protected?' · protected':'')),link);
        return li;
      });
    }).catch(error=>{if(active())news.textContent=error.message||'Branch comparisons are unavailable.';});
  }

  function debt(){
    page.append(info('Prioritize files using measured signals from this commit, not an AI score. Open a file to inspect the evidence.'));
    const news=status('Gathering pinned source and replay signals…'), area=e('div','','analytics-output');page.append(area);
    scan(frame,path=>supportsDependencySource(path)||complexityPath(path),scanStatus(news)).then(snap=>{
      if(!active())return;
      const graph=analyzeDependencies(all,snap.sources,c.trace);
      const complexity=snap.sources.map(({path,content})=>({path,...analyzeComplexity(path,content)}));
      const metrics={cycles:graph.cycles,complexity,churn:summarizeChurn(commits.slice(0,frame+1),{days:90}).rows,
        coverage:confirmCoverage()?.rows??[],bus:summarizeBusFactor(commits,frame).rows,
        unused:locateUnusedFiles(all,graph).candidates};
      const scored=debtSignals(all,metrics);
      news.textContent=statusText(snap)+' '+(confirmCoverage()?'includes attached coverage':'no attached coverage')+'.';
      if(!scored.length){area.append(info('No debt signals met the configured thresholds in this sample.'));return;}
      const unique=new Map(scored.flatMap(row=>row.signals).map(s=>[s.key,s.label]));
      const list=e('div');area.append(dropdown('Filter signals',[['all','All signals'],...unique],'all',value=>draw(value)),list);
      function draw(key){
        list.replaceChildren();
        const results=key==='all'?scored:scored.filter(r=>r.signals.some(s=>s.key===key));
        appendRows(list,results,row=>fileRow(row.path,'Priority '+row.score+' · '+row.signals.map(s=>s.label).join(' · ')));
      }
      draw('all');
    }).catch(()=>{if(active())news.textContent='Could not assemble the debt hub.';});
  }

  ({cycles,drift,unused,coverage,branches,debt}[name])?.();
}

function buildCycleSvg(nodes,links){
  const el=(tag,attrs={})=>{
    const item=document.createElementNS(ns,tag);
    for(const [key,value] of Object.entries(attrs))item.setAttribute(key,String(value));
    return item;
  };
  const svg=el('svg',{viewBox:'0 0 300 230',class:'cycle-map',role:'img','aria-label':'Directed graph of mapped files; full paths and edges are listed below'});
  const defs=el('defs'), marker=el('marker',{id:'cycle-tip',viewBox:'0 0 10 10',refX:'8',refY:'5',markerWidth:'6',markerHeight:'6',orient:'auto'});
  marker.append(el('path',{d:'M 0 0 L 10 5 L 0 10 z',fill:'#555'}));defs.append(marker);svg.append(defs);
  const points=new Map(nodes.map((path,i)=>{
    const a=i*2*Math.PI/nodes.length-Math.PI/2;
    return [path,[150+(nodes.length>1?Math.cos(a)*104:0),115+(nodes.length>1?Math.sin(a)*78:0)]];
  }));
  const back=new Set(links.map(x=>JSON.stringify([x.from,x.to])));
  for(const edge of links){
    const [x,y]=points.get(edge.from),[a,b]=points.get(edge.to);
    const delta=Math.hypot(a-x,b-y);
    let route;
    if(!delta)route='M '+(x-9)+' '+(y-10)+' C '+(x-39)+' '+(y-52)+' '+(x+39)+' '+(y-52)+' '+(x+9)+' '+(y-10);
    else{
      const dx=(a-x)/delta,dy=(b-y)/delta;
      const bend=back.has(JSON.stringify([edge.to,edge.from]))?18:0;
      route='M '+(x+13*dx)+' '+(y+13*dy)+' Q '+((a+x)/2-bend*dy)+' '+((b+y)/2+bend*dx)+' '+(a-16*dx)+' '+(b-16*dy);
    }
    const path=el('path',{d:route,class:edge.observed&&!edge.static?'cycle-edge observed':'cycle-edge','marker-end':'url(#cycle-tip)'});
    svg.append(path);
  }
  nodes.forEach((path,i)=>{
    const [x,y]=points.get(path);
    const group=el('g'), title=el('title'), label=el('text',{x,y,'dy':'.35em','text-anchor':'middle'});
    title.textContent=path;label.textContent=i+1;
    group.append(title,el('circle',{cx:x,cy:y,r:12}),label);svg.append(group);
  });
  return svg;
}
