const ROOT = '(root)';
const CONTAINERS = new Set(['apps', 'packages', 'services', 'modules', 'libs', 'crates']);
const cmp = (a, b) => a.localeCompare(b, 'en', {numeric: true}) || (a < b ? -1 : a > b ? 1 : 0);
const clean = value => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim() : '';

export function moduleOf(path) {
  if (typeof path !== 'string' || !path) return null;
  const parts = path.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return null;
  if (parts.length === 1) return ROOT;
  return parts.length > 2 && CONTAINERS.has(parts[0]) ? parts.slice(0, 2).join('/') : parts[0];
}

export function summarizeBusFactor(commits, through = commits.length - 1) {
  const modules = new Map(), seen = new Set();
  let commitCount = 0;
  for (let i = 0; i <= through && i < commits.length; i++) {
    const commit = commits[i];
    if (!commit || (commit.sha && seen.has(commit.sha))) continue;
    if (commit.sha) seen.add(commit.sha);
    commitCount++;
    const name = clean(typeof commit.author === 'string' ? commit.author : commit.author?.name ?? commit.author?.login);
    const key = commit.authorId ? 'id:' + commit.authorId : name ? 'name:' + name.toLowerCase() : '';
    const touched = new Set((commit.changes ?? []).map(change => moduleOf(change?.path)).filter(Boolean));
    for (const module of touched) {
      const row = modules.get(module) ?? {module, touches: 0, unknown: 0, authors: new Map()};
      row.touches++;
      if (!key) row.unknown++;
      else {
        const existing = row.authors.get(key) ?? {name: name || 'Unnamed author', touches: 0};
        existing.touches++;
        row.authors.set(key, existing);
      }
      modules.set(module, row);
    }
  }
  const rows = [...modules.values()].map(({module, touches, unknown, authors}) => {
    const contributors = [...authors.values()].sort((a, b) => b.touches - a.touches || cmp(a.name, b.name));
    let total = 0, factor = null;
    for (let i = 0; i < contributors.length; i++) {
      total += contributors[i].touches;
      if (total * 2 > touches) { factor = i + 1; break; }
    }
    return {module, touches, unknown, factor, contributors};
  }).sort((a, b) => (a.factor ?? Infinity) - (b.factor ?? Infinity) || b.touches - a.touches || cmp(a.module, b.module));
  return {commitCount, rows};
}

// Take a breadth-first sample across modules rather than filling the budget
// with the first large folder. Skip common build/dependency output directories.
export function sampleAnalysisPaths(paths, eligible, limit = 60) {
  const buckets = new Map();
  let eligibleCount = 0;
  for (const path of paths) {
    if (!eligible(path) || /(?:^|\/)(?:node_modules|vendor|dist|build|target|coverage|\.next|\.venv|venv)(?:\/|$)/i.test(path)) continue;
    if (/\.(?:min|bundle)\.[cm]?js$/i.test(path)) continue;
    const module = moduleOf(path);
    if (!module) continue;
    eligibleCount++;
    if (!buckets.has(module)) buckets.set(module, []);
    buckets.get(module).push(path);
  }
  const groups = [...buckets.entries()].sort(([a], [b]) => cmp(a,b)).map(([, paths]) => paths.sort(cmp));
  const selected = [];
  for (let i = 0; selected.length < Math.min(eligibleCount, limit); i++) {
    for (const group of groups) {
      if (group[i]) selected.push(group[i]);
      if (selected.length >= limit) break;
    }
  }
  return {selected, eligibleCount};
}
