import {decorateInsight} from './insight-marks.mjs';
import {layoutGraph} from './graph.mjs';
import {arrowGlyph} from './diagram-arrow.mjs';

export function listStructure(paths, open = null) {
  const {root}=layoutGraph('',paths);
  function siblings(children,depth,trail) {
    return children.map((node,i)=>({node,depth,trail,next:i<children.length-1})).reverse();
  }
  const pending=siblings(root.children,0,[]);
  const rows=[];
  while(pending.length){
    const item=pending.pop();
    rows.push(item);
    if(!open||open.has(item.node.path)){
      const trail=item.next?[...item.trail,item.depth]:item.trail;
      for(const child of siblings(item.node.children,item.depth+1,trail))pending.push(child);
    }
  }
  return rows;
}

export function createStructure(container,selectFile){
  const doc=container.ownerDocument;let mode='flow',paths=[],key='',selected='',rows=[],drawn=0;
  const list=doc.createElement('ol'), more=doc.createElement('button'), open=new Set();
  const titles=new Map(), start=doc.createElement('p'), hint=doc.createElement('p'), legend=doc.createElement('p');
  start.className='flow-start';start.textContent='Root';
  legend.className='flow-key';legend.textContent='Root → folder → file · arrows show containment';
  hint.className='sr';hint.id='file-tree-help';hint.textContent='Use Up and Down to move between entries, Right to open a folder and Left to close it or move to its parent.';
  list.className='structure-list';more.type='button';more.className='glass structure-more';more.textContent='Show more files';
  container.append(legend,start,hint,list,more);
  const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
    if(entries.some(entry=>entry.isIntersecting)) appendPage();
  },{root:container,rootMargin:'120px'}):null;
  observer?.observe(more);
  const prefix=(row,node)=>{
    const badge=doc.createElement('span');
    badge.className='structure-glyph';
    badge.setAttribute('aria-hidden','true');
    const icons={
      folder:'<path d="M3 7.5V6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
      file:'<path d="M7 3h7l4 4v14H7zM14 3v5h4M9 12h7M9 16h7"/>'
    };
    badge.innerHTML='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+icons[node.kind]+'</svg>';
    row.append(badge);
  };
  let marks=new Map();
  function appendPage(){
    const fragment=doc.createDocumentFragment();
    for(const {node,depth,trail,next} of rows.slice(drawn,drawn+80)){
      const item=doc.createElement('li');item.className='structure-item';item.style.setProperty('--depth',String(Math.min(depth,8)));
      item.dataset.next=String(next);
      for(const railDepth of trail.filter(value=>value<Math.min(depth,8))){
        const rail=doc.createElement('i');rail.className='structure-rail';rail.setAttribute('aria-hidden','true');
        rail.style.setProperty('--lane',String(railDepth));item.append(rail);
      }
      const branch=doc.createElement('i');branch.className='structure-branch';branch.setAttribute('aria-hidden','true');
      if(mode==='flow')branch.append(arrowGlyph(doc,{horizontal:true,width:18,height:24}));
      item.append(branch);
      const interactive=mode==='tree'||node.kind==='file';
      const row=doc.createElement(interactive?'button':'div');row.className='structure-node';row.dataset.kind=node.kind;
      if(interactive){
        row.type='button';
        row.onclick=()=>{
          if(node.kind==='file'){selectFile(node.path);return;}
          if(open.has(node.path))open.delete(node.path);else open.add(node.path);
          redraw(Math.max(80,drawn));titles.get(node.path)?.focus({preventScroll:true});
        };
        if(node.kind==='folder')row.setAttribute('aria-expanded',String(open.has(node.path)));
      }
      row.title=node.path;row.dataset.path=node.path;decorateInsight(row,marks.get(node.path));
      if(mode==='tree'){
        const disclosure=doc.createElement('span');disclosure.className='structure-disclosure';disclosure.setAttribute('aria-hidden','true');
        disclosure.textContent=node.kind==='folder'?(open.has(node.path)?'▾':'▸'):'';row.append(disclosure);
      }
      prefix(row,node);
      const label=doc.createElement('span');label.className='structure-label';label.textContent=node.name;row.append(label);
      item.append(row);fragment.append(item);titles.set(node.path,row);
      if(node.path===selected)row.setAttribute('aria-current','true');
    }
    drawn=Math.min(rows.length,drawn+80);
    list.append(fragment);more.hidden=drawn>=rows.length;
  }
  function redraw(until=80){
    rows=listStructure(paths,mode==='tree'?open:null);drawn=0;titles.clear();list.replaceChildren();
    if(!rows.length){const empty=doc.createElement('li');empty.className='quiet';empty.textContent='No files at this commit.';list.append(empty);}
    do{appendPage();}while(drawn<Math.min(rows.length,until));
  }
  more.onclick=appendPage;
  list.addEventListener('keydown',event=>{
    if(event.altKey||event.metaKey||event.ctrlKey)return;
    const current=event.target.closest('button[data-path]');if(!current)return;
    const index=rows.findIndex(({node})=>node.path===current.dataset.path);if(index<0)return;
    if(mode==='flow'){
      const buttons=[...list.querySelectorAll('button[data-path]')], cursor=buttons.indexOf(current);
      let next;
      if(event.key==='ArrowDown'||event.key==='ArrowRight')next=buttons[cursor+1];
      if(event.key==='ArrowUp'||event.key==='ArrowLeft')next=buttons[cursor-1];
      if(event.key==='Home')next=buttons[0];
      if(event.key==='End')next=buttons.at(-1);
      if(next){event.preventDefault();next.focus();}
      return;
    }
    const {node}=rows[index];
    let target;
    switch(event.key){
      case 'ArrowDown':
        if(index+1>=drawn&&drawn<rows.length)appendPage();
        target=rows[index+1]?.node;break;
      case 'ArrowUp':target=rows[index-1]?.node;break;
      case 'ArrowRight':
        if(node.kind==='folder'&&!open.has(node.path))current.click();
        else if(node.children.length)target=node.children[0];
        break;
      case 'ArrowLeft':
        if(node.kind==='folder'&&open.has(node.path))current.click();
        else if(node.parent?.path)target=node.parent;
        break;
      case 'Home':target=rows[0]?.node;break;
      default:return;
    }
    event.preventDefault();if(target)titles.get(target.path)?.focus();
  });
  return {
    render(nextMode,nextPaths,nextSelected){
      const nextKey=JSON.stringify(nextPaths);
      const changed=nextMode!==mode||nextKey!==key;
      if(changed){
        const until=nextMode===mode?drawn:80;
        if(nextMode!==mode)container.scrollTop=0;
        mode=nextMode;paths=nextPaths;key=nextKey;container.dataset.mode=mode;
        start.hidden=legend.hidden=mode!=='flow'||!paths.length;
        list.setAttribute('aria-label',mode==='tree'?'File tree':'Flowchart paths');
        if(mode==='tree')list.setAttribute('aria-describedby',hint.id);else list.removeAttribute('aria-describedby');
        redraw(until);
      }
      if(selected!==nextSelected){
        titles.get(selected)?.removeAttribute('aria-current');selected=nextSelected;titles.get(selected)?.setAttribute('aria-current','true');
      }
    },
    setInsights(next){
      if(next===marks)return;
      marks=next;
      for(const [path,node] of titles)decorateInsight(node,marks.get(path));
    },
    reset(){open.clear();key='';container.scrollTop=0;},
  };
}
