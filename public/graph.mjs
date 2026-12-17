const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function layoutGraph(repo, paths = []) {
  const label = typeof repo === 'string' ? repo : repo?.fullName || repo?.full_name || repo?.name || 'Repository';
  const root = { path: '', name: label, kind: 'root', parent: null, children: [] };
  const byPath = new Map([['', root]]);
  for (const input of paths) {
    const raw = typeof input === 'string' ? input : input?.path;
    if (!raw || typeof raw !== 'string') continue;
    const parts = raw.split('/').filter(Boolean);
    let parent = root;
    let path = '';
    for (let i = 0; i < parts.length; i++) {
      path += (i ? '/' : '') + parts[i];
      const kind = i < parts.length - 1 || raw.endsWith('/') || ['tree', 'directory', 'folder', 'dir'].includes(input.type) ? 'folder' : 'file';
      let node = byPath.get(path);
      if (!node) {
        node = { path, name: parts[i], kind, parent, children: [] };
        byPath.set(path, node);
        parent.children.push(node);
      } else if (kind === 'folder') node.kind = kind;
      parent = node;
    }
  }
  const compare = (a, b) => a.kind !== b.kind ? a.kind === 'folder' ? -1 : 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  const rows = [];
  // Reserve nonoverlapping intervals at each depth for every subtree.
  const work = [{ node: root, depth: 0, start: 0 }];
  for (const node of [...byPath.values()].reverse()) {
    node.children.sort(compare);
    node.span = node.children.reduce((total, child) => total + child.span, 0) || 1;
  }
  let maxY = 0;
  while (work.length) {
    const { node, depth, start } = work.pop();
    node.x = (start + (node.span - 1) / 2 - (root.span - 1) / 2) * 132;
    node.y = depth * 100;
    (rows[depth] ||= []).push(node);
    maxY = Math.max(maxY, node.y);
    let edge = start + node.span;
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i];
      edge -= child.span;
      work.push({ node: child, depth: depth + 1, start: edge });
    }
  }
  return { root, byPath, rows, maxX: (root.span - 1) * 66, maxY };
}

export function diagramOverview(paths,limit){
  const items=new Map();
  for(const path of paths||[]){
    if(typeof path!=='string'||!path)continue;
    const [base,...rest]=path.split('/');
    if(!base)continue;
    if(rest.length)items.set(base,base+'/');
    else if(!items.has(base))items.set(base,base);
  }
  const sorted=[...items.values()].sort((a,b)=>Number(b.endsWith('/'))-Number(a.endsWith('/'))||a.localeCompare(b));
  return {paths:sorted.slice(0,limit),total:sorted.length};
}

export function cursorZoomFactor(delta, mode=0, height=0) {
  const unit=mode===1?16:mode===2?height:1;
  const pixels=delta*unit;
  return Number.isFinite(pixels)?Math.exp(clamp(-pixels*.0028,-.8,.8)):1;
}

const FIT_PAD_X = 24;
const PAD_X = 104;
const PAD_TOP = 70;
const PAD_BOTTOM = 64;
const LARGE_FILE_COUNT = 18000;

export function diagramViewport(model, width, height, mode = 'readable', scale) {
  const { maxX, maxY } = model;
  const fitScale = Math.min(1.1,
    Math.max(1, width - FIT_PAD_X * 2) / Math.max(1, maxX * 2 + 140),
    Math.max(1,height - PAD_TOP - PAD_BOTTOM) / Math.max(1, maxY));
  const s = scale ?? (mode === 'fit' ? fitScale : Math.max(1, fitScale));
  const padded = mode === 'manual' || mode === 'focus';
  const ox = Math.max(width / 2, maxX * s + (mode === 'fit' ? 0 : padded ? Math.max(width / 2, PAD_X) : PAD_X));
  const oy = padded ? Math.max(height / 2, PAD_TOP) : PAD_TOP;
  return {
    s, ox, oy, fitScale,
    width: mode === 'fit' ? width : Math.ceil(ox * 2),
    height: mode === 'fit' ? height : Math.max(height, Math.ceil(oy + maxY * s + (padded ? Math.max(height / 2, PAD_BOTTOM) : PAD_BOTTOM)))
  };
}

