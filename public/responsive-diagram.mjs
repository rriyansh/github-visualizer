import {decorateInsight} from './insight-marks.mjs';
import {analyzeInWorker} from './pro-worker-client.mjs';
import {layoutGraph} from './graph.mjs';
import {arrowGlyph,connectorPath} from './diagram-arrow.mjs';

export function planDiagram(repo,paths,width,height=Infinity){
  const tree=layoutGraph(repo,paths);
  const cols=Math.max(1,Math.floor((width-16)/112));
  const rowSpace=82,chartHeight=tree.rows.length*rowSpace+20;
  const compact=tree.root.span<=cols&&tree.rows.length<=9&&chartHeight<=height;
  if(compact)return {tree,cols,compact,chartHeight,rowSpace,groups:[]};
  const groups=[], pending=[tree.root];
  const size=Math.max(1,cols*3);
  while(pending.length){
    const node=pending.pop();
    for(let i=0;i<node.children.length;i+=size)groups.push({node,from:i,children:node.children.slice(i,i+size)});
    for(let i=node.children.length-1;i>=0;i--)if(node.children[i].children.length)pending.push(node.children[i]);
  }
  return {tree,cols,compact,chartHeight,rowSpace,groups};
}

export function createGraph(container,{onSelect}={}){
  const doc=container.ownerDocument;
  const make=(tag,cls,text)=>{
    const node=doc.createElement(tag);node.className=cls||'';
    if(text)node.textContent=text;return node;
  };
  const svg=(tag)=>doc.createElementNS('http://www.w3.org/2000/svg',tag);
  const viewport=make('section','fitted-diagram');
  viewport.tabIndex=0;viewport.setAttribute('aria-label','Repository diagram, scroll vertically to browse');
  const body=make('div','fitted-diagram-body');
  const more=make('button','glass fitted-more','Show more branches');more.type='button';
  const reset=make('button','glass fitted-reset','Reset');reset.type='button';reset.title='Return to the top of the diagram';
  reset.onclick=()=>viewport.scrollTo({top:0,behavior:behavior()});
  viewport.append(body,more);container.replaceChildren(viewport,reset);
  const reduced=()=>doc.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const behavior=()=>reduced()?'instant':'smooth';
  const nodes=new Map(), groupElements=new Map();
  let marks=new Map(), comparisonLinks=[], comparisonLayer;
  let repo,source,selected='',plan,count=0,width=0,height=0,queued=0,scale=1,measuredWidth=0,measuredHeight=0;
  let version=0,layoutRequest=null,pendingFocus='',virtual=null,scrollFrame=0,destroyed=false;
  function register(node,element){
    if(!nodes.has(node.path))nodes.set(node.path,element);
    if(selected&&node.path===selected)element.setAttribute('aria-current','true');
  }
  function button(node,isHeading=false){
    const click=!isHeading&&(node.kind==='file'||node.kind==='folder'&&!plan.compact);
    const element=make(click?'button':'div','fitted-node fitted-node-'+node.kind,node.kind==='root'?repo:node.name);
    element.title=node.kind==='root'?repo:node.path;
    element.dataset.insightPath=node.path;
    decorateInsight(element,marks.get(node.path));
    if(click){
      element.type='button';element.dataset.path=node.path;
      element.setAttribute('aria-label',(node.kind==='folder'?'Open folder ':'Open file ')+node.path);
      element.onclick=()=>node.kind==='file'?onSelect?.(node.path):showFolder(node.path);
    }
    if(isHeading&&node.kind!=='root')element.textContent=node.path;
    if(!isHeading||node.kind==='root')register(node,element);
    return element;
  }
  function edgeLayer(view){
    const image=svg('svg');image.setAttribute('viewBox',view);image.setAttribute('preserveAspectRatio','none');image.setAttribute('aria-hidden','true');
    image.classList.add('fitted-arrows');return image;
  }
  function path(image,value,nodePath){
    const line=svg('path');line.setAttribute('d',value);line.setAttribute('vector-effect','non-scaling-stroke');line.dataset.edgePath=nodePath;setEdgeMark(line);image.append(line);
  }
  function setEdgeMark(edge){
    const kind=marks.get(edge.dataset.edgePath);
    if(['added','modified','removed'].includes(kind))edge.dataset.edgeInsight=kind;
    else delete edge.dataset.edgeInsight;
  }
  function down(image,x,y,width=18){image.append(arrowGlyph(doc,{x,y,width}));}
  function paintCompact(){
    const stage=make('div','fitted-compact');
    stage.style.height=plan.chartHeight+'px';
    const chartWidth=Math.max(1,viewport.clientWidth-12);
    const leafCount=plan.tree.root.span;
    const slot=Math.min(162,(chartWidth-16)/Math.max(1,leafCount));
    const nx=node=>chartWidth/2+node.x*slot/132;
    const ny=node=>28+node.y/100*plan.rowSpace;
    const image=edgeLayer('0 0 '+chartWidth+' '+plan.chartHeight);
    for(const row of plan.tree.rows)for(const node of row){
      if(!node.parent)continue;
      const x=nx(node),tip=ny(node)-24,px=nx(node.parent),py=ny(node.parent)+24;
      path(image,connectorPath(px,py,x,tip-12),node.path);down(image,x,tip);
    }
    stage.append(image);
    for(const row of plan.tree.rows)for(const node of row){
      const element=button(node);
      element.style.left=(nx(node)/chartWidth*100)+'%';
      element.style.top=ny(node)+'px';
      element.style.width=Math.max(70,slot-12)+'px';
      stage.append(element);
    }
    body.append(stage);more.hidden=true;
  }
  function group(item){
    const section=make('section','fitted-group');
    section.setAttribute('aria-label',item.node.path||repo);
    const header=button(item.node,true);
    if(item.from)header.append(make('small','','continued'));
    section.append(header);
    if(!groupElements.has(item.node.path))groupElements.set(item.node.path,section);
    for(let i=0;i<item.children.length;i+=plan.cols){
      const children=item.children.slice(i,i+plan.cols);
      const row=make('div','fitted-node-row');
      row.style.gridTemplateColumns='repeat('+children.length+', minmax(0, 1fr))';
      const arrows=edgeLayer('0 0 1000 47');arrows.classList.add('fitted-row-arrows');
      const xScale=1000/Math.max(1,Math.min(width-12,1088)-8);
      children.forEach((node,index)=>{
        const x=(index+.5)*1000/children.length;
        path(arrows,connectorPath(500,5,x,32,8*xScale),node.path);down(arrows,x,44,18*xScale);
        row.append(button(node));
      });
      section.append(arrows,row);
    }
    return section;
  }
  function drawComparisonLinks(){
    comparisonLayer?.remove();comparisonLayer=undefined;
    if(!comparisonLinks.length)return;
    const rect=body.getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    const layer=svg('svg');layer.classList.add('comparison-import-links');
    layer.setAttribute('aria-hidden','true');layer.setAttribute('viewBox','0 0 '+(rect.width/scale)+' '+(rect.height/scale));
    const point=element=>{
      const box=element.getBoundingClientRect();
      return [(box.left+box.width/2-rect.left)/scale,(box.top+box.height/2-rect.top)/scale];
    };
    let drawn=0;
    for(const edge of comparisonLinks){
      const from=nodes.get(edge.from),to=nodes.get(edge.to);if(!from||!to||from===to)continue;
      const [x,y]=point(from),[a,b]=point(to);
      const path=svg('path');path.setAttribute('d','M '+x+' '+y+' Q '+((x+a)/2+25)+' '+((y+b)/2-16)+' '+a+' '+b);
      path.dataset.importChange=edge.kind;layer.append(path);drawn++;
    }
    if(drawn){body.append(layer);comparisonLayer=layer;}
  }
  function append(){
    if(!plan||plan.compact||virtual)return;
    const fragment=doc.createDocumentFragment();
    for(const item of plan.groups.slice(count,count+6))fragment.append(group(item));
    count=Math.min(plan.groups.length,count+6);body.append(fragment);more.hidden=count>=plan.groups.length;drawComparisonLinks();
  }
  function makeVirtual(){
    const offsets=[0];
    for(const item of plan.groups)offsets.push(offsets.at(-1)+72+88*Math.ceil(item.children.length/plan.cols));
    virtual={offsets,start:-1,end:-1,sections:new Map()};more.hidden=true;
  }
  function drawWindow(force=false){
    if(!virtual)return;
    const {offsets}=virtual;
    const top=viewport.scrollTop/scale,bottom=(viewport.scrollTop+viewport.clientHeight)/scale;
    if(!force&&virtual.start>=0&&(virtual.start===0||top>offsets[virtual.start]+165)&&
      (virtual.end===plan.groups.length||bottom<offsets[virtual.end]-165))return;
    const index=y=>{
      let lo=0,hi=offsets.length-1;
      while(lo<hi){const m=(lo+hi+1)>>>1;if(offsets[m]<=y)lo=m;else hi=m-1;}
      return lo;
    };
    const start=Math.min(plan.groups.length-1,index(Math.max(0,viewport.scrollTop/scale-380)));
    const end=Math.min(plan.groups.length,index((viewport.scrollTop+viewport.clientHeight)/scale+460)+1);
    if(!force&&virtual.start===start&&virtual.end===end)return;
    const active=doc.activeElement?.dataset?.path;
    virtual.start=start;virtual.end=end;nodes.clear();groupElements.clear();
    const above=make('div','fitted-spacer'),below=make('div','fitted-spacer');
    above.setAttribute('aria-hidden','true');below.setAttribute('aria-hidden','true');
    above.style.height=offsets[start]+'px';below.style.height=(offsets.at(-1)-offsets[end])+'px';
    const parts=[above],previous=virtual.sections,next=new Map();
    for(let i=start;i<end;i++){
      const item=plan.groups[i];let section=previous.get(i);
      if(section){
        if(!groupElements.has(item.node.path))groupElements.set(item.node.path,section);
        for(const el of section.querySelectorAll('[data-path]')){
          nodes.set(el.dataset.path,el);
          if(el.dataset.path===selected)el.setAttribute('aria-current','true');else el.removeAttribute('aria-current');
        }
      }else{
        section=group(item);section.classList.add('fitted-virtual-group');
        section.style.height=(offsets[i+1]-offsets[i])+'px';
      }
      parts.push(section);next.set(i,section);
    }
    virtual.sections=next;body.replaceChildren(...parts,below);
    if(active&&nodes.has(active))nodes.get(active).focus({preventScroll:true});
    drawComparisonLinks();
  }
  function followScroll(){
    if(!virtual||scrollFrame)return;
    scrollFrame=doc.defaultView.requestAnimationFrame(()=>{scrollFrame=0;drawWindow();});
  }
  viewport.addEventListener('scroll',followScroll,{passive:true});
  function jumpWindow(index){
    if(!virtual||index<0)return;
    viewport.scrollTop=virtual.offsets[index]*scale;drawWindow();
  }
  const observer=new doc.defaultView.IntersectionObserver(entries=>{if(entries.some(x=>x.isIntersecting))append();},{root:viewport,rootMargin:'140px'});
  observer.observe(more);more.onclick=append;
  function showFolder(pathValue){
    if(!plan||plan.compact)return;
    const i=plan.groups.findIndex(item=>item.node.path===pathValue);
    if(i<0)return;
    if(virtual)jumpWindow(i);else while(count<=i)append();
    const section=groupElements.get(pathValue);
    if(section)viewport.scrollTo({top:viewport.scrollTop+section.getBoundingClientRect().top-viewport.getBoundingClientRect().top-8,behavior:behavior()});
  }
  function focus(pathValue){
    if(!pathValue)return false;
    if(!plan||layoutRequest){pendingFocus=pathValue;return false;}
    const i=plan.groups.findIndex(item=>item.children.some(node=>node.path===pathValue));
    if(i>=0){if(virtual&&!nodes.has(pathValue))jumpWindow(i);else if(!virtual)while(count<=i)append();}
    const element=nodes.get(pathValue);
    if(!element)return false;
    const boundary=viewport.getBoundingClientRect(),rect=element.getBoundingClientRect();
    if(rect.top<boundary.top||rect.bottom>boundary.bottom-45){
      viewport.scrollTo({top:Math.max(0,viewport.scrollTop+rect.top-boundary.top-10),behavior:behavior()});
    }
    return true;
  }
  function redraw(resetView=false){
    const w=viewport.clientWidth,h=viewport.clientHeight;
    if(!repo||w<1||h<1)return;
    const keep=viewport.scrollTop;
    measuredWidth=w;measuredHeight=h;width=Math.max(1,w/scale);height=h/scale;body.style.zoom=scale;
    const key=++version;
    layoutRequest?.abort();layoutRequest=null;
    const apply=next=>{
      if(key!==version||destroyed)return;
      layoutRequest=null;plan=next;virtual=null;nodes.clear();groupElements.clear();body.replaceChildren();count=0;
      if(plan.compact)paintCompact();
      else if(plan.groups.length>=120){makeVirtual();viewport.scrollTop=resetView?0:keep;drawWindow(true);}
      else if(plan.groups.length)append();
      else{body.append(button(plan.tree.root,true));more.hidden=true;}
      viewport.scrollTop=resetView?0:keep;drawComparisonLinks();
      if(pendingFocus){const target=pendingFocus;pendingFocus='';focus(target);}
    };
    if(source.length<=240){apply(planDiagram(repo,source,width,Math.max(1,height-52)));return;}
    layoutRequest=new AbortController();
    if(!plan){
      const status=make('p','quiet','Laying out repository…');status.setAttribute('role','status');
      body.replaceChildren(status);more.hidden=true;
    }
    analyzeInWorker('layout',{repo,paths:source,width,height:Math.max(1,height-52)},
      {signal:layoutRequest.signal,timeout:12000}).then(apply,()=>{
        if(key!==version||destroyed)return;
        layoutRequest=null;
        if(source.length<=600){apply(planDiagram(repo,source,width,Math.max(1,height-52)));return;}
        nodes.clear();groupElements.clear();virtual=null;plan=null;more.hidden=true;
        const status=make('p','quiet','The diagram worker could not finish. Try File Tree or reload the repository.');
        status.setAttribute('role','status');body.replaceChildren(status);
      });
  }
  const resize=new doc.defaultView.ResizeObserver(()=>{
    if(queued)return;
    queued=doc.defaultView.requestAnimationFrame(()=>{
      queued=0;if(viewport.clientWidth!==measuredWidth||viewport.clientHeight!==measuredHeight)redraw();
    });
  });
  resize.observe(viewport);
  body.addEventListener('keydown',event=>{
    const current=event.target.closest('button[data-path]');
    if(!current||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    const items=[...body.querySelectorAll('button[data-path]')];
    let next;
    if(event.key==='Home')next=items[0];
    else if(event.key==='End')next=items.at(-1);
    else{
      const start=current.getBoundingClientRect(), horizontal=/Left|Right/.test(event.key);
      const sign=/Left|Up/.test(event.key)?-1:1;
      let score=Infinity;
      for(const item of items){
        if(item===current)continue;
        const box=item.getBoundingClientRect(),dx=(box.left+box.right-start.left-start.right)/2,
          dy=(box.top+box.bottom-start.top-start.bottom)/2;
        const advance=(horizontal?dx:dy)*sign, cross=Math.abs(horizontal?dy:dx);
        if(advance<=3)continue;
        const cost=advance+cross*2;
        if(cost<score){score=cost;next=item;}
      }
    }
    if(next){event.preventDefault();next.focus();}
  });
  let signature='';
  return {
    render({repo:nextRepo,paths,selected:next}={}){
      const nextPaths=paths||[],key=JSON.stringify(nextPaths);
      const changed=nextRepo!==repo||signature!==key;
      const resetView=nextRepo!==repo;
      nodes.get(selected)?.removeAttribute('aria-current');
      repo=nextRepo;source=nextPaths;selected=next||'';signature=key;
      if(changed||!plan&&!layoutRequest)redraw(resetView);
      if(selected)nodes.get(selected)?.setAttribute('aria-current','true');
    },
    focus,
    setComparisonLinks(next){if(next!==comparisonLinks){comparisonLinks=next;drawComparisonLinks();}},
    setZoom(value){if(value!==scale){scale=value;redraw();}},
    setInsights(next){
      if(next===marks)return;
      marks=next;
      for(const element of body.querySelectorAll('[data-insight-path]'))
        decorateInsight(element,marks.get(element.dataset.insightPath));
      for(const edge of body.querySelectorAll('[data-edge-path]'))setEdgeMark(edge);
    },
    destroy(){destroyed=true;layoutRequest?.abort();observer.disconnect();resize.disconnect();
      if(queued)doc.defaultView.cancelAnimationFrame(queued);if(scrollFrame)doc.defaultView.cancelAnimationFrame(scrollFrame);
      viewport.remove();reset.remove();}
  };
}
