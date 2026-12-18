export const MAX_COVERAGE_REPORT_SIZE = 4 * 1024 * 1024;
const MAX_PATHS = 25_000;
const MAX_LINE = 10_000_000;
const natural = new Intl.Collator('en', {numeric: true});
const ratio = (hit, total) => total > 0 ? 100 * hit / total : null;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const validLine = value => isCount(value) && value > 0 && value <= MAX_LINE;
const readCount = value => /^\d+$/.test(value) ? Number(value) : NaN;

function normalizePath(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 4096 || /[\u0000-\u001f\u007f]/.test(raw)) return null;
  if (/^file:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if ((url.hostname && url.hostname !== 'localhost') || url.username || url.password || url.search || url.hash) return null;
      const pathname = raw.match(/^file:\/\/(?:localhost)?(\/.*)$/i)?.[1];
      if (!pathname) return null;
      raw = decodeURIComponent(pathname).replace(/^\/([A-Za-z]:\/)/, '$1');
      if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
    } catch { return null; }
  }
  const value = raw.replaceAll('\\', '/');
  const drive = value.match(/^[a-z]:\//i)?.[0];
  const absolute = Boolean(drive || value.startsWith('/'));
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !drive) return null;
  const parts = (drive ? value.slice(3) : value).split('/').filter(part => part && part !== '.');
  if (!parts.length || parts.includes('..')) return null;
  return {absolute, parts, rootPrefix: drive ? drive.toUpperCase() : value.startsWith('//') ? '//' : absolute ? '/' : ''};
}

function matcher(snapshotPaths, sourceRoot) {
  const known = new Map(), reverse = new Map();
  for (const path of snapshotPaths ?? []) {
    if (known.size >= MAX_PATHS) throw new RangeError('Coverage mapping is limited to 25,000 snapshot paths.');
    const normalized = normalizePath(path);
    if (!normalized || normalized.absolute) continue;
    const key = normalized.parts.join('/');
    const set = known.get(key) ?? new Set();
    set.add(path); known.set(key, set);
  }
  for (const [key, originals] of known) {
    let branch = reverse, node;
    for (const part of key.split('/').reverse()) {
      if (!branch.has(part)) branch.set(part, {next: new Map(), paths: []});
      node = branch.get(part);
      branch = node.next;
    }
    node.paths.push(...originals);
  }
  const base = sourceRoot === undefined ? null : normalizePath(sourceRoot);
  if (sourceRoot !== undefined && !base?.absolute) throw new TypeError('Coverage sourceRoot must be an absolute checkout path.');
  const unique = options => options.length === 1 ? {path: options[0]} : {ambiguous: options.length > 1};
  return {
    size: [...known.values()].reduce((n, set) => n + set.size, 0),
    match(raw) {
      const parsed = normalizePath(raw);
      if (!parsed) return {};
      const {parts, absolute, rootPrefix} = parsed;
      if (!absolute) return unique([...(known.get(parts.join('/')) ?? [])]);
      if (base) {
        if (base.rootPrefix !== rootPrefix || parts.length <= base.parts.length ||
            !base.parts.every((part, index) => part === parts[index])) return {};
        return unique([...(known.get(parts.slice(base.parts.length).join('/')) ?? [])]);
      }
      let branch = reverse;
      const candidates = [];
      for (let i = parts.length - 1; i >= 0; i--) {
        const node = branch.get(parts[i]);
        if (!node) break;
        // Absolute paths require a directory suffix, never only a basename.
        if (parts.length - i >= 2) candidates.push(...node.paths);
        branch = node.next;
      }
      const result = unique(candidates);
      return result.path ? {...result, inferred: true} : result;
    },
  };
}

function addLine(lines, line, hits) {
  if (validLine(line) && isCount(hits)) lines.set(line, Boolean(hits) || Boolean(lines.get(line)));
}

function parseLCOV(text) {
  const records = [];
  let current;
  const finish = () => {
    if (current) records.push(current);
    current = undefined;
  };
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('SF:')) {
      finish();
      current = {path: line.slice(3), lines: new Map()};
    } else if (line.trim() === 'end_of_record') finish();
    else if (current && line.startsWith('DA:')) {
      const [lineNo, hits] = line.slice(3).split(',', 2);
      addLine(current.lines, readCount(lineNo ?? ''), readCount(hits ?? ''));
    } else if (current && line.startsWith('LF:')) current.total = readCount(line.slice(3));
    else if (current && line.startsWith('LH:')) current.covered = readCount(line.slice(3));
  }
  finish();
  if (!records.length) throw new TypeError('No source-file records found in the LCOV report.');
  return records;
}