export function createGraph(container, { onSelect } = {}) {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const create = (tag, cls) => { const node = doc.createElement(tag); node.className = cls; return node; };
  const shell = create('div', 'repo-graph');
  const canvas = create('canvas', 'repo-graph-canvas');
  const viewport = create('div', 'repo-graph-scroll');
  const extent = create('div', 'repo-graph-extent');
  const toolbar = create('div', 'repo-graph-toolbar');
  const badge = create('div', 'repo-graph-badge');
  const status = create('span', 'repo-graph-status');
  const summary=create('span','diagram-summary');
  let showingAll=true, fullPaths=[], viewButton, compact=false;
  const ctx = canvas.getContext('2d');
  const oldPosition = container.style.position;
  const positionWasStatic = win.getComputedStyle(container).position === 'static';
  if (positionWasStatic) container.style.position = 'relative';
  const listeners = [];
  let model, key, source, selected, cursor, hover, frame, cameraMode = 'readable';
  let w = 0, h = 0, dpr = 1, dead = false, zoomFloor = 0.000001;
  let level = { x: 0, y: 0, s: 1 }, world;
  const fingers = new Map();
  let gesture = null, moved = false;
  const colors = {};
  shell.style.cssText = 'min-height:280px;position:absolute;inset:0;overflow:hidden;isolation:isolate';
  viewport.style.cssText = 'position:absolute;inset:0;overflow:auto;overscroll-behavior:contain;scrollbar-color:#7193a9 #e8f1f7;scrollbar-width:thin;scrollbar-gutter:stable';
  extent.style.cssText = 'position:relative';
  canvas.style.cssText = 'display:block;position:sticky;top:0;left:0;touch-action:none;cursor:grab;outline-offset:-3px';
  toolbar.style.cssText = 'position:absolute;right:18px;bottom:18px;display:flex;gap:4px';
  badge.style.cssText = 'position:absolute;left:12px;top:12px;max-width:calc(100% - 24px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none;padding:5px 9px;border-radius:9px;font-size:12px';
  status.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
  status.setAttribute('aria-live', 'polite');
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'group');
  canvas.setAttribute('aria-label', 'Repository map. Use arrows to move between files and folders, Enter to select a file, plus or minus to zoom, Page Up or Page Down to scroll, Shift with Page Up or Page Down to scroll horizontally, and Home to reset.');
  const listener = (target, event, handler, options) => {
    target.addEventListener(event, handler, options);
    listeners.push(() => target.removeEventListener(event, handler, options));
  };
  function button(text, name, action) {
    const b = create('button', 'repo-graph-control');
    b.type = 'button';
    b.textContent = text;
    b.setAttribute('aria-label', name);
    b.title = name;
    b.className = 'glass graph-tool';
    listener(b, 'click', action);
    toolbar.append(b);
    return b;
  }
  button('−', 'Zoom out', () => zoom(1 / 1.45));
  button('+', 'Zoom in', () => zoom(1.45));
  button('Fit', 'Fit current diagram', () => fit());
  button('Reset', 'Reset readable diagram view', () => reset());
  viewButton=button('All files','Show full diagram',()=>{
    showingAll=!showingAll;rebuild();reset();
  });
  extent.append(canvas);
  viewport.append(extent);
  shell.append(viewport, toolbar, badge, status,summary);
  container.replaceChildren(shell);

  function rebuild(){
    compact=!showingAll&&fullPaths.length>LARGE_FILE_COUNT;
    const preview=compact?diagramOverview(fullPaths,128):null;
    model=key?layoutGraph(key,compact?preview.paths:fullPaths):null;
    cursor=hover=null;
    viewButton.hidden=fullPaths.length<=LARGE_FILE_COUNT;
    viewButton.textContent=compact?'All files':'Overview';
    viewButton.setAttribute('aria-label',compact?'Show full diagram':'Show diagram overview');
  }
  function updateSummary(){
    const overflowX=viewport.scrollWidth>viewport.clientWidth+1;
    const overflowY=viewport.scrollHeight>viewport.clientHeight+1;
    summary.textContent=compact?'Large repository overview · select a folder to explore':overflowX||overflowY?'Scroll or drag to explore':'';
    summary.hidden=!summary.textContent;
  }
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
  function camera(to, animate = false) {
    if (!model || !w || !h) return;
    // Only the extent grows with the repository. The sticky canvas never exceeds the viewport.
    world=diagramViewport(model,w,h,cameraMode,to.s);
    extent.style.width=world.width+'px';
    extent.style.height=world.height+'px';
    const left=world.ox-to.x, top=world.oy-to.y;
    if (animate && !reduced.matches) {
      viewport.scrollTo({left,top,behavior:'smooth'});
    } else {
      viewport.scrollTo({left,top,behavior:'instant'});
    }
    syncScroll();
    updateSummary();
  }
  function syncScroll(){
    if(!world)return;
    level={x:world.ox-viewport.scrollLeft,y:world.oy-viewport.scrollTop,s:world.s};
    invalidate();
  }
  function reset() {
    cursor=hover=null;badgeText(selected);
    if (!model || !w || !h) return;
    cameraMode = 'readable';
    const {s,oy,fitScale}=diagramViewport(model,w,h,cameraMode);
    zoomFloor=Math.min(fitScale,.12);
    camera({x:w/2,y:oy,s});
  }
  function fit() {
    if (!model || !w || !h) return;
    cameraMode = 'fit';
    const {s,oy}=diagramViewport(model,w,h,cameraMode);
    zoomFloor=Math.min(s,.12);
    camera({x:w/2,y:oy,s});
  }
  function zoom(factor, pivotX = w / 2, pivotY = h / 2) {
    if (!model || !Number.isFinite(factor) || factor<=0) return;
    cameraMode = 'manual';
    const s = clamp(level.s * factor, zoomFloor, 4.2), ratio = s / level.s;
    camera({x:pivotX-(pivotX-level.x)*ratio,y:pivotY-(pivotY-level.y)*ratio,s});
  }
  function pan(dx, dy) {
    if (!world) return;
    if (cameraMode==='fit') cameraMode='manual';
    camera({ x: level.x + dx, y: level.y + dy, s: level.s });
  }
  listener(viewport,'scroll',syncScroll,{passive:true});
  function invalidate() {
    if (!frame && !dead) frame = win.requestAnimationFrame(() => { frame = 0; draw(); });
  }
  function resize() {
    const oldW = w;
    const oldH = h;
    w = viewport.clientWidth; h = viewport.clientHeight;
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    dpr = Math.min(2, win.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const style = win.getComputedStyle(shell);
    const defaults = { background:'#0b1520', grid:'#192a3c', edge:'#38516b', root:'#83e7c4', folder:'#69aaf5', file:'#889eb4', text:'#dce9f5', selected:'#ffd98a', 'control-bg':'#101e2c', 'root-fill':'#173752', 'root-text':'#fff', 'folder-fill':'#e4f1f9', 'folder-border':'#7198af', 'file-fill':'#fff', 'file-border':'#a6b7c2', 'active-fill':'#d7ecfa', 'label':'#18374c' };
    for (const [name, value] of Object.entries(defaults)) colors[name] = style.getPropertyValue('--graph-' + name).trim() || value;
    badge.style.background = colors['control-bg'];
    badge.style.color = colors.text;
    if (!oldW || !oldH) reset();
    else if (cameraMode === 'readable'){
      const {s}=diagramViewport(model||{maxX:0,maxY:0},w,h,cameraMode);
      camera({x:level.x+(w-oldW)/2,y:level.y,s});
    }
    else if (cameraMode === 'fit') fit();
    else if (cameraMode === 'focus' && cursor) locate(cursor, false);
    else if (w !== oldW || h !== oldH) pan((w - oldW) / 2, (h - oldH) / 2);
    invalidate();
  }
  const observer = new win.ResizeObserver(resize);
  observer.observe(viewport);
  function badgeText(node) {
    badge.hidden = !node || node.kind === 'root';
    badge.textContent = badge.hidden ? '' : node.name;
    badge.title = badge.hidden ? '' : node.path;
  }

  function draw() {
    if (!ctx || !w || !h) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (colors.background !== 'transparent') {
      ctx.fillStyle = colors.background;
      ctx.fillRect(0, 0, w, h);
    }
    const { s, x, y } = level;
    if (colors.grid !== 'transparent') {
      ctx.fillStyle = colors.grid;
      for (let gx = ((x % 24) + 24) % 24; gx < w; gx += 24) {
        for (let gy = ((y % 24) + 24) % 24; gy < h; gy += 24) ctx.fillRect(gx, gy, 1.35, 1.35);
      }
    }
    if (!model) return;
    const active = hover || cursor || selected;
    const branch = new Set();
    for (let n = active; n; n = n.parent) branch.add(n);
    const edges=[new Path2D(),new Path2D()], rendered=[];
    const labelShape=(n)=>n.kind==='root'||s>=.32||n===active||n===selected;
    for(const row of model.rows){
      const yy=row[0].y*s+y;
      if(yy<-32||yy>h+100*s+42)continue;
      // Node and parent positions are nondecreasing across a row. Include edges
      // crossing the viewport while skipping branches entirely outside it.
      let low=0,high=row.length;
      while(low<high){
        const i=(low+high)>>1, n=row[i];
        if(Math.max(n.x,n.parent?.x??n.x)*s+x < -110)low=i+1;else high=i;
      }
      for(let i=low;i<row.length;i++){
        const node=row[i], xx=node.x*s+x,parent=node.parent;
        if(Math.min(xx,parent?parent.x*s+x:xx)>w+110)break;
        const highlighted=branch.has(node);
        const pill=labelShape(node),half=pill?(node.kind==='root'?15:12):radius(node,s);
        if(parent){
          const px=parent.x*s+x,py=parent.y*s+y;
          if((xx>=-100||px>=-100)&&(xx<=w+100||px<=w+100)&&py<=h+20){
            const path=edges[highlighted?1:0];
            const from=py+(labelShape(parent)?(parent.kind==='root'?15:12):radius(parent,s));
            const to=yy-half;
            if(to>from+2){
              const middle=(from+to)/2,sign=Math.sign(xx-px),bend=Math.min(8,Math.abs(xx-px)/2,(to-from)/5);
              path.moveTo(px,from);
              if(!sign){path.lineTo(xx,to);}
              else{
                path.lineTo(px,middle-bend);path.quadraticCurveTo(px,middle,px+sign*bend,middle);
                path.lineTo(xx-sign*bend,middle);path.quadraticCurveTo(xx,middle,xx,middle+bend);path.lineTo(xx,to);
              }
              if(pill&&to-from>8){path.moveTo(xx-4,to-4);path.lineTo(xx,to);path.lineTo(xx+4,to-4);}
            }else{path.moveTo(px,py);path.lineTo(xx,yy);}
          }
        }
        if(xx>=-110&&xx<=w+110&&yy>=-24&&yy<=h+24)rendered.push({node,xx,yy,pill,half});
      }
    }
    ctx.lineJoin='round';ctx.lineCap='round';
    ctx.lineWidth=s<.2?.7:1.15;ctx.strokeStyle=colors.edge;ctx.stroke(edges[0]);
    ctx.lineWidth=1.65;ctx.strokeStyle=colors.selected;ctx.stroke(edges[1]);
    for(const {node,xx,yy,pill,half} of rendered){
      const root=node.kind==='root',folder=node.kind==='folder';
      const activeNode=node===active||node===selected;
      if(!pill){
        ctx.beginPath();ctx.arc(xx,yy,half,0,Math.PI*2);ctx.fillStyle=colors[node.kind];ctx.fill();continue;
      }
      let name=node.name;
      const size=root?14:s>=.9?13:11;
      ctx.font=(root||folder||activeNode?'650 ':'500 ')+size+'px system-ui,sans-serif';
      const max=root?128:Math.max(38,Math.min(145,124*s-8));
      if(ctx.measureText(name).width>max){
        const chars=[...name];while(chars.length&&ctx.measureText(chars.join('')+'…').width>max)chars.pop();name=chars.join('')+'…';
      }
      const width=ctx.measureText(name).width+(root?26:18);
      ctx.beginPath();ctx.roundRect(xx-width/2,yy-half,width,half*2,root?15:10);
      ctx.fillStyle=root?colors['root-fill']:activeNode?colors['active-fill']:folder?colors['folder-fill']:colors['file-fill'];ctx.fill();
      if(!root){ctx.strokeStyle=activeNode?colors.selected:folder?colors['folder-border']:colors['file-border'];ctx.lineWidth=activeNode?1.45:1;ctx.stroke();}
      ctx.fillStyle=root?colors['root-text']:colors.label;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(name,xx,yy+.2);
    }
  }
  function radius(n, s) {
    return n.kind === 'root' ? clamp(s * 8, 5, 12) : clamp(s * (n.kind === 'folder' ? 6 : 4), .65, 9);
  }
  function point(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function hit({ x, y }) {
    if (!model) return null;
    const { s, x: ox, y: oy } = level;
    let best = null, nearest = Infinity;
    const range = 24, min = Math.max(0, Math.ceil((y - oy - range) / (100 * s)));
    const max = Math.min(model.rows.length - 1, Math.floor((y - oy + range) / (100 * s)));
    for (let row = min; row <= max; row++) {
      const ns = model.rows[row];
      let a = 0, b = ns.length;
      while (a < b) {
        const m = (a + b) >> 1;
        if (ns[m].x * s + ox < x) a = m + 1; else b = m;
      }
      for (const n of [ns[a - 1], ns[a]]) {
        if (!n) continue;
        const dx = n.x * s + ox - x, dy = n.y * s + oy - y, dist = dx * dx + dy * dy;
        if ((dist <= Math.max(14, radius(n, s) + 8) ** 2 || ((n.kind==='root'||s>=.32)&&Math.abs(dx)<=Math.max(35,Math.min(65,65*s))&&Math.abs(dy)<=16)) && dist < nearest) { best = n; nearest = dist; }
      }
    }
    return best;
  }
  function locate(node, animate = true) {
    if (!node) return false;
    cursor = node;
    cameraMode = 'focus';
    const s = clamp(Math.max(level.s, 1.12), zoomFloor, 4.2);
    badgeText(node);
    status.textContent = (node.path || node.name) + ', ' + node.kind;
    camera({ x: w / 2 - node.x * s, y: h / 2 - node.y * s, s }, animate);
    return true;
  }
  function select(node) {
    if (!node) return;
    if(node.kind==='folder'&&compact){
      const path=node.path;showingAll=true;rebuild();locate(model.byPath.get(path));return;
    }
    locate(node);
    if (node.kind === 'file') { selected = node; onSelect?.(node.path); invalidate(); }
  }
  function focus(path) {
    if(path&&!model?.byPath.has(path)&&fullPaths.includes(path)){showingAll=true;rebuild();}
    return locate(model?.byPath.get(path));
  }

  listener(canvas, 'wheel', e => {
    if (!model || (!e.ctrlKey && !e.metaKey)) return;
    e.preventDefault();
    const p = point(e);
    zoom(cursorZoomFactor(e.deltaY,e.deltaMode,h), p.x, p.y);
  }, { passive: false });
  function pair() {
    const [a, b] = [...fingers.values()];
    return b ? { x:(a.x + b.x)/2, y:(a.y + b.y)/2, d:Math.hypot(a.x-b.x,a.y-b.y) } : a;
  }
  listener(canvas, 'pointerdown', e => {
    if (e.button !== 0) return;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    if (fingers.size === 0) {
      moved = false;
      viewport.scrollTo({left:viewport.scrollLeft,top:viewport.scrollTop,behavior:'instant'});
    }
    else moved = true;
    const p = point(e);
    fingers.set(e.pointerId, p);
    gesture = pair();
    canvas.style.cursor = 'grabbing';
  });
  listener(canvas, 'pointermove', e => {
    const p = point(e);
    if (!fingers.has(e.pointerId)) {
      hover = hit(p);
      canvas.style.cursor = hover ? 'pointer' : 'grab';
      invalidate();
      return;
    }
    fingers.set(e.pointerId, p);
    const next = pair();
    if (!moved && Math.hypot(next.x - gesture.x, next.y - gesture.y) < 5) return;
    moved = true;
    if (next.d && gesture.d) zoom(next.d / gesture.d, gesture.x, gesture.y);
    pan(next.x - gesture.x, next.y - gesture.y);
    gesture = next;
  });
  function finish(e, commit) {
    if (!fingers.delete(e.pointerId)) return;
    gesture = pair();
    if (!fingers.size) {
      canvas.style.cursor = 'grab';
      if (commit && !moved) select(hit(point(e)));
    }
  }
  listener(canvas, 'pointerup', e => finish(e, true));
  listener(canvas, 'pointercancel', e => finish(e, false));
  listener(canvas, 'lostpointercapture', e => finish(e, false));
  listener(canvas, 'pointerleave', () => { hover = null; invalidate(); });
  listener(canvas, 'keydown', e => {
    if (!model) return;
    const n = cursor || selected || model.root;
    const siblings = n.parent?.children || [n];
    const idx = siblings.indexOf(n);
    switch (e.key) {
      case 'ArrowUp': locate(n.parent || n); break;
      case 'ArrowDown': locate(n.children[0] || n); break;
      case 'ArrowLeft': locate(siblings[idx - 1] || n); break;
      case 'ArrowRight': locate(siblings[idx + 1] || n); break;
      case ' ': case 'Enter': select(n); break;
      case '+': case '=': zoom(1.45); break;
      case '-': zoom(1 / 1.45); break;
      case 'PageDown': case 'PageUp': {
        const direction=e.key==='PageDown'?1:-1;
        const distance=direction*(e.shiftKey?w:h)*.8;
        pan(e.shiftKey?-distance:0,e.shiftKey?0:-distance); break;
      }
      case 'Home': reset(); break;
      default: return;
    }
    e.preventDefault();
  });
  resize();
  return {
    render({ repo, paths, selected: selection } = {}) {
      const label = typeof repo === 'string' ? repo : repo?.fullName || repo?.full_name || repo?.name;
      const signature=paths?.join('\0');
      if (!model || key !== label || source !== signature) {
        const different=key!==label;
        key=label;source=signature;fullPaths=paths||[];
        if(different)showingAll=fullPaths.length<=LARGE_FILE_COUNT;
        rebuild();
        if(different||!world)reset();
        else if(cameraMode==='fit')fit();
        else camera(level);
      }
      selected = typeof selection === 'string' ? model?.byPath.get(selection) : null;
      badgeText(cursor || selected);
      invalidate();
    },
    focus, fit, reset, zoom, pan,
    destroy() {
      dead = true;
      observer.disconnect();
      for (const remove of listeners) remove();
      if (frame) win.cancelAnimationFrame(frame);
      shell.remove();
      if (positionWasStatic) container.style.position = oldPosition;
    }
  };
}
