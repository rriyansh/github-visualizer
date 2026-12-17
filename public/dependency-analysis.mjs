const extensions = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx'];
const MAX_PATHS = 25000, MAX_SOURCES = 1200, MAX_SOURCE = 262144, MAX_EDGES = 8000;
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const excluded = /\.d\.(?:ts|mts|cts)$/i;
export const supportsDependencySource = path => typeof path === 'string' && !excluded.test(path) &&
  /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path);

function tokenize(code) {
  const tokens = [];
  let i = 0, line = 1;
  const isId = ch => ch != null && /[\w$]/.test(ch);
  const push = (kind, v) => tokens.push({kind, v, line});
  const regexAfter = /^(?:=|=>|\(|\[|\{|,|;|:|!|\?|\+|-|\*|&|\||return|case|throw|yield|delete|void|typeof)$/;
  while (i < code.length) {
    const c = code[i], next = code[i + 1];
    if (/\s/.test(c)) { if (c === '\n') line++; i++; continue; }
    if ((c === '/' && next === '/') || (i === 0 && c === '#' && next === '!')) {
      while (i < code.length && code[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      const stop = end < 0 ? code.length : end + 2;
      while (i < stop) { if (code[i] === '\n') line++; i++; }
      continue;
    }
    if (c === '"' || c === "'" || c.charCodeAt(0) === 96) {
      const template = c.charCodeAt(0) === 96;
      let j = i + 1, value = '', valid = !template;
      while (j < code.length && code[j] !== c) {
        if (code[j] === '\\') { valid = false; j += 2; continue; }
        if (code[j] === '\n') line++;
        value += code[j++];
      }
      push(valid && j < code.length ? 'string' : 'opaque', valid ? value : '');
      i = j + 1;
      continue;
    }
    if (c === '/' && (!tokens.length || regexAfter.test(tokens.at(-1).v))) {
      let j = i + 1, inClass = false;
      for (; j < code.length && code[j] !== '\n'; j++) {
        if (code[j] === '\\') { j++; continue; }
        if (code[j] === '[') inClass = true;
        if (code[j] === ']') inClass = false;
        if (code[j] === '/' && !inClass) break;
      }
      if (code[j] === '/') {
        do { j++; } while (/[a-z]/i.test(code[j] ?? ''));
        push('opaque', ''); i = j; continue;
      }
    }
    if (isId(c)) {
      let j = i + 1;
      while (isId(code[j])) j++;
      push('id', code.slice(i, j)); i = j; continue;
    }
    if ((c === '=' && next === '>') || (c === '?' && next === '.')) {
      push('symbol', c + next); i += 2; continue;
    }
    push('symbol', c); i++;
  }
  return tokens;
}

export function findModuleSpecifiers(content, {typescript = false} = {}) {
  if (typeof content !== 'string' || content.length > MAX_SOURCE) return [];
  const tokens = tokenize(content), out = new Set(), v = i => tokens[i]?.v;
  const literal = i => tokens[i]?.kind === 'string';
  const take = i => { if (literal(i) && /^\.\.?\/[^\\\u0000-\u001f?#]+$/.test(v(i))) out.add(v(i)); };
  let braces = 0, parens = 0;
  for (let i = 0; i < tokens.length; i++) {
    const {kind, v: word, line} = tokens[i];
    const top = braces === 0 && parens === 0;
    if (kind === 'symbol') {
      if (word === '{') braces++;
      if (word === '}') braces = Math.max(0, braces - 1);
      if (word === '(') parens++;
      if (word === ')') parens = Math.max(0, parens - 1);
      continue;
    }
    if (kind !== 'id' || !['import', 'export', 'require'].includes(word) || ['.', '?.'].includes(v(i - 1))) continue;
    if (word !== 'export' && v(i + 1) === '(') {
      if (!(typescript && word === 'import') && (v(i + 3) === ')' || (word === 'import' && v(i + 3) === ','))) take(i + 2);
      continue;
    }
    if (!top || word === 'require') continue;
    if (word === 'import' && literal(i + 1)) { take(i + 1); continue; }
    if (v(i + 1) === 'type' && v(i + 2) !== 'from' && v(i + 2) !== ',') continue;
    if (word === 'export' && !['{', '*'].includes(v(i + 1))) continue;
    let j = i + 1, local = 0;
    for (; j < Math.min(tokens.length, i + 500); j++) {
      if (v(j) === '{') local++;
      if (v(j) === '}') local--;
      if (local < 0 || v(j) === ';' || tokens[j].line > line + 80 ||
          (local === 0 && ['import', 'export', 'const', 'function', 'return'].includes(v(j)) && j > i + 1)) break;
      if (local === 0 && v(j) === 'from' && literal(j + 1)) {
        // Ignore blocks whose named bindings are all TypeScript type specifiers.
        const bindings = tokens.slice(i + 1, j).map(t => t.v).join(' ');
        const named = bindings.startsWith('{ ') && bindings.endsWith(' }') ? bindings.slice(2,-2).split(',').map(s=>s.trim()).filter(Boolean) : [];
        if (!named.length || !named.every(binding=>/^type (?!as\b)[\w$]+(?: as [\w$]+)?$/.test(binding))) take(j + 1);
        break;
      }
    }
  }
  return [...out].sort(cmp);
}

function resolve(from, specifier, paths) {
  const parts = from.split('/').slice(0, -1);
  for (const part of specifier.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  const stem = parts.join('/');
  if (!stem) return null;
  if (paths.has(stem)) return stem;
  const explicit = /\.[^.\/]+$/.exec(stem)?.[0];
  const tsFallback = {'.js': ['.ts', '.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'], '.jsx': ['.tsx']};
  const candidates = explicit ? (tsFallback[explicit] ?? []).map(ext => stem.slice(0, -explicit.length) + ext)
    : [...extensions.map(ext => stem + ext), ...extensions.map(ext => stem + '/index' + ext)];
  // An ambiguous resolution in a bundler-dependent project is not asserted.
  const matches = candidates.filter(path => paths.has(path));
  return matches.length === 1 ? matches[0] : null;
}

function stronglyConnected(nodes, forward, reverse) {
  const seen = new Set(), finish = [];
  for (const root of nodes) {
    if (seen.has(root)) continue;
    seen.add(root);
    const stack = [[root, 0]];
    while (stack.length) {
      const visit = stack.at(-1), route = forward.get(visit[0]) ?? [];
      if (visit[1] === route.length) { finish.push(visit[0]); stack.pop(); continue; }
      const target = route[visit[1]++];
      if (!seen.has(target)) { seen.add(target); stack.push([target, 0]); }
    }
  }
  seen.clear();
  const groups = [];
  for (let i = finish.length - 1; i >= 0; i--) {
    const root = finish[i];
    if (seen.has(root)) continue;
    seen.add(root);
    const group = [], stack = [root];
    while (stack.length) {
      const path = stack.pop(); group.push(path);
      for (const prev of reverse.get(path) ?? []) if (!seen.has(prev)) { seen.add(prev); stack.push(prev); }
    }
    if (group.length > 1 || forward.get(root)?.includes(root)) groups.push(group.sort(cmp));
  }
  return groups.sort((a, b) => cmp(a[0], b[0]));
}

export function analyzeDependencies(paths, sources, observed = []) {
  const list = new Set(), analyzed = new Set(), edges = new Map(), modules = new Set();
  let unresolved = 0, skipped = 0, invalidObserved = 0, truncated = false;
  for (const path of paths ?? []) {
    if (list.size >= MAX_PATHS) { truncated = true; break; }
    if (typeof path === 'string') list.add(path);
  }
  for (const path of list) if (supportsDependencySource(path)) modules.add(path);
  function record(from, to, kind) {
    const key = JSON.stringify([from, to]);
    let edge = edges.get(key);
    if (!edge) {
      if (edges.size >= MAX_EDGES) { truncated = true; return; }
      edges.set(key, edge = {from, to, static: false, observed: false});
    }
    edge[kind] = true; modules.add(from); modules.add(to);
  }
  // Reserve the edge allowance for explicitly observed edges before inference.
  if (Array.isArray(observed)) for (let i = 0; i < observed.length; i++) {
    if (i >= MAX_EDGES) { truncated = true; break; }
    const {from, to} = observed[i] ?? {};
    if (!list.has(from) || !list.has(to)) { invalidObserved++; continue; }
    record(from, to, 'observed');
  }
  for (const row of (sources ?? []).slice(0, MAX_SOURCES)) {
    const {path, content} = row ?? {};
    if (!list.has(path) || !supportsDependencySource(path) || analyzed.has(path)) continue;
    if (typeof content !== 'string' || content.length > MAX_SOURCE) continue;
    analyzed.add(path);
    for (const specifier of findModuleSpecifiers(content, {typescript: /\.[cm]?tsx?$/i.test(path)})) {
      const to = resolve(path, specifier, list);
      if (to) record(path, to, 'static'); else unresolved++;
    }
  }
  if ((sources?.length ?? 0) > MAX_SOURCES) truncated = true;
  for (const path of list) if (supportsDependencySource(path) && !analyzed.has(path)) skipped++;
  const forward = new Map(), reverse = new Map();
  const add = (adj, key, value) => { if (!adj.has(key)) adj.set(key, []); adj.get(key).push(value); };
  for (const {from, to} of edges.values()) { add(forward, from, to); add(reverse, to, from); }
  const cycles = stronglyConnected(modules, forward, reverse);
  const cyclic = new Set(cycles.flat());
  const nodes = [...modules].map(path => ({
    path, incoming: reverse.get(path)?.length ?? 0, outgoing: forward.get(path)?.length ?? 0,
    cyclic: cyclic.has(path), analyzed: analyzed.has(path)
  })).sort((a, b) => Number(b.cyclic) - Number(a.cyclic) ||
    (b.incoming + b.outgoing) - (a.incoming + a.outgoing) || cmp(a.path, b.path));
  return {
    nodes, edges: [...edges.values()].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to)),
    cycles, skipped, unresolved, invalidObserved, truncated
  };
}