function parseIstanbul(text) {
  const json = JSON.parse(text);
  if (!isObject(json)) throw new TypeError('Expected an Istanbul coverage-final.json object.');
  const records = [];
  for (const [key, file] of Object.entries(json)) {
    if (!isObject(file) || !isObject(file.statementMap) || !isObject(file.s)) continue;
    const lines = new Map();
    for (const [id, statement] of Object.entries(file.statementMap)) {
      if (!Object.hasOwn(file.s, id) || statement?.skip) continue;
      addLine(lines, statement?.start?.line, file.s[id]);
    }
    records.push({path: typeof file.path === 'string' ? file.path : key, lines,
      ...(Object.keys(file.statementMap).length === 0 ? {covered: 0, total: 0} : {})});
  }
  if (!records.length) throw new TypeError('No file measurements found in the Istanbul report.');
  return records;
}

export function buildCoverageMap(reportText, snapshotPaths, {format = 'auto', sourceRoot} = {}) {
  if (typeof reportText !== 'string') throw new TypeError('A coverage report is required.');
  if (reportText.length > MAX_COVERAGE_REPORT_SIZE || new TextEncoder().encode(reportText).length > MAX_COVERAGE_REPORT_SIZE) {
    throw new RangeError('Coverage reports are limited to 4 MiB.');
  }
  if (!reportText.trim()) throw new TypeError('A coverage report is required.');
  const clean = reportText.replace(/^\uFEFF/, '');
  const actual = format === 'auto' ? /^\s*[{\[]/.test(clean) ? 'istanbul' : 'lcov' : format;
  if (actual !== 'istanbul' && actual !== 'lcov') throw new TypeError('Coverage format must be LCOV or Istanbul.');
  const records = actual === 'istanbul' ? parseIstanbul(clean) : parseLCOV(clean);
  const paths = matcher(snapshotPaths, sourceRoot), measurements = new Map();
  let unmatchedRecords = 0, ambiguousRecords = 0, inferredRecords = 0, invalidRecords = 0, conflictingFiles = 0;
  for (const record of records) {
    const match = paths.match(record.path);
    if (!match.path) {
      if (match.ambiguous) ambiguousRecords++;
      else unmatchedRecords++;
      continue;
    }
    const summary = isCount(record.total) && record.total <= MAX_LINE && isCount(record.covered) && record.covered <= record.total
      ? {covered: record.covered, total: record.total} : null;
    if (!record.lines.size && !summary) {
      invalidRecords++;
      continue;
    }
    if (match.inferred) inferredRecords++;
    const entry = measurements.get(match.path) ?? {path: match.path, lines: new Map(), summary: null, conflict: false};
    for (const [line, hit] of record.lines) entry.lines.set(line, hit || Boolean(entry.lines.get(line)));
    if (summary && !record.lines.size) {
      if (entry.summary && (entry.summary.covered !== summary.covered || entry.summary.total !== summary.total)) entry.conflict = true;
      else entry.summary = summary;
    }
    measurements.set(match.path, entry);
  }
  const rows = [];
  for (const entry of measurements.values()) {
    if (!entry.lines.size && entry.conflict) { conflictingFiles++; continue; }
    let covered, total;
    if (entry.lines.size) {
      total = entry.lines.size;
      covered = 0;
      for (const hit of entry.lines.values()) if (hit) covered++;
    } else ({covered, total} = entry.summary);
    rows.push({path: entry.path, covered, total, percent: ratio(covered, total)});
  }
  rows.sort((a, b) => (a.percent ?? Infinity) - (b.percent ?? Infinity) || b.total - a.total ||
    natural.compare(a.path, b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const covered = rows.reduce((n, row) => n + row.covered, 0), total = rows.reduce((n, row) => n + row.total, 0);
  return {format: actual, rows, covered, total, percent: ratio(covered, total),
    matchedFiles: rows.length, unknownFiles: paths.size - rows.length, unmatchedRecords,
    ambiguousRecords, inferredRecords, invalidRecords, conflictingFiles};
}
