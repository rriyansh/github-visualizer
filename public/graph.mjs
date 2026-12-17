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

export function cursorZoomFactor(delta, mode=0, height=0) {
  const unit=mode===1?16:mode===2?height:1;
  const pixels=delta*unit;
  return Number.isFinite(pixels)?Math.exp(clamp(-pixels*.0028,-.8,.8)):1;
}

export function createGraph(container, { onSelect } = {}) {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const create = (tag, cls) => { const node = doc.createElement(tag); node.className = cls; return node; };
  const shell = create('div', 'repo-graph');
  const canvas = create('canvas', 'repo-graph-canvas');
  const toolbar = create('div', 'repo-graph-toolbar');
  const badge = create('div', 'repo-graph-badge');
  const status = create('span', 'repo-graph-status');
  const ctx = canvas.getContext('2d');
  const oldPosition = container.style.position;
  const positionWasStatic = win.getComputedStyle(container).position === 'static';
  if (positionWasStatic) container.style.position = 'relative';
  const listeners = [];
  let model, key, source, selected, cursor, hover, frame, animation, cameraMode = 'fit';
  let w = 0, h = 0, dpr = 1, dead = false, zoomFloor = 0.000001;
  let level = { x: 0, y: 0, s: 1 };
  const fingers = new Map();
  let gesture = null, moved = false;
  const colors = {};
  shell.style.cssText = 'min-height:280px;position:absolute;inset:0;overflow:hidden;isolation:isolate';
  canvas.style.cssText = 'display:block;width:100%;height:100%;position:absolute;inset:0;touch-action:none;cursor:grab;outline-offset:-3px';
  toolbar.style.cssText = 'position:absolute;right:12px;bottom:12px;display:flex;gap:4px';
  badge.style.cssText = 'position:absolute;left:12px;top:12px;max-width:calc(100% - 24px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none;padding:5px 9px;border-radius:9px;font-size:12px';
  status.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
  status.setAttribute('aria-live', 'polite');
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'group');
  canvas.setAttribute('aria-label', 'Repository map. Use arrows to move between files and folders, Enter to select a file, plus or minus to zoom, Home to fit.');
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
    b.style.cssText = 'border:1px solid var(--graph-control-border,#354454);background:var(--graph-control-bg,#101e2c);color:var(--graph-text,#dce9f5);border-radius:8px;min-width:42px;min-height:42px;font:600 13px system-ui;cursor:pointer';
    listener(b, 'click', action);
    toolbar.append(b);
  }
  button('−', 'Zoom out', () => zoom(1 / 1.45));
  button('+', 'Zoom in', () => zoom(1.45));
  button('Fit', 'Fit full repository', () => fit());
  shell.append(canvas, toolbar, badge, status);
  container.replaceChildren(shell);

  function fit() {
    if (!model || !w || !h) return;
    const s = Math.min(1.55, (w - Math.min(48, w / 4)) / ((model.maxX + 72) * 2), (h - Math.min(104, h / 3)) / (model.maxY + 52));
    zoomFloor = Math.min(s, 0.12);
    cameraMode = 'fit';
    move({ x: w / 2, y: Math.max(42, (h - model.maxY * s) / 2 - 12), s });
  }
  function zoom(factor, pivotX = w / 2, pivotY = h / 2) {
    cameraMode = 'manual';
    const s = clamp(level.s * factor, zoomFloor, 4.2);
    const ratio = s / level.s;
    move({ x: pivotX - (pivotX - level.x) * ratio, y: pivotY - (pivotY - level.y) * ratio, s });
  }
  function pan(dx, dy) {
    cameraMode = 'manual';
    move({ x: level.x + dx, y: level.y + dy, s: level.s });
  }
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
  function move(to, animate = false) {
    if (animation) win.cancelAnimationFrame(animation);
    animation = 0;
    if (!animate || reduced.matches) { level = to; invalidate(); return; }
    const from = level;
    const begin = win.performance.now();
    const step = (time) => {
      const t = clamp((time - begin) / 300, 0, 1);
      const eased = 1 - (1 - t) ** 3;
      const s = from.s * (to.s / from.s) ** eased;
      const x = from.x + (to.x - from.x) * eased;
      const y = from.y + (to.y - from.y) * eased;
      level = { x, y, s };
      invalidate();
      animation = t < 1 ? win.requestAnimationFrame(step) : 0;
    };
    animation = win.requestAnimationFrame(step);
  }
  function invalidate() {
    if (!frame && !dead) frame = win.requestAnimationFrame(() => { frame = 0; draw(); });
  }
  function resize() {
    const oldW = w;
    const oldH = h;
    w = canvas.clientWidth; h = canvas.clientHeight;
    dpr = Math.min(2, win.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const style = win.getComputedStyle(shell);
    const defaults = { background:'#0b1520', grid:'#192a3c', edge:'#38516b', root:'#83e7c4', folder:'#69aaf5', file:'#889eb4', text:'#dce9f5', selected:'#ffd98a', 'control-bg':'#101e2c' };
    for (const [name, value] of Object.entries(defaults)) colors[name] = style.getPropertyValue('--graph-' + name).trim() || value;
    badge.style.background = colors['control-bg'];
    badge.style.color = colors.text;
    if (cameraMode === 'fit' || !oldW || !oldH) fit();
    else if (cameraMode === 'focus' && cursor) locate(cursor, false);
    else if (w !== oldW || h !== oldH) pan((w - oldW) / 2, (h - oldH) / 2);
    invalidate();
  }
  const observer = new win.ResizeObserver(resize);
  observer.observe(shell);
  function badgeText(node) {
    badge.hidden = !node || node.kind === 'root';
    badge.textContent = badge.hidden ? '' : node.name;
    badge.title = badge.hidden ? '' : node.path;
  }

  function draw() {
    if (!ctx || !w || !h) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = colors.background;
    ctx.fillRect(0, 0, w, h);
    const { s, x, y } = level;
    ctx.fillStyle = colors.grid;
    for (let gx = ((x % 24) + 24) % 24; gx < w; gx += 24) {
      for (let gy = ((y % 24) + 24) % 24; gy < h; gy += 24) ctx.fillRect(gx, gy, 1.35, 1.35);
    }
    if (!model) return;
    const active = hover || cursor || selected;
    const branch = new Set();
    for (let n = active; n; n = n.parent) branch.add(n);
    // Batch edges and circles. Cull offscreen parts at zoomed scales, including curved-edge extents.
    const edges = [new Path2D(), new Path2D()];
    const dots = { root: new Path2D(), folder: new Path2D(), file: new Path2D() };
    const labels = [];
    for (const row of model.rows) {
      const rowY = row[0].y * s + y;
      if (rowY < -22 || rowY > h + 100 * s + 22) continue;
      for (const n of row) {
        const nx = n.x * s + x;
        const p = n.parent;
        if (p) {
          const px = p.x * s + x, py = p.y * s + y;
          if ((nx >= -6 || px >= -6) && (nx <= w + 6 || px <= w + 6) && py <= h + 6) {
            const e = edges[branch.has(n) ? 1 : 0], middle = (py + rowY) / 2;
            e.moveTo(px, py);
            e.bezierCurveTo(px, middle, nx, middle, nx, rowY);
          }
        }
        if (nx < -64 || nx > w + 64 || rowY > h + 20) continue;
        const r = radius(n, s);
        dots[n.kind].moveTo(nx + r, rowY);
        dots[n.kind].arc(nx, rowY, r, 0, Math.PI * 2);
        if (n.kind !== 'root' && (n === cursor || n === selected || n === hover || (s >= 0.56 && n.kind === 'folder') || s >= 0.81)) labels.push({ n, nx, ny: rowY, r });
      }
    }
    ctx.lineWidth = s < 0.2 ? 0.6 : 1;
    ctx.globalAlpha = s < 0.15 ? .42 : .75;
    ctx.strokeStyle = colors.edge;
    ctx.stroke(edges[0]);
    ctx.globalAlpha = .9;
    ctx.strokeStyle = colors.selected;
    ctx.lineWidth = 1.65;
    ctx.stroke(edges[1]);
    ctx.globalAlpha = 1;
    for (const k of Object.keys(dots)) { ctx.fillStyle = colors[k]; ctx.fill(dots[k]); }
    for (const { n, nx, ny, r } of labels) {
      const emphasis = n === active || n === selected;
      if (emphasis) {
        ctx.beginPath();ctx.arc(nx, ny, r + 4, 0, 2 * Math.PI);
        ctx.lineWidth = 1.6;ctx.strokeStyle = colors.selected;ctx.stroke();
      }
      let name = n.name;
      const size = n.kind === 'root' ? 14 : clamp(s * 12, 10, 13);
      ctx.font = (emphasis || n.kind === 'root' ? '600 ' : '500 ') + size + 'px system-ui,sans-serif';
      const max = n.kind === 'root' ? Math.min(w - 32, 240) : emphasis ? Math.min(w - 32, 240) : 121 * s;
      if (ctx.measureText(name).width > max) {
        const chars = [...name];
        while (chars.length && ctx.measureText(chars.join('') + '…').width > max) chars.pop();
        name = chars.join('') + '…';
      }
      const textY = ny + r + size + 6;
      ctx.textAlign = 'center';ctx.lineJoin = 'round';
      ctx.strokeStyle = colors.background;ctx.lineWidth = 5;
      ctx.strokeText(name, nx, textY);
      ctx.fillStyle = emphasis ? colors.selected : colors.text;
      ctx.fillText(name, nx, textY);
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
        if (dist <= Math.max(14, radius(n, s) + 8) ** 2 && dist < nearest) { best = n; nearest = dist; }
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
    move({ x: w / 2 - node.x * s, y: h / 2 - node.y * s, s }, animate);
    return true;
  }
  function select(node) {
    if (!node) return;
    locate(node);
    if (node.kind === 'file') { selected = node; onSelect?.(node.path); invalidate(); }
  }
  function focus(path) { return locate(model?.byPath.get(path)); }

  listener(canvas, 'wheel', e => {
    if (!model) return;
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
    if (fingers.size === 0) moved = false;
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
      case 'Home': cursor = hover = null; badgeText(selected); fit(); break;
      default: return;
    }
    e.preventDefault();
  });
  resize();
  return {
    render({ repo, paths, selected: selection } = {}) {
      const label = typeof repo === 'string' ? repo : repo?.fullName || repo?.full_name || repo?.name;
      if (!model || key !== label || source !== paths) {
        key = label;
        source = paths;
        model = repo ? layoutGraph(repo, paths) : null;
        selected = cursor = hover = null;
        fit();
      }
      selected = typeof selection === 'string' ? model?.byPath.get(selection) : null;
      badgeText(cursor || selected);
      invalidate();
    },
    focus, fit, zoom, pan,
    destroy() {
      dead = true;
      observer.disconnect();
      for (const remove of listeners) remove();
      if (frame) win.cancelAnimationFrame(frame);
      if (animation) win.cancelAnimationFrame(animation);
      shell.remove();
      if (positionWasStatic) container.style.position = oldPosition;
    }
  };
}
