import {layoutGraph} from './graph.mjs';

export function listStructure(paths, open = null) {
  const {root}=layoutGraph('',paths);
  const pending=root.children.slice().reverse().map(node=>({node,depth:0}));
  const rows=[];
  while(pending.length){
    const item=pending.pop();
    rows.push(item);
    if(!open||open.has(item.node.path)){
      for(let i=item.node.children.length-1;i>=0;i--)pending.push({node:item.node.children[i],depth:item.depth+1});
    }
  }
  return rows;
}

export function createStructure(container,selectFile){
  const doc=container.ownerDocument;let mode='flow',paths=[],key='',selected='',rows=[],drawn=0;
  const list=doc.createElement('ol'), more=doc.createElement('button'), open=new Set();
  const titles=new Map();
  list.className='structure-list';more.type='button';more.className='glass structure-more';more.textContent='Show more files';
  container.append(list,more);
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
  function appendPage(){
    const fragment=doc.createDocumentFragment();
    for(const {node,depth} of rows.slice(drawn,drawn+80)){
      const item=doc.createElement('li');item.className='structure-item';item.style.setProperty('--depth',String(Math.min(depth,8)));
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
      row.title=node.path;prefix(row,node);
      const label=doc.createElement('span');label.textContent=node.name;row.append(label);
      if(mode==='tree'&&node.kind==='folder'){const chevron=doc.createElement('span');chevron.className='structure-chevron';chevron.textContent=open.has(node.path)?'▾':'›';row.append(chevron);}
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
  return {
    render(nextMode,nextPaths,nextSelected){
      const nextKey=JSON.stringify(nextPaths);
      const changed=nextMode!==mode||nextKey!==key;
      if(changed){
        const until=nextMode===mode?drawn:80;
        if(nextMode!==mode)container.scrollTop=0;
        mode=nextMode;paths=nextPaths;key=nextKey;container.dataset.mode=mode;redraw(until);
      }
      if(selected!==nextSelected){
        titles.get(selected)?.removeAttribute('aria-current');selected=nextSelected;titles.get(selected)?.setAttribute('aria-current','true');
      }
    },
    reset(){open.clear();key='';container.scrollTop=0;},
  };
}
