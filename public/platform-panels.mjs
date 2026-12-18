import {analyzeDependencies,supportsDependencySource} from './dependency-analysis.mjs';
import {analyzeComplexity} from './complexity-analysis.mjs';
import {downloadVisualExport,makeVisualExport} from './visual-export.mjs';
import {isLicenseManifest,buildLicenseReport} from './license-check.mjs';
import {sizeGroups,treemap,validRepoPath} from './platform-models.mjs';
import {moduleOf} from './bus-factor.mjs';

export const platformLabels={exports:'Export visualization',sizes:'Bundle & asset sizes',licenses:'License & compliance',diff:'PR & diff overlay',offline:'Offline library'};
export const platformIcons={
  exports:'<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  sizes:'<path d="M3 3h18v18H3zM3 12h11m0-9v18m0-12h7M8 12v9"/>',
  licenses:'<path d="M6 3h12v15H6zM9 7h6m-6 4h6m-3 7-2 3m2-3 2 3"/>',
  diff:'<path d="M5 4v16m14-16v16M9 8h6m-3-3v6m-3 5h6"/>',
  offline:'<path d="M3 4h18v13H3zm5 9 3 2 5-6m-9 12h10"/>'
};
const supportedComplexity=path=>!/\.d\.(?:ts|mts|cts)$/i.test(path)&&/\.(?:[cm]?[jt]s|pyw?)$/i.test(path);
const bytes=n=>new Intl.NumberFormat('en',{maximumFractionDigits:1}).format(n>=1048576?n/1048576:n>=1024?n/1024:n)+' '+(n>=1048576?'MiB':n>=1024?'KiB':'B');
const svgNS='http://www.w3.org/2000/svg';
function svgNode(tag,attrs={}){
  const node=document.createElementNS(svgNS,tag);
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,String(value));
  return node;
}
export function renderPlatform(view,page,c){
  const {element:e,button,dropdown,active,all,scan,mark,openSource,commit,repo}=c;
  const text=t=>e('p',t,'quiet');
  const status=t=>{const node=text(t);node.setAttribute('role','status');page.append(node);return node;};
  const ticker=(news,label)=>(done,total)=>{news.textContent=total?label+' ('+done+'/'+total+')…':'No eligible files in this snapshot.';};
  const pathRow=(path,copy,action)=>{const li=e('li'),item=action?button('',action,'row suite-file-row'):e('div','','row suite-file-row');
    item.append(e('b',path),e('small',copy));li.append(item);return li;};
  function list(host,items,draw,batch=18){
    const rows=e('ul','','rows');let n=batch;
    const more=button('Show more',()=>{const first=rows.children.length;n+=batch;fill();rows.children[first]?.querySelector('button')?.focus();});
    function fill(){rows.replaceChildren(...items.slice(0,n).map(draw));more.hidden=n>=items.length;}
    host.append(rows,more);fill();
  }
  const formField=(label,placeholder,maximum=280)=>{
    const wrapper=e('label',label,'trace-label'), field=e('input','','search suite-input');
    field.type='text';field.maxLength=maximum;field.placeholder=placeholder;field.spellcheck=false;
    wrapper.append(field);return {wrapper,field};
  };

  function exports(){
    page.append(text('Download the selected snapshot as SVG, high-resolution PNG or PDF. Dependency and complexity exports are built from readable, sampled files.'));
    let kind=c.exportKind, format='svg';
    const result=status('Choose a visualization and file format.');
    const controls=e('div','','platform-controls');
    const send=button('Download visualization',async()=>{
      send.disabled=true;send.setAttribute('aria-busy','true');
      const title=repo+' · '+({architecture:'Architecture',dependencies:'Dependencies',complexity:'Complexity'}[kind]);
      const model={kind,title,subtitle:'Commit '+commit.sha.slice(0,8),paths:all,selected:c.selected};
      try{
        if(kind==='dependencies'){
          const sampled=await scan(supportsDependencySource,ticker(result,'Reading import sources'));
          if(!active())return;
          const g=analyzeDependencies(all,sampled.sources,c.trace);
          model.edges=g.edges;
          model.subtitle+=' · '+sampled.sources.length+'/'+sampled.eligibleCount+' eligible files read';
        }
        if(kind==='complexity'){
          const sampled=await scan(supportedComplexity,ticker(result,'Scoring source files'));
          if(!active())return;
          model.rows=sampled.sources.map(({path,content})=>({path,...analyzeComplexity(path,content)}))
            .filter(x=>x.status==='analyzed'&&x.functionCount>0).sort((a,b)=>b.score-a.score||a.path.localeCompare(b.path));
          model.subtitle+=' · '+sampled.sources.length+'/'+sampled.eligibleCount+' eligible files read';
        }
        const graphic=makeVisualExport(model);
        if(!active())return;
        await downloadVisualExport(graphic,format,{filename:repo.replace('/','-')+'-'+commit.sha.slice(0,8)+'-'+kind});
        if(active())result.textContent=format.toUpperCase()+' download started'+
          (graphic.truncated?' · drawing capped at '+graphic.shown+' of '+graphic.total+' entries':'')+'.';
      }catch{if(active())result.textContent='Could not create this export. Try SVG if raster rendering is unavailable.';}
      finally{if(active()){send.disabled=false;send.removeAttribute('aria-busy');}}
    });
    controls.append(dropdown('Export view',[['architecture','Architecture diagram'],['dependencies','Dependency graph'],['complexity','Complexity heatmap']],kind,v=>{kind=v;}),
      dropdown('File format',[['svg','SVG'],['png','PNG (high resolution)'],['pdf','PDF']],format,v=>{format=v;}),
      send,button('Copy this view link',c.share));
    page.append(controls);
  }

  function sizes(){
    page.append(text('Area represents bytes stored in Git, not installed dependencies, shipping bundles, or Git LFS downloads. Vendor mode includes only files tracked in vendor directories.'));
    const news=status('Reading exact Git blob sizes…'), output=e('div','','analytics-output');
    let scope='modules', data;
    page.append(dropdown('Size grouping',[['modules','Module totals'],['files','Largest files'],['assets','Static assets'],['vendor','Vendored files']],
      scope,v=>{scope=v;draw();}),output);
    function draw(){
      if(!data||!active())return;
      const rows=sizeGroups(data.files,scope), cells=treemap(rows);
      output.replaceChildren();
      if(!rows.length){output.append(text('No tracked files match this grouping.'));return;}
      const svg=svgNode('svg',{viewBox:'0 0 720 370',class:'size-map',role:'img','aria-label':'Git blob sizes by area. Exact quantities are listed below.'});
      const colors=['#d9eafa','#ecf3eb','#f9e8d1','#e9e4f2','#f7e0e4','#e1efee'];
      cells.forEach((tile,i)=>{
        const group=svgNode('g'),name=svgNode('title');
        name.textContent=tile.path+' · '+bytes(tile.bytes);
        group.append(name,svgNode('rect',{x:tile.x+1,y:tile.y+1,width:Math.max(0,tile.w-2),height:Math.max(0,tile.h-2),rx:4,fill:colors[i%colors.length]}));
        const label=svgNode('text',{x:tile.x+7,y:tile.y+19,class:'size-map-label'});
        if(tile.w>=75&&tile.h>=28){
          const cap=Math.max(5,Math.floor((tile.w-12)/7));label.textContent=tile.path.length>cap?tile.path.slice(0,cap-1)+'…':tile.path;group.append(label);
        }
        svg.append(group);
      });
      output.append(svg);
      list(output,rows,item=>pathRow(item.path,bytes(item.bytes)+' · '+item.files+' '+(item.files===1?'file':'files'),
        ()=>scope==='modules'?c.focusModule(item.path):openSource(item.path)));
    }
    c.getSizes(commit.sha).then(value=>{
      if(!active())return;
      data=value;news.textContent=bytes(value.totalBytes)+' across '+value.totalFiles+' tracked files'+
        (value.truncated?' · showing the largest '+value.files.length:'')+(value.unavailable?' · '+value.unavailable+' entries unreadable':'')+'.';
      draw();
    }).catch(()=>{
      if(active())news.textContent='Exact size maps require an online replay.';
    });
  }

  function licenses(){
    page.append(text('Compare declared license evidence from manifests. Review flags are not a legal determination; unknown means the manifest did not provide enough evidence.'));
    const news=status('Reading package manifests…'), area=e('div','','analytics-output');page.append(area);
    scan(isLicenseManifest,ticker(news,'Reading package metadata')).then(snapshot=>{
      if(!active())return;
      const result=buildLicenseReport(snapshot.sources,{paths:all});
      const {counts}=result;news.textContent=counts.review+' to review · '+counts.missing+' missing declarations · '+counts.unknown+' unknown · '+counts.declared+' declared'+
        (result.truncated?' · report capped':'')+'.';
      const details=e('div','','analysis-card'),search=e('div');
      details.hidden=true;area.append(c.sharedDropdown('License status',[['all','All'],['review','Needs review'],['missing','Missing declaration'],['unknown','Unknown'],['declared','Declared']], 'all',v=>draw(v),'license'),search,details);
      const marks=result.packages.filter(x=>x.status==='review'||x.status==='missing').flatMap(item=>
        item.manifests.map(path=>({path,kind:'license'})).concat(item.modules.map(path=>({path:path==='(root)'?'':path,kind:'license'}))));
      mark(marks);
      function draw(filter){
        search.replaceChildren();const entries=filter==='all'?result.packages:result.packages.filter(x=>x.status===filter);
        if(!entries.length){search.append(text('No packages match this report filter.'));return;}
        list(search,entries,item=>pathRow(item.name+(item.version?'@'+item.version:''),item.status+' · '+(item.license||item.reason||'No license evidence'),()=>{
          details.hidden=false;details.replaceChildren(e('h4',item.name),text(item.reason||item.license||'No license evidence available.'),text('Modules: '+item.modules.join(', ')));
          list(details,item.manifests,path=>pathRow(path,'Open manifest',()=>openSource(path)));
        }));
      }
      draw('all');
    }).catch(()=>{if(active())news.textContent='Could not read license evidence.';});
  }
  function diff(){
    page.append(text('Overlay a public pull request or two refs from this repository. Ghost nodes and dashed red links show removals; green links show mapped additions.'));
    const pr=formField('Pull request URL','https://github.com/owner/repo/pull/123');
    const base=formField('Base ref','main'), head=formField('Head ref','feature/diagram');
    if(c.diffPreset?.pr)pr.field.value=c.diffPreset.pr;
    else if(c.diffPreset?.head){base.field.value=c.diffPreset.base;head.field.value=c.diffPreset.head;}
    const news=status('Enter a PR URL, or enter both refs.'), listArea=e('div','','analytics-output');
    const form=e('form','','platform-controls'),go=e('button','Compare','glass');go.type='submit';
    const reset=button('Clear overlay',()=>{c.rememberDiff({});c.setOverlay([],[]);listArea.replaceChildren();news.textContent='Overlay cleared.';});reset.hidden=true;
    form.append(pr.wrapper,base.wrapper,head.wrapper,go,reset);
    page.append(form,listArea);
    form.onsubmit=async event=>{
      event.preventDefault();if(go.disabled)return;
      const pullRequest=pr.field.value.trim(), before=base.field.value.trim(), after=head.field.value.trim();
      if(!pullRequest&&(!before||!after)){news.textContent='Enter a PR URL, or enter both refs.';return;}
      if(pullRequest&&(before||after)){news.textContent='Use a PR URL or two refs, not both.';return;}
      go.disabled=reset.disabled=true;news.textContent='Comparing pinned revisions…';
      try{
        const model=await c.getDiff(pullRequest?{pr:pullRequest}:{base:before,head:after});
        if(!active())return;
        const evidence=model.evidence;
        c.rememberDiff(model.pullRequest?{dfPr:'https://github.com/'+repo+'/pull/'+model.pullRequest}:
          {dfBase:model.base,dfHead:model.head});
        const marks=[],overlay=[];
        for(const f of model.files??[]){
          if(f.status==='deleted'&&validRepoPath(f.path)){marks.push({path:f.path,kind:'removed'});overlay.push(f.path);}
          else if(validRepoPath(f.path)){marks.push({path:f.path,kind:f.status==='added'?'added':'modified'});overlay.push(f.path);}
          if(validRepoPath(f.previousPath)){marks.push({path:f.previousPath,kind:'removed'});overlay.push(f.previousPath);}
        }
        c.setOverlay(marks,overlay,changedImportLinks(evidence,[...all,...overlay]));
        const counts=bucketCounts(model.files??[]);
        news.textContent='+'+counts.added+' added · '+counts.modified+' modified or renamed · −'+counts.deleted+' deleted'+
          (model.truncated?' · file list capped':'')+'. Overlaid on the imported snapshot.';
        listArea.replaceChildren(text('Base '+String(model.base??'').slice(0,9)+' → Head '+String(model.head??'').slice(0,9)));
        list(listArea,model.files??[],f=>pathRow(f.path,f.status+(f.previousPath?' · from '+f.previousPath:''),all.includes(f.path)?()=>openSource(f.path):null));
        const heading=e('h4','Import edge changes');listArea.append(heading);
        if(!evidence)listArea.append(text('Pinned source evidence was unavailable, so import edge changes are unknown.'));
        else{
          listArea.append(text(evidence.checkedFiles+' touched source files examined'+(evidence.complete?'':' · partial evidence')+'.'));
          const edgeRows=[...(evidence.added??[]).map(x=>({...x,state:'Added'})),...(evidence.removed??[]).map(x=>({...x,state:'Removed'}))];
          if(!edgeRows.length)listArea.append(text('No changed imports were found in the available source evidence.'));
          list(listArea,edgeRows,x=>pathRow(x.from+' → '+x.to,x.state+' import',all.includes(x.from)?()=>openSource(x.from):null));
        }
        reset.hidden=false;
      }catch(error){if(active())news.textContent=error.message||'Comparison failed; no overlay changes applied.';}
      finally{if(active())go.disabled=reset.disabled=false;}
    };
    if(c.diffPreset?.head||c.diffPreset?.pr)form.requestSubmit();
  }
  function offline(){
    page.append(text('Save this public replay explicitly to this browser. Only a bounded selection of safe text files at the selected commit is included; live GitHub features still need a connection.'));
    const news=status('Reading this browser’s offline library…'), saved=e('div','','analytics-output');
    const pin=button('Save this replay offline',async()=>{
      pin.disabled=true;
      try{
        const count=await c.saveOffline(ticker(news,'Saving safe file snapshots'));
        if(active())await fill('Replay saved with '+count+' source files.');
      }catch(error){if(active())news.textContent=error.message||'Could not save this replay.';}
      finally{if(active())pin.disabled=false;}
    });
    const install=button('Install app',()=>c.install());install.hidden=!c.canInstall;
    page.append(pin,install,saved);
    async function fill(message){
      try{
        const rows=await c.listOffline();
        if(!active())return;
        news.textContent=message||rows.length+' saved '+(rows.length===1?'replay':'replays')+'.';
        saved.replaceChildren();
        for(const item of rows){
          const card=e('div','','analysis-card'),controls=e('div','','jump');
          const open=button('Open saved replay',()=>c.openSaved(item.repo));
          const remove=button('Remove saved replay',async()=>{
            remove.disabled=true;try{await c.removeSaved(item.repo);await fill('Saved replay removed.');}
            catch{if(active()){remove.disabled=false;news.textContent='Could not remove saved replay.';}}
          });
          card.append(e('strong',item.repo),text(item.fileCount+' saved source files · '+item.head.slice(0,8)),controls);
          controls.append(open,remove);saved.append(card);
        }
      }catch{if(active())news.textContent='Offline storage is unavailable in this browser.';}
    }
    void fill();
  }
  ({exports,sizes,licenses,diff,offline}[view])?.();
}
function bucketCounts(rows){
  const out={added:0,modified:0,deleted:0};
  for(const row of rows)out[row.status==='renamed'?'modified':row.status]=(out[row.status==='renamed'?'modified':row.status]??0)+1;
  return out;
}

function changedImportLinks(evidence,paths){
  const known=new Set(paths), projected=[];
  for(const [kind,changes] of [['added',evidence?.added],['removed',evidence?.removed]]){
    for(const edge of changes??[]){
      if(!known.has(edge.from)||!/^\.\.?\//.test(edge.to)||projected.length>=24)continue;
      const parts=edge.from.split('/').slice(0,-1);
      let valid=true;
      for(const part of edge.to.split('/')){
        if(!part||part==='.')continue;
        if(part==='..'){if(!parts.length){valid=false;break;}parts.pop();}
        else parts.push(part);
      }
      if(!valid)continue;
      const stem=parts.join('/'), targets=known.has(stem)?[stem]:
        ['.js','.mjs','.cjs','.jsx','.ts','.tsx','/index.js','/index.ts'].map(ext=>stem+ext).filter(path=>known.has(path));
      if(targets.length===1)projected.push({from:edge.from,to:targets[0],kind});
    }
  }
  return projected;
}
